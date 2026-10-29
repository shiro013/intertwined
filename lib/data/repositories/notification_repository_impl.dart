import 'package:supabase_flutter/supabase_flutter.dart';
import '../../domain/entities/notification_entity.dart';
import '../../domain/repositories/notification_repository.dart';

class NotificationRepositoryImpl implements NotificationRepository {
  final SupabaseClient _supabase = Supabase.instance.client;

  @override
  Future<List<NotificationEntity>> getNotifications(
    String userId, {
    int limit = 20,
    DateTime? before,
  }) async {
    try {
      var query = _supabase.from('notifications').select().eq('user_id', userId);
      if (before != null) {
        query = query.lt('created_at', before.toUtc().toIso8601String());
      }
      final response = await query.order('created_at', ascending: false).limit(limit);

      final data = response as List;
      return data.map((item) {
        return NotificationEntity(
          id: item['id'],
          userId: item['user_id'],
          type: parseNotificationType(item['type']),
          content: (item['content'] ?? '').toString(),
          targetId: item['reference_id']?.toString(),
          createdAt: DateTime.parse(item['created_at']),
          isRead: item['is_read'] ?? false,
        );
      }).toList();
    } catch (e) {
      rethrow;
    }
  }

  @override
  Future<int> getUnreadCount(String userId) async {
    final rows = await _supabase
        .from('notifications')
        .select('id')
        .eq('user_id', userId)
        .eq('is_read', false)
        .limit(100);
    return (rows as List).length;
  }

  @override
  Future<void> markAsRead(String notificationId) async {
    await _supabase.from('notifications').update({'is_read': true}).eq('id', notificationId);
  }

  @override
  Future<void> markAllAsRead(String userId) async {
    await _supabase.from('notifications').update({'is_read': true}).eq('user_id', userId);
  }
}
