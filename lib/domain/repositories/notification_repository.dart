import '../entities/notification_entity.dart';

abstract class NotificationRepository {
  /// Satu halaman notifikasi, terbaru dulu. [before] = ambil yang lebih lama dari waktu itu.
  Future<List<NotificationEntity>> getNotifications(
    String userId, {
    int limit = 20,
    DateTime? before,
  });

  /// Jumlah notifikasi belum dibaca (maksimal 100, cukup untuk lencana "99+").
  Future<int> getUnreadCount(String userId);
  Future<void> markAsRead(String notificationId);
  Future<void> markAllAsRead(String userId);
}
