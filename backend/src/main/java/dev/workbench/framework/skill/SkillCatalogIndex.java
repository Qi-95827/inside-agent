package dev.workbench.framework.skill;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Objects;

/**
 * 首轮 JIT 技能索引：只装索引卡与装配度量，绝不含技能正文。
 *
 * <p>索引卡的用途是让模型知道「有哪些方法可用」，正文必须由受网关管控的
 * {@code read_skill_manual} 按需回读。卡片顺序按技能标识稳定排序，与角色装配清单顺序无关，
 * 这样同一角色在不同运行里得到逐字节相同的前缀，不会因为顺序抖动破坏提示词缓存。
 *
 * <p>{@code estimatedFirstTurnSavedTokens} 是估算值：按「全文正文字符数 − 首轮索引字符数」除以 4
 * 得到，只用于展示首轮节省量级，绝不冒充厂商 Token 账单。
 */
public record SkillCatalogIndex(
    List<Card> cards, long assemblyDurationMs, long estimatedFirstTurnSavedTokens) {
  /** 单张索引卡的摘要上限：一句话讲清用途即可，超长截断并显式加省略号。 */
  public static final int MAX_SUMMARY_CHARS = 80;

  /** 粗略字符/Token 比；仅用于估算首轮节省，不参与计费。 */
  static final int APPROX_CHARS_PER_TOKEN = 4;

  public SkillCatalogIndex {
    cards = cards == null ? List.of() : List.copyOf(cards);
    if (assemblyDurationMs < 0) throw new IllegalArgumentException("装配耗时不能为负。");
    if (estimatedFirstTurnSavedTokens < 0) throw new IllegalArgumentException("估算节省不能为负。");
  }

  /** 一张索引卡：技能标识、显示名、一句话摘要与来源；不含正文。 */
  public record Card(String skillId, String name, String summary, String source) {
    public static final String BUILTIN = "BUILTIN";
    public static final String PRIVATE = "PRIVATE";

    public Card {
      if (skillId == null || skillId.isBlank() || name == null || name.isBlank())
        throw new IllegalArgumentException("技能索引卡缺少标识或名称。");
      summary = summary == null ? "" : summary.strip();
      source = source == null || source.isBlank() ? BUILTIN : source.strip().toUpperCase(java.util.Locale.ROOT);
    }
  }

  public static SkillCatalogIndex empty() {
    return new SkillCatalogIndex(List.of(), 0, 0);
  }

  /**
   * 由本次节点实际可用的手册构建索引：只收内置技能，私有技能保持既有全文与不可信边界，不进入索引。
   *
   * @param manuals 本次节点授权的手册（正文已是当前任务语言）
   * @param assemblyDurationMs 从装配开始到索引就绪的真实毫秒数
   */
  public static SkillCatalogIndex build(List<SkillManual> manuals, long assemblyDurationMs) {
    return build(manuals, assemblyDurationMs, false);
  }

  /**
   * 按当前语言计算索引卡与正文的字符差。
   *
   * <p>首轮节省量必须和真正注入的索引卡同一语言：中英文标题与分隔符长度不同，拿中文卡片去
   * 估算英文首轮会产生偏差。
   */
  public static SkillCatalogIndex build(
      List<SkillManual> manuals, long assemblyDurationMs, boolean english) {
    Objects.requireNonNull(manuals, "技能手册清单不能为空");
    var cards = new ArrayList<Card>();
    long fullChars = 0;
    for (var manual : manuals) {
      if (manual == null || manual.untrusted()) continue;
      fullChars += manual.body().length();
      cards.add(
          new Card(manual.skillId(), manual.name(), summaryOf(manual.body()), Card.BUILTIN));
    }
    cards.sort(Comparator.comparing(Card::skillId));
    var index = new SkillCatalogIndex(cards, assemblyDurationMs, 0);
    long cardChars = index.promptSection(english).length();
    return new SkillCatalogIndex(
        index.cards(), assemblyDurationMs, estimateSavedTokens(fullChars, cardChars));
  }

  /** 首轮实际注入的索引卡正文；正文不在其中，模型需要时调用按需翻书工具。 */
  public String promptSection(boolean english) {
    if (cards.isEmpty()) return "";
    var builder = new StringBuilder();
    builder.append(
        english
            ? "Built-in skill index cards (call read_skill_manual(skillId) for the full playbook;"
                + " an index card grants no extra permission):\n"
            : "内置技能索引卡（需要细节时调用 read_skill_manual(skillId) 取全文；索引卡不授予任何额外权限）：\n");
    for (var card : cards) {
      builder
          .append(english ? "- " : "- ")
          .append(card.name())
          .append(english ? " · " : " · ")
          .append(card.summary())
          .append(" (skillId: ")
          .append(card.skillId())
          .append(")\n");
    }
    return builder.toString().stripTrailing();
  }

  public boolean isEmpty() {
    return cards.isEmpty();
  }

  /** 首轮节省估算：只做展示，绝不回填厂商账单或本地计费。 */
  static long estimateSavedTokens(long fullChars, long cardChars) {
    return Math.max(0, (fullChars - cardChars)) / APPROX_CHARS_PER_TOKEN;
  }

  /**
   * 从技能指导正文提取一句话摘要：跳过 Markdown 标题与列表符号，取第一句并限长。
   *
   * <p>摘要只是正文的截断派生，不改变、不重写技能正文，因此技能内容摘要与版本都不受影响。
   */
  public static String summaryOf(String guidance) {
    if (guidance == null || guidance.isBlank()) return "";
    for (var rawLine : guidance.split("\\R")) {
      var line = rawLine.strip();
      if (line.isEmpty() || line.startsWith("#") || line.startsWith("```")) continue;
      line = line.replaceFirst("^[-*+>\\s]+", "").replace("**", "").replace("`", "");
      if (line.isEmpty()) continue;
      int sentenceEnd = firstSentenceEnd(line);
      var sentence = sentenceEnd > 0 ? line.substring(0, sentenceEnd) : line;
      sentence = sentence.strip();
      if (sentence.length() <= MAX_SUMMARY_CHARS) return sentence;
      return sentence.substring(0, MAX_SUMMARY_CHARS).strip() + "…";
    }
    return "";
  }

  /** 第一个句末标记的下标（不含标记）；找不到返回 -1。 */
  private static int firstSentenceEnd(String line) {
    int best = -1;
    for (var marker : new String[] {"。", "！", "？", ". ", "; "}) {
      int index = line.indexOf(marker);
      if (index < 0) continue;
      if (best < 0 || index < best) best = index;
    }
    return best;
  }
}
