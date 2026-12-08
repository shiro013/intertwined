import 'package:flutter/foundation.dart';

/// Where the Intertwined server (the `server` folder) can be reached.
///
/// Nothing to set when you test in Chrome or on Windows: it uses http://localhost:3000.
/// The Android EMULATOR reaches your computer as 10.0.2.2, which is also built in.
///
/// For a REAL PHONE (same Wi-Fi as the computer) add one line to env.json, with the computer's
/// address from `ipconfig` (IPv4 Address), then run the app with --dart-define-from-file=env.json:
///   "API_BASE_URL": "http://192.168.1.20:3000"
class ApiConfig {
  const ApiConfig._();

  static const String _configured = String.fromEnvironment('API_BASE_URL');

  static String get baseUrl {
    if (_configured.isNotEmpty) {
      return _configured.endsWith('/')
          ? _configured.substring(0, _configured.length - 1)
          : _configured;
    }
    if (!kIsWeb && defaultTargetPlatform == TargetPlatform.android) {
      return 'http://10.0.2.2:3000';
    }
    return 'http://localhost:3000';
  }
}
