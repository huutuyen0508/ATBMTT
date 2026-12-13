import 'dart:convert';

import 'package:flutter/services.dart';

import 'api.dart';
import 'pinning.dart';

Future<Json> sessionBody(
  MethodChannel channel,
  String exam,
  String device,
  String version, {
  String mode = const String.fromEnvironment(
    'PLAY_INTEGRITY_MODE',
    defaultValue: 'disabled',
  ),
  int project = const int.fromEnvironment('PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER'),
}) async {
  final body = <String, dynamic>{
    'device_id': device,
    'privacy_notice_version': version,
  };
  if (mode == 'disabled') return body;
  if (mode == 'mock') return {...body, 'integrity_token': 'mock-valid'};
  if (mode != 'google' || project <= 0) {
    throw const ApiError(0, 'configuration', 'Cấu hình Play Integrity chưa đúng.');
  }
  const failure = ApiError(0, 'integrity_failed', 'Không thể xác minh thiết bị.');
  final encoded = utf8.encode(jsonEncode([exam, device, version]));
  try {
    final token = await channel.invokeMethod<String>('integrityToken', {
      'project': project,
      'hash': CertificatePinning.fingerprintHex(encoded),
    });
    if (token == null || token.trim().isEmpty) throw failure;
    return {...body, 'integrity_token': token};
  } on PlatformException {
    throw failure;
  }
}
