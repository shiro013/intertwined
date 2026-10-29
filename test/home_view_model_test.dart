import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:intertwined/domain/entities/book_entity.dart';
import 'package:intertwined/domain/repositories/book_repository.dart';
import 'package:intertwined/domain/repositories/feed_repository.dart';
import 'package:intertwined/presentation/view_models/home_view_model.dart';

/// Hanya dua method yang dipakai Home; sisanya ditangani noSuchMethod.
class _FakeBooks implements BookRepository {
  final Future<List<BookEntity>> Function() recommended;
  final Future<List<BookEntity>> Function() trending;
  int recommendedCalls = 0;
  int trendingCalls = 0;

  _FakeBooks({required this.recommended, required this.trending});

  @override
  Future<List<BookEntity>> getRecommendedBooks() {
    recommendedCalls++;
    return recommended();
  }

  @override
  Future<List<BookEntity>> getTrendingBooks() {
    trendingCalls++;
    return trending();
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

/// Home tidak lagi memuat feed; repository ini hanya untuk share/repost kutipan.
class _FakeFeed implements FeedRepository {
  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

void main() {
  test('both sections start together and finish independently', () async {
    final recs = Completer<List<BookEntity>>();
    final trend = Completer<List<BookEntity>>();
    final books = _FakeBooks(
      recommended: () => recs.future,
      trending: () => trend.future,
    );
    final vm = HomeViewModel(books, _FakeFeed());

    final done = vm.loadHomeData();

    // both requests were started before either of them finished
    expect(books.recommendedCalls, 1);
    expect(books.trendingCalls, 1);
    expect(vm.isLoadingBooks, isTrue);
    expect(vm.isLoadingTrending, isTrue);

    trend.complete(<BookEntity>[]);
    await Future<void>.delayed(Duration.zero);
    expect(vm.isLoadingTrending, isFalse); // finished first, shown first
    expect(vm.isLoadingBooks, isTrue);

    recs.complete(<BookEntity>[]);
    await done;
    expect(vm.isLoading, isFalse);
  });

  test('a failing section shows its own error and does not break the other', () async {
    final vm = HomeViewModel(
      _FakeBooks(
        recommended: () async => <BookEntity>[],
        trending: () => Future<List<BookEntity>>.error(Exception('boom')),
      ),
      _FakeFeed(),
    );

    await vm.loadHomeData();

    expect(vm.trendingError, isNotNull);
    expect(vm.booksNotice, isNull);
    expect(vm.isLoading, isFalse);
  });

  test('trending can be retried after a failure', () async {
    var fail = true;
    final vm = HomeViewModel(
      _FakeBooks(
        recommended: () async => <BookEntity>[],
        trending: () async {
          if (fail) throw Exception('offline');
          return <BookEntity>[];
        },
      ),
      _FakeFeed(),
    );

    await vm.loadHomeData();
    expect(vm.trendingError, isNotNull);

    fail = false;
    await vm.retryTrending();
    expect(vm.trendingError, isNull);
    expect(vm.isLoadingTrending, isFalse);
  });

  test('a book-service problem becomes a banner message', () async {
    final vm = HomeViewModel(
      _FakeBooks(
        recommended: () => Future<List<BookEntity>>.error(
            const BookServiceException('Google Books is down')),
        trending: () async => <BookEntity>[],
      ),
      _FakeFeed(),
    );

    await vm.loadHomeData();
    expect(vm.booksNotice, 'Google Books is down');
  });

  test('a generic recommendation error also becomes a banner message', () async {
    final vm = HomeViewModel(
      _FakeBooks(
        recommended: () => Future<List<BookEntity>>.error(Exception('x')),
        trending: () async => <BookEntity>[],
      ),
      _FakeFeed(),
    );

    await vm.loadHomeData();
    expect(vm.booksNotice, isNotNull);
  });
}
