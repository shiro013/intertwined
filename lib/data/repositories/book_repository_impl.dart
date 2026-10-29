import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'dart:async';
import 'dart:convert';
import 'package:supabase_flutter/supabase_flutter.dart';
import '../../domain/entities/book_entity.dart';
import '../../domain/entities/book_review_entity.dart';
import '../../domain/entities/library_item_entity.dart';
import '../../domain/repositories/book_repository.dart';
import '../../domain/entities/user_book_interaction_entity.dart';
import 'likes_helper.dart';
import '../models/book_model.dart';
import '../../core/constants/supabase_config.dart';

class BookRepositoryImpl implements BookRepository {
  final SupabaseClient _supabase = Supabase.instance.client;
  static const String _googleBooksUrl = 'https://www.googleapis.com/books/v1/volumes';
  // Tanpa batas waktu, jaringan yang mati membuat spinner berputar selamanya.
  static const Duration _httpTimeout = Duration(seconds: 15);
  bool _topRatedRpcUnavailable = false;

  @override
  Future<List<BookEntity>> getTrendingBooks() async {
    try {
      final response = await _supabase
          .from('books')
          .select()
          .order('created_at', ascending: false)
          .limit(10);

      return (response as List)
          .map((row) => BookModel.fromSupabase(row as Map<String, dynamic>))
          .where((b) => b.id.isNotEmpty)
          .toList();
    } catch (e) {
      debugPrint('Trending books error: $e');
      rethrow; // HomeViewModel menampilkan pesan + tombol Retry
    }
  }

  // Genre di aplikasi -> nama kategori Google Books (dipakai di `subject:`).
  // Genre yang tidak ada di sini dipakai apa adanya.
  static const Map<String, String> _genreSubjects = {
    'Comics & Manga': 'Comics & Graphic Novels',
    'Young Adult': 'Young Adult Fiction',
    'Technology': 'Technology & Engineering',
    'Business': 'Business & Economics',
  };

  // Batasi jumlah request ke Google Books per pemuatan Home (kuota gratis terbatas).
  static const int _maxRecommendationSources = 4;
  static const int _perSourceResults = 10;
  static const int _recommendationLimit = 20;

  List<String> _stringList(dynamic value) => (value as List? ?? [])
      .map((e) => e.toString().trim())
      .where((e) => e.isNotEmpty)
      .toList();

  /// Rekomendasi (FR-09):
  ///  - ada genre/penulis favorit -> campuran buku dari SEMUA sumber (bergantian
  ///    genre, penulis, genre, ...; maksimal 4 sumber), tanpa duplikat;
  ///  - belum ada preferensi      -> buku dengan rating tertinggi di komunitas
  ///    Intertwined, dilengkapi buku terlaris dari Google Books.
  @override
  Future<List<BookEntity>> getRecommendedBooks() async {
    try {
      final user = _supabase.auth.currentUser;
      if (user == null) return [];

      final profile = await _supabase
          .from('profiles')
          .select('favorite_genres, favorite_authors')
          .eq('id', user.id)
          .maybeSingle();

      final queries = _recommendationQueries(
        _stringList(profile?['favorite_genres']),
        _stringList(profile?['favorite_authors']),
      );
            if (queries.isEmpty) return await _defaultRecommendations();
      // Satu sumber gagal tidak boleh menggagalkan yang lain.
      final failures = <Object>[];
      final results = await _fetchSources(queries, failures);
      final merged = _interleave(results, limit: _recommendationLimit);
      if (merged.isEmpty) {
        // SEMUA sumber gagal: tampilkan buku komunitas + pesan masalahnya,
        // jangan diam-diam menampilkan halaman yang hampir kosong.
        if (failures.length == queries.length) {
          final community = await _topRatedFromCommunity(limit: _recommendationLimit);
          throw BookServiceException(_messageOf(failures.first), partial: community);
        }
        return await _defaultRecommendations();
      }
      unawaited(_syncBooksToSupabase(merged));
      return merged;
    } on BookServiceException {
      rethrow;
    } catch (e) {
      debugPrint('Recommended books error: $e');
      rethrow; // HomeViewModel menampilkan banner + tombol Retry
    }
  }

