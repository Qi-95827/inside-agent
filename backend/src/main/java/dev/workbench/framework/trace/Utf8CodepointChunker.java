package dev.workbench.framework.trace;

import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.charset.CharsetEncoder;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;

/**
 * 基于 UTF-8 字节位置与码点边界的纯无状态分片与切片工具。
 *
 * <p>保证：
 * <ul>
 *   <li>任何切分严格落在 Unicode 标量值（码点）边界上，不劈开 UTF-8 多字节字符与 UTF-16 代理对；
 *   <li>分片区间统一采用保存文本的左闭右开 UTF-8 字节区间 {@code [startByte, endByte)}；
 *   <li>当读取窗口的 {@code maxBytes} 过小导致无法容纳当前起点码点时，显式抛出异常供服务端返回 422。
 * </ul>
 */
public final class Utf8CodepointChunker {
  private Utf8CodepointChunker() {}

  public record ChunkSlice(
      int partNo, long startByte, int byteCount, String content, String checksum) {}

  public record TextSlice(
      long startByte, long endByte, String text, int totalBytes, boolean atEnd) {}

  public static final class SliceCannotAdvanceException extends IllegalArgumentException {
    public SliceCannotAdvanceException(String message) {
      super(message);
    }
  }

  /** 将文本按 {@code maxBytes} UTF-8 上限切分为从 0 起步的有序码点边界分片。 */
  public static List<ChunkSlice> chunkAll(String text, int maxBytes) {
    if (maxBytes < 4) throw new IllegalArgumentException("分片字节上限至少为 4 字节以容纳任意单码点。");
    if (text == null || text.isEmpty()) return List.of();
    var result = new ArrayList<ChunkSlice>();
    int charPos = 0;
    long byteOffset = 0L;
    int partNo = 0;
    while (charPos < text.length()) {
      int endChar = advanceCharsWithinUtf8Bytes(text, charPos, maxBytes);
      if (endChar <= charPos) {
        throw new SliceCannotAdvanceException("无法在给定字节预算内切出完整码点。");
      }
      String piece = text.substring(charPos, endChar);
      int bytes = utf8Length(piece);
      result.add(new ChunkSlice(partNo, byteOffset, bytes, piece, sha256Utf8(piece)));
      partNo++;
      byteOffset += bytes;
      charPos = endChar;
    }
    return List.copyOf(result);
  }

  /** 截取不超过 {@code maxBytes} 的最大完整码点前缀；若输入为空返回空串。 */
  public static String truncateToUtf8Prefix(String text, long maxBytes) {
    if (text == null || text.isEmpty() || maxBytes <= 0) return "";
    if (maxBytes >= Integer.MAX_VALUE) return text;
    long total = utf8LengthLong(text);
    if (total <= maxBytes) return text;
    int endChar = advanceCharsWithinUtf8Bytes(text, 0, (int) maxBytes);
    return text.substring(0, endChar);
  }

  /** 在单个分片内容中按局部相对字节偏移 {@code relativeStartByte} 截取最多 {@code maxBytes} 的码点对齐切片。 */
  public static TextSlice sliceWithinChunk(
      String chunkContent, long chunkStartByte, long requestedStartByte, int maxBytes) {
    if (maxBytes <= 0) throw new SliceCannotAdvanceException("读取字节上限必须为正整数。");
    if (chunkContent == null) chunkContent = "";
    long relStart = requestedStartByte - chunkStartByte;
    int chunkTotalBytes = utf8Length(chunkContent);
    if (relStart < 0 || relStart > chunkTotalBytes) {
      throw new IllegalArgumentException("分片读取起点越界。");
    }
    if (relStart == chunkTotalBytes) {
      return new TextSlice(
          requestedStartByte, requestedStartByte, "", chunkTotalBytes, true);
    }
    int startChar = charIndexAtUtf8Offset(chunkContent, (int) relStart);
    int endChar = advanceCharsWithinUtf8Bytes(chunkContent, startChar, maxBytes);
    if (endChar <= startChar) {
      throw new SliceCannotAdvanceException(
          "当前位置码点所需字节数超过 maxBytes=" + maxBytes + "，游标无法前进。");
    }
    String sliced = chunkContent.substring(startChar, endChar);
    int slicedBytes = utf8Length(sliced);
    long actualEndByte = requestedStartByte + slicedBytes;
    boolean atChunkEnd = (endChar == chunkContent.length());
    return new TextSlice(requestedStartByte, actualEndByte, sliced, chunkTotalBytes, atChunkEnd);
  }

  /** 将分片内 UTF-8 字节偏移解析到完整码点边界对应的 char 下标（不允许落到多字节/代理对内部）。 */
  public static int charIndexAtUtf8Offset(String text, int targetUtf8ByteOffset) {
    if (targetUtf8ByteOffset == 0) return 0;
    int bytes = 0;
    int i = 0;
    while (i < text.length()) {
      if (bytes == targetUtf8ByteOffset) return i;
      if (bytes > targetUtf8ByteOffset) {
        throw new IllegalArgumentException("字节游标未对齐到 UTF-8 码点边界: " + targetUtf8ByteOffset);
      }
      int cp = text.codePointAt(i);
      bytes += utf8Length(cp);
      i += Character.charCount(cp);
    }
    if (bytes == targetUtf8ByteOffset) return i;
    throw new IllegalArgumentException("字节游标超出当前分片总字节数: " + targetUtf8ByteOffset);
  }

  public static int advanceCharsWithinUtf8Bytes(String text, int startChar, int maxBytes) {
    int bytes = 0;
    int i = startChar;
    while (i < text.length()) {
      int cp = text.codePointAt(i);
      int cpBytes = utf8Length(cp);
      if (bytes + cpBytes > maxBytes) break;
      bytes += cpBytes;
      i += Character.charCount(cp);
    }
    return i;
  }

  public static int utf8Length(String text) {
    if (text == null || text.isEmpty()) return 0;
    return text.getBytes(StandardCharsets.UTF_8).length;
  }

  public static long utf8LengthLong(String text) {
    if (text == null || text.isEmpty()) return 0L;
    long total = 0;
    int i = 0;
    while (i < text.length()) {
      int cp = text.codePointAt(i);
      total += utf8Length(cp);
      i += Character.charCount(cp);
    }
    return total;
  }

  public static int utf8Length(int codePoint) {
    if (codePoint <= 0x7F) return 1;
    if (codePoint <= 0x7FF) return 2;
    if (codePoint <= 0xFFFF) return 3;
    return 4;
  }

  public static String sha256Utf8(String text) {
    try {
      byte[] raw = (text == null ? "" : text).getBytes(StandardCharsets.UTF_8);
      return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(raw));
    } catch (Exception e) {
      throw new IllegalStateException("SHA-256 unavailable", e);
    }
  }

  /** 校验严格 UTF-8 可编码性（排除孤立 UTF-16 半代理字符）。 */
  public static String sanitizeLoneSurrogates(String text) {
    if (text == null || text.isEmpty()) return text;
    CharsetEncoder encoder =
        StandardCharsets.UTF_8
            .newEncoder()
            .onMalformedInput(CodingErrorAction.REPLACE)
            .onUnmappableCharacter(CodingErrorAction.REPLACE);
    try {
      ByteBuffer bb = encoder.encode(CharBuffer.wrap(text));
      return StandardCharsets.UTF_8.decode(bb).toString();
    } catch (Exception e) {
      return text;
    }
  }
}
