import 'package:flutter/material.dart';
import '../../core/network/auth_session.dart';

import '../../domain/entities/feed_activity_entity.dart';
import '../../domain/repositories/feed_repository.dart';

/// Hasil aksi share/repost ke feed.
enum FeedActionResult { done, alreadyDone, failed }

extension FeedActionResultMessage on FeedActionResult {
  /// Pesan untuk snackbar setelah menekan Repost.
  String get repostMessage => switch (this) {
        FeedActionResult.done => 'Reposted to your feed',
        FeedActionResult.alreadyDone => 'You already reposted this',
        FeedActionResult.failed => 'Could not repost. Please try again.',
      };
}

/// Halaman "Community Activity": feed berhalaman (scroll tanpa batas).
class FeedViewModel extends ChangeNotifier {
  /// Jumlah item per halaman.
  static const int pageSize = 15;
  static const Duration _timeout = Duration(seconds: 15);
  static const Duration _staleAfter = Duration(minutes: 1);

  final FeedRepository _repository;
  final String? Function() _currentUserId;

  /// [currentUserId] bisa diganti di tes; default memakai sesi login.
  FeedViewModel(
    this._repository, {
    String? Function()? currentUserId,
  }) : _currentUserId = currentUserId ??
            (() => AuthSession.instance.userId);

  List<FeedActivityEntity> _items = [];
  bool _isLoading = false;
  bool _isLoadingMore = false;
  bool _hasMore = true;
  bool _hasLoaded = false;
  bool _dirty = false;
  String? _error;
  String? _loadMoreError;
  DateTime? _lastLoaded;
  int _loadToken = 0; // mengabaikan hasil lama kalau ada muat-ulang yang lebih baru

  List<FeedActivityEntity> get items => _items;
  bool get isLoading => _isLoading;
  bool get isLoadingMore => _isLoadingMore;
  bool get hasMore => _hasMore;
  bool get hasLoaded => _hasLoaded;
  String? get error => _error;
  String? get loadMoreError => _loadMoreError;
  String? get currentUserId => _currentUserId();

  /// Tandai feed sudah usang (mis. setelah membagikan kutipan); dimuat ulang
  /// saat tab Activity dibuka berikutnya.
  void markDirty() => _dirty = true;

  /// Dipanggil setiap tab Activity dibuka: muat pertama kali, atau muat ulang
  /// diam-diam kalau datanya sudah usang.
  Future<void> ensureFresh() async {
    if (!_hasLoaded) return refresh();
    final last = _lastLoaded;
    final stale = last == null || DateTime.now().difference(last) > _staleAfter;
    if (_dirty || stale) return refresh();
  }

  /// Memuat halaman pertama (mengganti isi daftar). Spinner penuh hanya muncul
  /// kalau belum ada isi untuk ditampilkan.
  Future<void> refresh() async {
    final token = ++_loadToken;
    _isLoading = _items.isEmpty;
    _isLoadingMore = false;
    _error = null;
    _loadMoreError = null;
    notifyListeners();

    try {
      final page = await _repository.fetchFeed(limit: pageSize).timeout(_timeout);
      if (token != _loadToken) return;
      _items = page;
      _hasMore = page.length >= pageSize;
      _hasLoaded = true;
      _dirty = false;
      _lastLoaded = DateTime.now();
    } catch (e) {
      if (token != _loadToken) return;
      debugPrint('Feed load failed: $e');
      // Kalau sudah ada isi, biarkan tampil; pesan error hanya untuk daftar kosong.
      if (_items.isEmpty) _error = 'Could not load community activity.';
    } finally {
      if (token == _loadToken) {
        _isLoading = false;
        notifyListeners();
      }
    }
  }

  /// Memuat halaman berikutnya (dipanggil saat daftar di-scroll mendekati ujung).
  Future<void> loadMore() async {
    if (_isLoading || _isLoadingMore || !_hasMore || _items.isEmpty) return;
    final token = _loadToken;

    _isLoadingMore = true;
    _loadMoreError = null;
    notifyListeners();

    try {
      final page = await _repository
          .fetchFeed(limit: pageSize, before: _items.last.createdAt)
          .timeout(_timeout);
      if (token != _loadToken) return;
      final known = _items.map((a) => a.id).toSet();
      _items = [..._items, ...page.where((a) => !known.contains(a.id))];
      _hasMore = page.length >= pageSize;
    } catch (e) {
      if (token != _loadToken) return;
      debugPrint('Feed load more failed: $e');
      _loadMoreError = 'Could not load more activity.';
    } finally {
      if (token == _loadToken) {
        _isLoadingMore = false;
        notifyListeners();
      }
    }
  }

  /// Repost kutipan/review dari kartu feed (FR-21).
  Future<FeedActionResult> repostActivity(FeedActivityEntity activity) async {
    final originalId = activity.originalContentId;
    if (originalId == null || !activity.canBeReposted) return FeedActionResult.failed;
    try {
      final created = await _repository.repost(
        type: activity.activityType == 'share_quote' ? 'quote' : 'review',
        originalId: originalId,
        bookUuid: activity.bookId,
        preview: activity.contentPreview ?? '',
      );
      // Repost baru muncul setelah feed dimuat ulang (tarik layar, atau buka tab lagi).
      if (created) markDirty();
      return created ? FeedActionResult.done : FeedActionResult.alreadyDone;
    } catch (e) {
      debugPrint('Repost failed: $e');
      return FeedActionResult.failed;
    }
  }
}