    /// Ambil semua sumber rekomendasi. Dengan API key: serentak. Tanpa key kuota
  /// anonim Google sangat kecil, jadi satu per satu supaya tidak langsung kena 429.
  Future<List<List<BookModel>>> _fetchSources(
    List<String> queries,
    List<Object> failures, {
    int perSource = _perSourceResults,
    int startIndex = 0,
  }) async {
    Future<List<BookModel>> one(String q) async {
      try {
        return await _fetchVolumes(q, maxResults: perSource, startIndex: startIndex);
      } catch (e) {
        debugPrint('Recommendation source "$q" failed: $e');
        failures.add(e);
        return <BookModel>[];
      }
    }

    if (SupabaseConfig.googleBooksApiKey.isEmpty) {
      final out = <List<BookModel>>[];
      for (final q in queries) {
        out.add(await one(q));
      }
      return out;
    }
    return Future.wait(queries.map(one));
  }

  String _messageOf(Object e) => e is BookServiceException ? e.message : e.toString();

  // Chip kategori di Home -> pencarian Google Books. Beberapa chip memakai beberapa
  // sumber yang digabung bergantian (mis. Non-Fiction bukan kategori Google Books).
  // Pencarian "subject:" dicoba dulu; kalau hasilnya KOSONG, dipakai pencarian kata
  // kunci biasa (lihat _categoryFallbackQueries) supaya chip tidak pernah kosong
  // hanya karena Google tidak mengenali nama subjeknya.
  static const Map<String, List<String>> _categoryQueries = {
    'Fiction': ['subject:fiction'],
    'Non-Fiction': [
      'subject:history',
      'subject:science',
      'subject:business',
      'subject:"self-help"',
    ],
    'Fantasy': ['subject:fantasy'],
    'Mystery': ['subject:mystery'],
    'Biography': ['subject:biography'],
    'Textbook': ['subject:education', 'intitle:textbook'],
    'Philosophy': ['subject:philosophy'],
  };
  static const Map<String, List<String>> _categoryFallbackQueries = {
    'Fiction': ['fiction novel'],
    'Non-Fiction': ['nonfiction bestseller', 'popular science', 'history', 'self improvement'],
    'Fantasy': ['fantasy novel'],
    'Mystery': ['mystery novel'],
    'Biography': ['biography memoir'],
    'Textbook': ['textbook'],
    'Philosophy': ['philosophy'],
  };
  static const int _categoryLimit = 40; // 40 = maksimum Google Books per request

  /// Kategori yang pencarian "subject:"-nya kosong; selanjutnya langsung memakai kata kunci.
  final Set<String> _categoryUsesFallback = {};

  /// Daftar buku untuk satu chip kategori, halaman ke-[page] (0 = pertama). Satu sumber:
  /// sampai 40 buku per halaman; beberapa sumber: dibagi rata lalu digabung bergantian.
  @override
  Future<List<BookEntity>> getBooksByCategory(String category, {int page = 0}) async {
    final primary = _categoryQueries[category] ?? [_genreQuery(category)];
    final fallback = _categoryFallbackQueries[category] ?? [_genreQuery(category)];

    if (!_categoryUsesFallback.contains(category)) {
      final books = await _fetchCategoryPage(primary, page);
      // halaman berikutnya yang kosong = daftar sudah habis, bukan alasan untuk berganti cara
      if (books.isNotEmpty || page > 0) return books;
      debugPrint(
        '--- [BOOK REPO] "$category": subject search returned nothing, '
        'switching to keyword search ---',
      );
      _categoryUsesFallback.add(category);
    }
    return _fetchCategoryPage(fallback, page);
  }

  Future<List<BookEntity>> _fetchCategoryPage(List<String> queries, int page) async {
    final perSource = queries.length == 1 ? _categoryLimit : (_categoryLimit ~/ queries.length);

    final failures = <Object>[];
    final results = await _fetchSources(
      queries,
      failures,
      perSource: perSource,
      startIndex: page * perSource, // halaman ke-n = lompati n x perSource hasil
    );
    final merged = _interleave(results, limit: _categoryLimit);

    if (merged.isEmpty && failures.isNotEmpty) {
      // semua sumber gagal: beri tahu alasannya, jangan tampilkan "tidak ada buku"
      throw BookServiceException(_messageOf(failures.first));
    }
    unawaited(_syncBooksToSupabase(merged));
    return merged;
  }

