import 'package:flutter_test/flutter_test.dart';
import 'package:intertwined/core/utils/book_category.dart';

void main() {
  bool match(String chip, String category, [String description = '']) =>
      bookMatchesCategory(chip, category: category, description: description);

  test('All matches everything', () {
    expect(match('All', 'Unknown'), isTrue);
    expect(match('All', 'Fiction'), isTrue);
  });

  test('Fiction includes juvenile fiction but not nonfiction', () {
    expect(match('Fiction', 'Fiction'), isTrue);
    expect(match('Fiction', 'Juvenile Fiction'), isTrue);
    expect(match('Fiction', 'Juvenile Nonfiction'), isFalse);
    expect(match('Fiction', 'Biography & Autobiography'), isFalse);
  });

  test('Non-Fiction is everything known that is not fiction', () {
    expect(match('Non-Fiction', 'Juvenile Nonfiction'), isTrue);
    expect(match('Non-Fiction', 'Business & Economics'), isTrue);
    expect(match('Non-Fiction', 'Fiction'), isFalse);
    expect(match('Non-Fiction', 'Unknown'), isFalse);
  });

  test('Fantasy and Mystery fall back to the synopsis for plain Fiction', () {
    expect(match('Fantasy', 'Fiction', 'An epic fantasy about dragons'), isTrue);
    expect(match('Fantasy', 'Fiction', 'A quiet love story'), isFalse);
    expect(match('Fantasy', 'Biography & Autobiography', 'fantasy'), isFalse);
    expect(match('Mystery', 'Fiction', 'A detective investigates'), isTrue);
    expect(match('Mystery', 'Juvenile Nonfiction', 'a mystery'), isFalse);
  });

  test('Biography, Textbook and Philosophy match by keyword', () {
    expect(match('Biography', 'Biography & Autobiography'), isTrue);
    expect(match('Biography', 'Fiction'), isFalse);
    expect(match('Textbook', 'Education'), isTrue);
    expect(match('Textbook', 'Study Aids'), isTrue);
    expect(match('Philosophy', 'Philosophy'), isTrue);
  });
}
