package dev.workbench.delivery.reader;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.Base64;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import dev.workbench.store.TeachingSnapshot;

/**
 * 教学快照的不透明认证令牌。
 *
 * <p>与游标 HMAC 使用同一密钥体系但派生独立子密钥，规范编码绑定主体、授权范围（由主体作用域与 run 体现）、run、焦点、
 * 模式、实际事实指纹、两条水位、schema 与规则版本。令牌只含定长摘要，不携带可读声明；服务端每次重新鉴权并加载事实。
 */
final class TeachingSnapshotTokenService {
  private static final String PURPOSE = "insideagent.teaching.snapshot.token.v1";
  private final byte[] derivedKey;

  TeachingSnapshotTokenService(byte[] baseKey) {
    this.derivedKey = derive(baseKey);
  }

  String issue(
      String principal,
      TeachingSnapshot snapshot,
      String factFingerprint,
      TeachingGenerator.Focus focus,
      String mode) {
    String canonical =
        TeachingCodec.join(
            PURPOSE,
            "schema=" + TeachingGenerator.SCHEMA,
            "rules=" + TeachingGenerator.RULE_SET_VERSION,
            "principal=" + safe(principal),
            "run=" + snapshot.run().id(),
            "focus=" + focus.kind().name(),
            "action=" + safe(focus.actionId()),
            "branch=" + safe(focus.branchId()),
            "mode=" + safe(mode),
            "evidenceVersion=" + snapshot.evidenceVersion(),
            "lastRunSeq=" + snapshot.lastRunSeq(),
            "facts=" + factFingerprint);
    return Base64.getUrlEncoder()
        .withoutPadding()
        .encodeToString(hmac(derivedKey, canonical.getBytes(StandardCharsets.UTF_8)));
  }

  boolean matches(String candidate, String expected) {
    if (candidate == null || expected == null) return false;
    return MessageDigest.isEqual(
        candidate.getBytes(StandardCharsets.UTF_8), expected.getBytes(StandardCharsets.UTF_8));
  }

  private static byte[] derive(byte[] baseKey) {
    return hmac(baseKey == null ? new byte[0] : baseKey, PURPOSE.getBytes(StandardCharsets.UTF_8));
  }

  private static byte[] hmac(byte[] key, byte[] payload) {
    try {
      Mac mac = Mac.getInstance("HmacSHA256");
      mac.init(new SecretKeySpec(key.length == 0 ? new byte[] {0} : key, "HmacSHA256"));
      return mac.doFinal(payload);
    } catch (GeneralSecurityException unavailable) {
      throw new IllegalStateException("HmacSHA256 不可用。", unavailable);
    }
  }

  private static String safe(String value) {
    return value == null ? "" : value;
  }
}
