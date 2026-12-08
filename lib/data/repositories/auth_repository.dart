import 'dart:async';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

import '../../core/network/api_client.dart';
import '../../core/network/auth_session.dart';

enum AuthFailure {
  invalidCredentials,
  emailNotConfirmed,
  invalidCode,
  rateLimited,
  weakPassword,
  samePassword,
  usernameTaken,
  emailTaken,
  network,
  unavailable,
  mfaCodeInvalid, // kode authenticator salah / kedaluwarsa
  mfaRequired, // aksi butuh sesi yang sudah lolos 2FA
  other,
}

/// Which devices a sign out applies to. (The server ends all other sessions by itself
/// when the password changes or is reset, so the app only ever needs [local].)
enum SignOutScope { local, global, others }

/// Error auth yang sudah diterjemahkan jadi pesan ramah dan TIDAK membocorkan
/// detail internal (mis. apakah sebuah akun ada atau tidak).
class AuthFlowException implements Exception {
  final AuthFailure kind;
  final String message;

  /// Hanya diisi untuk emailNotConfirmed (password sudah terbukti benar).
  final String? email;

  const AuthFlowException(this.kind, this.message, {this.email});

  const AuthFlowException.invalidCredentials()
    : this(
        AuthFailure.invalidCredentials,
        'Incorrect username/email or password.',
      );

  factory AuthFlowException.from(Object error) {
    if (error is AuthFlowException) return error;

    if (error is SocketException || error is http.ClientException) {
      return const AuthFlowException(
        AuthFailure.network,
        'Cannot reach the server. Check that it is running and that you are online, then try again.',
      );
    }

    if (error is TimeoutException) {
      return const AuthFlowException(
        AuthFailure.network,
        'The server took too long to respond. Please try again.',
      );
    }

    if (error is ApiException) return _fromApi(error);

    debugPrint('Unmapped auth error: $error');
    return const AuthFlowException(
      AuthFailure.other,
      'Something went wrong. Please try again.',
    );
  }

  static AuthFlowException _fromApi(ApiException e) {
    switch (e.code) {
      case 'invalid_credentials':
        return const AuthFlowException.invalidCredentials();
      case 'email_not_verified':
        return AuthFlowException(
          AuthFailure.emailNotConfirmed,
          'Please verify your email first.',
          email: e.data['email']?.toString(),
        );
      case 'too_many_attempts':
        return AuthFlowException(AuthFailure.rateLimited, e.message);
      case 'weak_password':
        return AuthFlowException(AuthFailure.weakPassword, e.message);
      case 'email_taken':
        return const AuthFlowException(
          AuthFailure.emailTaken,
          'That email is already registered. Try signing in or resetting your password.',
        );
      case 'username_taken':
        return const AuthFlowException(
          AuthFailure.usernameTaken,
          'That username is already taken. Please pick another one.',
        );
      case 'invalid_code':
      case 'code_expired':
        return const AuthFlowException(
          AuthFailure.invalidCode,
          'That code is incorrect or has expired. Request a new one and try again.',
        );
      case 'invalid_token':
        return AuthFlowException(AuthFailure.invalidCode, e.message);
      case 'invalid_mfa_code':
        return const AuthFlowException(
          AuthFailure.mfaCodeInvalid,
          'That authenticator code is incorrect. Check your app and try again.',
        );
      case 'invalid_recovery_code':
        return AuthFlowException(AuthFailure.mfaCodeInvalid, e.message);
      case 'mfa_required':
        return const AuthFlowException(
          AuthFailure.mfaRequired,
          'Please confirm your authenticator code first.',
        );
      case 'email_failed':
        return AuthFlowException(AuthFailure.unavailable, e.message);
      case 'validation_error':
      case 'mfa_not_enabled':
      case 'mfa_already_enabled':
      case 'enroll_not_started':
        return AuthFlowException(AuthFailure.other, e.message);
      case 'unauthorized':
      case 'invalid_refresh_token':
        return const AuthFlowException(
          AuthFailure.other,
          'Your session has ended. Please sign in again.',
        );
    }
    if (e.status == 429) {
      return const AuthFlowException(
        AuthFailure.rateLimited,
        'Too many attempts. Please wait a few minutes and try again.',
      );
    }
    debugPrint('Unmapped server error: ${e.status} ${e.code} ${e.message}');
    return const AuthFlowException(
      AuthFailure.other,
      'Something went wrong. Please try again.',
    );
  }

  @override
  String toString() => message;
}

/// Data yang ditampilkan saat memasang 2FA: QR (dari [uri]) dan kunci manual.
class MfaEnrollment {
  final String factorId;
  final String secret;
  final String uri;

