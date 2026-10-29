import 'dart:async';

import 'package:flutter/material.dart';

import '../../data/repositories/auth_repository.dart';

enum TwoFactorStatus { loading, disabled, enrolling, enabled, error }

/// Pengaturan 2FA (aplikasi authenticator / TOTP). Satu instance per layar.
class TwoFactorViewModel extends ChangeNotifier {
  final AuthRepository _repository;

  TwoFactorViewModel(this._repository);

  TwoFactorStatus _status = TwoFactorStatus.loading;
  MfaEnrollment? _enrollment;
  bool _isBusy = false;
  String? _errorMessage;
  bool _disposed = false;

  /// Kode pemulihan yang baru dibuat. Hanya ada di memori dan hanya ditampilkan
  /// sekali; setelah pengguna menekan "Done" nilainya dibuang.
  List<String>? _recoveryCodes;

  /// Sisa kode pemulihan di server (null = belum diketahui / gagal dimuat).
  int? _remainingCodes;

  TwoFactorStatus get status => _status;
  MfaEnrollment? get enrollment => _enrollment;
  bool get isBusy => _isBusy;
  String? get errorMessage => _errorMessage;
  List<String>? get recoveryCodes => _recoveryCodes;
  int? get remainingCodes => _remainingCodes;
  void clearError() => _errorMessage = null;

  @override
  void dispose() {
    _disposed = true;
    // Keluar di tengah pemasangan: buang faktor yang belum terverifikasi.
    final pending = _enrollment;
    if (_status == TwoFactorStatus.enrolling && pending != null) {
      unawaited(_repository.cancelMfaEnrollment(pending.factorId));
    }
    super.dispose();
  }

  @override
  void notifyListeners() {
    if (!_disposed) super.notifyListeners();
  }

  Future<void> load() async {
    _status = TwoFactorStatus.loading;
    _errorMessage = null;
    notifyListeners();
    try {
      final factor = await _repository.fetchVerifiedTotpFactor();
      _status = factor == null ? TwoFactorStatus.disabled : TwoFactorStatus.enabled;
    } catch (e) {
      _status = TwoFactorStatus.error;
      _errorMessage = AuthFlowException.from(e).message;
    }
    notifyListeners();
    if (_status == TwoFactorStatus.enabled) await _loadRemaining();
  }

  /// Gagal (mis. sql/15 belum dijalankan) tidak boleh merusak layar: jumlahnya
  /// saja yang tidak ditampilkan.
  Future<void> _loadRemaining() async {
    try {
      _remainingCodes = await _repository.remainingRecoveryCodes();
    } catch (e) {
      debugPrint('Loading remaining recovery codes failed: $e');
      _remainingCodes = null;
    }
    notifyListeners();
  }

  Future<bool> _run(Future<void> Function() action) async {
    _isBusy = true;
    _errorMessage = null;
    notifyListeners();
    try {
      await action();
      return true;
    } catch (e) {
      _errorMessage = AuthFlowException.from(e).message;
      return false;
    } finally {
      _isBusy = false;
      notifyListeners();
    }
  }

  /// Minta QR + kunci baru dari server.
  Future<bool> startEnrollment() async {
    return _run(() async {
      _enrollment = await _repository.startMfaEnrollment();
      _status = TwoFactorStatus.enrolling;
    });
  }

  /// Kode pertama dari aplikasi authenticator mengaktifkan 2FA.
  Future<bool> confirmEnrollment(String code) async {
    final pending = _enrollment;
    if (pending == null) return false;
    final ok = await _run(
      () => _repository.confirmMfaEnrollment(factorId: pending.factorId, code: code),
    );
    if (ok) {
      _enrollment = null;
      _status = TwoFactorStatus.enabled;
      notifyListeners();
      // Langsung buat kode pemulihan. Kalau gagal, 2FA tetap aktif dan pengguna
      // bisa membuatnya dari layar ini (recoveryCodes == null menandakan gagal).
      await createRecoveryCodes();
    }
    return ok;
  }

  /// Membuat 10 kode pemulihan baru (yang lama tidak berlaku lagi).
  Future<bool> createRecoveryCodes() async {
    final ok = await _run(() async {
      _recoveryCodes = await _repository.generateRecoveryCodes();
      _remainingCodes = _recoveryCodes!.length;
    });
    if (!ok) _recoveryCodes = null;
    notifyListeners();
    return ok;
  }

  /// Pengguna sudah menyimpan kodenya: buang dari memori.
  Future<void> acknowledgeRecoveryCodes() async {
    _recoveryCodes = null;
    notifyListeners();
    await _loadRemaining();
  }

  Future<void> cancelEnrollment() async {
    final pending = _enrollment;
    _enrollment = null;
    _status = TwoFactorStatus.disabled;
    notifyListeners();
    if (pending != null) {
      await _repository.cancelMfaEnrollment(pending.factorId);
    }
  }

  Future<bool> disable() async {
    final ok = await _run(() => _repository.disableMfa());
    if (ok) {
      _status = TwoFactorStatus.disabled;
      _remainingCodes = null;
      notifyListeners();
    }
    return ok;
  }
}
