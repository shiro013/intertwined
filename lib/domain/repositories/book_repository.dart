import '../entities/book_entity.dart';
import '../entities/book_review_entity.dart';
import '../entities/library_item_entity.dart';
import '../entities/user_book_interaction_entity.dart';

/// Layanan buku (Google Books) bermasalah: kuota habis, key salah, tidak ada internet.
/// [partial] berisi buku yang masih bisa ditampilkan (mis. rating tertinggi komunitas),
/// supaya halaman tidak kosong sementara pesan masalahnya tetap tampil.
class BookServiceException implements Exception {
  final String message;
  final List<BookEntity> partial;

  const BookServiceException(this.message, {this.partial = const []});

  @override
  String toString() => message;
}

abstract class BookRepository {
  Future<List<BookEntity>> getTrendingBooks();
  Future<List<BookEntity>> getRecommendedBooks();
  Future<List<BookEntity>> searchBooks(String query);

  /// Buku untuk satu chip kategori di Home (Fiction, Fantasy, ...), diambil langsung
  /// dari Google Books. Berhalaman: [page] 0 = halaman pertama, 1 = berikutnya, dst.
  /// (Google Books membatasi 40 buku per request, tetapi `startIndex` memungkinkan
  /// membaca halaman-halaman selanjutnya.)
  Future<List<BookEntity>> getBooksByCategory(String category, {int page = 0});
  Future<BookEntity?> fetchBook(String id);

  /// Ubah id buku (Google volume id / external_id) menjadi uuid di tabel books.
  Future<String?> getBookUuid(String externalId);
  Future<UserBookInteractionEntity?> getUserInteraction(String bookId);
  Future<void> updateInteraction(
    String bookId, {
    int? rating,
    String? review,
    BookReadingStatus? status,
    bool? isBookmarked,
  });

  /// Hapus buku dari library (hapus baris reading_status). Bookmark tidak ikut terhapus.
  Future<void> removeFromLibrary(String bookId);

  /// Semua buku milik user: yang punya status baca dan/atau di-bookmark.
  Future<List<LibraryItemEntity>> getLibrary();

  /// Review semua user untuk satu buku (bookUuid = uuid tabel books).
  Future<List<BookReviewEntity>> getBookReviews(String bookUuid);
}
