import '../../core/network/api_client.dart';
import '../../domain/entities/feed_activity_entity.dart';
import '../../domain/repositories/feed_repository.dart';
import '../models/book_model.dart';
import '../models/community_json.dart';
import 'api_helpers.dart';

/// The Activity feed, shared quotes, reposts and review announcements, through the server.
class FeedRepositoryImpl implements FeedRepository {
  final ApiClient _api = ApiClient.instance;

  FeedActivityEntity _item(Map<String, dynamic> json) {
    final discussion = json['discussion'];
    return FeedActivityEntity(
      id: json['id'].toString(),
      userId: json['user_id'].toString(),
      username: json['username']?.toString(),
      avatarUrl: json['avatar_url']?.toString(),
      activityType: json['activity_type'].toString(),
      bookId: json['book_id']?.toString(),
      bookExternalId: json['book_external_id']?.toString(),
      bookTitle: json['book_title']?.toString(),
      bookCoverUrl: json['book_cover_url'] == null
          ? null
          : BookModel.normalizeCoverUrl(json['book_cover_url'].toString()),
      originalContentId: json['original_content_id']?.toString(),
      contentPreview: json['content_preview']?.toString(),
      originalAuthor: json['original_author']?.toString(),
      groupName: json['group_name']?.toString(),
      discussion: discussion is Map<String, dynamic> ? discussionFromJson(discussion) : null,
      createdAt: parseTime(json['created_at']),
    );
  }

  @override
  Future<List<FeedActivityEntity>> fetchFeed({int limit = 20, DateTime? before}) => callApi(() async {
        final data = await _api.get(
          '/api/feed',
          query: {'limit': limit, if (before != null) 'before': timeForServer(before)},
        );
        return mapList(data).map(_item).toList();
      });

  @override
  Future<void> postActivity(
    String userId,
    String activityType, {
    String? bookId,
    String? contentId,
    String? preview,
  }) =>
      callApi(
        () => _api.post(
          '/api/feed',
          body: {'activity_type': activityType, 'original_content_id': contentId, 'preview': preview},
        ),
      );

  @override
  Future<bool> shareQuote({
    required String quoteId,
    String? bookUuid,
    required String preview,
  }) =>
      callApi(() async {
        final result = asMap(
          await _api.post('/api/feed/share-quote', body: {'quote_id': quoteId, 'preview': preview}),
        );
        return result['created'] == true;
      });

  @override
  Future<bool> repost({
    required String type,
    required String originalId,
    String? bookUuid,
    required String preview,
  }) =>
      callApi(() async {
        final result = asMap(
          await _api.post(
            '/api/feed/repost',
            body: {'type': type, 'original_id': originalId, 'preview': preview},
          ),
        );
        return result['created'] == true;
      });
}