  const MfaEnrollment({
    required this.factorId,
    required this.secret,
    required this.uri,
  });
}

/// Login, pendaftaran, password dan 2FA lewat server Intertwined (folder `server`).
class AuthRepository {
  final ApiClient _api = ApiClient.instance;
  final AuthSession _session = AuthSession.instance;

  // Langkah-langkah yang berurutan di layar: server memberi "tiket" di setiap langkah.
  String? _resetToken; // lupa password: setelah kode email benar
  bool _resetNeedsMfa = false; // akun 2FA: kode authenticator masih diminta
  String? _changeCurrentPassword; // ganti password: password sekarang yang sudah benar
  String? _changeToken; // ganti password: setelah kode email benar

  AuthUser? get currentUser => _session.user;
  bool get hasSession => _session.isSignedIn;

  Map<String, dynamic> _asMap(dynamic value) =>
      value is Map<String, dynamic> ? value : <String, dynamic>{};

  Future<void> _storeSession(dynamic response) => _session.setFromResponse(_asMap(response));

  // ---------------------------------------------------------------- sign up

  /// true = tersedia, false = sudah dipakai, null = tidak bisa dicek.
  /// Server tetap menolak duplikat.
  Future<bool?> isUsernameAvailable(String username) async {
    try {
      final result = _asMap(await _api.get(
        '/api/auth/username-available',
        query: {'username': username},
        auth: false,
      ));
      if (result['valid'] == false) return null; // format salah: biar pendaftaran yang menjelaskan
      return result['available'] == true;
    } catch (e) {
      debugPrint('isUsernameAvailable unavailable: $e');
      return null;
    }
  }

  /// Akun baru harus memasukkan kode dari email lebih dulu (tidak ada sesi di sini).
  Future<void> signUp({
    required String email,
    required String password,
    required String username,
  }) async {
    try {
      await _api.post(
        '/api/auth/register',
        body: {'email': email, 'password': password, 'username': username},
        auth: false,
      );
    } catch (e) {
      throw AuthFlowException.from(e);
    }
  }

  /// Kode benar -> akun terverifikasi dan langsung masuk.
  Future<void> verifySignupCode({
    required String email,
    required String code,
  }) async {
    try {
      await _storeSession(
        await _api.post('/api/auth/verify-email', body: {'email': email, 'code': code}, auth: false),
      );
    } catch (e) {
      throw AuthFlowException.from(e);
    }
  }

  Future<void> resendSignupCode(String email) async {
    try {
      await _api.post('/api/auth/resend-code', body: {'email': email}, auth: false);
    } catch (e) {
      throw AuthFlowException.from(e);
    }
  }

  // ---------------------------------------------------------------- sign in

  /// [identifier] boleh email ATAU username. Akun dengan 2FA mendapat sesi terbatas
  /// ([needsMfaChallenge] = true) sampai kode authenticator dimasukkan.
  Future<void> signIn({
    required String identifier,
    required String password,
  }) async {
    _clearSteps(); // a half-finished forgot-password / change-password flow must not leak into this login
    try {
      await _storeSession(
        await _api.post(
          '/api/auth/login',
          body: {'identifier': identifier, 'password': password},
          auth: false,
        ),
      );
    } catch (e) {
      throw AuthFlowException.from(e);
    }
  }

  /// Keluar dari perangkat ini. Server mencabut sesinya; kalau server tidak terjangkau,
  /// sesi lokal tetap dihapus.
  Future<void> signOut({SignOutScope scope = SignOutScope.local}) async {
    final refresh = _session.refreshToken;
    if (refresh != null) {
      try {
        await _api.post('/api/auth/logout', body: {'refresh_token': refresh}, auth: false);
      } catch (e) {
        debugPrint('Server sign out failed (the local session is removed anyway): $e');
      }
    }
    _clearSteps();
    await _session.clear();
  }

  void _clearSteps() {
    _resetToken = null;
    _resetNeedsMfa = false;
    _changeCurrentPassword = null;
    _changeToken = null;
  }

  // --------------------------------------------------- lupa password (kode)

  /// Selalu berhasil secara kasat mata, juga untuk email yang tidak terdaftar.
  Future<void> requestPasswordReset(String email) async {
    _resetToken = null;
    _resetNeedsMfa = false;
    try {
      await _api.post('/api/auth/forgot-password', body: {'email': email}, auth: false);
    } catch (e) {
      throw AuthFlowException.from(e);
    }
  }

