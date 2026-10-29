import 'package:flutter_test/flutter_test.dart';
import 'package:intertwined/core/utils/like_pattern.dart';

void main() {
  test('underscores in usernames are escaped, not removed', () {
    expect(escapeLikePattern('john_doe'), r'john\_doe');
  });

  test('percent signs and backslashes are escaped', () {
    expect(escapeLikePattern('50%'), r'50\%');
    expect(escapeLikePattern(r'a\b'), r'a\\b');
  });

  test('plain text and dots are unchanged', () {
    expect(escapeLikePattern('anna.k'), 'anna.k');
    expect(escapeLikePattern('Anna Karenina'), 'Anna Karenina');
  });

  test('backslash is escaped before the other characters', () {
    // "\_" typed by the user must stay literal: backslash, then underscore
    expect(escapeLikePattern(r'\_'), r'\\\_');
  });
}
