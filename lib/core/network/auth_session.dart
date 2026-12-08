import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

enum AuthEvent {
  /// A login, verification or 2FA step produced a (new) session.
  signedIn,

  /// Only the tokens were renewed in the background.
  tokenRefreshed,

  /// The session ended (sign out, deleted account, or a refresh token that no longer works).
  signedOut,
}

/// The signed-in person, as the server describes them.
class AuthUser {
  final String id;
  final String email;
  final bool twoFactorEnabled;

  const AuthUser({
    required this.id,
    required this.email,
    required this.twoFactorEnabled,
  });

  factory AuthUser.fromJson(Map<String, dynamic> json) => AuthUser(
        id: json['id'].toString(),
        email: (json['email'] ?? '').toString(),
        twoFactorEnabled: json['two_factor_enabled'] == true,
      );

  Map<String, dynamic> toJson() => {
        'id': id,
        'email': email,
        'two_factor_enabled': twoFactorEnabled,
      };
}

/// The one place that knows who is signed in. Replaces `Supabase.instance.client.auth`.
/// A single instance is shared by the whole app (the tokens are also kept on the device).
class AuthSession {
  AuthSession._();
  static final AuthSession instance = AuthSession._();

  static const String _kAccess = 'intertwined.access_token';
  static const String _kRefresh = 'intertwined.refresh_token';
  static const String _kUser = 'intertwined.user';

  String? _accessToken;
  String? _refreshToken;
  AuthUser? _user;
  Map<String, dynamic> _claims = const {};

  final StreamController<AuthEvent> _events = StreamController<AuthEvent>.broadcast();

  /// Sign in / sign out / token renewal events (what Supabase's onAuthStateChange used to give).
  Stream<AuthEvent> get changes => _events.stream;

  String? get accessToken => _accessToken;
  String? get refreshToken => _refreshToken;
  AuthUser? get user => _user;
  String? get userId => _user?.id;
  String? get email => _user?.email;

  bool get isSignedIn => _refreshToken != null && _user != null;

  /// Password was right, but the account has 2FA and the authenticator code was not entered yet.
  bool get needsMfaChallenge => isSignedIn && _claims['pend'] == true;

  DateTime? get accessExpiresAt {
    final exp = _claims['exp'];
    if (exp is! num) return null;
    return DateTime.fromMillisecondsSinceEpoch(exp.toInt() * 1000);
  }

  /// Call once at start-up, before runApp.
  Future<void> restore() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      _accessToken = prefs.getString(_kAccess);
      _refreshToken = prefs.getString(_kRefresh);
      final userJson = prefs.getString(_kUser);
      _user = userJson == null
          ? null
          : AuthUser.fromJson(jsonDecode(userJson) as Map<String, dynamic>);
      _claims = _decodeClaims(_accessToken);
      if (_refreshToken == null || _user == null) _wipeMemory();
    } catch (e) {
      debugPrint('Restoring the saved session failed: $e');
      _wipeMemory();
    }
  }

  /// Stores what the server answered to a login, a 2FA step or a refresh.
  /// Answers without a `user` (refresh) only renew the tokens.
  Future<void> setFromResponse(Map<String, dynamic> json) async {
    final access = json['access_token']?.toString();
    final refresh = json['refresh_token']?.toString();
    if (access == null || refresh == null) return;

    final userJson = json['user'];
    final hasNewUser = userJson is Map<String, dynamic>;
    if (hasNewUser) _user = AuthUser.fromJson(userJson);

    _accessToken = access;
    _refreshToken = refresh;
    _claims = _decodeClaims(access);
    await _persist();
    _events.add(hasNewUser ? AuthEvent.signedIn : AuthEvent.tokenRefreshed);
  }

  /// Forget everything. Safe to call when nobody is signed in.
  Future<void> clear() async {
    final had = isSignedIn;
    _wipeMemory();
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.remove(_kAccess);
      await prefs.remove(_kRefresh);
      await prefs.remove(_kUser);
    } catch (e) {
      debugPrint('Clearing the saved session failed: $e');
    }
    if (had) _events.add(AuthEvent.signedOut);
  }

  void _wipeMemory() {
    _accessToken = null;
    _refreshToken = null;
    _user = null;
    _claims = const {};
  }

  Future<void> _persist() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_kAccess, _accessToken!);
      await prefs.setString(_kRefresh, _refreshToken!);
      if (_user != null) {
        await prefs.setString(_kUser, jsonEncode(_user!.toJson()));
      }
    } catch (e) {
      debugPrint('Saving the session failed: $e');
    }
  }

  /// Reads the claims of the access token (the app does not verify it; the server does).
  static Map<String, dynamic> _decodeClaims(String? token) {
    if (token == null) return const {};
    try {
      final parts = token.split('.');
      if (parts.length != 3) return const {};
      final payload = utf8.decode(base64Url.decode(base64Url.normalize(parts[1])));
      final decoded = jsonDecode(payload);
      return decoded is Map<String, dynamic> ? decoded : const {};
    } catch (_) {
      return const {};
    }
  }
}