  /// Genre dan penulis bergantian: genre1, penulis1, genre2, penulis2, ...
  List<String> _recommendationQueries(List<String> genres, List<String> authors) {
    final genreQueries = genres.map(_genreQuery).toList();
    final authorQueries = authors.map((a) => 'inauthor:"$a"').toList();

    final queries = <String>[];
    for (var i = 0;
        queries.length < _maxRecommendationSources &&
            (i < genreQueries.length || i < authorQueries.length);
        i++) {
      if (i < genreQueries.length && queries.length < _maxRecommendationSources) {
        queries.add(genreQueries[i]);
      }
      if (i < authorQueries.length && queries.length < _maxRecommendationSources) {
        queries.add(authorQueries[i]);
      }
    }
    return queries;
  }

  String _genreQuery(String genre) {
    // "Non-Fiction" bukan kategori Google Books, jadi dicari sebagai kata kunci.
    if (genre == 'Non-Fiction') return 'nonfiction bestseller';
    return 'subject:"${_genreSubjects[genre] ?? genre}"';
  }

  /// Ambil satu per satu secara bergiliran dari tiap daftar, lewati duplikat.
  List<BookEntity> _interleave(List<List<BookEntity>> lists, {int limit = 20}) {
    final seen = <String>{};
    final out = <BookEntity>[];
    final longest = lists.fold<int>(0, (m, l) => l.length > m ? l.length : m);

    for (var i = 0; i < longest && out.length < limit; i++) {
      for (final list in lists) {
        if (i >= list.length || out.length >= limit) continue;
        if (seen.add(list[i].id)) out.add(list[i]);
      }
    }
    return out;
  }

  /// Dipakai saat pengguna belum punya preferensi: rating tertinggi di komunitas
  /// + buku terlaris (Google Books).
  Future<List<BookEntity>> _defaultRecommendations() async {
        final topRated = await _topRatedFromCommunity(limit: 10);
    List<BookEntity> popular = [];
    Object? failure;
    try {
      popular = await searchBooks('best sellers');
    } catch (e) {
      debugPrint('Default recommendations (best sellers) failed: $e');
      failure = e;
    }
    final merged = _interleave([topRated, popular], limit: _recommendationLimit);
    if (failure != null && popular.isEmpty) {
      throw BookServiceException(_messageOf(failure), partial: merged);
    }
    return merged;
  }

  /// Buku dengan rata-rata rating tertinggi. Memakai fungsi SQL `top_rated_books`
  /// (sql/14) kalau ada: satu query kecil di database. Kalau fungsinya belum dibuat
  /// atau gagal, jatuh ke cara lama (tarik 300 review lalu hitung di aplikasi).
  Future<List<BookEntity>> _topRatedFromCommunity({int limit = 10}) async {
    if (!_topRatedRpcUnavailable) {
      try {
        final rows = await _supabase
            .rpc('top_rated_books', params: {'p_limit': limit}) as List;
        return rows
            .whereType<Map>()
            .where((r) => r['book'] is Map)
            .map((r) => BookModel.fromSupabase(
                  Map<String, dynamic>.from(r['book'] as Map),
                  rating: double.tryParse('${r['avg_rating']}') ?? 0,
                ))
            .where((b) => b.id.isNotEmpty)
            .toList();
      } catch (e) {
        debugPrint('top_rated_books RPC unavailable, using fallback: $e');
        _topRatedRpcUnavailable = true; // jangan coba lagi di sesi ini
      }
    }
    return _topRatedFromReviews(limit: limit);
  }

