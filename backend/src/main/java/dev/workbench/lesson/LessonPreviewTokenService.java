package dev.workbench.lesson;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.framework.trace.Utf8CodepointChunker;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

/**
 * 服务端签名的预览短期凭据服务（02 §1）：默认有效期 5 分钟，绑定所有者、模板摘要、连接、策略版本与限额，
 * 绝不在载荷中携带密钥，也不落库预览记录。
 */
@Service
public class LessonPreviewTokenService {

  private static final Base64.Encoder B64_ENC = Base64.getUrlEncoder().withoutPadding();
  private static final Base64.Decoder B64_DEC = Base64.getUrlDecoder();

  public record PreviewClaims(
      String ownerId,
      String ownerScopeKey,
      String connectionOwnerId,
      String templateId,
      String templateVersion,
      String templateDigest,
      String connectionId,
      String policyDigest,
      boolean writeEnabled,
      List<String> readPaths,
      List<String> writePaths,
      int maxRounds,
      int maxTools,
      int maxSeconds,
      Long maxCostMicros,
      String locale,
      long issuedAtEpochSec,
      long expiresAtEpochSec) {}

  private final ObjectMapper json;
  private final byte[] hmacKey;
  private final long ttlSeconds;
  private final Clock clock;

  @Autowired
  public LessonPreviewTokenService(
      ObjectMapper json,
      @Value("${workbench.lesson.preview-secret:}") String configuredSecret,
      @Value("${workbench.lesson.preview-ttl-seconds:300}") long ttlSeconds) {
    this(json, configuredSecret, ttlSeconds, Clock.systemUTC());
  }

  public LessonPreviewTokenService(
      ObjectMapper json, String configuredSecret, long ttlSeconds, Clock clock) {
    this.json = json;
    this.ttlSeconds = Math.max(5L, ttlSeconds);
    this.clock = clock == null ? Clock.systemUTC() : clock;
    if (configuredSecret != null && !configuredSecret.isBlank()) {
      this.hmacKey =
          Utf8CodepointChunker.sha256Utf8(configuredSecret).getBytes(StandardCharsets.UTF_8);
    } else {
      byte[] random = new byte[32];
      new SecureRandom().nextBytes(random);
      this.hmacKey = random;
    }
  }

  public record SignedToken(String token, Instant expiresAt, PreviewClaims claims) {}

  public SignedToken issue(
      String ownerId,
      String ownerScopeKey,
      String connectionOwnerId,
      LessonTemplateCatalog.TemplateSpec spec,
      String connectionId,
      String policyDigest,
      LessonTemplateCatalog.LimitsSnapshot limits,
      String locale) {
    Instant now = clock.instant();
    Instant exp = now.plusSeconds(ttlSeconds);
    var claims =
        new PreviewClaims(
            ownerId,
            ownerScopeKey,
            connectionOwnerId,
            spec.templateId(),
            spec.version(),
            spec.templateDigest(),
            connectionId,
            policyDigest,
            spec.writeEnabled(),
            spec.readPaths(),
            spec.writePaths(),
            limits.maxRounds(),
            limits.maxTools(),
            limits.maxSeconds(),
            limits.maxCostMicros(),
            locale,
            now.getEpochSecond(),
            exp.getEpochSecond());
    try {
      byte[] payload = json.writeValueAsBytes(claims);
      String encodedPayload = B64_ENC.encodeToString(payload);
      String sig = sign(encodedPayload);
      return new SignedToken(encodedPayload + "." + sig, exp, claims);
    } catch (Exception e) {
      throw new IllegalStateException("无法签发预览凭据。", e);
    }
  }

  /**
   * 仅验证签名与主体匹配（允许已过期），供按 Idempotency-Key 找回原记录时先核身份与摘要。
   */
  public PreviewClaims verifySignatureAndOwner(String token, String currentOwnerId) {
    if (token == null || token.isBlank()) {
      throw new LessonDtos.LessonException(409, "PREVIEW_STALE", "缺少预览凭据，请重新预览后启动。");
    }
    int dot = token.indexOf('.');
    if (dot <= 0 || dot >= token.length() - 1) {
      throw new LessonDtos.LessonException(409, "PREVIEW_STALE", "预览凭据格式无效，请重新预览。");
    }
    String encodedPayload = token.substring(0, dot);
    String providedSig = token.substring(dot + 1);
    String expectedSig = sign(encodedPayload);
    if (!MessageDigest.isEqual(
        providedSig.getBytes(StandardCharsets.UTF_8),
        expectedSig.getBytes(StandardCharsets.UTF_8))) {
      throw new LessonDtos.LessonException(409, "PREVIEW_STALE", "预览凭据签名无效或已失效，请重新预览。");
    }
    PreviewClaims claims;
    try {
      byte[] payload = B64_DEC.decode(encodedPayload);
      claims = json.readValue(payload, PreviewClaims.class);
    } catch (Exception e) {
      throw new LessonDtos.LessonException(409, "PREVIEW_STALE", "预览凭据无法解析，请重新预览。");
    }
    if (claims == null
        || currentOwnerId == null
        || !currentOwnerId.equals(claims.ownerId())) {
      throw new LessonDtos.LessonException(409, "PREVIEW_STALE", "预览凭据与当前账号不匹配，请重新预览。");
    }
    return claims;
  }

  public boolean isExpired(PreviewClaims claims) {
    return claims == null || clock.instant().getEpochSecond() > claims.expiresAtEpochSec();
  }

  public String requestDigest(String rawPreviewToken) {
    return Utf8CodepointChunker.sha256Utf8(rawPreviewToken == null ? "" : rawPreviewToken);
  }

  private String sign(String encodedPayload) {
    try {
      Mac mac = Mac.getInstance("HmacSHA256");
      mac.init(new SecretKeySpec(hmacKey, "HmacSHA256"));
      byte[] digest = mac.doFinal(encodedPayload.getBytes(StandardCharsets.UTF_8));
      return B64_ENC.encodeToString(digest);
    } catch (GeneralSecurityException e) {
      throw new IllegalStateException("HMAC 计算失败。", e);
    }
  }
}
