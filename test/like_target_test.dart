import 'package:flutter_test/flutter_test.dart';
import 'package:intertwined/core/utils/like_target.dart';

void main() {
  test('each target type maps to its own column of the likes table', () {
    expect(likeColumnFor('quote'), 'quote_id');
    expect(likeColumnFor('review'), 'review_id');
    expect(likeColumnFor('discussion'), 'discussion_id');
  });

  test('an unknown target type is rejected instead of writing a wrong row', () {
    expect(() => likeColumnFor('comment'), throwsArgumentError);
    expect(() => likeColumnFor(''), throwsArgumentError);
  });
}