  Future<List<BookEntity>> _topRatedFromReviews({int limit = 10}) async {
    try {
      final rows = await _supabase
          .from('reviews')
          .select('rating, books(*)')
          .order('created_at', ascending: false)
          .limit(300);

      final sums = <String, double>{};
      final counts = <String, int>{};
      final bookRows = <String, Map<String, dynamic>>{};

      for (final row in rows) {
        final book = row['books'];
        if (book is! Map<String, dynamic>) continue;
        final id = book['external_id']?.toString() ?? '';
        if (id.isEmpty) continue;
        sums[id] = (sums[id] ?? 0) + ((row['rating'] as num?)?.toDouble() ?? 0);
        counts[id] = (counts[id] ?? 0) + 1;
        bookRows[id] = book;
      }

      final ids = sums.keys.toList()
        ..sort((a, b) {
          final byAverage = (sums[b]! / counts[b]!).compareTo(sums[a]! / counts[a]!);
          return byAverage != 0 ? byAverage : counts[b]!.compareTo(counts[a]!);
        });

      return ids
          .take(limit)
          .map((id) => BookModel.fromSupabase(bookRows[id]!, rating: sums[id]! / counts[id]!))
          .toList();
    } catch (e) {
      debugPrint('Top rated from community failed: $e');
      return [];
    }
  }

  /// Pencarian (FR-04): judul, penulis, atau ISBN.
  /// ISBN (10 atau 13 digit, boleh memakai spasi/strip) dicari tepat dengan `isbn:`.
  @override
  Future<List<BookEntity>> searchBooks(String query) async {
    debugPrint('--- [BOOK REPO] Starting search for: $query ---');
    try {
      final books = await _fetchVolumes(_buildSearchQuery(query), maxResults: 20);
      debugPrint('--- [BOOK REPO] ${books.length} books after filtering ---');

      // Tidak di-await: hasil pencarian tampil dulu, simpan ke DB di belakang layar
      // (detail buku tetap memakai `await` di fetchBook karena butuh baris ini).
      unawaited(_syncBooksToSupabase(books));
      return books;
    } catch (e, stacktrace) {
      debugPrint('--- [BOOK REPO] CRITICAL ERROR: $e ---');
      debugPrint('--- [BOOK REPO] STACKTRACE: $stacktrace ---');
      // Lempar ulang supaya ViewModel/UI tahu pencarian GAGAL, bukan "0 hasil"
      rethrow;
    }
  }

  static final RegExp _isbnPattern = RegExp(r'^(\d{9}[\dXx]|\d{13})$');

  String _buildSearchQuery(String raw) {
    final query = raw.trim();
    final compact = query.replaceAll(RegExp(r'[\s-]'), '');
    if (_isbnPattern.hasMatch(compact)) return 'isbn:${compact.toUpperCase()}';
    return query;
  }

  /// Satu request ke Google Books. `printType=books` membuang majalah/koran.
    // Cache singkat: memuat ulang Home, pull-to-refresh, dan mengetik ulang kata yang
  // sama tidak perlu menghabiskan kuota Google Books lagi.
  static final Map<String, _CachedVolumes> _volumeCache = {};
  static const Duration _cacheTtl = Duration(minutes: 10);
  static bool _warnedAboutMissingKey = false;

  Future<List<BookModel>> _fetchVolumes(
    String query, {
    required int maxResults,
    int startIndex = 0,
  }) async {
    final cacheKey = '$maxResults|$startIndex|$query';
    final cached = _volumeCache[cacheKey];
    if (cached != null && DateTime.now().difference(cached.at) < _cacheTtl) {
      return cached.books;
    }

    if (SupabaseConfig.googleBooksApiKey.isEmpty && !_warnedAboutMissingKey) {
      _warnedAboutMissingKey = true;
      debugPrint(
        '--- [BOOK REPO] GOOGLE_BOOKS_API_KEY is not set: Google throttles anonymous '
        'requests. Run with --dart-define-from-file=env.json ---',
      );
    }

    final uri = Uri.parse(
      '$_googleBooksUrl?q=${Uri.encodeComponent(query)}'
      '&printType=books&orderBy=relevance&maxResults=$maxResults'
      '&startIndex=$startIndex'
      '${SupabaseConfig.googleBooksKeyParam}',
    );

    http.Response response;
    try {
      response = await http.get(uri).timeout(_httpTimeout);
      if (response.statusCode == 429 || response.statusCode == 503) {
        // Sekali lagi setelah jeda singkat: sering hanya lonjakan sesaat.
        await Future<void>.delayed(const Duration(milliseconds: 800));
        response = await http.get(uri).timeout(_httpTimeout);
      }
    } catch (e) {
      debugPrint('--- [BOOK REPO] Network error: $e ---');
      throw const BookServiceException(
        "Can't reach Google Books. Check your internet connection and pull to refresh.",
      );
    }

    if (response.statusCode != 200) {
      debugPrint('--- [BOOK REPO] API Error ${response.statusCode}: ${response.body} ---');
      throw BookServiceException(_googleBooksProblem(response.statusCode, response.body));
    }

    final data = jsonDecode(response.body);
    final items = (data['items'] as List?) ?? [];
    final books = items
        .whereType<Map<String, dynamic>>()
        .where((item) => !_looksAcademic(item))
        .map(_parseGoogleVolume)
        .toList();
    debugPrint(
      '--- [BOOK REPO] q="$query" start=$startIndex -> '
      '${items.length} items, ${books.length} kept, totalItems=${data['totalItems']} ---',
    );
    if (books.isNotEmpty) _volumeCache[cacheKey] = _CachedVolumes(DateTime.now(), books);
    return books;
  }

