import 'dart:async';

import 'package:flutter/material.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../../domain/entities/notification_entity.dart';
import '../../domain/repositories/notification_repository.dart';

class NotificationsViewModel extends ChangeNotifier {
  /// Jumlah notifikasi per halaman.
  static const int pageSize = 20;

  final NotificationRepository _repository;
  final String? Function() _currentUserId;

  /// [currentUserId] bisa diganti di tes; default memakai sesi Supabase.
  NotificationsViewModel(
    this._repository, {
    String? Function()? currentUserId,
  }) : _currentUserId = currentUserId ??
            (() => Supabase.instance.client.auth.currentUser?.id);

  List<NotificationEntity> _notifications = [];
  bool _isLoading = false;
  bool _isLoadingMore = false;
  bool _hasMore = true;
  String? _errorMessage;
  String? _loadMoreError;
  int _unreadCount = 0;
  Timer? _pollTimer;

  // Logout me-reset pohon widget (lihat main.dart); hindari notify setelah dispose.
  bool _disposed = false;

  @override
  void dispose() {
    _disposed = true;
    _pollTimer?.cancel();
    super.dispose();
  }

  @override
  void notifyListeners() {
    if (!_disposed) super.notifyListeners();
  }

  List<NotificationEntity> get notifications => _notifications;
  bool get isLoading => _isLoading;
  bool get isLoadingMore => _isLoadingMore;
  bool get hasMore => _hasMore;
  String? get errorMessage => _errorMessage;
  String? get loadMoreError => _loadMoreError;

  /// Jumlah yang belum dibaca (untuk lencana di tab Profile). Dihitung di server,
  /// bukan dari daftar yang sudah dimuat, karena daftar dimuat per halaman.
  int get unreadCount => _unreadCount;

  /// Memeriksa notifikasi baru secara berkala selama aplikasi terbuka.
  void startPolling({Duration interval = const Duration(seconds: 60)}) {
    _pollTimer?.cancel();
    loadNotifications(silent: true, keepOlder: true);
    _pollTimer = Timer.periodic(
      interval,
      (_) => loadNotifications(silent: true, keepOlder: true),
    );
  }

  void stopPolling() {
    _pollTimer?.cancel();
    _pollTimer = null;
  }

  /// Memuat halaman pertama.
  /// [silent] = tanpa spinner dan tanpa pesan error (pemeriksaan berkala / tarik-refresh).
  /// [keepOlder] = halaman lama yang sudah dimuat pengguna tidak dibuang (dipakai polling,
  /// supaya daftar yang sedang di-scroll tidak tiba-tiba memendek).
  Future<void> loadNotifications({bool silent = false, bool keepOlder = false}) async {
    final userId = _currentUserId();
    if (userId == null) return;

    if (!silent) {
      _isLoading = true;
      _errorMessage = null;
      notifyListeners();
    }

    try {
      final results = await Future.wait<dynamic>([
        _repository.getNotifications(userId, limit: pageSize),
        // gagal menghitung tidak boleh menggagalkan daftar: -1 = pakai hitungan lokal
        _repository.getUnreadCount(userId).catchError((Object _) => -1),
      ]);
      final page = results[0] as List<NotificationEntity>;
      final unread = results[1] as int;

      if (keepOlder && page.length >= pageSize && _notifications.length > page.length) {
        final cutoff = page.last.createdAt;
        final older = _notifications.where((n) => n.createdAt.isBefore(cutoff));
        _notifications = [...page, ...older];
      } else {
        _notifications = page;
        _hasMore = page.length >= pageSize;
        _loadMoreError = null;
      }
      _unreadCount =
          unread >= 0 ? unread : _notifications.where((n) => !n.isRead).length;
      _errorMessage = null;
    } catch (e) {
      if (!silent) _errorMessage = 'Failed to load notifications. Please try again.';
      debugPrint('Error loading notifications: $e');
    } finally {
      _isLoading = false;
      notifyListeners();
    }
  }

  /// Memuat halaman berikutnya (dipanggil saat daftar di-scroll mendekati ujung).
  Future<void> loadMore() async {
    if (_isLoading || _isLoadingMore || !_hasMore || _notifications.isEmpty) return;
    final userId = _currentUserId();
    if (userId == null) return;

    _isLoadingMore = true;
    _loadMoreError = null;
    notifyListeners();

    try {
      final page = await _repository.getNotifications(
        userId,
        limit: pageSize,
        before: _notifications.last.createdAt,
      );
      final known = _notifications.map((n) => n.id).toSet();
      _notifications = [..._notifications, ...page.where((n) => !known.contains(n.id))];
      _hasMore = page.length >= pageSize;
    } catch (e) {
      debugPrint('Error loading more notifications: $e');
      _loadMoreError = 'Could not load more notifications.';
    } finally {
      _isLoadingMore = false;
      notifyListeners();
    }
  }

  Future<void> markAsRead(String id) async {
    try {
      await _repository.markAsRead(id);
      final index = _notifications.indexWhere((n) => n.id == id);
      if (index != -1) {
        if (!_notifications[index].isRead && _unreadCount > 0) _unreadCount--;
        _notifications[index] = _notifications[index].copyWith(isRead: true);
        notifyListeners();
      }
    } catch (e) {
      debugPrint('Error marking as read: $e');
    }
  }

  Future<void> markAllRead() async {
    final userId = _currentUserId();
    if (userId == null) return;

    try {
      await _repository.markAllAsRead(userId);
      _notifications = _notifications.map((n) => n.copyWith(isRead: true)).toList();
      _unreadCount = 0;
      notifyListeners();
    } catch (e) {
      debugPrint('Error marking all as read: $e');
    }
  }
}