  /// Kode benar -> server memberi tiket untuk mengganti password.
  /// Akun 2FA masih harus memasukkan kode authenticator ([needsMfaChallenge]).
  Future<void> verifyRecoveryCode({
    required String email,
    required String code,
  }) async {
    try {
      final result = _asMap(await _api.post(
        '/api/auth/verify-reset-code',
        body: {'email': email, 'code': code},
        auth: false,
      ));
      _resetToken = result['reset_token']?.toString();
      _resetNeedsMfa = result['mfa_required'] == true;
    } catch (e) {
      throw AuthFlowException.from(e);
    }
  }

  Future<void> setNewPassword(String newPassword) async {
    final ticket = _resetToken;
    if (ticket == null) {
      throw const AuthFlowException(
        AuthFailure.invalidCode,
        'This reset has expired. Please start again.',
      );
    }
    try {
      await _api.post(
        '/api/auth/reset-password',
        body: {'reset_token': ticket, 'new_password': newPassword},
        auth: false,
      );
      _resetToken = null;
      _resetNeedsMfa = false;
    } catch (e) {
      throw AuthFlowException.from(e);
    }
  }

  // ------------------------------------- ganti password (sudah login, kode)

  /// Langkah 1: pastikan yang menekan tombol memang tahu password saat ini.
  Future<void> verifyCurrentPassword(String password) async {
    if (!_session.isSignedIn) {
      throw const AuthFlowException(
        AuthFailure.other,
        'You need to be signed in to change your password.',
      );
    }
    try {
      await _api.post('/api/auth/verify-password', body: {'password': password});
      _changeCurrentPassword = password;
      _changeToken = null;
    } catch (e) {
      throw AuthFlowException.from(e);
    }
  }

  /// Langkah 2: kirim kode ke email akun yang sedang login.
  Future<void> sendChangePasswordCode() async {
    final current = _changeCurrentPassword;
    if (current == null) {
      throw const AuthFlowException(
        AuthFailure.other,
        'Please enter your current password first.',
      );
    }
    try {
      await _api.post('/api/auth/change-password/start', body: {'current_password': current});
    } catch (e) {
      throw AuthFlowException.from(e);
    }
  }

  /// Langkah 3: periksa kode. Salah/kedaluwarsa -> melempar error dan langkah
  /// ganti password TIDAK dijalankan.
  Future<void> verifyChangePasswordCode(String code) async {
    try {
      final result = _asMap(await _api.post('/api/auth/change-password/verify', body: {'code': code}));
      _changeToken = result['change_token']?.toString();
    } catch (e) {
      throw AuthFlowException.from(e);
    }
  }

  /// Langkah 4 (hanya setelah kode terverifikasi): ganti password. Server mengeluarkan
  /// perangkat lain dan memberi sesi baru untuk perangkat ini.
  Future<void> changePassword(String newPassword) async {
    final ticket = _changeToken;
    if (ticket == null) {
      throw const AuthFlowException(
        AuthFailure.invalidCode,
        'Enter the verification code we emailed you.',
      );
    }
    try {
      await _storeSession(
        await _api.post(
          '/api/auth/change-password/finish',
          body: {'change_token': ticket, 'new_password': newPassword},
        ),
      );
      _changeToken = null;
      _changeCurrentPassword = null;
    } catch (e) {
      throw AuthFlowException.from(e);
    }
  }

  // ------------------------------------------------- reading preferences (login pertama)

  /// true = pengguna baru yang belum mengisi/melewati layar Reading Preferences.
  /// Jika pengecekan gagal hasilnya false supaya pengguna tidak terkunci.
  Future<bool> needsPreferencesSetup() async {
    if (!_session.isSignedIn) return false;
    try {
      final profile = _asMap(await _api.get('/api/profiles/me'));
      return profile['onboarding_completed'] == false;
    } catch (e) {
      debugPrint('needsPreferencesSetup check failed: $e');
      return false;
    }
  }

  // ====================================================== 2FA (TOTP, authenticator)

  /// true = akun ini memakai 2FA (menurut data sesi lokal, tanpa jaringan).
  bool get hasMfaEnabled => _session.user?.twoFactorEnabled ?? false;

  /// true = password sudah benar tetapi kode authenticator belum dimasukkan.
  /// Selama true, aplikasi tidak boleh dibuka. Juga true di tengah lupa password
  /// untuk akun 2FA, sampai kodenya dimasukkan.
  bool get needsMfaChallenge =>
      _session.needsMfaChallenge || (_resetToken != null && _resetNeedsMfa);

  /// Status terbaru dari server (dipakai layar pengaturan 2FA).
  Future<bool> isMfaEnabled() async {
    try {
      final result = _asMap(await _api.get('/api/auth/mfa/status'));
      return result['enabled'] == true;
    } catch (e) {
      throw AuthFlowException.from(e);
    }
  }

