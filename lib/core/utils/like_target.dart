/// Tabel `likes` memakai satu kolom per jenis target (tepat satu terisi per baris):
/// `quote_id`, `review_id`, atau `discussion_id`. Fungsi ini menerjemahkan nama
/// jenis target yang dipakai aplikasi ('quote' / 'review' / 'discussion') ke kolomnya.
String likeColumnFor(String targetType) {
  switch (targetType) {
    case 'quote':
      return 'quote_id';
    case 'review':
      return 'review_id';
    case 'discussion':
      return 'discussion_id';
    default:
      throw ArgumentError.value(targetType, 'targetType', 'unknown like target');
  }
}
