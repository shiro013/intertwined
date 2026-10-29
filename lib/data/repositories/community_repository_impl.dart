import 'package:supabase_flutter/supabase_flutter.dart';

import '../../domain/entities/community_entities.dart';
import '../../domain/repositories/community_repository.dart';
import '../models/book_model.dart';
import '../../core/utils/like_target.dart';
import 'likes_helper.dart';

class CommunityRepositoryImpl implements CommunityRepository {
  final SupabaseClient _supabase = Supabase.instance.client;

  // `group_members(count)` / `comments(count)` = jumlah baris relasi (PostgREST embedded count)
  static const String _groupSelect = '*, books(cover_url), group_members(count)';
  static const String _discussionSelect =
      '*, profiles(username, avatar_url), groups(name), comments(count)';

  /// Bentuk hasil embedded count: `[{count: 3}]`
  int _embeddedCount(dynamic embedded) {
    if (embedded is List && embedded.isNotEmpty) {
      final first = embedded.first;
      if (first is Map) return (first['count'] as num?)?.toInt() ?? 0;
    }
    return 0;
  }

  CommunityGroup _groupFromRow(Map<String, dynamic> row) {
    final book = row['books'] as Map<String, dynamic>?;
    return CommunityGroup(
      id: row['id'].toString(),
      name: row['name']?.toString() ?? 'Untitled club',
      description: row['description']?.toString() ?? '',
      coverUrl: BookModel.normalizeCoverUrl(book?['cover_url']?.toString()),
      memberCount: _embeddedCount(row['group_members']),
      relatedBookId: row['book_id']?.toString(),
    );
  }

  CommunityDiscussion _discussionFromRow(Map<String, dynamic> row) {
    final profile = row['profiles'] as Map<String, dynamic>?;
    final group = row['groups'] as Map<String, dynamic>?;
    return CommunityDiscussion(
      id: row['id'].toString(),
      groupId: row['group_id'].toString(),
      groupName: group?['name']?.toString(),
      userId: row['user_id'].toString(),
      username: profile?['username']?.toString() ?? 'Unknown',
      avatarUrl: profile?['avatar_url']?.toString(),
      content: row['content']?.toString() ?? '',
      createdAt: DateTime.tryParse(row['created_at']?.toString() ?? '') ?? DateTime.now(),
      replyCount: _embeddedCount(row['comments']),
    );
  }

  Future<List<CommunityDiscussion>> _withLikes(List<CommunityDiscussion> items) async {
    final likes = await fetchLikeInfo(
      _supabase,
      'discussion',
      items.map((d) => d.id).toList(),
    );
    return items.map((d) {
      final like = likes[d.id];
      if (like == null) return d;
      return d.copyWith(likeCount: like.count, likedByMe: like.likedByMe);
    }).toList();
  }

  // ------------------------------------------------------------------ groups

  @override
  Future<List<CommunityGroup>> fetchGroups() async {
    final rows = await _supabase
        .from('groups')
        .select(_groupSelect)
        .order('created_at', ascending: false);

    final groups = rows.map(_groupFromRow).toList();
    // klub paling ramai tampil duluan
    groups.sort((a, b) => b.memberCount.compareTo(a.memberCount));
    return groups;
  }

  @override
  Future<Set<String>> fetchJoinedGroupIds(String userId) async {
    final rows = await _supabase
        .from('group_members')
        .select('group_id')
        .eq('user_id', userId);
    return rows.map((r) => r['group_id'].toString()).toSet();
  }

  @override
  Future<CommunityGroup?> findGroupForBook(String bookUuid) async {
    final row = await _supabase
        .from('groups')
        .select(_groupSelect)
        .eq('book_id', bookUuid)
        .order('created_at', ascending: true)
        .limit(1)
        .maybeSingle();
    return row == null ? null : _groupFromRow(row);
  }

  @override
  Future<CommunityGroup> ensureGroupForBook({
    required String bookUuid,
    required String bookTitle,
  }) async {
    final existing = await findGroupForBook(bookUuid);
    if (existing != null) return existing;

    final user = _supabase.auth.currentUser;
    if (user == null) throw Exception('You need to sign in first');

        final Map<String, dynamic> inserted;
    try {
      inserted = await _supabase
          .from('groups')
          .insert({
            'name': '$bookTitle Club',
            'description': 'Talk about "$bookTitle" with fellow readers.',
            'book_id': bookUuid,
            'created_by': user.id,
          })
          .select(_groupSelect)
          .single();
    } catch (e) {
      // Dua orang membuka klub buku yang sama bersamaan: yang kalah memakai klub yang menang.
      final winner = await findGroupForBook(bookUuid);
      if (winner != null) return winner;
      rethrow;
    }


    // pembuat otomatis jadi admin
    await joinGroup(user.id, inserted['id'].toString(), role: 'admin');
    return _groupFromRow(inserted).copyWith(memberCount: 1);
  }

