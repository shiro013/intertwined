import 'package:flutter_test/flutter_test.dart';
import 'package:intertwined/domain/entities/notification_entity.dart';
import 'package:intertwined/domain/repositories/notification_repository.dart';
import 'package:intertwined/presentation/view_models/notifications_view_model.dart';

/// Meniru database: daftar terbaru-dulu, dibaca per halaman dengan kursor `before`.
class _FakeNotifications implements NotificationRepository {
  final List<NotificationEntity> all;
  int serverUnread;
  bool failNext = false;
  bool failUnread = false;
  int calls = 0;
  final List<DateTime?> beforeCalls = [];
  final List<String> markedRead = [];
  int markAllCalls = 0;

  _FakeNotifications(this.all, {this.serverUnread = 0});

  @override
  Future<List<NotificationEntity>> getNotifications(
    String userId, {
    int limit = 20,
    DateTime? before,
  }) async {
    calls++;
    beforeCalls.add(before);
    if (failNext) {
      failNext = false;
      throw Exception('offline');
    }
    final older = before == null
        ? all
        : all.where((n) => n.createdAt.isBefore(before)).toList();
    return older.take(limit).toList();
  }

  @override
  Future<int> getUnreadCount(String userId) async {
    if (failUnread) throw Exception('count failed');
    return serverUnread;
  }

  @override
  Future<void> markAsRead(String notificationId) async =>
      markedRead.add(notificationId);

  @override
  Future<void> markAllAsRead(String userId) async => markAllCalls++;
}

final DateTime _newest = DateTime(2026, 1, 1, 12);

NotificationEntity note(int i, {bool isRead = false}) => NotificationEntity(
  id: 'n$i',
  userId: 'me',
  type: NotificationType.reply,
  content: 'notification $i',
  createdAt: _newest.subtract(Duration(minutes: i)), // i = 0 is the newest
  isRead: isRead,
);

List<NotificationEntity> makeNotes(int count) => List.generate(count, note);

// ignore: library_private_types_in_public_api
NotificationsViewModel makeVm(_FakeNotifications repo) =>
    NotificationsViewModel(repo, currentUserId: () => 'me');

void main() {
  test(
    'the first page has pageSize items and the badge uses the server count',
    () async {
      final vm = makeVm(_FakeNotifications(makeNotes(50), serverUnread: 33));
      await vm.loadNotifications();

      expect(vm.notifications.length, NotificationsViewModel.pageSize);
      expect(vm.hasMore, isTrue);
      // 33 unread exist, but only 20 are loaded: the badge must not say 20
      expect(vm.unreadCount, 33);
    },
  );

  test(
    'if the unread count request fails, the loaded list is used instead',
    () async {
      final repo = _FakeNotifications(makeNotes(5))..failUnread = true;
      final vm = makeVm(repo);
      await vm.loadNotifications();

      expect(vm.notifications.length, 5); // the list still loads
      expect(vm.unreadCount, 5);
    },
  );

  test('loadMore appends pages with the right cursor until the end', () async {
    final repo = _FakeNotifications(makeNotes(50));
    final vm = makeVm(repo);
    await vm.loadNotifications();
    final firstPageLast = vm.notifications.last.createdAt;

    await vm.loadMore();
    expect(vm.notifications.length, 40);
    expect(repo.beforeCalls.last, firstPageLast);
    expect(vm.hasMore, isTrue);

    await vm.loadMore();
    expect(vm.notifications.length, 50); // last page had only 10
    expect(vm.hasMore, isFalse);
    expect(vm.notifications.map((n) => n.id).toSet().length, 50);

    final callsBefore = repo.calls;
    await vm.loadMore();
    expect(repo.calls, callsBefore);
  });

  test('a failed loadMore keeps the list and can be retried', () async {
    final repo = _FakeNotifications(makeNotes(50));
    final vm = makeVm(repo);
    await vm.loadNotifications();

    repo.failNext = true;
    await vm.loadMore();
    expect(vm.loadMoreError, isNotNull);
    expect(vm.notifications.length, NotificationsViewModel.pageSize);

    await vm.loadMore();
    expect(vm.loadMoreError, isNull);
    expect(vm.notifications.length, 40);
  });

  test('markAsRead lowers the badge once and only for unread items', () async {
    final repo = _FakeNotifications([
      note(0),
      note(1, isRead: true),
    ], serverUnread: 1);
    final vm = makeVm(repo);
    await vm.loadNotifications();

    await vm.markAsRead('n0');
    expect(vm.unreadCount, 0);
    expect(vm.notifications.first.isRead, isTrue);
    expect(repo.markedRead, ['n0']);

    await vm.markAsRead('n1'); // already read: the badge must not go below zero
    expect(vm.unreadCount, 0);
  });

  test('markAllRead clears the badge and marks the loaded items', () async {
    final repo = _FakeNotifications(makeNotes(30), serverUnread: 30);
    final vm = makeVm(repo);
    await vm.loadNotifications();

    await vm.markAllRead();
    expect(repo.markAllCalls, 1);
    expect(vm.unreadCount, 0);
    expect(vm.notifications.every((n) => n.isRead), isTrue);
  });

  test(
    'a background check keeps the older pages the user already loaded',
    () async {
      final repo = _FakeNotifications(makeNotes(50));
      final vm = makeVm(repo);
      await vm.loadNotifications();
      await vm.loadMore();
      expect(vm.notifications.length, 40);

      // a brand-new notification arrives
      final fresh = NotificationEntity(
        id: 'fresh',
        userId: 'me',
        type: NotificationType.newFollower,
        content: 'someone followed you',
        createdAt: _newest.add(const Duration(minutes: 5)),
        isRead: false,
      );
      repo.all.insert(0, fresh);

      await vm.loadNotifications(silent: true, keepOlder: true);
      expect(vm.notifications.first.id, 'fresh');
      expect(
        vm.notifications.length,
        41,
      ); // the 40 loaded + 1 new, none dropped
      expect(vm.notifications.map((n) => n.id).toSet().length, 41);
    },
  );

  test('pull-to-refresh resets to the first page', () async {
    final repo = _FakeNotifications(makeNotes(50));
    final vm = makeVm(repo);
    await vm.loadNotifications();
    await vm.loadMore();
    expect(vm.notifications.length, 40);

    await vm.loadNotifications(silent: true);
    expect(vm.notifications.length, NotificationsViewModel.pageSize);
    expect(vm.hasMore, isTrue);
  });
}
