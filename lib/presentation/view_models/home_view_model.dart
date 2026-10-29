import 'dart:async';

import 'package:flutter/material.dart';

import '../../core/utils/book_category.dart';
import '../../domain/entities/book_entity.dart';
import '../../domain/entities/quote_entity.dart';
import '../../domain/repositories/book_repository.dart';
import '../../domain/repositories/feed_repository.dart';
import 'feed_view_model.dart' show FeedActionResult;

// quotes_screen.dart memakai FeedActionResult lewat import home_view_model.dart.
export 'feed_view_model.dart' show FeedActionResult;

class HomeViewModel extends ChangeNotifier {
  final BookRepository _bookRepository;
  final FeedRepository _feedRepository;

  /// Dipanggil setelah kutipan dibagikan / di-repost, supaya halaman Activity
  /// tahu feed-nya perlu dimuat ulang.
  final VoidCallback? _onFeedChanged;

  HomeViewModel(
    this._bookRepository,
    this._feedRepository, {
    VoidCallback? onFeedChanged,
  }) : _onFeedChanged = onFeedChanged;

  List<BookEntity> _books = [];
  List<BookEntity> _recommendedBooks = []; // disimpan untuk dipulihkan saat pencarian dihapus
  List<BookEntity> _trendingBooks = [];
  String _selectedCategory = 'All';
  // Tiap bagian Home dimuat sendiri-sendiri (paralel) dan punya status sendiri,
  // jadi bagian yang cepat langsung tampil tanpa menunggu yang lambat.
  bool _loadingBooks = false;
  bool _loadingTrending = false;
  String? _trendingError;
  int _booksToken = 0; // mengabaikan hasil lama kalau ada muat-ulang yang lebih baru
  int _trendingToken = 0;
  static const Duration _booksTimeout = Duration(seconds: 25);
  static const Duration _sectionTimeout = Duration(seconds: 15);

  // Chip kategori memuat bukunya sendiri dari Google Books (bukan menyaring rekomendasi
  // yang kebetulan sudah dimuat), dan hasilnya disimpan per kategori.
  final Map<String, List<BookEntity>> _categoryBooks = {};
  final Map<String, int> _categoryNextPage = {}; // halaman berikutnya yang akan diminta
  final Map<String, bool> _categoryHasMore = {};
  bool _loadingCategory = false;
  bool _loadingMoreCategory = false;
  String? _categoryError;
  String? _categoryMoreError;
  int _categoryToken = 0;

  /// Batas halaman per kategori (40 buku per halaman) supaya kuota Google Books
  /// tidak habis oleh satu pengguna yang menggulir tanpa henti.
  static const int _maxCategoryPages = 25;

  String? _errorMessage;
  String? _booksNotice; // masalah layanan buku (Google Books), tampil sebagai banner
  Timer? _searchDebounce;

  // Pencarian punya status sendiri (_isSearching), terpisah dari status muat tiap
  // bagian Home, supaya kolom search tidak ikut berubah saat Home sedang memuat.
  String _searchQuery = '';
  bool _isSearching = false;
  int _searchToken = 0; // mengabaikan respons lama kalau user sudah mengetik hal lain

  String get searchQuery => _searchQuery;
  bool get isSearching => _isSearching;
  bool get isSearchActive => _searchQuery.trim().isNotEmpty;

  List<BookEntity> get books => _books;
  List<BookEntity> get trendingBooks => _trendingBooks;
  String get selectedCategory => _selectedCategory;
  bool get isLoadingBooks => _loadingBooks;
  bool get isLoadingTrending => _loadingTrending;
  bool get isLoading => _loadingBooks || _loadingTrending;
  String? get trendingError => _trendingError;
  bool get isLoadingCategory => _loadingCategory;
  String? get categoryError => _categoryError;
  String? get categoryMoreError => _categoryMoreError;

  /// Masih ada halaman berikutnya untuk kategori yang dipilih (dan aman diminta).
  bool get canLoadMoreCategory =>
      _selectedCategory != 'All' &&
      !isSearchActive &&
      !_loadingCategory &&
      !_loadingMoreCategory &&
      _categoryMoreError == null &&
      (_categoryHasMore[_selectedCategory] ?? false);

  /// Tampilkan baris spinner / Retry di bawah kotak buku kategori.
  bool get showCategoryFooter =>
      _selectedCategory != 'All' &&
      !isSearchActive &&
      filteredBooks.isNotEmpty &&
      ((_categoryHasMore[_selectedCategory] ?? false) || _categoryMoreError != null);

  /// true = kotak buku belum punya isi dan sedang dimuat (tampilkan skeleton).
  bool get showGridSkeleton {
    if (filteredBooks.isNotEmpty || isSearchActive) return false;
    return _selectedCategory == 'All' ? _loadingBooks : _loadingCategory;
  }
  String? get errorMessage => _errorMessage;
  String? get booksNotice => _booksNotice;

