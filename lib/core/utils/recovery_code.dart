/// Karakter yang dipakai kode pemulihan 2FA. HARUS sama dengan `v_alphabet` di
/// sql/15_mfa_recovery_codes.sql (tanpa I, O, 0, 1 supaya tidak tertukar saat disalin).
const String recoveryCodeAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/// Panjang kode (tanpa tanda hubung).
const int recoveryCodeLength = 10;

/// "abcde-23456" -> "ABCDE23456": huruf besar, tanpa spasi / tanda hubung.
String normalizeRecoveryCode(String input) =>
    input.toUpperCase().replaceAll(RegExp(r'[^A-Z0-9]'), '');

/// "ABCDE23456" -> "ABCDE-23456" (lebih mudah dibaca dan disalin).
String formatRecoveryCode(String code) {
  final clean = normalizeRecoveryCode(code);
  if (clean.length != recoveryCodeLength) return clean;
  return '${clean.substring(0, 5)}-${clean.substring(5)}';
}

/// true kalau [input] (boleh pakai tanda hubung / huruf kecil) bentuknya kode yang sah.
bool isValidRecoveryCode(String input) {
  final clean = normalizeRecoveryCode(input);
  if (clean.length != recoveryCodeLength) return false;
  return clean.split('').every((ch) => recoveryCodeAlphabet.contains(ch));
}
