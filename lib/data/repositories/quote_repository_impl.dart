import '../../core/network/api_client.dart';
import '../../domain/entities/quote_entity.dart';
import '../../domain/repositories/quote_repository.dart';
import 'api_helpers.dart';

class QuoteRepositoryImpl implements QuoteRepository {
  final ApiClient _api = ApiClient.instance;

  QuoteEntity _quote(Map<String, dynamic> json) => QuoteEntity(
        id: json['id'].toString(),
        userId: json['user_id'].toString(),
        bookId: json['book_id'].toString(),
        bookTitle: json['book_title']?.toString() ?? 'Unknown Book',
        bookExternalId: json['book_external_id']?.toString(),
        username: json['username']?.toString(),
        text: json['text']?.toString() ?? '',
        pageNumber: (json['page_number'] as num?)?.toInt(),
        tags: (json['tags'] as List? ?? const []).map((t) => t.toString()).toList(),
        createdAt: parseTime(json['created_at']),
      );

  @override
  Future<String> saveQuote(
    String userId,
    String bookId,
    String text,
    int pageNumber,
    List<String> tags,
  ) =>
      callApi(() async {
        // the signed-in reader is known from the login, so userId is not sent
        final result = asMap(
          await _api.post(
            '/api/quotes',
            body: {
              'book_id': bookId,
              'text': text,
              'page_number': pageNumber > 0 ? pageNumber : null,
              'tags': tags,
            },
          ),
        );
        return result['id'].toString();
      });

  @override
  Future<List<QuoteEntity>> fetchUserQuotes(String userId) => callApi(() async =>
      mapList(await _api.get('/api/quotes', query: {'user_id': userId})).map(_quote).toList());

  @override
  Future<List<QuoteEntity>> fetchBookQuotes(String bookUuid) => callApi(() async =>
      mapList(await _api.get('/api/quotes', query: {'book_id': bookUuid})).map(_quote).toList());

  @override
  Future<List<QuoteEntity>> searchQuotes(String query) => callApi(() async =>
      mapList(await _api.get('/api/quotes/search', query: {'q': query})).map(_quote).toList());

  @override
  Future<void> deleteQuote(String quoteId) => callApi(() => _api.delete('/api/quotes/$quoteId'));
}
