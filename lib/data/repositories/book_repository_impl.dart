import 'package:flutter/foundation.dart';

import '../../core/network/api_client.dart';
import '../../domain/entities/book_entity.dart';
import '../../domain/entities/book_review_entity.dart';
import '../../domain/entities/library_item_entity.dart';
import '../../domain/entities/user_book_interaction_entity.dart';
import '../../domain/repositories/book_repository.dart';
import '../models/book_model.dart';
import 'api_helpers.dart';

/// Books, the library, ratings and reviews. Google Books is asked by the SERVER now
/// (so the API key never ships inside the app); the server also keeps a copy of every book.
class BookRepositoryImpl implements BookRepository {
  final ApiClient _api = ApiClient.instance;

  /// Google id -> uuid in our database. Filled while books are read (the server sends both).
  static final Map<String, String> _uuidCache = {};

  BookEntity _book(Map<String, dynamic> json, {double? rating}) {
    final id = json['id']?.toString();
    final uuid = json['uuid']?.toString();
    if (id != null && uuid != null) _uuidCache[id] = uuid;
    final model = BookModel.fromJson(json);
    if (rating == null) return model;
    return BookModel(
      id: model.id,
      title: model.title,
      author: model.author,
      coverUrl: model.coverUrl,
      category: model.category,
      rating: rating,
      description: model.description,
      isbn: model.isbn,
      averageRating: model.averageRating,
      totalReviews: model.totalReviews,
    );
  }

  List<BookEntity> _books(dynamic data) => mapList(data).map(_book).toList();

  /// Google Books problems arrive as "book_service_error" (with books that can still be shown).
  Future<T> _run<T>(Future<T> Function() action) async {
    try {
      return await action();
    } on ApiException catch (e) {
      if (e.code == 'book_service_error') {
        throw BookServiceException(e.message, partial: _books(e.data['partial']));
      }
      throw Exception(e.message);
    }
  }

  @override
  Future<List<BookEntity>> getTrendingBooks() =>
      _run(() async => _books(await _api.get('/api/books/trending')));

  @override
  Future<List<BookEntity>> getRecommendedBooks() =>
      _run(() async => _books(await _api.get('/api/books/recommended')));

  @override
  Future<List<BookEntity>> searchBooks(String query) =>
      _run(() async => _books(await _api.get('/api/books/search', query: {'q': query})));

  @override
  Future<List<BookEntity>> getBooksByCategory(String category, {int page = 0}) => _run(
        () async => _books(
          await _api.get(
            '/api/books/category/${Uri.encodeComponent(category)}',
            query: {'page': page},
          ),
        ),
      );

  @override
  Future<BookEntity?> fetchBook(String id) async {
    try {
      final data = await _api.get('/api/books/${Uri.encodeComponent(id)}');
      return data is Map<String, dynamic> ? _book(data) : null;
    } on ApiException catch (e) {
      if (e.status == 404) return null;
      if (e.code == 'book_service_error') throw BookServiceException(e.message);
      throw Exception(e.message);
    }
  }

  @override
  Future<String?> getBookUuid(String externalId) async {
    final cached = _uuidCache[externalId];
    if (cached != null) return cached;
    try {
      await fetchBook(externalId); // fills the cache when the server knows the book
    } catch (e) {
      debugPrint('getBookUuid failed: $e');
    }
    return _uuidCache[externalId];
  }

  BookReadingStatus? _statusFrom(String? text) {
    switch (text) {
      case 'Want to Read':
        return BookReadingStatus.wantToRead;
      case 'Reading':
        return BookReadingStatus.reading;
      case 'Finished':
        return BookReadingStatus.finished;
    }
    return null;
  }

  String _statusToText(BookReadingStatus status) {
    switch (status) {
      case BookReadingStatus.wantToRead:
        return 'Want to Read';
      case BookReadingStatus.reading:
        return 'Reading';
      case BookReadingStatus.finished:
        return 'Finished';
    }
  }

  @override
  Future<UserBookInteractionEntity?> getUserInteraction(String bookId) async {
    try {
      final data = asMap(await _api.get('/api/books/${Uri.encodeComponent(bookId)}/interaction'));
      if (data.isEmpty) return null;
      return UserBookInteractionEntity(
        userId: data['user_id'].toString(),
        bookId: data['book_id'].toString(),
        rating: (data['rating'] as num?)?.toInt() ?? 0,
        review: data['review']?.toString() ?? '',
        status: _statusFrom(data['status']?.toString()),
        isBookmarked: data['is_bookmarked'] == true,
        currentPage: (data['current_page'] as num?)?.toInt() ?? 0,
      );
    } on ApiException catch (e) {
      if (e.status == 404) return null; // the server does not know this book yet
      throw Exception(e.message);
    }
  }

  @override
  Future<void> updateInteraction(
    String bookId, {
    int? rating,
    String? review,
    BookReadingStatus? status,
    bool? isBookmarked,
  }) {
    final body = <String, dynamic>{
      'rating': ?rating,
      'review': ?review,
      'status': ?(status == null ? null : _statusToText(status)),
      'is_bookmarked': ?isBookmarked,
    };
    if (body.isEmpty) return Future.value();
    return callApi(() => _api.put('/api/books/${Uri.encodeComponent(bookId)}/interaction', body: body));
  }

  @override
  Future<void> removeFromLibrary(String bookId) =>
      callApi(() => _api.delete('/api/books/${Uri.encodeComponent(bookId)}/library'));

  @override
  Future<List<LibraryItemEntity>> getLibrary() => callApi(() async {
        final data = await _api.get('/api/library');
        return mapList(data).map((item) {
          final bookJson = asMap(item['book']);
          final myRating = (bookJson['rating'] as num?)?.toDouble() ?? 0.0;
          return LibraryItemEntity(
            book: _book(bookJson, rating: myRating),
            status: _statusFrom(item['status']?.toString()),
            isBookmarked: item['is_bookmarked'] == true,
          );
        }).toList();
      });

  @override
  Future<List<BookReviewEntity>> getBookReviews(String bookUuid) => callApi(() async {
        final data = await _api.get('/api/books/$bookUuid/reviews');
        return mapList(data)
            .map(
              (r) => BookReviewEntity(
                id: r['id'].toString(),
                userId: r['user_id'].toString(),
                username: r['username']?.toString(),
                avatarUrl: r['avatar_url']?.toString(),
                rating: (r['rating'] as num?)?.toInt() ?? 0,
                text: r['text']?.toString() ?? '',
                createdAt: parseTime(r['created_at']),
                likeCount: (r['like_count'] as num?)?.toInt() ?? 0,
                likedByMe: r['liked_by_me'] == true,
              ),
            )
            .toList();
      });
}
