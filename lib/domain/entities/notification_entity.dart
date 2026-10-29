
enum NotificationType {
  reply,
  like,
  communityJoin,
  clubActivity, // diskusi baru di klub yang diikuti
    genreAlert,
  newFollower, // seseorang mulai mengikuti kita; targetId = id pengikut
}

/// Mengubah teks `notifications.type` dari database menjadi [NotificationType].
///
/// Toleran terhadap perbedaan gaya penulisan (`newFollower`, `new_follower`,
/// `NEW-FOLLOWER`) supaya trigger database yang memakai snake_case tidak
/// diam-diam berubah menjadi `genreAlert` (yang tidak bisa diketuk).
NotificationType parseNotificationType(Object? raw) {
  String normalize(String s) =>
      s.toLowerCase().replaceAll(RegExp(r'[\s_\-]'), '');

  const aliases = <String, NotificationType>{
    'follow': NotificationType.newFollower,
    'follower': NotificationType.newFollower,
    'comment': NotificationType.reply,
    'discussion': NotificationType.clubActivity,
    'join': NotificationType.communityJoin,
  };

  final key = normalize((raw ?? '').toString());
  for (final t in NotificationType.values) {
    if (normalize(t.name) == key) return t;
  }
  return aliases[key] ?? NotificationType.genreAlert;
}

class NotificationEntity {
  final String id;
  final String userId;
  final NotificationType type;
  final String content;
  final String? targetId;
  final DateTime createdAt;
  final bool isRead;

  NotificationEntity({
    required this.id,
    required this.userId,
    required this.type,
    required this.content,
    this.targetId,
    required this.createdAt,
    required this.isRead,
  });

  NotificationEntity copyWith({
    String? id,
    String? userId,
    NotificationType? type,
    String? content,
    String? targetId,
    DateTime? createdAt,
    bool? isRead,
  }) {
    return NotificationEntity(
      id: id ?? this.id,
      userId: userId ?? this.userId,
      type: type ?? this.type,
      content: content ?? this.content,
      targetId: targetId ?? this.targetId,
      createdAt: createdAt ?? this.createdAt,
      isRead: isRead ?? this.isRead,
    );
  }
}