  /// Alasan error dari body Google ("keyInvalid", "rateLimitExceeded", ...), kalau ada.
  String _googleReason(String body) {
    try {
      final data = jsonDecode(body);
      final error = data is Map<String, dynamic> ? data['error'] : null;
      if (error is Map<String, dynamic>) {
        final errors = error['errors'];
        if (errors is List && errors.isNotEmpty && errors.first is Map) {
          return ((errors.first as Map)['reason'] ?? '').toString().toLowerCase();
        }
        return (error['status'] ?? '').toString().toLowerCase();
      }
    } catch (_) {
      // bukan JSON
    }
    return '';
  }

  String _googleBooksProblem(int status, String body) {
    final reason = _googleReason(body);
    final hasKey = SupabaseConfig.googleBooksApiKey.isNotEmpty;

    if (status == 429 ||
        reason.contains('ratelimit') ||
        reason.contains('quota') ||
        reason.contains('dailylimit')) {
      return hasKey
          ? 'Google Books is limiting requests for this API key right now. '
              'Wait a minute, then pull to refresh.'
          : 'Google Books is limiting anonymous requests. Run the app with your API key: '
              'flutter run --dart-define-from-file=env.json';
    }
    if (reason.contains('keyinvalid') || body.contains('API key not valid')) {
      return 'The Google Books API key is not valid. Check GOOGLE_BOOKS_API_KEY.';
    }
    if (status == 403) {
      return 'Google Books rejected the request (403). Make sure the Books API is enabled '
          'for your key and that its restrictions allow this app.';
    }
    return 'Google Books is not responding (HTTP $status). Try again in a moment.';
  }

  /// Membuang jurnal/prosiding akademik. Sengaja memeriksa JUDUL, PENERBIT dan
  /// KATEGORI saja (bukan deskripsi), supaya buku biasa yang menyebut kata
  /// "journal" (mis. "The Bullet Journal Method") tidak ikut terbuang.
  bool _looksAcademic(Map<String, dynamic> item) {
    final info = (item['volumeInfo'] ?? {}) as Map<String, dynamic>;
    final title = (info['title'] ?? '').toString().toLowerCase();
    final publisher = (info['publisher'] ?? '').toString().toLowerCase();
    final categories = (info['categories'] as List? ?? []).join(' ').toLowerCase();

    return title.startsWith('journal of') ||
        title.startsWith('proceedings') ||
        title.contains('proceedings of') ||
        title.contains('lecture notes in') ||
        publisher.contains('academic press') ||
        categories.contains('periodicals') ||
        categories.contains('conference');
  }

  Future<void> _syncBooksToSupabase(List<BookEntity> books) async {
    if (books.isEmpty) return;
    try {
      // Satu request untuk semua buku (sebelumnya 20 request berurutan)
      await _supabase.from('books').upsert(
        books
            .map((book) => {
                  'external_id': book.id, // Google volume id (bukan ISBN)
                  'title': book.title,
                  'author': book.author,
                  'cover_url': book.coverUrl,
                  'genre': book.category,
                  'synopsis': book.description,
                })
            .toList(),
        onConflict: 'external_id',
      );
    } catch (e) {
      debugPrint('Sync books error: $e');
    }
  }


