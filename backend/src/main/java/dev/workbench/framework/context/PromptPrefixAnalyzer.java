package dev.workbench.framework.context;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Objects;

/**
 * 无状态 Prompt 前缀对齐分析器：只依赖 JDK，不做 I/O、不依赖业务/持久化/SDK。
 *
 * <p>稳定块固定为 {@code [SystemRules, FrozenMemorySnapshot, SortedToolSchemas, DynamicMessages]}。
 * 工具 Schema 必须由调用方先按工具名字典序排序；本类只负责逐块 SHA-256 与相邻调用的前缀比较。
 * 首轮没有前序时 {@code localPrefixHitRatio} 与 {@code prefixBreakBlockIndex} 均为 null，并明确
 * {@code firstCall=true}，绝不伪造 0% 命中或断层。
 */
public final class PromptPrefixAnalyzer {
  public static final int BLOCK_COUNT = 4;
  public static final List<String> BLOCK_NAMES =
      List.of("SystemRules", "FrozenMemorySnapshot", "SortedToolSchemas", "DynamicMessages");

  private PromptPrefixAnalyzer() {}

  /** 单块摘要与是否仍处于公共前缀内。 */
  public record Block(int index, String name, String sha256, boolean matched) {}

  /** 上一轮调用的不可变前缀指纹，供下一次比较。 */
  public record Previous(String prefixSha256, List<String> blockSha256) {
    public Previous {
      blockSha256 = List.copyOf(blockSha256);
    }
  }

  /** 本轮结果；firstCall=true 时 ratio/breakIndex 为 null。 */
  public record Analysis(
      String prefixSha256,
      Double localPrefixHitRatio,
      Integer prefixBreakBlockIndex,
      boolean firstCall,
      List<Block> blocks) {
    public Analysis {
      blocks = List.copyOf(blocks);
    }

    public Previous asPrevious() {
      return new Previous(prefixSha256, blocks.stream().map(Block::sha256).toList());
    }
  }

  /**
   * 计算本轮前缀指纹并与上一轮比较。
   *
   * @param blocks 必须恰好 4 块，顺序即稳定块顺序；缺失块用空串表达
   * @param previous 上一轮结果，首轮传 null
   */
  public static Analysis analyze(List<String> blocks, Previous previous) {
    if (blocks == null || blocks.size() != BLOCK_COUNT) {
      throw new IllegalArgumentException("Prompt 前缀必须恰好包含 4 个稳定块。");
    }
    List<String> hashes = new ArrayList<>(BLOCK_COUNT);
    for (int index = 0; index < BLOCK_COUNT; index++) {
      hashes.add(sha256(Objects.requireNonNullElse(blocks.get(index), "")));
    }
    String prefixSha256 = sha256(canonical(hashes));
    boolean firstCall = previous == null;
    Double ratio = null;
    Integer breakIndex = null;
    List<Block> result = new ArrayList<>(BLOCK_COUNT);
    if (!firstCall) {
      int matched = 0;
      while (matched < BLOCK_COUNT
          && matched < previous.blockSha256().size()
          && hashes.get(matched).equals(previous.blockSha256().get(matched))) {
        matched++;
      }
      ratio = matched / (double) BLOCK_COUNT;
      if (matched < BLOCK_COUNT) breakIndex = matched;
    }
    boolean inPrefix = !firstCall;
    for (int index = 0; index < BLOCK_COUNT; index++) {
      boolean matched = inPrefix
          && index < previous.blockSha256().size()
          && hashes.get(index).equals(previous.blockSha256().get(index));
      if (inPrefix && !matched) inPrefix = false;
      result.add(new Block(index, BLOCK_NAMES.get(index), hashes.get(index), matched));
    }
    return new Analysis(prefixSha256, ratio, breakIndex, firstCall, result);
  }

  public static String sha256(String value) {
    try {
      return HexFormat.of()
          .formatHex(
              MessageDigest.getInstance("SHA-256")
                  .digest(value.getBytes(StandardCharsets.UTF_8)));
    } catch (NoSuchAlgorithmException e) {
      throw new IllegalStateException("JVM 缺少 SHA-256。", e);
    }
  }

  private static String canonical(List<String> hashes) {
    return String.join("\n", hashes);
  }
}
