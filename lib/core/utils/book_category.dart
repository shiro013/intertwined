/// Mencocokkan chip kategori di Home dengan data buku dari Google Books.
///
/// Google Books memakai kategori bebas seperti "Fiction", "Juvenile Fiction",
/// "Biography & Autobiography" atau "Juvenile Nonfiction", jadi perbandingan
/// persis (`==`) membuat banyak chip selalu kosong. Di sini kita mencocokkan
/// berdasarkan kata kunci.
bool bookMatchesCategory(
  String chip, {
  required String category,
  String description = '',
}) {
  if (chip == 'All') return true;

  final cat = category.toLowerCase().trim();
  final desc = description.toLowerCase();

  bool isNonFiction() => cat.contains('nonfiction') || cat.contains('non-fiction');
  bool isFiction() => cat.contains('fiction') && !isNonFiction();
  bool isUnknown() => cat.isEmpty || cat == 'unknown';

  switch (chip) {
    case 'Fiction':
      return isFiction();
    case 'Non-Fiction':
      // Semua yang bukan fiksi dan kategorinya diketahui.
      return !isUnknown() && !isFiction();
    case 'Fantasy':
      // Google biasanya hanya menulis "Fiction", jadi sinopsis ikut diperiksa.
      return cat.contains('fantasy') || (isFiction() && desc.contains('fantasy'));
    case 'Mystery':
      return cat.contains('mystery') ||
          cat.contains('detective') ||
          (isFiction() && (desc.contains('mystery') || desc.contains('detective')));
    case 'Biography':
      return cat.contains('biograph');
    case 'Textbook':
      return cat.contains('textbook') ||
          cat.contains('education') ||
          cat.contains('study aids');
    case 'Philosophy':
      return cat.contains('philosoph');
    default:
      return cat.contains(chip.toLowerCase());
  }
}
