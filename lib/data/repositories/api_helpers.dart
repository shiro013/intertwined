import '../../core/network/api_client.dart';

/// Runs an API call. An error answer from the server becomes a plain [Exception] that carries
/// the server's own (readable) message, which is what the screens show.
Future<T> callApi<T>(Future<T> Function() action) async {
  try {
    return await action();
  } on ApiException catch (e) {
    throw Exception(e.message);
  }
}

/// A JSON list of objects (anything else gives an empty list).
List<Map<String, dynamic>> mapList(dynamic data) =>
    data is List ? data.whereType<Map<String, dynamic>>().toList() : <Map<String, dynamic>>[];

/// A JSON object (anything else gives an empty map).
Map<String, dynamic> asMap(dynamic data) =>
    data is Map<String, dynamic> ? data : <String, dynamic>{};

/// Server times are ISO text ("2026-12-02T12:00:00.123456Z"). Shown in the phone's own time zone.
DateTime parseTime(dynamic value) =>
    DateTime.tryParse(value?.toString() ?? '')?.toLocal() ?? DateTime.now();

/// The same time as text for the server (UTC, keeps the microseconds).
String timeForServer(DateTime time) => time.toUtc().toIso8601String();
