import 'package:flutter_test/flutter_test.dart';
import 'package:intertwined/domain/entities/feed_activity_entity.dart';
import 'package:intertwined/domain/repositories/feed_repository.dart';
import 'package:intertwined/presentation/view_models/feed_view_model.dart';

/// Meniru database: daftar terbaru-dulu, dibaca per halaman dengan kursor `before`.
class _FakeFeed implements FeedRepository {
  final List<FeedActivityEntity> all;
  bool failNext = false;
  bool repostResult = true;
  int calls = 0;
  final List<DateTime?> beforeCalls = [];

  _FakeFeed(this.all);

  @override
  Future<List<FeedActivityEntity>> fetchFeed({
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
        : all.where((a) => a.createdAt.isBefore(before)).toList();
    return older.take(limit).toList();
  }

  @override
  Future<bool> repost({
    required String type,
    required String originalId,
    String? bookUuid,
    required String preview,
  }) async => repostResult;

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

List<FeedActivityEntity> makeFeed(int count) {
  final newest = DateTime(2026, 1, 1, 12);
  return List.generate(
    count,
    (i) => FeedActivityEntity(
      id: 'a$i',
      userId: 'someone',
      activityType: 'share_quote',
      originalContentId: 'q$i',
      createdAt: newest.subtract(Duration(minutes: i)), // i = 0 is the newest
    ),
  );
}

// ignore: library_private_types_in_public_api
FeedViewModel makeVm(_FakeFeed repo) =>
    FeedViewModel(repo, currentUserId: () => 'me');

void main() {
  test('the first page has pageSize items and says there is more', () async {
    final vm = makeVm(_FakeFeed(makeFeed(40)));
    await vm.refresh();

    expect(vm.items.length, FeedViewModel.pageSize);
    expect(vm.hasMore, isTrue);
    expect(vm.hasLoaded, isTrue);
    expect(vm.isLoading, isFalse);
  });

  test('a short feed has no further pages', () async {
    final vm = makeVm(_FakeFeed(makeFeed(5)));
    await vm.refresh();

    expect(vm.items.length, 5);
    expect(vm.hasMore, isFalse);
  });

  test(
    'loadMore appends the next pages, with the right cursor, until the end',
    () async {
      final repo = _FakeFeed(makeFeed(40));
      final vm = makeVm(repo);
      await vm.refresh();
      final firstPageLast = vm.items.last.createdAt;

      await vm.loadMore();
      expect(vm.items.length, 30);
      expect(
        repo.beforeCalls.last,
        firstPageLast,
      ); // asked for items older than page 1
      expect(vm.hasMore, isTrue);

      await vm.loadMore();
      expect(vm.items.length, 40); // last page had only 10 items
      expect(vm.hasMore, isFalse);
      expect(vm.items.map((a) => a.id).toSet().length, 40); // no duplicates

      final callsBefore = repo.calls;
      await vm.loadMore(); // nothing more to load: no request
      expect(repo.calls, callsBefore);
    },
  );

  test('a failed loadMore keeps the items and can be retried', () async {
    final repo = _FakeFeed(makeFeed(40));
    final vm = makeVm(repo);
    await vm.refresh();

    repo.failNext = true;
    await vm.loadMore();
    expect(vm.loadMoreError, isNotNull);
    expect(vm.items.length, FeedViewModel.pageSize);
    expect(vm.hasMore, isTrue);
    expect(vm.isLoadingMore, isFalse);

    await vm.loadMore(); // retry
    expect(vm.loadMoreError, isNull);
    expect(vm.items.length, 30);
  });

  test('a failed first load shows an error that Retry clears', () async {
    final repo = _FakeFeed(makeFeed(10));
    final vm = makeVm(repo);

    repo.failNext = true;
    await vm.refresh();
    expect(vm.error, isNotNull);
    expect(vm.items, isEmpty);

    await vm.refresh();
    expect(vm.error, isNull);
    expect(vm.items.length, 10);
  });

  test('a failed refresh keeps what is already on screen', () async {
    final repo = _FakeFeed(makeFeed(40));
    final vm = makeVm(repo);
    await vm.refresh();

    repo.failNext = true;
    await vm.refresh();
    expect(vm.items.length, FeedViewModel.pageSize);
    expect(vm.error, isNull);
  });

  test('ensureFresh loads once, then only reloads when marked dirty', () async {
    final repo = _FakeFeed(makeFeed(10));
    final vm = makeVm(repo);

    await vm.ensureFresh();
    expect(repo.calls, 1);

    await vm.ensureFresh(); // still fresh
    expect(repo.calls, 1);

    vm.markDirty();
    await vm.ensureFresh();
    expect(repo.calls, 2);
  });

  test('repostActivity reports the result and marks the feed dirty', () async {
    final repo = _FakeFeed(makeFeed(10));
    final vm = makeVm(repo);
    await vm.ensureFresh();
    final callsAfterLoad = repo.calls;

    final result = await vm.repostActivity(vm.items.first);
    expect(result, FeedActionResult.done);

    await vm.ensureFresh(); // dirty -> reloads so the repost shows up
    expect(repo.calls, callsAfterLoad + 1);

    repo.repostResult = false;
    expect(
      await vm.repostActivity(vm.items.first),
      FeedActionResult.alreadyDone,
    );

    // discussions (and reposts) cannot be reposted
    final notRepostable = FeedActivityEntity(
      id: 'x',
      userId: 'u',
      activityType: 'post_discussion',
      createdAt: DateTime(2026),
    );
    expect(await vm.repostActivity(notRepostable), FeedActionResult.failed);
  });

  test('every repost result has its own snackbar message', () {
    final messages = FeedActionResult.values.map((r) => r.repostMessage).toSet();
    expect(messages.length, FeedActionResult.values.length);
    expect(FeedActionResult.done.repostMessage, 'Reposted to your feed');
  });
}
