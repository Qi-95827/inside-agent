package dev.workbench.delivery.reader;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.framework.tool.CanonicalJson;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;

/** 2.2 教学规则的稳定摘要与无歧义键编码；不以空白或裸分隔符拼接证据身份。 */
final class TeachingCodec {
  private static final ObjectMapper CANONICAL_MAPPER = new ObjectMapper();

  private TeachingCodec() {}

  static String sha256(String text) {
    try {
      var digest = MessageDigest.getInstance("SHA-256");
      return HexFormat.of().formatHex(digest.digest(text.getBytes(StandardCharsets.UTF_8)));
    } catch (NoSuchAlgorithmException unavailable) {
      throw new IllegalStateException("SHA-256 不可用。", unavailable);
    }
  }

  /** 长度前缀编码，避免拼接歧义。 */
  static String join(String... parts) {
    var builder = new StringBuilder();
    for (String part : parts) {
      String safe = part == null ? "\u0000" : part;
      builder.append(safe.length()).append(':').append(safe).append(';');
    }
    return builder.toString();
  }

  static String shortHash(int length, String... parts) {
    String full = sha256(join(parts));
    return full.substring(0, Math.min(Math.max(0, length), full.length()));
  }

  static String canonicalDigest(Object value) {
    return CanonicalJson.digest(CANONICAL_MAPPER, value);
  }

  static String shortValue(String value, int maxCodePoints) {
    if (value == null) return "";
    String normalized = value.replace("\r\n", "\n").replace('\r', '\n');
    var builder = new StringBuilder();
    int count = 0;
    for (int i = 0; i < normalized.length(); ) {
      int cp = normalized.codePointAt(i);
      if ((cp < 0x20 && cp != '\n' && cp != '\t') || cp == 0x7f) {
        cp = ' ';
      }
      if (count >= maxCodePoints) return builder.append('…').toString();
      builder.appendCodePoint(cp);
      count++;
      i += Character.charCount(cp);
    }
    return builder.toString();
  }

  static String digestPrefix(String hex, int chars) {
    if (hex == null) return "";
    int take = Math.min(Math.max(0, chars), hex.length());
    return hex.substring(0, take) + (hex.length() > take ? "…" : "");
  }
}
