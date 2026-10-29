import 'package:flutter_test/flutter_test.dart';
import 'package:intertwined/domain/entities/follow_entities.dart';

void main() {
  test('nobody follows anybody -> Follow', () {
    expect(followRelation(iFollowThem: false, theyFollowMe: false), FollowRelation.none);
  });

  test('they follow me, I do not follow them -> Follow back', () {
    expect(followRelation(iFollowThem: false, theyFollowMe: true), FollowRelation.followedBy);
  });

  test('I follow them, they do not follow me -> Following', () {
    expect(followRelation(iFollowThem: true, theyFollowMe: false), FollowRelation.following);
  });

  test('we follow each other -> Friends', () {
    expect(followRelation(iFollowThem: true, theyFollowMe: true), FollowRelation.friends);
  });
}
