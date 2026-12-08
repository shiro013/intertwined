import '../../core/network/api_client.dart';
import '../../domain/entities/community_entities.dart';
import '../../domain/repositories/community_repository.dart';
import '../models/community_json.dart';
import 'api_helpers.dart';

/// Clubs, discussions, comments and likes, through the server.
/// (Who you are comes from your login, so the `userId` parameters are only kept for the screens.)
class CommunityRepositoryImpl implements CommunityRepository {
  final ApiClient _api = ApiClient.instance;

  /// null when the server answers "not found".
  Future<T?> _orNull<T>(Future<T> Function() action) async {
    try {
      return await action();
    } on ApiException catch (e) {
      if (e.status == 404) return null;
      throw Exception(e.message);
    }
  }

  @override
  Future<List<CommunityGroup>> fetchGroups() =>
      callApi(() async => mapList(await _api.get('/api/clubs')).map(groupFromJson).toList());

  @override
  Future<Set<String>> fetchJoinedGroupIds(String userId) => callApi(() async {
        final data = await _api.get('/api/clubs/joined', query: {'user_id': userId});
        return data is List ? data.map((id) => id.toString()).toSet() : <String>{};
      });

  @override
  Future<CommunityGroup?> findGroupForBook(String bookUuid) => _orNull(() async {
        final data = await _api.get('/api/clubs/by-book/$bookUuid');
        return groupFromJson(asMap(data));
      });

  @override
  Future<CommunityGroup> ensureGroupForBook({
    required String bookUuid,
    required String bookTitle,
  }) =>
      callApi(() async {
        final data = await _api.post('/api/clubs/by-book', body: {'book_id': bookUuid});
        return groupFromJson(asMap(data));
      });

  @override
  Future<CommunityGroup> createGroup({required String name, String description = ''}) async {
    try {
      final data = await _api.post('/api/clubs', body: {'name': name, 'description': description});
      return groupFromJson(asMap(data));
    } on ApiException catch (e) {
      if (e.code == 'club_name_taken') throw const ClubNameTakenException();
      throw Exception(e.message);
    }
  }

  @override
  Future<void> joinGroup(String userId, String groupId, {String role = 'member'}) =>
      callApi(() => _api.post('/api/clubs/$groupId/join'));

  @override
  Future<void> leaveGroup(String userId, String groupId) =>
      callApi(() => _api.delete('/api/clubs/$groupId/join'));

  @override
  Future<void> createDiscussion(String userId, String groupId, String content) =>
      callApi(() => _api.post('/api/clubs/$groupId/discussions', body: {'content': content}));

  @override
  Future<List<CommunityDiscussion>> fetchDiscussions(String groupId) => callApi(() async =>
      mapList(await _api.get('/api/clubs/$groupId/discussions')).map(discussionFromJson).toList());

  @override
  Future<CommunityDiscussion?> fetchDiscussion(String discussionId) => _orNull(() async =>
      discussionFromJson(asMap(await _api.get('/api/discussions/$discussionId'))));

  @override
  Future<CommunityGroup?> fetchGroup(String groupId) =>
      _orNull(() async => groupFromJson(asMap(await _api.get('/api/clubs/$groupId'))));

  @override
  Future<List<CommunityComment>> fetchComments(String discussionId) => callApi(() async =>
      mapList(await _api.get('/api/discussions/$discussionId/comments')).map(commentFromJson).toList());

  @override
  Future<void> postComment(
    String userId,
    String discussionId,
    String content, {
    String? parentCommentId,
  }) =>
      callApi(
        () => _api.post(
          '/api/discussions/$discussionId/comments',
          body: {'content': content, 'parent_comment_id': parentCommentId},
        ),
      );

  @override
  Future<List<CommunityDiscussion>> fetchRecentDiscussions(String userId) => callApi(() async =>
      mapList(await _api.get('/api/discussions', query: {'user_id': userId}))
          .map(discussionFromJson)
          .toList());

  @override
  Future<void> setLike(String userId, String targetId, String targetType, bool liked) => callApi(
        () => _api.put(
          '/api/likes',
          body: {'target_type': targetType, 'target_id': targetId, 'liked': liked},
        ),
      );
}
