/// Menyiapkan teks pengguna untuk dipakai di dalam pola LIKE / ILIKE.
///
/// `%` dan `_` adalah wildcard di LIKE. Username boleh berisi `_` (mis. "john_doe"),
/// jadi karakter itu harus dicocokkan apa adanya: di-escape dengan `\`, bukan dibuang.
/// Karakter `\` sendiri juga di-escape.
String escapeLikePattern(String input) {
  return input
      .replaceAll(r'\', r'\\')
      .replaceAll('%', r'\%')
      .replaceAll('_', r'\_');
}
