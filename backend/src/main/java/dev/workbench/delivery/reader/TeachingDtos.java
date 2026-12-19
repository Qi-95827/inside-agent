package dev.workbench.delivery.reader;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonInclude.Include;
import dev.workbench.delivery.reader.ReaderDtos.FieldAnchorDto;
import dev.workbench.delivery.reader.ReaderDtos.ScopeDto;
import dev.workbench.delivery.reader.ReaderDtos.SnapshotWatermarkDto;
import java.util.List;

/**
 * InsideAgent 2.2 教学对照公共传输契约（详细设计 03 §1.1）。
 *
 * <p>只传语义键、类型化槽位、引用与反馈，不下发正确选项、内部权威等级或可推断答案的编号。运行文本只作为槽位值， 从不作为词典键。可选字段缺省时省略；集合字段缺省时返回空数组。
 */
public final class TeachingDtos {
  private TeachingDtos() {}

  @JsonInclude(Include.NON_NULL)
  public record FocusDto(String kind, String actionId, String branchId) {}

  @JsonInclude(Include.NON_NULL)
  public record SlotDto(String name, String kind, String value, List<String> basisIds) {
    public SlotDto {
      basisIds = basisIds == null ? List.of() : List.copyOf(basisIds);
    }
  }

  @JsonInclude(Include.NON_NULL)
  public record KeyedDto(String key, List<SlotDto> slots) {
    public KeyedDto {
      slots = slots == null ? List.of() : List.copyOf(slots);
    }
  }

  @JsonInclude(Include.NON_NULL)
  public record BasisDto(
      String id,
      String actionId,
      int actionRevision,
      ScopeDto scope,
      String kind,
      String occurrenceId,
      FieldAnchorDto anchor,
      List<String> innerPath,
      String precision,
      String representation,
      String coverage) {
    public BasisDto {
      innerPath = innerPath == null ? null : List.copyOf(innerPath);
    }
  }

  @JsonInclude(Include.NON_NULL)
  public record MaterialDto(
      String id,
      String role,
      KeyedDto caption,
      KeyedDto preview,
      List<String> basisIds,
      String openAs) {
    public MaterialDto {
      basisIds = basisIds == null ? List.of() : List.copyOf(basisIds);
    }
  }

  @JsonInclude(Include.NON_NULL)
  public record ChoiceDto(String id, KeyedDto label, List<String> materialIds) {
    public ChoiceDto {
      materialIds = materialIds == null ? List.of() : List.copyOf(materialIds);
    }
  }

  @JsonInclude(Include.NON_NULL)
  public record PromptDto(String id, String intent, KeyedDto question, List<ChoiceDto> choices) {
    public PromptDto {
      choices = choices == null ? List.of() : List.copyOf(choices);
    }
  }

  @JsonInclude(Include.NON_NULL)
  public record SummaryDto(String cardId, String ruleKey, KeyedDto title, String anchorActionId) {}

  @JsonInclude(Include.NON_NULL)
  public record TeachingCardDto(
      String cardId,
      String ruleKey,
      KeyedDto title,
      String anchorActionId,
      String ruleVersion,
      List<MaterialDto> materials,
      List<BasisDto> bases,
      String relation,
      String dispatch,
      List<KeyedDto> facts,
      List<KeyedDto> limits,
      List<String> mechanismKeys,
      List<String> occurrenceIds,
      PromptDto prompt,
      String principleKey,
      String experiment) {
    public TeachingCardDto {
      materials = materials == null ? List.of() : List.copyOf(materials);
      bases = bases == null ? List.of() : List.copyOf(bases);
      facts = facts == null ? List.of() : List.copyOf(facts);
      limits = limits == null ? List.of() : List.copyOf(limits);
      mechanismKeys = mechanismKeys == null ? List.of() : List.copyOf(mechanismKeys);
      occurrenceIds = occurrenceIds == null ? List.of() : List.copyOf(occurrenceIds);
    }
  }

  @JsonInclude(Include.NON_NULL)
  public record TeachingPageDto(
      String schema,
      String state,
      FocusDto focus,
      String mode,
      SnapshotWatermarkDto watermark,
      String snapshotToken,
      String ruleSetVersion,
      TeachingCardDto primary,
      List<SummaryDto> others,
      List<SummaryDto> related,
      KeyedDto notice) {
    public TeachingPageDto {
      others = others == null ? List.of() : List.copyOf(others);
      related = related == null ? List.of() : List.copyOf(related);
    }
  }

  @JsonInclude(Include.NON_NULL)
  public record EvaluateDto(
      String snapshotToken,
      FocusDto focus,
      String cardId,
      String promptId,
      String mode,
      String op,
      String choiceId,
      String count) {}

  @JsonInclude(Include.NON_NULL)
  public record FeedbackDto(
      String cardId,
      String promptId,
      String verdict,
      List<KeyedDto> explanation,
      List<String> highlightBasisIds,
      String next,
      TeachingCardDto revealedCard) {
    public FeedbackDto {
      explanation = explanation == null ? List.of() : List.copyOf(explanation);
      highlightBasisIds = highlightBasisIds == null ? List.of() : List.copyOf(highlightBasisIds);
    }
  }
}
