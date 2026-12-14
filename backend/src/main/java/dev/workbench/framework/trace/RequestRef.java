package dev.workbench.framework.trace;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;

/**
 * 模型单次派发内单个逻辑工具请求块的平台唯一引用。
 *
 * <p>{@code requestRef} 对同一派发同一 {@code responseBlockIndex} 幂等，长度控制在 64 字符内；
 * {@code providerToolCallId} 允许为空或重复，绝不作为全局主键。
 */
public record RequestRef(
    Dispatch dispatch, int responseBlockIndex, String requestRef, String providerToolCallId) {

  public RequestRef {
    if (dispatch == null) throw new IllegalArgumentException("dispatch 不能为空。");
    if (responseBlockIndex < 0)
      throw new IllegalArgumentException("responseBlockIndex 不能为负数：" + responseBlockIndex);
    if (requestRef == null || requestRef.isBlank())
      throw new IllegalArgumentException("requestRef 不能为空。");
    requestRef = requestRef.strip();
    providerToolCallId =
        providerToolCallId == null || providerToolCallId.isBlank()
            ? null
            : providerToolCallId.strip();
  }

  /** 为同一派发内的逻辑响应块生成幂等引用（长度不超过 64 字符）。 */
  public static RequestRef forBlock(
      Dispatch dispatch,
      int responseBlockIndex,
      String providerToolCallId,
      String fallbackSeed) {
    if (dispatch == null) throw new IllegalArgumentException("dispatch 不能为空。");
    String modelCallId = dispatch.modelCallId();
    String id;
    if (modelCallId != null) {
      String candidate =
          "req:" + modelCallId + ":" + dispatch.dispatchOrdinal() + ":" + responseBlockIndex;
      id = candidate.length() <= 64 ? candidate : "req:" + sha256Prefix(candidate, 56);
    } else {
      String seed = fallbackSeed == null || fallbackSeed.isBlank() ? "unbound" : fallbackSeed;
      String raw = seed + ":" + dispatch.dispatchOrdinal() + ":" + responseBlockIndex;
      id = "req:u:" + sha256Prefix(raw, 54);
    }
    return new RequestRef(dispatch, responseBlockIndex, id, providerToolCallId);
  }

  private static String sha256Prefix(String text, int hexLen) {
    try {
      byte[] digest =
          MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8));
      String hex = HexFormat.of().formatHex(digest);
      return hex.substring(0, Math.min(hexLen, hex.length()));
    } catch (NoSuchAlgorithmException e) {
      throw new IllegalStateException(e);
    }
  }
}
