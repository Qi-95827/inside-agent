package dev.workbench.delivery.reader;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * B1 命令决策令牌签发与验签器（02 §4）：
 * 绑定主体、运行、对象类型、目标 ID、所见版本号、参数摘要、策略摘要与过期时间。
 * 令牌仅用于防陈旧/防篡改条件校验，绝不替代服务端权限校验。
 */
final class ReaderDecisionTokenService {
  private final byte[] hmacKey;

  ReaderDecisionTokenService(byte[] hmacKey) {
    this.hmacKey = hmacKey.clone();
  }

  String sign(
      String principal,
      String runId,
      String kind,
      String targetId,
      int expectedRevision,
      String argsDigest,
      String policyDigest,
      Instant expiresAt) {
    String payload =
        String.join(
            "|",
            safe(principal),
            safe(runId),
            safe(kind),
            safe(targetId),
            Integer.toString(expectedRevision),
            safe(argsDigest),
            safe(policyDigest),
            Long.toString(expiresAt.getEpochSecond()));
    String encoded =
        Base64.getUrlEncoder()
            .withoutPadding()
            .encodeToString(payload.getBytes(StandardCharsets.UTF_8));
    return encoded + "." + hmacHex(encoded);
  }

  void verify(
      String token,
      String principal,
      String runId,
      String kind,
      String targetId,
      int expectedRevision,
      String argsDigest,
      String policyDigest) {
    if (token == null || token.isBlank()) {
      throw new StaleDecisionException("缺少 decisionToken，不能提交条件命令。");
    }
    int dot = token.indexOf('.');
    if (dot <= 0 || dot >= token.length() - 1) {
      throw new StaleDecisionException("decisionToken 格式无效。");
    }
    String encoded = token.substring(0, dot);
    String sig = token.substring(dot + 1);
    String expectedSig = hmacHex(encoded);
    if (!MessageDigest.isEqual(
        sig.getBytes(StandardCharsets.UTF_8), expectedSig.getBytes(StandardCharsets.UTF_8))) {
      throw new StaleDecisionException("decisionToken 签名校验失败。");
    }
    String raw =
        new String(Base64.getUrlDecoder().decode(encoded), StandardCharsets.UTF_8);
    String[] parts = raw.split("\\|", -1);
    if (parts.length != 8) {
      throw new StaleDecisionException("decisionToken 结构无效。");
    }
    if (!safe(principal).equals(parts[0])
        || !safe(runId).equals(parts[1])
        || !safe(kind).equals(parts[2])
        || !safe(targetId).equals(parts[3])
        || !Integer.toString(expectedRevision).equals(parts[4])
        || !safe(argsDigest).equals(parts[5])
        || !safe(policyDigest).equals(parts[6])) {
      throw new StaleDecisionException("所见版本、主体、参数或策略摘要已过期，请刷新待办后重试。");
    }
    long exp;
    try {
      exp = Long.parseLong(parts[7]);
    } catch (NumberFormatException e) {
      throw new StaleDecisionException("decisionToken 过期时间无效。");
    }
    if (Instant.now().getEpochSecond() > exp) {
      throw new StaleDecisionException("decisionToken 已过期，请重新拉取待办状态。");
    }
  }

  static String sha256Hex(String value) {
    try {
      byte[] hash =
          MessageDigest.getInstance("SHA-256")
              .digest((value == null ? "" : value).getBytes(StandardCharsets.UTF_8));
      return HexFormat.of().formatHex(hash);
    } catch (Exception e) {
      throw new IllegalStateException("SHA-256 不可用。", e);
    }
  }

  private String hmacHex(String value) {
    try {
      Mac mac = Mac.getInstance("HmacSHA256");
      mac.init(new SecretKeySpec(hmacKey, "HmacSHA256"));
      return HexFormat.of().formatHex(mac.doFinal(value.getBytes(StandardCharsets.UTF_8)));
    } catch (Exception e) {
      throw new IllegalStateException("HMAC 计算失败。", e);
    }
  }

  private static String safe(String s) {
    return s == null ? "" : s.replace("|", "_");
  }

  static final class StaleDecisionException extends RuntimeException {
    StaleDecisionException(String message) {
      super(message);
    }
  }
}
