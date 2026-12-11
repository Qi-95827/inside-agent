package dev.workbench.framework.context;

import static org.junit.jupiter.api.Assertions.*;

import java.util.List;
import org.junit.jupiter.api.Test;

/** M4 账单 B：只做确定性的本地前缀对齐，不产生任何厂商账单。 */
class PromptPrefixAnalyzerTest {
  private static final List<String> BASE =
      List.of("system rules", "frozen memory", "tool:a,tool:b", "user:hello");

  @Test
  void firstCallDoesNotFakeZeroPercentOrBreak() {
    var analysis = PromptPrefixAnalyzer.analyze(BASE, null);

    assertTrue(analysis.firstCall());
    assertNull(analysis.localPrefixHitRatio());
    assertNull(analysis.prefixBreakBlockIndex());
    assertEquals(4, analysis.blocks().size());
    assertEquals(64, analysis.prefixSha256().length());
    assertTrue(analysis.blocks().stream().noneMatch(PromptPrefixAnalyzer.Block::matched));
  }

  @Test
  void identicalPrefixIsFullHitAndNoBreak() {
    var first = PromptPrefixAnalyzer.analyze(BASE, null);
    var second = PromptPrefixAnalyzer.analyze(BASE, first.asPrevious());

    assertFalse(second.firstCall());
    assertEquals(1.0, second.localPrefixHitRatio());
    assertNull(second.prefixBreakBlockIndex());
    assertTrue(second.blocks().stream().allMatch(PromptPrefixAnalyzer.Block::matched));
    assertEquals(first.prefixSha256(), second.prefixSha256());
  }

  @Test
  void middleToolChangeReportsFirstBreakIndexAndStopsPrefixCredit() {
    var first = PromptPrefixAnalyzer.analyze(BASE, null);
    var changed =
        List.of("system rules", "frozen memory", "tool:a,tool:c", "user:hello");
    var second = PromptPrefixAnalyzer.analyze(changed, first.asPrevious());

    assertEquals(0.5, second.localPrefixHitRatio());
    assertEquals(2, second.prefixBreakBlockIndex());
    assertTrue(second.blocks().get(0).matched());
    assertTrue(second.blocks().get(1).matched());
    assertFalse(second.blocks().get(2).matched());
    assertFalse(second.blocks().get(3).matched(), "断层之后的巧合相同块也不算前缀命中");
    assertNotEquals(first.prefixSha256(), second.prefixSha256());
  }

  @Test
  void dynamicTailChangeDoesNotBreakStaticPrefix() {
    var first = PromptPrefixAnalyzer.analyze(BASE, null);
    var second =
        PromptPrefixAnalyzer.analyze(
            List.of("system rules", "frozen memory", "tool:a,tool:b", "user:next"),
            first.asPrevious());

    assertEquals(0.75, second.localPrefixHitRatio());
    assertEquals(3, second.prefixBreakBlockIndex());
  }

  @Test
  void exactlyFourBlocksAreRequired() {
    assertThrows(
        IllegalArgumentException.class,
        () -> PromptPrefixAnalyzer.analyze(List.of("only one"), null));
  }
}