  /// Ubah satu item Google Books (volume) menjadi BookModel.
  BookModel _parseGoogleVolume(Map<String, dynamic> item) {
    final volumeInfo = (item['volumeInfo'] ?? {}) as Map<String, dynamic>;
    final categories = volumeInfo['categories'] as List? ?? [];

    String isbn = '';
    final identifiers = volumeInfo['industryIdentifiers'] as List?;
    if (identifiers != null && identifiers.isNotEmpty) {
      final firstId = identifiers[0] as Map<String, dynamic>?;
      isbn = firstId?['identifier'] ?? '';
    }

    // Google memakai `imageLinks`, bukan `image`; dan sering http:// (diblok browser)
    final images = volumeInfo['imageLinks'] as Map<String, dynamic>?;
    final cover = BookModel.normalizeCoverUrl(
      (images?['thumbnail'] ?? images?['smallThumbnail'] ?? '').toString(),
    );

    final avg = (volumeInfo['averageRating'] as num? ?? 0).toDouble();

    return BookModel(
      id: item['id'].toString(),
      title: volumeInfo['title'] ?? 'Unknown Title',
      author: (volumeInfo['authors'] as List? ?? ['Unknown Author']).join(', '),
      coverUrl: cover,
      category: categories.isNotEmpty ? categories.first : 'Unknown',
      rating: avg,
      description: volumeInfo['description'] ?? 'No description available.',
      isbn: isbn,
      averageRating: avg,
      totalReviews: volumeInfo['ratingsCount'] as int? ?? 0,
    );
  }

  @override
  Future<BookEntity?> fetchBook(String id) async {
    try {
      // 1. Cari di Supabase lewat external_id (= id yang dipakai seluruh UI)
      final response = await _supabase
          .from('books')
          .select()
          .eq('external_id', id)
          .maybeSingle();

      if (response != null) {
        return BookModel.fromSupabase(response);
      }

      // 2. Belum ada di DB -> ambil dari Google Books
      debugPrint('--- [BOOK REPO] Book not in DB, fetching from Google: $id ---');
      final googleResponse = await http
          .get(
            Uri.parse('$_googleBooksUrl/${Uri.encodeComponent(id)}${SupabaseConfig.googleBooksKeyParam.replaceFirst('&', '?')}'),
          )
          .timeout(_httpTimeout);

      if (googleResponse.statusCode == 200) {
        final book = _parseGoogleVolume(
          jsonDecode(googleResponse.body) as Map<String, dynamic>,
        );
        // WAJIB di-await: langkah berikutnya (rating/status) butuh baris ini sudah ada
        await _syncBooksToSupabase([book]);
        return book;
      }

      debugPrint('--- [BOOK REPO] Google fetch failed: ${googleResponse.statusCode} ---');
      return null;
    } catch (e) {
      debugPrint('Fetch book error: $e');
      return null;
    }
  }

  Future<String?> _resolveExternalIdToUuid(String externalId) async {
    try {
      final response = await _supabase
          .from('books')
          .select('id')
          .eq('external_id', externalId)
          .maybeSingle();

      if (response == null) return null;
      return response['id'] as String?;
    } catch (e) {
      debugPrint('ID resolution error: $e');
      return null;
    }
  }

  @override
  Future<String?> getBookUuid(String externalId) => _resolveExternalIdToUuid(externalId);

  @override
  Future<UserBookInteractionEntity?> getUserInteraction(String bookId) async {
    try {
      final user = _supabase.auth.currentUser;
      if (user == null) return null;

      final uuid = await _resolveExternalIdToUuid(bookId);
      if (uuid == null) return null;

      // `limit(1)` supaya tidak error kalau (karena data lama) ada baris ganda.
      final rows = await Future.wait<Map<String, dynamic>?>([
        _supabase
            .from('reading_status')
            .select()
            .eq('user_id', user.id)
            .eq('book_id', uuid)
            .order('updated_at', ascending: false)
            .limit(1)
            .maybeSingle(),
        _supabase
            .from('reviews')
            .select()
            .eq('user_id', user.id)
            .eq('book_id', uuid)
            .order('updated_at', ascending: false)
            .limit(1)
            .maybeSingle(),
        _supabase
            .from('bookmarks')
            .select('id')
            .eq('user_id', user.id)
            .eq('book_id', uuid)
            .limit(1)
            .maybeSingle(),
      ]);
      final statusRow = rows[0];
      final reviewRow = rows[1];
      final bookmarkRow = rows[2];

      return UserBookInteractionEntity(
        userId: user.id,
        bookId: uuid,
        rating: (reviewRow?['rating'] as num?)?.toInt() ?? 0,
        review: (reviewRow?['review_text'] as String?) ?? '',
        // null = buku belum ada di library user
        status: statusRow == null ? null : _mapStatus(statusRow['status'] as String?),
        isBookmarked: bookmarkRow != null,
        currentPage: (statusRow?['current_page'] as num?)?.toInt() ?? 0,
      );
    } catch (e) {
      debugPrint('Get interaction error: $e');
      return null;
    }
  }