  /// Muat rekomendasi dan trending SECARA PARALEL. Masing-masing punya timeout dan
  /// pesan error sendiri; satu yang gagal tidak mengganggu yang lain.
  /// (Feed komunitas sekarang ada di halaman Activity, lihat FeedViewModel.)
  Future<void> loadHomeData() async {
    await Future.wait([_loadRecommended(), _loadTrending()]);
  }

  Future<void> _loadRecommended() async {
    final token = ++_booksToken;
    _loadingBooks = true;
    notifyListeners();
    try {
      final books =
          await _bookRepository.getRecommendedBooks().timeout(_booksTimeout);
      if (token != _booksToken) return;
      _recommendedBooks = books;
      _booksNotice = null;
      // jangan timpa hasil pencarian yang sedang tampil
      if (!isSearchActive) _books = _recommendedBooks;
    } on BookServiceException catch (e) {
      if (token != _booksToken) return;
      debugPrint('Recommended books failed: ${e.message}');
      _recommendedBooks = e.partial;
      _booksNotice = e.message;
      if (!isSearchActive) _books = _recommendedBooks;
    } catch (e) {
      if (token != _booksToken) return;
      debugPrint('Recommended books failed: $e');
      _booksNotice = e is TimeoutException
          ? 'Loading recommendations took too long. Check your connection and try again.'
          : 'Could not load recommendations. Please try again.';
    } finally {
      if (token == _booksToken) {
        _loadingBooks = false;
        notifyListeners();
      }
    }
  }

  Future<void> _loadTrending() async {
    final token = ++_trendingToken;
    _loadingTrending = true;
    _trendingError = null;
    notifyListeners();
    try {
      final books =
          await _bookRepository.getTrendingBooks().timeout(_sectionTimeout);
      if (token != _trendingToken) return;
      _trendingBooks = books;
    } catch (e) {
      if (token != _trendingToken) return;
      debugPrint('Trending books failed: $e');
      _trendingError = 'Could not load trending books.';
    } finally {
      if (token == _trendingToken) {
        _loadingTrending = false;
        notifyListeners();
      }
    }
  }

  /// Tombol "Retry" di bagian Trending.
  Future<void> retryTrending() => _loadTrending();

  /// Dipanggil setiap huruf diketik (di-debounce 500 ms).
  Future<void> searchBooks(String query) async {
    _searchDebounce?.cancel();
    _searchQuery = query;

    if (query.trim().isEmpty) {
      // pencarian dihapus -> kembali ke rekomendasi tanpa request jaringan
      _searchToken++;
      _isSearching = false;
      _errorMessage = null;
      _selectedCategory = 'All';
      _books = _recommendedBooks;
      notifyListeners();
      return;
    }

    notifyListeners(); // sembunyikan Trending/Feed segera
    _searchDebounce = Timer(
      const Duration(milliseconds: 500),
      () => _runSearch(query.trim()),
    );
  }

  /// Tombol Enter / ikon search di keyboard: cari sekarang tanpa menunggu debounce.
  Future<void> submitSearch(String query) async {
    _searchDebounce?.cancel();
    _searchQuery = query;
    if (query.trim().isEmpty) return searchBooks('');
    await _runSearch(query.trim());
  }

  void clearSearch() => searchBooks('');

  Future<void> _runSearch(String query) async {
    final token = ++_searchToken;
    _isSearching = true;
    _errorMessage = null;
    _selectedCategory = 'All'; // filter kategori lama bisa menyembunyikan semua hasil
    notifyListeners();

    try {
      final results = await _bookRepository.searchBooks(query);
      if (token != _searchToken) return;
      _books = results;
    } catch (e) {
      if (token != _searchToken) return;
      _books = [];
            _errorMessage = e is BookServiceException
          ? e.message
          : 'Search failed: ${e.toString().replaceFirst('Exception: ', '')}';
      debugPrint('Error searching books: $e');
    } finally {
      if (token == _searchToken) {
        _isSearching = false;
        notifyListeners();
      }
    }
  }

  /// Chip kategori. Tanpa pencarian: buku kategori itu diambil dari Google Books.
  /// Saat pencarian aktif: hasil pencarian yang sudah ada disaring di tempat.
  void filterByCategory(String category) {
    _selectedCategory = category;
    _categoryError = null;
    _categoryMoreError = null;
    _categoryToken++; // membatalkan pemuatan kategori sebelumnya yang masih berjalan
    _loadingCategory = false;
    _loadingMoreCategory = false;

    final needsLoad =
        category != 'All' && !isSearchActive && !_categoryBooks.containsKey(category);
    notifyListeners();
    if (needsLoad) unawaited(_loadCategory(category));
  }

