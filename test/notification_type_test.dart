import 'package:flutter_test/flutter_test.dart';
import 'package:intertwined/domain/entities/notification_entity.dart';

void main() {
  test('exact enum names are parsed', () {
    expect(parseNotificationType('newFollower'), NotificationType.newFollower);
    expect(parseNotificationType('reply'), NotificationType.reply);
    expect(parseNotificationType('clubActivity'), NotificationType.clubActivity);
    expect(parseNotificationType('communityJoin'), NotificationType.communityJoin);
  });

  test('snake_case, kebab-case and upper case are accepted', () {
    expect(parseNotificationType('new_follower'), NotificationType.newFollower);
    expect(parseNotificationType('NEW-FOLLOWER'), NotificationType.newFollower);
    expect(parseNotificationType('club_activity'), NotificationType.clubActivity);
  });

  test('common aliases map to the right type', () {
    expect(parseNotificationType('follow'), NotificationType.newFollower);
    expect(parseNotificationType('comment'), NotificationType.reply);
    expect(parseNotificationType('discussion'), NotificationType.clubActivity);
  });

  test('null and unknown values fall back to genreAlert', () {
    expect(parseNotificationType(null), NotificationType.genreAlert);
    expect(parseNotificationType('something_else'), NotificationType.genreAlert);
  });
}
