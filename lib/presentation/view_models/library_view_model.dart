import 'package:flutter/material.dart';
import '../../core/network/api_client.dart';
import '../../core/network/auth_session.dart';

import '../../domain/entities/book_entity.dart';
import '../../domain/entities/library_item_entity.dart';
import '../../domain/entities/user_book_interaction_entity.dart';
import '../../domain/repositories/book_repository.dart';

class LibraryViewModel extends ChangeNotifier {
  final BookRepository _repository;

  List<LibraryItemEntity> _items = [];
  bool _isLoading = false;
  bool _hasLoaded = false;
  String? _errorMessage;

  // Stats (dipakai ProfileScreen)
  int _totalBooksRated = 0;
  int _totalBooksRead = 0;
  int _totalQuotesSaved = 0;
  int _totalGroupsJoined = 0;

  LibraryViewModel(this._repository);

  List<LibraryItemEntity> get items => _items;
  bool get isLoading => _isLoading;
  bool get hasLoaded => _hasLoaded;
  String? get errorMessage => _errorMessage;

  int get totalBooksRated => _totalBooksRated;
  int get totalBooksRead => _totalBooksRead;
  int get totalQuotesSaved => _totalQuotesSaved;
  int get totalGroupsJoined => _totalGroupsJoined;

  /// Tab "All": semua buku (punya status baca dan/atau di-bookmark).
  List<LibraryItemEntity> get allItems => _items;
  List<LibraryItemEntity> get wantToReadItems => _byStatus(BookReadingStatus.wantToRead);
  List<LibraryItemEntity> get readingItems => _byStatus(BookReadingStatus.reading);
  List<LibraryItemEntity> get finishedItems => _byStatus(BookReadingStatus.finished);
  List<LibraryItemEntity> get bookmarkedItems =>
      _items.where((i) => i.isBookmarked).toList();

  // Kompatibilitas dengan kode lama
  List<BookEntity> get myBooks => _items.map((i) => i.book).toList();

  List<LibraryItemEntity> _byStatus(BookReadingStatus status) =>
      _items.where((i) => i.status == status).toList();

  /// [silent] = refresh di belakang layar (tanpa spinner layar penuh), dipakai
  /// setelah user mengubah status/bookmark di halaman buku dan saat pull-to-refresh.
  Future<void> loadLibrary({bool silent = false}) async {
    if (!silent) {
      _isLoading = true;
      _errorMessage = null;
      notifyListeners();
    }

    try {
      final userId = AuthSession.instance.userId;
      if (userId == null) {
        _items = [];
        _totalBooksRated = 0;
        _totalBooksRead = 0;
        _totalQuotesSaved = 0;
        _totalGroupsJoined = 0;
        return;
      }

      final results = await Future.wait<Object?>([
        _repository.getLibrary(),
        ApiClient.instance.get('/api/users/$userId/stats'),
      ]);

      _items = results[0] as List<LibraryItemEntity>;
      final stats = results[1] is Map ? results[1] as Map : const {};
      int count(String key) => (stats[key] as num?)?.toInt() ?? 0;
      _totalBooksRead =
          _items.where((i) => i.status == BookReadingStatus.finished).length;
      _totalQuotesSaved = count('quotes_saved');
      _totalGroupsJoined = count('clubs_joined');
      _totalBooksRated = count('books_rated');
      _errorMessage = null;
    } catch (e) {
      _errorMessage = 'Failed to load library: $e';
      debugPrint('Error loading library: $e');
    } finally {
      _isLoading = false;
      _hasLoaded = true;
      notifyListeners();
    }
  }
}