  @override
  Future<CommunityGroup> createGroup({required String name, String description = ''}) async {
    final user = _supabase.auth.currentUser;
    if (user == null) throw Exception('You need to sign in first');

    final clean = name.trim().replaceAll(RegExp(r'\s+'), ' ');

    // Nama klub harus unik (huruf besar/kecil dianggap sama). "%" dan "_" adalah
    // karakter khusus ILIKE, jadi dijadikan huruf biasa.
    final pattern = clean
        .replaceAll('\\', '\\\\')
        .replaceAll('%', '\\%')
        .replaceAll('_', '\\_');
    final existing = await _supabase
        .from('groups')
        .select('id')
        .ilike('name', pattern)
        .limit(1)
        .maybeSingle();
    if (existing != null) throw const ClubNameTakenException();

    final Map<String, dynamic> inserted;
    try {
      inserted = await _supabase
          .from('groups')
          .insert({
            'name': clean,
            'description': description.trim(),
            'created_by': user.id, // book_id sengaja kosong: klub topik
          })
          .select(_groupSelect)
          .single();
    } on PostgrestException catch (e) {
      // 23505 = unique_violation: dua orang membuat nama yang sama bersamaan
      // (pengecekan di atas tidak atomik; indeks unik di sql/10 yang menjaganya).
      if (e.code == '23505') throw const ClubNameTakenException();
      rethrow;
    }

    await joinGroup(user.id, inserted['id'].toString(), role: 'admin');
    return _groupFromRow(inserted).copyWith(memberCount: 1);
  }

  @override
  Future<void> joinGroup(String userId, String groupId, {String role = 'member'}) async {
    // PK (group_id, user_id) -> join dua kali tidak lagi error, cukup diabaikan.
    await _supabase.from('group_members').upsert(
      {
        'group_id': groupId,
        'user_id': userId,
        'role': role,
      },
      onConflict: 'group_id,user_id',
      ignoreDuplicates: true,
    );
  }

  @override
  Future<void> leaveGroup(String userId, String groupId) async {
    await _supabase
        .from('group_members')
        .delete()
        .match({'group_id': groupId, 'user_id': userId});
  }

  // ------------------------------------------------------------------- likes

  @override
  Future<void> setLike(String userId, String targetId, String targetType, bool liked) async {
    final column = likeColumnFor(targetType);
    if (liked) {
      // Bukan upsert: indeks uniknya parsial (WHERE kolom IS NOT NULL) sehingga tidak
      // bisa dipakai ON CONFLICT lewat PostgREST. Like ganda ditolak indeks dengan
      // kode 23505 (unique_violation); itu berarti "sudah di-like" dan dianggap berhasil.
      try {
        await _supabase.from('likes').insert({'user_id': userId, column: targetId});
      } on PostgrestException catch (e) {
        if (e.code != '23505') rethrow;
      }
    } else {
      await _supabase
          .from('likes')
          .delete()
          .match({'user_id': userId, column: targetId});
    }
  }

  // -------------------------------------------------------------- discussions

  @override
  Future<void> createDiscussion(String userId, String groupId, String content) async {
    await _supabase.from('discussions').insert({
      'group_id': groupId,
      'user_id': userId,
      'content': content,
    });
  }

  @override
  Future<List<CommunityDiscussion>> fetchDiscussions(String groupId) async {
    final rows = await _supabase
        .from('discussions')
        .select(_discussionSelect)
        .eq('group_id', groupId)
        .order('created_at', ascending: false);
    return _withLikes(rows.map(_discussionFromRow).toList());
  }

  @override
  Future<CommunityDiscussion?> fetchDiscussion(String discussionId) async {
    final row = await _supabase
        .from('discussions')
        .select(_discussionSelect)
        .eq('id', discussionId)
        .maybeSingle();
    if (row == null) return null;
    final withLikes = await _withLikes([_discussionFromRow(row)]);
    return withLikes.first;
  }

  @override
  Future<CommunityGroup?> fetchGroup(String groupId) async {
    final row = await _supabase
        .from('groups')
        .select(_groupSelect)
        .eq('id', groupId)
        .maybeSingle();
    return row == null ? null : _groupFromRow(row);
  }

  @override
  Future<List<CommunityDiscussion>> fetchRecentDiscussions(String userId) async {
    final rows = await _supabase
        .from('discussions')
        .select(_discussionSelect)
        .eq('user_id', userId) // hanya postingan user ini
        .order('created_at', ascending: false)
        .limit(20);
    return _withLikes(rows.map(_discussionFromRow).toList());
  }

  // ---------------------------------------------------------------- comments

  @override
  Future<List<CommunityComment>> fetchComments(String discussionId) async {
    final rows = await _supabase
        .from('comments')
        .select('*, profiles(username, avatar_url)')
        .eq('discussion_id', discussionId)
        .order('created_at', ascending: true);

    return rows.map((comment) {
      final profile = comment['profiles'] as Map<String, dynamic>?;
      return CommunityComment(
        id: comment['id'].toString(),
        discussionId: comment['discussion_id'].toString(),
        userId: comment['user_id'].toString(),
        username: profile?['username']?.toString() ?? 'Unknown',
        avatarUrl: profile?['avatar_url']?.toString(),
        content: comment['content']?.toString() ?? '',
        parentCommentId: comment['parent_comment_id']?.toString(),
        createdAt: DateTime.tryParse(comment['created_at']?.toString() ?? '') ?? DateTime.now(),
      );
    }).toList();
  }

  @override
  Future<void> postComment(
    String userId,
    String discussionId,
    String content, {
    String? parentCommentId,
  }) async {
    await _supabase.from('comments').insert({
      'discussion_id': discussionId,
      'user_id': userId,
      'content': content,
      'parent_comment_id': parentCommentId,
    });
  }
}
