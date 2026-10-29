import 'package:flutter_test/flutter_test.dart';
import 'package:intertwined/core/utils/recovery_code.dart';

void main() {
  test('normalize ignores case, dashes and spaces', () {
    expect(normalizeRecoveryCode('abcde-23456'), 'ABCDE23456');
    expect(normalizeRecoveryCode(' ABCDE 23456 '), 'ABCDE23456');
  });

  test('format puts a dash in the middle of a full code', () {
    expect(formatRecoveryCode('ABCDE23456'), 'ABCDE-23456');
    expect(formatRecoveryCode('abcde-23456'), 'ABCDE-23456');
  });

  test('format leaves incomplete input without a dash', () {
    expect(formatRecoveryCode('ABC'), 'ABC');
  });

  test('valid codes are accepted however they are typed', () {
    expect(isValidRecoveryCode('ABCDE-23456'), isTrue);
    expect(isValidRecoveryCode('abcde23456'), isTrue);
  });

  test('wrong length is rejected', () {
    expect(isValidRecoveryCode(''), isFalse);
    expect(isValidRecoveryCode('ABCDE-2345'), isFalse);
    expect(isValidRecoveryCode('ABCDE-234567'), isFalse);
  });

  test('characters outside the alphabet (I, O, 0, 1) are rejected', () {
    expect(isValidRecoveryCode('ABCDE-2345O'), isFalse);
    expect(isValidRecoveryCode('ABCDE-23451'), isFalse);
    expect(isValidRecoveryCode('IBCDE-23456'), isFalse);
    expect(isValidRecoveryCode('ABCDE-23450'), isFalse);
  });

  test('the alphabet has 32 distinct characters (needed for unbiased generation)', () {
    expect(recoveryCodeAlphabet.length, 32);
    expect(recoveryCodeAlphabet.split('').toSet().length, 32);
  });
}