  /// Simpan satu baris per (user, buku): UPDATE kalau sudah ada, INSERT kalau belum.
  /// Sengaja TIDAK memakai `upsert(onConflict: 'user_id,book_id')` karena itu butuh
  /// unique constraint di database; tanpa constraint itu Postgres menolak query-nya.
  Future<void> _saveRow(
    String table,
    String userId,
    String bookUuid,
    Map<String, dynamic> values,
  ) async {
    final existing = await _supabase
        .from(table)
        .select('id')
        .eq('user_id', userId)
        .eq('book_id', bookUuid)
        .limit(1)
        .maybeSingle();

    if (existing == null) {
      await _supabase.from(table).insert({
        'user_id': userId,
        'book_id': bookUuid,
        ...values,
      });
    } else {
      await _supabase.from(table).update(values).eq('id', existing['id']);
    }
  }

  @override
  Future<void> updateInteraction(
    String bookId, {
    int? rating,
    String? review,
    BookReadingStatus? status,
    bool? isBookmarked,
  }) async {
    final user = _supabase.auth.currentUser;
    if (user == null) throw Exception('You need to sign in first');

    final uuid = await _resolveExternalIdToUuid(bookId);
    if (uuid == null) {
      throw Exception('This book is not saved yet (external_id: $bookId)');
    }

    final now = DateTime.now().toUtc().toIso8601String();

    if (status != null) {
      await _saveRow('reading_status', user.id, uuid, {
        'status': _statusToDb(status),
        'updated_at': now,
        'last_read_at': now,
      });
    }

    if (rating != null || review != null) {
      // kolom rating NOT NULL -> gabungkan dengan review yang sudah ada
      final existing = await _supabase
          .from('reviews')
          .select()
          .eq('user_id', user.id)
          .eq('book_id', uuid)
          .order('updated_at', ascending: false)
          .limit(1)
          .maybeSingle();

      final finalRating = rating ?? (existing?['rating'] as num?)?.toInt();
      if (finalRating == null || finalRating < 1) {
        throw Exception('Please give a star rating before writing a review');
      }

      await _saveRow('reviews', user.id, uuid, {
        'rating': finalRating,
        'review_text': review ?? existing?['review_text'],
        'updated_at': now,
      });
    }

    if (isBookmarked != null) {
      if (isBookmarked) {
        final existing = await _supabase
            .from('bookmarks')
            .select('id')
            .eq('user_id', user.id)
            .eq('book_id', uuid)
            .limit(1)
            .maybeSingle();
        if (existing == null) {
          await _supabase.from('bookmarks').insert({
            'user_id': user.id,
            'book_id': uuid,
          });
        }
      } else {
        await _supabase
            .from('bookmarks')
            .delete()
            .eq('user_id', user.id)
            .eq('book_id', uuid);
      }
    }
  }

  @override
  Future<void> removeFromLibrary(String bookId) async {
    final user = _supabase.auth.currentUser;
    if (user == null) throw Exception('You need to sign in first');

    final uuid = await _resolveExternalIdToUuid(bookId);
    if (uuid == null) return;

    await _supabase
        .from('reading_status')
        .delete()
        .eq('user_id', user.id)
        .eq('book_id', uuid);
  }