  Future<void> _loadCategory(String category) async {
    final token = ++_categoryToken;
    _loadingCategory = true;
    _categoryError = null;
    notifyListeners();
    try {
      final books =
          await _bookRepository.getBooksByCategory(category).timeout(_booksTimeout);
      if (token != _categoryToken) return;
      // kosong tidak disimpan, supaya mengetuk chip lagi mencoba ulang
      if (books.isNotEmpty) {
        _categoryBooks[category] = List<BookEntity>.of(books);
        _categoryNextPage[category] = 1;
        _categoryHasMore[category] = _maxCategoryPages > 1;
      }
    } on BookServiceException catch (e) {
      if (token != _categoryToken) return;
      debugPrint('Category "$category" failed: ${e.message}');
      _categoryError = e.message;
    } catch (e) {
      if (token != _categoryToken) return;
      debugPrint('Category "$category" failed: $e');
      _categoryError = e is TimeoutException
          ? 'Loading books took too long. Check your connection and try again.'
          : 'Could not load books for this category. Please try again.';
    } finally {
      if (token == _categoryToken) {
        _loadingCategory = false;
        notifyListeners();
      }
    }
  }

  /// Tombol "Retry" di kotak buku saat kategori gagal dimuat.
  Future<void> retryCategory() => _loadCategory(_selectedCategory);

  /// Halaman berikutnya untuk kategori yang dipilih (dipanggil saat daftar digulir
  /// mendekati ujung, dan oleh tombol Retry di footer). Berhenti kalau satu halaman
  /// tidak menambah buku baru, atau batas halaman tercapai.
  Future<void> loadMoreCategory() async {
    final category = _selectedCategory;
    final list = _categoryBooks[category];
    if (category == 'All' || isSearchActive || list == null || list.isEmpty) return;
    if (_loadingCategory || _loadingMoreCategory) return;
    if (!(_categoryHasMore[category] ?? false)) return;

    final page = _categoryNextPage[category] ?? 1;
    final token = _categoryToken;
    _loadingMoreCategory = true;
    _categoryMoreError = null;
    notifyListeners();

    try {
      final more = await _bookRepository
          .getBooksByCategory(category, page: page)
          .timeout(_booksTimeout);
      if (token != _categoryToken) return;
      final known = list.map((b) => b.id).toSet();
      final fresh = more.where((b) => known.add(b.id)).toList();
      list.addAll(fresh);
      _categoryNextPage[category] = page + 1;
      _categoryHasMore[category] = fresh.isNotEmpty && page + 1 < _maxCategoryPages;
    } on BookServiceException catch (e) {
      if (token != _categoryToken) return;
      debugPrint('Category "$category" page $page failed: ${e.message}');
      _categoryMoreError = e.message;
    } catch (e) {
      if (token != _categoryToken) return;
      debugPrint('Category "$category" page $page failed: $e');
      _categoryMoreError = e is TimeoutException
          ? 'Loading more books took too long.'
          : 'Could not load more books.';
    } finally {
      if (token == _categoryToken) {
        _loadingMoreCategory = false;
        notifyListeners();
      }
    }
  }

  List<BookEntity> get filteredBooks {
    if (_selectedCategory == 'All') return _books;
    if (isSearchActive) {
      return _books
          .where((b) => bookMatchesCategory(
                _selectedCategory,
                category: b.category,
                description: b.description,
              ))
          .toList();
    }
    return _categoryBooks[_selectedCategory] ?? const [];
  }

  Future<void> loadBooks() async {
    await loadHomeData();
  }

  @override
  void dispose() {
    _searchDebounce?.cancel();
    super.dispose();
  }

  // ------------------------------------------------------ share & repost kutipan

  String _shorten(String text) => text.length > 140 ? '${text.substring(0, 140)}…' : text;

  /// Tarik-untuk-refresh di Home: bagian-bagian Home dimuat ulang serentak, dan
  /// kategori yang sedang dipilih ikut diambil ulang.
  Future<void> refreshHome() async {
    _categoryBooks.clear();
    _categoryNextPage.clear();
    _categoryHasMore.clear();
    final category = _selectedCategory;
    await Future.wait([
      loadHomeData(),
      if (category != 'All' && !isSearchActive) _loadCategory(category),
    ]);
  }

  Future<FeedActionResult> _feedAction(Future<bool> Function() action) async {
    try {
      final created = await action();
      if (created) _onFeedChanged?.call();
      return created ? FeedActionResult.done : FeedActionResult.alreadyDone;
    } catch (e) {
      debugPrint('Feed action failed: $e');
      return FeedActionResult.failed;
    }
  }

  /// Bagikan kutipan MILIK SENDIRI ke feed (FR-19).
  Future<FeedActionResult> shareQuote(QuoteEntity quote) {
    return _feedAction(
      () => _feedRepository.shareQuote(
        quoteId: quote.id,
        bookUuid: quote.bookId,
        preview: _shorten(quote.text),
      ),
    );
  }

  /// Repost kutipan orang lain (dari hasil pencarian kutipan) (FR-21).
  Future<FeedActionResult> repostQuote(QuoteEntity quote) {
    return _feedAction(
      () => _feedRepository.repost(
        type: 'quote',
        originalId: quote.id,
        bookUuid: quote.bookId,
        preview: _shorten(quote.text),
      ),
    );
  }
}
