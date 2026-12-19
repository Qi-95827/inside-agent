package dev.workbench.delivery.reader;

import dev.workbench.delivery.reader.TeachingDtos.ChoiceDto;
import dev.workbench.delivery.reader.TeachingDtos.KeyedDto;
import dev.workbench.delivery.reader.TeachingDtos.PromptDto;
import dev.workbench.delivery.reader.TeachingDtos.SlotDto;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 题目编译：等权选项、稳定且不固定首位的顺序、独立作答用的中性标签与服务端保留的判分依据。
 *
 * <p>选项 ID 只由语义键派生，不含“正确/错误”；正确项不由传入顺序决定，位置只由稳定摘要决定。
 */
final class TeachingPromptSupport {
  private TeachingPromptSupport() {}

  record Option(
      String semanticKey,
      String labelKey,
      List<SlotDto> labelSlots,
      List<String> materialIds,
      List<String> materialBasisIds) {
    Option {
      labelSlots = labelSlots == null ? List.of() : List.copyOf(labelSlots);
      materialIds = materialIds == null ? List.of() : List.copyOf(materialIds);
      materialBasisIds = materialBasisIds == null ? List.of() : List.copyOf(materialBasisIds);
    }
  }

  record Plan(
      String promptId,
      String correctChoiceId,
      Integer expectedCount,
      List<KeyedDto> correctExplanation,
      Map<String, List<KeyedDto>> wrongExplanationByChoiceId,
      List<KeyedDto> compareWrongExplanation,
      List<KeyedDto> revealExplanation,
      List<String> highlightBasisIds,
      Map<String, List<String>> wrongHighlightByChoiceId,
      Set<String> allowedChoiceIds) {
    Plan {
      correctExplanation = correctExplanation == null ? List.of() : List.copyOf(correctExplanation);
      wrongExplanationByChoiceId =
          wrongExplanationByChoiceId == null ? Map.of() : Map.copyOf(wrongExplanationByChoiceId);
      compareWrongExplanation =
          compareWrongExplanation == null ? List.of() : List.copyOf(compareWrongExplanation);
      revealExplanation = revealExplanation == null ? List.of() : List.copyOf(revealExplanation);
      highlightBasisIds = highlightBasisIds == null ? List.of() : List.copyOf(highlightBasisIds);
      wrongHighlightByChoiceId =
          wrongHighlightByChoiceId == null ? Map.of() : Map.copyOf(wrongHighlightByChoiceId);
      allowedChoiceIds = allowedChoiceIds == null ? Set.of() : Set.copyOf(allowedChoiceIds);
    }
  }

  record Pair(Plan plan, PromptDto guided, PromptDto independent) {}

  static Pair build(
      String semanticBase,
      String ruleVersion,
      String intent,
      KeyedDto question,
      List<Option> options,
      String correctSemanticKey,
      Integer expectedCount,
      List<KeyedDto> correctExplanation,
      Map<String, List<KeyedDto>> wrongBySemanticKey,
      List<KeyedDto> compareWrongExplanation,
      List<KeyedDto> revealExplanation,
      List<String> highlightBasisIds) {
    if (options != null && options.size() > 3) {
      throw new IllegalArgumentException("教学题目选项数量必须保持有界。");
    }
    var source = options == null ? List.<Option>of() : new ArrayList<>(options);
    // 稳定顺序：由题目语义（而不是正确项或传入次序）摘要决定，因此正确项不固定在第一项。
    source.sort(
        Comparator.comparing(
            option ->
                TeachingCodec.sha256(
                    TeachingCodec.join("teaching.option-order.v1", semanticBase, option.semanticKey()))));
    var semanticList = new StringBuilder();
    for (var option : source) semanticList.append(option.semanticKey()).append(',');
    String promptId =
        "q_"
            + TeachingCodec.shortHash(
                32,
                "teaching.prompt.v1",
                semanticBase,
                intent,
                ruleVersion,
                semanticList.toString(),
                expectedCount == null ? "" : Integer.toString(expectedCount));
    var guidedChoices = new ArrayList<ChoiceDto>();
    var independentChoices = new ArrayList<ChoiceDto>();
    var wrongByChoice = new LinkedHashMap<String, List<KeyedDto>>();
    var wrongHighlight = new LinkedHashMap<String, List<String>>();
    var allowedIds = new LinkedHashSet<String>();
    String correctChoiceId = null;
    for (int index = 0; index < source.size(); index++) {
      var option = source.get(index);
      String choiceId =
          "opt_"
              + TeachingCodec.shortHash(
                  16, "teaching.choice-id.v1", semanticBase, option.semanticKey());
      allowedIds.add(choiceId);
      guidedChoices.add(
          new ChoiceDto(
              choiceId,
              new KeyedDto(option.labelKey(), option.labelSlots()),
              option.materialIds()));
      independentChoices.add(
          new ChoiceDto(
              choiceId,
              new KeyedDto("teaching.choice.option." + (index + 1), List.of()),
              option.materialIds()));
      if (option.semanticKey().equals(correctSemanticKey)) correctChoiceId = choiceId;
      if (!option.semanticKey().equals(correctSemanticKey)) {
        var wrong = wrongBySemanticKey == null ? null : wrongBySemanticKey.get(option.semanticKey());
        if (wrong != null) wrongByChoice.put(choiceId, List.copyOf(wrong));
        if (!option.materialBasisIds().isEmpty()) wrongHighlight.put(choiceId, option.materialBasisIds());
      }
    }
    if (correctSemanticKey != null && correctChoiceId == null) {
      throw new IllegalArgumentException("正确选项必须来自当前题目的等权候选。");
    }
    var guided = new PromptDto(promptId, intent, question, guidedChoices);
    var independent = new PromptDto(promptId, intent, question, independentChoices);
    var plan =
        new Plan(
            promptId,
            correctChoiceId,
            expectedCount,
            correctExplanation,
            wrongByChoice,
            compareWrongExplanation,
            revealExplanation,
            highlightBasisIds,
            wrongHighlight,
            allowedIds);
    return new Pair(plan, guided, independent);
  }
}
