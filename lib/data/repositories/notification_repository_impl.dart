import '../../core/network/api_client.dart';
import '../../domain/entities/notification_entity.dart';
import '../../domain/repositories/notification_repository.dart';
import 'api_helpers.dart';

class NotificationRepositoryImpl implements NotificationRepository {
  final ApiClient _api = ApiClient.instance;

  @override
  Future<List<NotificationEntity>> getNotifications(
    String userId, {
    int limit = 20,
    DateTime? before,
  }) =>
      callApi(() async {
        final data = await _api.get(
          '/api/notifications',
          query: {'limit': limit, if (before != null) 'before': timeForServer(before)},
        );
        return mapList(data)
            .map(
              (n) => NotificationEntity(
                id: n['id'].toString(),
                userId: n['user_id'].toString(),
                type: parseNotificationType(n['type']),
                content: n['content']?.toString() ?? '',
                targetId: n['target_id']?.toString(),
                createdAt: parseTime(n['created_at']),
                isRead: n['is_read'] == true,
              ),
            )
            .toList();
      });

  @override
  Future<int> getUnreadCount(String userId) => callApi(() async {
        final data = asMap(await _api.get('/api/notifications/unread-count'));
        return (data['count'] as num?)?.toInt() ?? 0;
      });

  @override
  Future<void> markAsRead(String notificationId) =>
      callApi(() => _api.post('/api/notifications/$notificationId/read'));

  @override
  Future<void> markAllAsRead(String userId) =>
      callApi(() => _api.post('/api/notifications/read-all'));
}
