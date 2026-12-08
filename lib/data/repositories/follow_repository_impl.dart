import 'package:flutter/foundation.dart';

import '../../core/network/api_client.dart';
import '../../domain/entities/follow_entities.dart';
import '../../domain/repositories/follow_repository.dart';
import 'api_helpers.dart';

/// Following, followers, profile numbers and finding other readers, through the server.
class FollowRepositoryImpl implements FollowRepository {
  final ApiClient _api = ApiClient.instance;

  UserSummary _user(Map<String, dynamic> json) => UserSummary(
        id: json['id'].toString(),
        username: json['username']?.toString() ?? 'Unknown',
        fullName: json['full_name']?.toString(),
        avatarUrl: json['avatar_url']?.toString(),
        bio: json['bio']?.toString(),
      );

  Future<Map<String, dynamic>> _status(String targetUserId) async =>
      asMap(await _api.get('/api/users/$targetUserId/follow-status'));

  @override
  Future<bool> isFollowing(String targetUserId) =>
      callApi(() async => (await _status(targetUserId))['following'] == true);

  @override
  Future<bool> followsMe(String targetUserId) =>
      callApi(() async => (await _status(targetUserId))['follows_me'] == true);

  @override
  Future<void> follow(String targetUserId) =>
      callApi(() => _api.put('/api/users/$targetUserId/follow'));

  @override
  Future<void> unfollow(String targetUserId) =>
      callApi(() => _api.delete('/api/users/$targetUserId/follow'));

  @override
  Future<ProfileStats> getStats(String userId) async {
    try {
      final data = asMap(await _api.get('/api/users/$userId/stats'));
      int n(String key) => (data[key] as num?)?.toInt() ?? 0;
      return ProfileStats(
        booksRead: n('books_read'),
        booksRated: n('books_rated'),
        quotesSaved: n('quotes_saved'),
        clubsJoined: n('clubs_joined'),
        followers: n('followers'),
        following: n('following'),
      );
    } catch (e) {
      debugPrint('getStats failed: $e'); // never throws: a failure shows zeros
      return const ProfileStats();
    }
  }

  @override
  Future<List<UserSummary>> getFollowers(String userId) => callApi(() async =>
      mapList(await _api.get('/api/users/$userId/followers')).map(_user).toList());

  @override
  Future<List<UserSummary>> getFollowing(String userId) => callApi(() async =>
      mapList(await _api.get('/api/users/$userId/following')).map(_user).toList());

  @override
  Future<List<UserSummary>> searchUsers(String query) => callApi(() async =>
      mapList(await _api.get('/api/users/search', query: {'q': query})).map(_user).toList());
}
