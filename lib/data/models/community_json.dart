import '../../domain/entities/community_entities.dart';
import '../repositories/api_helpers.dart';
import 'book_model.dart';

/// JSON from the server -> the community objects the screens use.
CommunityGroup groupFromJson(Map<String, dynamic> json) => CommunityGroup(
      id: json['id'].toString(),
      name: json['name']?.toString() ?? 'Untitled club',
      description: json['description']?.toString() ?? '',
      coverUrl: BookModel.normalizeCoverUrl(json['cover_url']?.toString()),
      memberCount: (json['member_count'] as num?)?.toInt() ?? 0,
      relatedBookId: json['related_book_id']?.toString(),
    );

CommunityDiscussion discussionFromJson(Map<String, dynamic> json) => CommunityDiscussion(
      id: json['id'].toString(),
      groupId: json['group_id'].toString(),
      groupName: json['group_name']?.toString(),
      userId: json['user_id'].toString(),
      username: json['username']?.toString(),
      avatarUrl: json['avatar_url']?.toString(),
      content: json['content']?.toString() ?? '',
      createdAt: parseTime(json['created_at']),
      replyCount: (json['reply_count'] as num?)?.toInt() ?? 0,
      likeCount: (json['like_count'] as num?)?.toInt() ?? 0,
      likedByMe: json['liked_by_me'] == true,
    );

CommunityComment commentFromJson(Map<String, dynamic> json) => CommunityComment(
      id: json['id'].toString(),
      discussionId: json['discussion_id'].toString(),
      userId: json['user_id'].toString(),
      username: json['username']?.toString(),
      avatarUrl: json['avatar_url']?.toString(),
      content: json['content']?.toString() ?? '',
      createdAt: parseTime(json['created_at']),
      parentCommentId: json['parent_comment_id']?.toString(),
    );
