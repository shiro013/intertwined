import 'package:flutter/foundation.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../../core/utils/like_target.dart';
import '../../domain/entities/community_entities.dart';

/// Hitung like + apakah user saat ini sudah like, untuk banyak target sekaligus
/// (satu query). Tabel `likes` punya satu kolom per jenis target (quote_id, review_id,
/// discussion_id); kolomnya dipilih lewat [likeColumnFor].
///
/// Jika query gagal (mis. RLS), kembalikan map kosong supaya halaman tetap tampil.
Future<Map<String, LikeInfo>> fetchLikeInfo(
  SupabaseClient client,
  String targetType,
  List<String> ids,
) async {
  if (ids.isEmpty) return {};
  try {
    final me = client.auth.currentUser?.id;
    final column = likeColumnFor(targetType);
    final rows = await client
        .from('likes')
        .select('$column, user_id')
        .inFilter(column, ids);

    final counts = <String, int>{};
    final mine = <String>{};
    for (final row in rows) {
      final targetId = row[column].toString();
      counts[targetId] = (counts[targetId] ?? 0) + 1;
      if (me != null && row['user_id'].toString() == me) mine.add(targetId);
    }
    return {
      for (final id in ids)
        id: LikeInfo(count: counts[id] ?? 0, likedByMe: mine.contains(id)),
    };
  } catch (e) {
    debugPrint('fetchLikeInfo($targetType) error: $e');
    return {};
  }
}
