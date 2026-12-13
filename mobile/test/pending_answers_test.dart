import 'dart:convert';
import 'dart:typed_data';

import 'package:atbmtt_mobile/pending_answers.dart';
import 'package:atbmtt_mobile/pinning.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('an older receipt cannot clear a newer pending choice', () {
    final answers = PendingAnswers();
    final first = answers.select('q1', 'a1', 1234);
    final second = answers.select('q1', 'a2', 2345);
    answers.acknowledge(first);
    expect(answers.values, [second]);
    expect(second.elapsedMs, 1234);
    expect(second.id, isNot(first.id));
    answers.acknowledge(second);
    expect(answers.values, isEmpty);
  });

  test('pending answers serialize and restore cleanly from encrypted storage', () {
    final original = PendingAnswers();
    final saved = original.select('q1', 'c2', 1800);
    final encoded = jsonEncode(original.toJsonList());

    final restored = PendingAnswers();
    restored.restoreFromJson(jsonDecode(encoded) as List<dynamic>);
    expect(restored.values, [saved]);
  });

  test('question timers accumulate viewing time when revisiting a question', () {
    var clock = 1000;
    final timers = QuestionTimers(() => clock);
    timers.start('q1');
    clock += 1500;
    timers.switchTo('q2');
    clock += 3000;
    expect(timers.elapsedMsFor('q1'), 1500);
    expect(timers.elapsedMsFor('q2'), 3000);
    timers.switchTo('q1');
    clock += 800;
    expect(timers.elapsedMsFor('q1'), 2300);
    timers.clear();
    expect(timers.elapsedMsFor('q1'), 0);
  });

  test('certificate pinning validates primary, backup, and rejects mismatch', () {
    // Known FIPS 180-4 SHA-256 test vector for "abc":
    // ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad
    final sampleDer = Uint8List.fromList(utf8.encode('abc'));
    final hex = CertificatePinning.fingerprintHex(sampleDer);
    final b64 = CertificatePinning.fingerprintBase64(sampleDer);
    expect(
      hex,
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );

    // Matches primary pin (base64 with sha256/ prefix) or backup pin (hex).
    expect(CertificatePinning.matches(sampleDer, ['sha256/$b64', 'other-pin']), isTrue);
    expect(CertificatePinning.matches(sampleDer, ['other-primary', hex]), isTrue);

    // Rejects mismatched pins or missing certificate when pins are configured.
    expect(CertificatePinning.matches(sampleDer, ['sha256/wrongpin']), isFalse);
    expect(CertificatePinning.matches(null, ['sha256/$b64']), isFalse);
    expect(CertificatePinning.matches(sampleDer, const []), isTrue);
  });
}