  /// Login / langkah tambahan lupa password: kode 6 digit dari app authenticator.
  Future<void> verifyMfaCode(String code) async {
    final cleaned = code.trim();
    try {
      final ticket = _resetToken;
      if (!_session.needsMfaChallenge && ticket != null && _resetNeedsMfa) {
        // lupa password: server memberi tiket baru yang boleh mengganti password
        final result = _asMap(await _api.post(
          '/api/auth/reset-password/mfa',
          body: {'reset_token': ticket, 'code': cleaned},
          auth: false,
        ));
        _resetToken = result['reset_token']?.toString() ?? ticket;
        _resetNeedsMfa = false;
        return;
      }
      // login: sesi terbatas naik menjadi sesi penuh
      await _storeSession(
        await _api.post(
          '/api/auth/mfa/verify',
          body: {'code': cleaned, 'refresh_token': _session.refreshToken},
        ),
      );
    } catch (e) {
      throw AuthFlowException.from(e);
    }
  }

  /// Mulai pemasangan: minta QR + kunci baru (yang lama yang belum selesai diganti).
  Future<MfaEnrollment> startMfaEnrollment() async {
    try {
      final result = _asMap(await _api.post('/api/auth/mfa/enroll/start'));
      return MfaEnrollment(
        factorId: result['factor_id'].toString(),
        secret: result['secret'].toString(),
        uri: result['uri'].toString(),
      );
    } catch (e) {
      throw AuthFlowException.from(e);
    }
  }

  /// Kode pertama dari aplikasi membuktikan QR sudah terpindai: 2FA aktif dan
  /// perangkat ini mendapat sesi yang sudah lolos 2FA.
  Future<void> confirmMfaEnrollment({
    required String factorId,
    required String code,
  }) async {
    try {
      await _storeSession(
        await _api.post('/api/auth/mfa/enroll/confirm', body: {'code': code.trim()}),
      );
    } catch (e) {
      throw AuthFlowException.from(e);
    }
  }

  /// Batalkan pemasangan yang belum selesai (best effort).
  Future<void> cancelMfaEnrollment(String factorId) async {
    try {
      await _api.post('/api/auth/mfa/enroll/cancel');
    } catch (e) {
      debugPrint('Cancel MFA enrollment failed: $e');
    }
  }

  /// Matikan 2FA. Server hanya mengizinkan dari sesi yang sudah lolos 2FA.
  Future<void> disableMfa() async {
    try {
      await _storeSession(await _api.delete('/api/auth/mfa'));
    } catch (e) {
      throw AuthFlowException.from(e);
    }
  }

  // ====================================================== kode pemulihan 2FA

  /// Membuat 10 kode pemulihan baru (yang lama otomatis tidak berlaku). Kode asli
  /// HANYA dikembalikan sekali ini; di database yang tersimpan hanya hash-nya.
  Future<List<String>> generateRecoveryCodes() async {
    try {
      final result = _asMap(await _api.post('/api/auth/mfa/recovery-codes'));
      return (result['codes'] as List? ?? const []).map((c) => c.toString()).toList();
    } catch (e) {
      throw AuthFlowException.from(e);
    }
  }

  /// Jumlah kode pemulihan yang belum terpakai (0 kalau 2FA mati).
  Future<int> remainingRecoveryCodes() async {
    try {
      final result = _asMap(await _api.get('/api/auth/mfa/status'));
      return (result['recovery_codes_remaining'] as num? ?? 0).toInt();
    } catch (e) {
      throw AuthFlowException.from(e);
    }
  }

  /// Memakai satu kode pemulihan saat HP hilang. Kode yang benar MEMATIKAN 2FA
  /// untuk akun ini, dan sesi menjadi sesi penuh.
  Future<void> useRecoveryCode(String code) async {
    try {
      await _storeSession(
        await _api.post('/api/auth/mfa/recover', body: {'code': code.trim()}),
      );
    } catch (e) {
      throw AuthFlowException.from(e);
    }
  }

  // ============================================================== hapus akun

  /// Menghapus akun beserta semua datanya secara permanen (satu transaksi di server:
  /// gagal = tidak ada yang terhapus). Setelah itu sesi lokal dibersihkan, sehingga
  /// root otomatis kembali ke layar login.
  Future<void> deleteAccount({required String password}) async {
    if (!_session.isSignedIn) {
      throw const AuthFlowException(
        AuthFailure.other,
        'You need to be signed in to delete your account.',
      );
    }
    try {
      await _api.post('/api/account/delete', body: {'password': password});
    } catch (e) {
      throw AuthFlowException.from(e);
    }
    _clearSteps();
    await _session.clear();
  }
}
