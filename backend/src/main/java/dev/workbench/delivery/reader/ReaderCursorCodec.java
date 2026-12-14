package dev.workbench.delivery.reader;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.Base64;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * 阅读器不透明游标编解码器（03 §2）：
 * 签名绑定主体、运行、过滤摘要、快照水位、边界位置与过期时间，绝不携带正文或检索词。
 */
final class ReaderCursorCodec {
  private static final long DEFAULT_TTL_SECONDS = 3600L;

  private final ObjectMapper json;
  private final byte[] secretKey;

  ReaderCursorCodec(ObjectMapper json, byte[] secretKey) {
    this.json = json;
    this.secretKey = secretKey;
  }

  record CursorPayload(
      String kind,
      String principal,
      String runId,
      String filterDigest,
      long evidenceVersion,
      long position,
      long expiresAtEpochSec) {}

  static final class InvalidCursorException extends RuntimeException {
    private final String code;

    InvalidCursorException(String code, String message) {
      super(message);
      this.code = code;
    }

    String code() {
      return code;
    }
  }

  String encode(
      String kind,
      String principal,
      String runId,
      String filterDigest,
      long evidenceVersion,
      long position) {
    try {
      var payload =
          new CursorPayload(
              kind,
              principal == null ? "" : principal,
              runId,
              filterDigest == null ? "" : filterDigest,
              evidenceVersion,
              position,
              Instant.now().getEpochSecond() + DEFAULT_TTL_SECONDS);
      byte[] body = json.writeValueAsBytes(payload);
      String bodyB64 = Base64.getUrlEncoder().withoutPadding().encodeToString(body);
      String sigB64 = sign(bodyB64);
      return bodyB64 + "." + sigB64;
    } catch (Exception e) {
      throw new IllegalStateException("游标编码失败。", e);
    }
  }

  CursorPayload decodeAndVerify(
      String token,
      String expectedKind,
      String expectedPrincipal,
      String expectedRunId,
      String expectedFilterDigest,
      long currentEvidenceVersion) {
    if (token == null || token.isBlank())
      throw new InvalidCursorException("CURSOR_INVALID", "游标不能为空。");
    int dot = token.indexOf('.');
    if (dot <= 0 || dot >= token.length() - 1)
      throw new InvalidCursorException("CURSOR_INVALID", "游标格式无效。");
    String bodyB64 = token.substring(0, dot);
    String sigB64 = token.substring(dot + 1);
    String expectedSig = sign(bodyB64);
    if (!MessageDigest.isEqual(
        sigB64.getBytes(StandardCharsets.US_ASCII),
        expectedSig.getBytes(StandardCharsets.US_ASCII))) {
      throw new InvalidCursorException("CURSOR_INVALID", "游标签名无效或已被篡改。");
    }
    CursorPayload payload;
    try {
      byte[] raw = Base64.getUrlDecoder().decode(bodyB64);
      payload = json.readValue(raw, CursorPayload.class);
    } catch (Exception e) {
      throw new InvalidCursorException("CURSOR_INVALID", "游标载荷无效。");
    }
    if (!expectedKind.equals(payload.kind())
        || !safe(expectedPrincipal).equals(payload.principal())
        || !expectedRunId.equals(payload.runId())
        || !safe(expectedFilterDigest).equals(payload.filterDigest())) {
      throw new InvalidCursorException("CURSOR_MISMATCH", "游标归属或过滤条件与当前请求不匹配。");
    }
    if (Instant.now().getEpochSecond() > payload.expiresAtEpochSec()) {
      throw new InvalidCursorException("CURSOR_EXPIRED", "游标已过期，请重新定位。");
    }
    if ("ACTIONS".equals(expectedKind) && payload.evidenceVersion() != currentEvidenceVersion) {
      throw new InvalidCursorException("SNAPSHOT_CHANGED", "运行证据已推进，请按原动作重新定位。");
    }
    return payload;
  }

  private String sign(String bodyB64) {
    try {
      Mac mac = Mac.getInstance("HmacSHA256");
      mac.init(new SecretKeySpec(secretKey, "HmacSHA256"));
      byte[] sig = mac.doFinal(bodyB64.getBytes(StandardCharsets.UTF_8));
      return Base64.getUrlEncoder().withoutPadding().encodeToString(sig);
    } catch (Exception e) {
      throw new IllegalStateException("HMAC-SHA256 不可用。", e);
    }
  }

  static String filterDigest(String... parts) {
    try {
      String joined = String.join("|", parts);
      byte[] hash =
          MessageDigest.getInstance("SHA-256").digest(joined.getBytes(StandardCharsets.UTF_8));
      return Base64.getUrlEncoder().withoutPadding().encodeToString(hash).substring(0, 16);
    } catch (Exception e) {
      return "";
    }
  }

  private static String safe(String v) {
    return v == null ? "" : v;
  }
}
