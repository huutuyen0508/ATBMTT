import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:uuid/uuid.dart';

import 'pinning.dart';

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
  String? refreshToken;
  Future<void> Function(String accessToken, String? refreshToken)?
  onTokensUpdated;
  Future<void> Function()? onTokensCleared;

  late final HttpClient _client;
  final List<String> _pins;
  final String _baseUrl;
  Future<bool>? _refreshInFlight;

  static const _url = String.fromEnvironment('API_BASE_URL');
  static const _rawPins = String.fromEnvironment('API_CERT_PINS');
  static const _obsoletePin = String.fromEnvironment('API_CERT_PIN_SHA256');

  ExamApi({List<String>? certPins, String? baseUrl})
    : _pins = certPins ?? CertificatePinning.parsePins(_rawPins),
      _baseUrl = baseUrl ?? _url {
    _client = _buildClient(_pins, _baseUrl);
  }

  static SecurityContext? _context() {
    const ca = String.fromEnvironment('DEV_CA_PEM_BASE64');
    if (!kDebugMode || ca.isEmpty) return null;
    return SecurityContext(withTrustedRoots: true)
      ..setTrustedCertificatesBytes(base64Decode(ca));
  }

  /// Enforce SHA-256 certificate pinning during the TLS handshake before any HTTP bytes are sent.
  static HttpClient _buildClient(List<String> pins, String baseUrl) {
    if (pins.isEmpty) {
      return HttpClient(context: _context());
    }
    final expectedHost = Uri.tryParse(baseUrl)?.host.toLowerCase();
    final client = HttpClient(
      context: SecurityContext(withTrustedRoots: false),
    );
    client.badCertificateCallback =
        (X509Certificate cert, String host, int port) {
          if (expectedHost != null &&
              expectedHost.isNotEmpty &&
              host.toLowerCase() != expectedHost) {
            return false;
          }
          final now = DateTime.now().toUtc();
          if (now.isBefore(cert.startValidity.toUtc()) ||
              now.isAfter(cert.endValidity.toUtc())) {
            return false;
          }
          return CertificatePinning.matches(cert.der, pins);
        };
    return client;
  }

  static bool _isSensitivePath(String method, String path) =>
      method == 'POST' &&
      (path == '/auth/logout' ||
          path == '/auth/change-password' ||
          path.endsWith('/sessions') ||
          path.endsWith('/submit'));

  Future<Json> _sendRaw(
    String method,
    String path,
    Json? data, {
    required bool attachBearer,
  }) async {
    if (_pins.isEmpty && (_obsoletePin.isNotEmpty || _rawPins.isNotEmpty)) {
      throw const ApiError(
        0,
        'configuration',
        'Hãy đặt API_CERT_PINS bằng cert_sha256_b64 của chứng chỉ máy chủ.',
      );
    }
    final base = Uri.tryParse(_baseUrl);
    if (base == null || base.scheme != 'https' || base.host.isEmpty) {
      throw const ApiError(
        0,
        'configuration',
        'Cần cấu hình địa chỉ API HTTPS.',
      );
    }
    final uri = base.resolve('/api/v1$path');
    final HttpClientResponse response;
    try {
      final request = await _client
          .openUrl(method, uri)
          .timeout(const Duration(seconds: 7));
      request.followRedirects = false;
      request.headers.set(HttpHeaders.acceptHeader, 'application/json');
      if (attachBearer && token != null) {
        request.headers.set(HttpHeaders.authorizationHeader, 'Bearer $token');
      }
      if (_isSensitivePath(method, path)) {
        request.headers.set('X-Request-Nonce', const Uuid().v4());
        request.headers.set(
          'X-Request-Timestamp',
          DateTime.now().toUtc().toIso8601String(),
        );
      }
      if (data != null) {
        request.headers.contentType = ContentType.json;
        request.write(jsonEncode(data));
      }
      response = await request.close().timeout(const Duration(seconds: 7));
    } on TlsException {
      if (_pins.isNotEmpty) {
        throw const ApiError(
          0,
          'pin_mismatch',
          'Chứng chỉ máy chủ không khớp với khóa bảo mật đã ghim.',
        );
      }
      rethrow;
    }
    if (!CertificatePinning.matches(response.certificate?.der, _pins)) {
      await response.drain<void>().catchError((_) {});
      throw const ApiError(
        0,
        'pin_mismatch',
        'Chứng chỉ máy chủ không khớp với khóa bảo mật đã ghim.',
      );
    }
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

  /// Single-flight refresh lock prevents concurrent 401s from triggering server reuse detection.
  Future<bool> _refreshOnce() {
    final existing = _refreshInFlight;
    if (existing != null) return existing;
    final run = _performRefresh();
    _refreshInFlight = run;
    return run.whenComplete(() {
      if (identical(_refreshInFlight, run)) _refreshInFlight = null;
    });
  }

  Future<bool> _performRefresh() async {
    final currentRefresh = refreshToken;
    if (currentRefresh == null || currentRefresh.isEmpty) return false;
    try {
      final response = await _sendRaw(
        'POST',
        '/auth/refresh',
        {'refresh_token': currentRefresh},
        attachBearer: false,
      );
      final nextAccess = response['access_token'] as String?;
      final nextRefresh = response['refresh_token'] as String?;
      if (nextAccess == null || nextAccess.isEmpty) return false;
      token = nextAccess;
      if (nextRefresh != null && nextRefresh.isNotEmpty) {
        refreshToken = nextRefresh;
      }
      await onTokensUpdated?.call(nextAccess, refreshToken);
      return true;
    } on ApiError catch (failure) {
      if (failure.status == 401) {
        token = null;
        refreshToken = null;
        await onTokensCleared?.call();
      }
      return false;
    } catch (_) {
      return false;
    }
  }

  Future<Json> request(String method, String path, [Json? data]) async {
    final canRefresh =
        path != '/auth/login' &&
        path != '/auth/refresh' &&
        path != '/auth/logout';
    try {
      return await _sendRaw(
        method,
        path,
        data,
        attachBearer: path != '/auth/login' && path != '/auth/refresh',
      );
    } on ApiError catch (failure) {
      if (failure.status == 401 && canRefresh && refreshToken != null) {
        final refreshed = await _refreshOnce();
        if (refreshed) {
          return _sendRaw(method, path, data, attachBearer: true);
        }
      }
      rethrow;
    }
  }

  void close() => _client.close(force: true);
}
