import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';

typedef Json = Map<String, dynamic>;

class ApiError implements Exception {
  final int status;
  final String code;
  final String message;
  const ApiError(this.status, this.code, this.message);

  @override
  String toString() => message;
}

class ExamApi {
  String? token;
  final _client = HttpClient(context: _context());
  static const _url = String.fromEnvironment('API_BASE_URL');

  static SecurityContext? _context() {
    const ca = String.fromEnvironment('DEV_CA_PEM_BASE64');
    if (!kDebugMode || ca.isEmpty) return null;
    return SecurityContext(withTrustedRoots: true)
      ..setTrustedCertificatesBytes(base64Decode(ca));
  }

  Future<Json> request(String method, String path, [Json? data]) async {
    final base = Uri.tryParse(_url);
    if (base == null || base.scheme != 'https' || base.host.isEmpty) {
      throw const ApiError(
        0,
        'configuration',
        'Cần cấu hình địa chỉ API HTTPS.',
      );
    }
    final uri = base.resolve('/api/v1$path');
    final request = await _client
        .openUrl(method, uri)
        .timeout(const Duration(seconds: 7));
    request.followRedirects = false;
    request.headers.set(HttpHeaders.acceptHeader, 'application/json');
    if (token case final value?) {
      request.headers.set(HttpHeaders.authorizationHeader, 'Bearer $value');
    }
    if (data != null) {
      request.headers.contentType = ContentType.json;
      request.write(jsonEncode(data));
    }
    final response = await request.close().timeout(const Duration(seconds: 7));
    final body = await utf8.decoder
        .bind(response)
        .join()
        .timeout(const Duration(seconds: 7));
    final json = body.isNotEmpty
        ? jsonDecode(body) as Json
        : <String, dynamic>{};
    if (response.statusCode < 200 || response.statusCode >= 300) {
      final error = json['error'] as Json?;
      throw ApiError(
        response.statusCode,
        error?['code'] as String? ?? 'http_error',
        error?['message'] as String? ??
            'Máy chủ trả lỗi ${response.statusCode}.',
      );
    }
    return json;
  }

  void close() => _client.close(force: true);
}
