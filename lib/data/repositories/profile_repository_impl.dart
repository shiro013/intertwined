import 'package:flutter/foundation.dart';
import '../../core/network/api_client.dart';
import '../../core/network/auth_session.dart';
import '../../domain/entities/user_entity.dart';
import '../../domain/repositories/profile_repository.dart';

class ProfileRepositoryImpl implements ProfileRepository {
  final ApiClient _api = ApiClient.instance;
  final AuthSession _session = AuthSession.instance;

  @override
  Future<UserEntity?> getUserProfile(String userId) async {
    try {
      final mine = userId == _session.userId;
      final data = await _api.get(
        mine ? '/api/profiles/me' : '/api/profiles/$userId',
      );
      if (data is! Map<String, dynamic>) return null;

      return UserEntity(
        id: data['id'] as String,
        username: data['username'] as String,
        // e-mail hanya dikenal untuk akun sendiri
        email: mine ? (_session.email ?? '') : '',
        fullName: data['full_name'] as String?,
        avatarUrl: data['avatar_url'] as String?,
        bio: data['bio'] as String?,
        joinedDate: data['created_at'] != null
            ? DateTime.parse(data['created_at'] as String)
            : null,
        favoriteGenres: (data['favorite_genres'] as List? ?? [])
            .map((e) => e.toString())
            .toList(),
        favoriteAuthors: (data['favorite_authors'] as List? ?? [])
            .map((e) => e.toString())
            .toList(),
        onboardingCompleted: data['onboarding_completed'] as bool? ?? true,
      );
    } catch (e) {
      debugPrint('Error fetching profile: $e');
      return null;
    }
  }

  @override
  Future<void> updateProfile(
    String userId, {
    String? fullName,
    String? bio,
    List<String>? favoriteGenres,
    List<String>? favoriteAuthors,
    bool? onboardingCompleted,
  }) async {
    final body = <String, dynamic>{
      'full_name': ?fullName,
      'bio': ?bio,
      'favorite_genres': ?favoriteGenres,
      'favorite_authors': ?favoriteAuthors,
      'onboarding_completed': ?onboardingCompleted,
    };
    if (body.isEmpty) return;
    await _api.patch('/api/profiles/me', body: body);
  }

  @override
  Future<String> uploadAvatar(
    String userId,
    Uint8List bytes,
    String contentType,
  ) async {
    // Server menerima image/jpeg, image/png, image/webp (5 MB). "image/jpg" dianggap jpeg.
    final type = contentType.toLowerCase() == 'image/jpg'
        ? 'image/jpeg'
        : contentType.toLowerCase();
    final result = await _api.postBytes('/api/profiles/me/avatar', bytes, type);
    final url = result is Map<String, dynamic>
        ? result['avatar_url']?.toString()
        : null;
    if (url == null) {
      throw StateError('The server did not return a photo address.');
    }
    return url;
  }

  @override
  Future<void> removeAvatar(String userId) async {
    await _api.delete('/api/profiles/me/avatar');
  }
}
