import 'dart:async';
import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import '../constants/api_config.dart';
import 'auth_session.dart';

/// An error answer from the server: `{ "error": "<code>", "message": "<text>" }`.
class ApiException implements Exception {
  final int status;
  final String code;
  final String message;

  /// The whole JSON answer (some errors carry extra fields, e.g. `email`, `partial`).
  final Map<String, dynamic> data;

  const ApiException(
    this.status,
    this.code,
    this.message, [
    this.data = const {},
  ]);

  @override
  String toString() => 'ApiException($status $code): $message';
}

/// Talks to the Intertwined server. Adds the login token to every request, renews it when it is
/// about to expire (or after a 401), and turns error answers into [ApiException]s.
class ApiClient {
  ApiClient._();
  static final ApiClient instance = ApiClient._();

  static const Duration _timeout = Duration(seconds: 20);

  final http.Client _http = http.Client();
  final AuthSession _session = AuthSession.instance;
  Future<bool>? _refreshing;

  Future<dynamic> get(
    String path, {
    Map<String, dynamic>? query,
    bool auth = true,
  }) => _request('GET', path, query: query, auth: auth);

  Future<dynamic> post(String path, {Object? body, bool auth = true}) =>
      _request('POST', path, body: body, auth: auth);

  Future<dynamic> put(String path, {Object? body}) =>
      _request('PUT', path, body: body);

  Future<dynamic> patch(String path, {Object? body}) =>
      _request('PATCH', path, body: body);

  Future<dynamic> delete(String path, {Object? body}) =>
      _request('DELETE', path, body: body);

  /// Sends a file as the raw request body (profile photo).
  Future<dynamic> postBytes(String path, Uint8List bytes, String contentType) =>
      _request('POST', path, bytes: bytes, contentType: contentType);

  Uri _uri(String path, Map<String, dynamic>? query) {
    final uri = Uri.parse('${ApiConfig.baseUrl}$path');
    if (query == null || query.isEmpty) return uri;
    final params = <String, String>{
      for (final entry in query.entries)
        if (entry.value != null) entry.key: entry.value.toString(),
    };
    return uri.replace(queryParameters: params);
  }

  Future<dynamic> _request(
    String method,
    String path, {
    Map<String, dynamic>? query,
    Object? body,
    Uint8List? bytes,
    String? contentType,
    bool auth = true,
    bool retried = false,
  }) async {
    if (auth) await _renewIfExpiring();

    final request = http.Request(method, _uri(path, query));
    request.headers['Accept'] = 'application/json';
    final token = _session.accessToken;
    if (auth && token != null) {
      request.headers['Authorization'] = 'Bearer $token';
    }
    if (bytes != null) {
      request.headers['Content-Type'] =
          contentType ?? 'application/octet-stream';
      request.bodyBytes = bytes;
    } else if (body != null) {
      request.headers['Content-Type'] = 'application/json';
      request.body = jsonEncode(body);
    }

    final streamed = await _http.send(request).timeout(_timeout);
    final response = await http.Response.fromStream(streamed).timeout(_timeout);

    dynamic decoded;
    if (response.bodyBytes.isNotEmpty) {
      try {
        decoded = jsonDecode(utf8.decode(response.bodyBytes));
      } catch (_) {
        decoded = null;
      }
    }
    if (response.statusCode >= 200 && response.statusCode < 300) return decoded;

    final data = decoded is Map<String, dynamic>
        ? decoded
        : <String, dynamic>{};
    final error = ApiException(
      response.statusCode,
      data['error']?.toString() ?? 'http_${response.statusCode}',
      data['message']?.toString() ?? 'Something went wrong. Please try again.',
      data,
    );

    // An expired access token: renew once, then repeat the request.
    if (auth &&
        !retried &&
        error.status == 401 &&
        error.code == 'unauthorized' &&
        _session.refreshToken != null) {
      if (await _refresh()) {
        return _request(
          method,
          path,
          query: query,
          body: body,
          bytes: bytes,
          contentType: contentType,
          auth: auth,
          retried: true,
        );
      }
    }
    throw error;
  }

  Future<void> _renewIfExpiring() async {
    if (_session.accessToken == null || _session.refreshToken == null) return;
    final expires = _session.accessExpiresAt;
    if (expires == null) return;
    if (expires.isBefore(DateTime.now().add(const Duration(seconds: 30)))) {
      await _refresh();
    }
  }

  /// One renewal at a time: parallel requests wait for the same answer.
  Future<bool> _refresh() {
    return _refreshing ??= _doRefresh().whenComplete(() => _refreshing = null);
  }

  Future<bool> _doRefresh() async {
    final refresh = _session.refreshToken;
    if (refresh == null) return false;
    try {
      final result = await _request(
        'POST',
        '/api/auth/refresh',
        body: {'refresh_token': refresh},
        auth: false,
      );
      if (result is Map<String, dynamic>) {
        await _session.setFromResponse(result);
        return true;
      }
      return false;
    } on ApiException catch (e) {
      // The server says this session is over: sign out. (Any other problem keeps the session.)
      if (e.status == 401) await _session.clear();
      return false;
    } catch (e) {
      debugPrint('Renewing the session failed: $e');
      return false;
    }
  }
}