  @override
  Future<List<LibraryItemEntity>> getLibrary() async {
    final user = _supabase.auth.currentUser;
    if (user == null) return [];

    final results = await Future.wait<List<Map<String, dynamic>>>([
      _supabase
          .from('reading_status')
          .select('status, updated_at, books(*)')
          .eq('user_id', user.id)
          .order('updated_at', ascending: false),
      _supabase
          .from('bookmarks')
          .select('created_at, books(*)')
          .eq('user_id', user.id)
          .order('created_at', ascending: false),
      _supabase.from('reviews').select('book_id, rating').eq('user_id', user.id),
    ]);

    // rating milik user, kunci = uuid buku
    final ratings = <String, double>{};
    for (final r in results[2]) {
      ratings[r['book_id'].toString()] = (r['rating'] as num?)?.toDouble() ?? 0.0;
    }

    // Kunci = external_id, jadi baris ganda (buku sama) otomatis tergabung.
    final drafts = <String, _LibraryDraft>{};

    _LibraryDraft? draftFor(dynamic bookRow) {
      if (bookRow is! Map<String, dynamic>) return null;
      final key = bookRow['external_id']?.toString() ?? '';
      if (key.isEmpty) return null;
      return drafts.putIfAbsent(key, () {
        final myRating = ratings[bookRow['id'].toString()] ?? 0.0;
        return _LibraryDraft(BookModel.fromSupabase(bookRow, rating: myRating));
      });
    }

    for (final row in results[0]) {
      final draft = draftFor(row['books']);
      if (draft == null) continue;
      // baris pertama = paling baru (sudah di-order desc)
      draft.status ??= _mapStatus(row['status'] as String?);
      draft.touch(DateTime.tryParse(row['updated_at']?.toString() ?? ''));
    }

    for (final row in results[1]) {
      final draft = draftFor(row['books']);
      if (draft == null) continue;
      draft.bookmarked = true;
      draft.touch(DateTime.tryParse(row['created_at']?.toString() ?? ''));
    }

    final list = drafts.values.toList()
      ..sort((a, b) => b.sortKey.compareTo(a.sortKey));

    return list
        .map((d) => LibraryItemEntity(
              book: d.book,
              status: d.status,
              isBookmarked: d.bookmarked,
            ))
        .toList();
  }

  @override
  Future<List<BookReviewEntity>> getBookReviews(String bookUuid) async {
    final rows = await _supabase
        .from('reviews')
        .select('*, profiles(username, avatar_url)')
        .eq('book_id', bookUuid)
        .order('created_at', ascending: false);

    final likes = await fetchLikeInfo(
      _supabase,
      'review',
      rows.map((r) => r['id'].toString()).toList(),
    );

    return rows.map((r) {
      final profile = r['profiles'] as Map<String, dynamic>?;
      final id = r['id'].toString();
      final like = likes[id];
      return BookReviewEntity(
        id: id,
        userId: r['user_id'].toString(),
        username: profile?['username']?.toString(),
        avatarUrl: profile?['avatar_url']?.toString(),
        rating: (r['rating'] as num?)?.toInt() ?? 0,
        text: (r['review_text'] as String?)?.trim() ?? '',
        createdAt: DateTime.tryParse(r['created_at']?.toString() ?? '') ?? DateTime.now(),
        likeCount: like?.count ?? 0,
        likedByMe: like?.likedByMe ?? false,
      );
    }).toList();
  }

  // Nilai harus sama persis dengan CHECK constraint di tabel reading_status
  String _statusToDb(BookReadingStatus s) {
    switch (s) {
      case BookReadingStatus.wantToRead:
        return 'Want to Read';
      case BookReadingStatus.reading:
        return 'Reading';
      case BookReadingStatus.finished:
        return 'Finished';
    }
  }

  BookReadingStatus _mapStatus(String? status) {
    switch (status) {
      case 'Reading':
        return BookReadingStatus.reading;
      case 'Finished':
        return BookReadingStatus.finished;
      case 'Want to Read':
      default:
        return BookReadingStatus.wantToRead;
    }
  }
}

class _LibraryDraft {
  _LibraryDraft(this.book);

  final BookEntity book;
  BookReadingStatus? status;
  bool bookmarked = false;
  DateTime sortKey = DateTime.fromMillisecondsSinceEpoch(0);

  void touch(DateTime? t) {
    if (t != null && t.isAfter(sortKey)) sortKey = t;
  }
}

class _CachedVolumes {
  final DateTime at;
  final List<BookModel> books;

  const _CachedVolumes(this.at, this.books);
}
