package dev.workbench.delivery.reader;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.store.ReaderProjectionStore;
import dev.workbench.store.ReaderProjectionStore.BlockView;
import dev.workbench.store.ReaderProjectionStore.RecordView;
import java.util.Optional;
import org.springframework.stereotype.Component;

/**
 * 首屏短预览的有界读者：每次最多读取一个块前缀 2 KiB，绝不拉全量模型载荷或整条记录。
 *
 * <p>仅从已发布、非墓碑记录读取脱敏后的留存片段；解析失败或截断时退回原样片段，预览从不升级为新证据， 也不能作为完整表达式的证明。解析严格拒绝重复键与尾随数据。
 */
@Component
public final class TeachingPreviewReader implements TeachingPreviewProvider {
  private static final int MAX_SCAN_BYTES = 2048;
  private static final int MAX_PREVIEW_CODE_POINTS = 240;
  private static final String[] TOOL_PAYLOAD_FIELDS = {
    "content", "entries", "diff", "summary", "output"
  };
  private static final ObjectMapper STRICT =
      new ObjectMapper()
          .enable(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY)
          .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);

  private final ReaderProjectionStore store;

  public TeachingPreviewReader(ReaderProjectionStore store) {
    this.store = store;
  }

  @Override
  public Optional<String> preview(RecordView record, BlockView block) {
    try {
      if (record == null
          || block == null
          || !TeachingEvidenceIndex.published(record.captureState())
          || !record.recordId().equals(block.recordId())
          || record.revision() != block.revision()
          || block.startByte() == null
          || block.endByte() == null) return Optional.empty();
      long start = block.startByte();
      long end = block.endByte();
      if (start < 0 || end <= start || start >= record.storedBytes()) return Optional.empty();
      long blockLength = end - start;
      long scan = Math.min(MAX_SCAN_BYTES, Math.min(blockLength, record.storedBytes() - start));
      if (scan <= 0) return Optional.empty();
      var slice =
          store.readContentSlice(
              record.runId(), record.recordId(), record.revision(), start, (int) scan);
      String raw = slice.text();
      if (raw == null || raw.isEmpty()) return Optional.empty();
      boolean completeBlock = slice.endByte() >= end;
      String display = raw;
      if ("MODEL_CALL".equals(record.sourceKind())) {
        if (completeBlock && "INPUT".equals(record.direction())) {
          try {
            JsonNode node = STRICT.readTree(raw);
            if (node != null && node.isObject()) {
              for (String field : new String[] {"text", "summary", "arguments"}) {
                JsonNode value = node.get(field);
                if (value != null && value.isTextual()) {
                  display = value.textValue();
                  break;
                }
              }
            }
          } catch (JsonProcessingException ignored) {
            // 外层块不是受信对象时保持原文片段，不重新解释其含义。
          }
        } else if (completeBlock && "OUTPUT".equals(record.direction())) {
          try {
            JsonNode node = STRICT.readTree(raw);
            if (node != null && node.isTextual()) display = node.textValue();
          } catch (JsonProcessingException ignored) {
            // 非字符串块保留原文片段。
          }
        } else if ("INPUT".equals(record.direction())) {
          // 大输入只能读取 2 KiB 时，外层 SDK 块的 JSON 被截断，不能交给要求完整文档的严格解析器。
          // 只对已知的受控文本信封做有界的字符串转义解码，得到的仍是截断前缀；边界由下方补省略号。
          String partial = partialTextEnvelope(raw);
          if (partial != null) display = partial;
        }
      } else if ("TOOL_CALL".equals(record.sourceKind())
          && completeBlock
          && ("RESULT".equals(record.direction()) || "OUTPUT".equals(record.direction()))) {
        String extracted = extractToolPayload(raw);
        if (extracted != null) display = extracted;
      }
      display = display.strip();
      if (display.isEmpty()) return Optional.empty();
      String bounded = TeachingCodec.shortValue(display, MAX_PREVIEW_CODE_POINTS);
      if (!completeBlock && !bounded.endsWith("…")) bounded = bounded + "…";
      return Optional.of(bounded);
    } catch (RuntimeException unreadable) {
      // 记录被清理、分片缺失或格式异常时只是省略预览，绝不补写或扫描其他记录。
      return Optional.empty();
    }
  }

  /**
   * 从完整的工具回执信封中按显式白名单提取可读正文，优先 {@code data.*} 再回退顶层字段。
   *
   * <p>遇重复键、尾随数据、非法 JSON、空白串、空数组/对象或非文本/非容器类型时严格 fail-closed 返回 null， 由调用方退回原始片段；绝不修复 JSON 或推断未授权字段。
   */
  private static String extractToolPayload(String raw) {
    try {
      JsonNode root = STRICT.readTree(raw);
      if (root == null || !root.isObject()) return null;
      JsonNode data = root.get("data");
      if (data != null && data.isObject()) {
        String fromData = firstWhitelistedPayload(data);
        if (fromData != null) return fromData;
      }
      return firstWhitelistedPayload(root);
    } catch (JsonProcessingException ignored) {
      return null;
    }
  }

  private static String firstWhitelistedPayload(JsonNode container)
      throws JsonProcessingException {
    for (String field : TOOL_PAYLOAD_FIELDS) {
      JsonNode value = container.get(field);
      if (value == null || value.isNull()) continue;
      if (value.isTextual()) {
        String text = value.textValue();
        if (!text.isBlank()) return text;
      } else if ((value.isArray() || value.isObject()) && !value.isEmpty()) {
        return STRICT.writeValueAsString(value);
      }
    }
    return null;
  }

  /**
   * 从截断的 {@code {"blockKind":"TEXT","text":"…}} 前缀还原可读文本开头。
   *
   * <p>不是“修复 JSON”：不补括号、不推断缺失字段，解到块被截断或转义序列不完整处即停止。未识别的结构返回 null
   * 并保留原始片段；因此不可信载荷伪造相似前缀也只能得到同样有界的纯文本，不获得解释或执行能力。
   */
  private static String partialTextEnvelope(String raw) {
    String prefix = "{\"blockKind\":\"TEXT\",\"text\":\"";
    if (!raw.startsWith(prefix)) return null;
    StringBuilder decoded = new StringBuilder();
    int i = prefix.length();
    while (i < raw.length() && decoded.length() < MAX_PREVIEW_CODE_POINTS) {
      char c = raw.charAt(i++);
      if (c == '"') return decoded.toString();
      if (c != '\\') {
        decoded.append(c);
        continue;
      }
      if (i >= raw.length()) break;
      char escaped = raw.charAt(i++);
      switch (escaped) {
        case '"', '\\', '/' -> decoded.append(escaped);
        case 'b' -> decoded.append('\b');
        case 'f' -> decoded.append('\f');
        case 'n' -> decoded.append('\n');
        case 'r' -> decoded.append('\r');
        case 't' -> decoded.append('\t');
        case 'u' -> {
          if (i + 4 > raw.length()) return decoded.toString();
          try {
            decoded.append((char) Integer.parseInt(raw.substring(i, i + 4), 16));
          } catch (NumberFormatException malformed) {
            return null;
          }
          i += 4;
        }
        default -> {
          return null;
        }
      }
    }
    return decoded.toString();
  }
}
