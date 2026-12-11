package dev.workbench.tool;

import dev.workbench.framework.tool.SecurityHookDecision;
import dev.workbench.framework.tool.SecurityHookPort;
import dev.workbench.framework.tool.SecurityHookRequest;
import dev.workbench.framework.tool.ToolEffect;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.FileSystems;
import java.nio.file.Path;
import java.nio.file.PathMatcher;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.Resource;
import org.springframework.core.io.ResourceLoader;
import org.springframework.stereotype.Component;
import org.yaml.snakeyaml.Yaml;

/**
 * H1 声明式安全 Hook 引擎：只支持白名单匹配原语，绝不解释 Shell、脚本、SpEL 或反射表达式。
 *
 * <p>规则文件只读；启动时加载并计算确定性 ruleSetSha256。启用但规则不可读时 fail-closed：
 * 所有调用返回 HARD_DENY，而不是放行或静默崩溃。
 */
@Component
public class DeclarativeSecurityHookEngine implements SecurityHookPort {
  private static final int MAX_EXCERPT = 200;

  private final boolean enabled;
  private final String rulesPath;
  private final ResourceLoader resourceLoader;
  /** 规则、摘要与加载错误必须来自同一份不可变快照，避免并发热重载读到撕裂态。 */
  private volatile RuleSnapshot snapshot = new RuleSnapshot(List.of(), null, null);

  public DeclarativeSecurityHookEngine(
      @Value("${workbench.security.hooks.enabled:false}") boolean enabled,
      @Value("${workbench.security.hooks.rules-path:classpath:config/security-hooks.yaml}")
          String rulesPath,
      ResourceLoader resourceLoader) {
    this.enabled = enabled;
    this.rulesPath = rulesPath;
    this.resourceLoader = resourceLoader;
    reload();
  }

  @Override
  public boolean enabled() {
    return enabled;
  }

  @Override
  public String ruleSetSha256() {
    return snapshot.ruleSetSha256();
  }

  /** 原子重载规则；失败时保留 fail-closed 错误，未加载任何规则。 */
  public synchronized void reload() {
    try {
      Resource resource =
          rulesPath.startsWith("classpath:")
                  || rulesPath.startsWith("file:")
                  || rulesPath.contains("://")
              ? resourceLoader.getResource(rulesPath)
              : new org.springframework.core.io.FileSystemResource(rulesPath);
      if (!resource.exists()) throw new IOException("规则文件不存在：" + rulesPath);
      try (InputStream input = resource.getInputStream()) {
        Object loaded = new Yaml().load(new String(input.readAllBytes(), StandardCharsets.UTF_8));
        List<Rule> parsed = parseRules(loaded);
        // 单次 volatile 写发布完整快照；任何并发热重载只会看到旧快照或新快照。
        this.snapshot = new RuleSnapshot(List.copyOf(parsed), sha256(canonical(parsed)), null);
      }
    } catch (RuntimeException | IOException failure) {
      this.snapshot =
          new RuleSnapshot(
              List.of(),
              null,
              failure.getClass().getSimpleName() + ": " + safeMessage(failure));
    }
  }

  @Override
  public SecurityHookDecision evaluate(SecurityHookRequest request) {
    RuleSnapshot snap = snapshot;
    if (!enabled) return SecurityHookDecision.allow(null);
    if (snap.loadError() != null) {
      return SecurityHookDecision.hardDeny(
          "rule-set-load-error",
          null,
          "安全 Hook 规则集不可读，已按 fail-closed 拒绝执行。",
          null,
          "rule-set-load-error",
          Map.of("loadError", snap.loadError(), "enabled", true));
    }
    for (Rule rule : snap.rules()) {
      if (!rule.matches(request)) continue;
      if (rule.action() == Action.HARD_DENY) {
        return new SecurityHookDecision(
            SecurityHookDecision.Action.HARD_DENY,
            rule.id(),
            snap.ruleSetSha256(),
            rule.reason(),
            rule.field(),
            excerpt(rule.description()),
            true,
            Map.of(
                "ruleId", rule.id(),
                "action", rule.action().name(),
                "allowOverrideByLlm", rule.allowOverrideByLlm(),
                "toolName", request.toolName(),
                "stage", request.stage().name()));
      }
      if (rule.action() == Action.REQUIRE_APPROVAL) {
        return new SecurityHookDecision(
            SecurityHookDecision.Action.REQUIRE_APPROVAL,
            rule.id(),
            snap.ruleSetSha256(),
            rule.reason(),
            rule.field(),
            excerpt(rule.description()),
            true,
            Map.of(
                "ruleId", rule.id(),
                "action", rule.action().name(),
                "allowOverrideByLlm", rule.allowOverrideByLlm(),
                "toolName", request.toolName(),
                "stage", request.stage().name()));
      }
    }
    return SecurityHookDecision.allow(snap.ruleSetSha256());
  }

  public String loadError() {
    return snapshot.loadError();
  }

  private record RuleSnapshot(List<Rule> rules, String ruleSetSha256, String loadError) {}

  private static List<Rule> parseRules(Object loaded) {
    if (!(loaded instanceof Map<?, ?> root)) throw new IllegalArgumentException("规则文件根节点必须是对象。");
    Object rawRules = root.get("rules");
    if (!(rawRules instanceof List<?> list)) throw new IllegalArgumentException("rules 必须是数组。");
    List<Rule> result = new ArrayList<>();
    for (Object item : list) {
      if (!(item instanceof Map<?, ?> map)) throw new IllegalArgumentException("规则项必须是对象。");
      String id = text(map.get("id"));
      if (id == null) throw new IllegalArgumentException("规则缺少 id。");
      Action action = Action.parse(text(map.get("action")));
      List<String> tools = strings(map.get("tools"));
      List<String> globs = strings(map.get("pathGlobs"));
      List<String> effects = strings(map.get("effects"));
      Integer maxBytes = integer(map.get("maxArgumentBytes"));
      Boolean allow = bool(map.get("allowOverrideByLlm"));
      String field = text(map.get("field"));
      if (tools.isEmpty() && globs.isEmpty() && effects.isEmpty() && maxBytes == null) {
        throw new IllegalArgumentException("规则缺少可匹配条件：" + id);
      }
      result.add(
          new Rule(
              id,
              text(map.get("description")),
              action,
              tools,
              globs,
              compileGlobs(globs),
              effects,
              maxBytes,
              Boolean.TRUE.equals(allow),
              field,
              text(map.get("reason"))));
    }
    result.sort(Comparator.comparing(Rule::id));
    for (int index = 1; index < result.size(); index++) {
      if (result.get(index - 1).id().equals(result.get(index).id()))
        throw new IllegalArgumentException("规则 id 重复：" + result.get(index).id());
    }
    return result;
  }

  /** 加载期编译并校验所有 Glob；任一非法语法直接使整个规则集 fail-closed，绝不静默失效。 */
  private static List<PathMatcher> compileGlobs(List<String> globs) {
    List<PathMatcher> compiled = new ArrayList<>();
    for (String glob : globs) {
      try {
        PathMatcher matcher = FileSystems.getDefault().getPathMatcher("glob:" + glob);
        matcher.matches(Path.of("__wb_probe__"));
        compiled.add(matcher);
        if (glob.startsWith("**/")) {
          PathMatcher stripped =
              FileSystems.getDefault().getPathMatcher("glob:" + glob.substring(3));
          stripped.matches(Path.of("__wb_probe__"));
          compiled.add(stripped);
        }
      } catch (RuntimeException invalid) {
        throw new IllegalArgumentException("非法路径 Glob：" + glob, invalid);
      }
    }
    return List.copyOf(compiled);
  }

  /**
   * 单射、无碰撞的规则集规范编码。
   *
   * <p>数组元素与字段值都带 UTF-8 字节长度前缀：{@code ["a,b"]} 与 {@code ["a","b"]}、含 {@code
   * |}/\n/引号的字段都不可能拼出同一字节串。规则顺序已按 id 排序，因此编码确定。
   */
  private static String canonical(List<Rule> rules) {
    StringBuilder out = new StringBuilder("v2;");
    appendList(out, rules.size());
    for (Rule rule : rules) {
      out.append('{');
      appendStringField(out, "id", rule.id());
      appendStringField(out, "action", rule.action().name());
      appendStringListField(out, "tools", rule.tools());
      appendStringListField(out, "pathGlobs", rule.pathGlobs());
      appendStringListField(out, "effects", rule.effects());
      appendIntegerField(out, "maxArgumentBytes", rule.maxArgumentBytes());
      appendBooleanField(out, "allowOverrideByLlm", rule.allowOverrideByLlm());
      appendStringField(out, "description", rule.description());
      appendStringField(out, "reason", rule.reason());
      appendStringField(out, "field", rule.field());
      out.append('}');
    }
    return out.toString();
  }

  private static void appendList(StringBuilder out, int size) {
    out.append('L').append(size).append(':');
  }

  private static void appendStringField(StringBuilder out, String name, String value) {
    out.append(name).append('=');
    appendString(out, value);
    out.append(';');
  }

  private static void appendStringListField(
      StringBuilder out, String name, List<String> values) {
    out.append(name).append('=');
    appendList(out, values.size());
    for (String value : values) appendString(out, value);
    out.append(';');
  }

  private static void appendString(StringBuilder out, String value) {
    if (value == null) {
      out.append('N');
      return;
    }
    byte[] bytes = value.getBytes(StandardCharsets.UTF_8);
    out.append('S').append(bytes.length).append(':').append(value);
  }

  private static void appendIntegerField(StringBuilder out, String name, Integer value) {
    out.append(name).append('=');
    if (value == null) out.append('N');
    else out.append('I').append(value);
    out.append(';');
  }

  private static void appendBooleanField(StringBuilder out, String name, boolean value) {
    out.append(name).append('=').append(value ? 'T' : 'F').append(';');
  }

  private static String sha256(String value) {
    try {
      return HexFormat.of()
          .formatHex(
              MessageDigest.getInstance("SHA-256")
                  .digest(value.getBytes(StandardCharsets.UTF_8)));
    } catch (NoSuchAlgorithmException e) {
      throw new IllegalStateException("JVM 缺少 SHA-256。", e);
    }
  }

  private static List<String> strings(Object value) {
    if (value == null) return List.of();
    if (value instanceof String text) return List.of(text);
    if (!(value instanceof List<?> list)) throw new IllegalArgumentException("规则列表字段必须是数组。");
    List<String> result = new ArrayList<>();
    for (Object item : list) {
      String text = text(item);
      if (text != null) result.add(text);
    }
    return List.copyOf(result);
  }

  private static Integer integer(Object value) {
    if (value instanceof Number number) return number.intValue();
    if (value instanceof String text && !text.isBlank()) {
      try {
        return Integer.valueOf(text.trim());
      } catch (NumberFormatException ignored) {
        throw new IllegalArgumentException("maxArgumentBytes 必须是整数。");
      }
    }
    return null;
  }

  private static Boolean bool(Object value) {
    if (value instanceof Boolean bool) return bool;
    if (value instanceof String text) return Boolean.parseBoolean(text);
    return null;
  }

  private static String text(Object value) {
    if (value == null) return null;
    String text = String.valueOf(value).strip();
    return text.isEmpty() ? null : text;
  }

  private static String safeMessage(Throwable failure) {
    String message = failure.getMessage();
    if (message == null || message.isBlank()) return failure.getClass().getSimpleName();
    return message.length() > 300 ? message.substring(0, 300) : message;
  }

  private static String excerpt(String value) {
    if (value == null) return null;
    return value.length() <= MAX_EXCERPT ? value : value.substring(0, MAX_EXCERPT);
  }

  enum Action {
    HARD_DENY,
    REQUIRE_APPROVAL;

    static Action parse(String value) {
      if (value == null) return HARD_DENY;
      return switch (value.toUpperCase(Locale.ROOT)) {
        case "HARD_DENY" -> HARD_DENY;
        case "REQUIRE_APPROVAL" -> REQUIRE_APPROVAL;
        default -> throw new IllegalArgumentException("不支持的动作：" + value);
      };
    }
  }

  record Rule(
      String id,
      String description,
      Action action,
      List<String> tools,
      List<String> pathGlobs,
      List<PathMatcher> compiledGlobs,
      List<String> effects,
      Integer maxArgumentBytes,
      boolean allowOverrideByLlm,
      String field,
      String reason) {

    boolean matches(SecurityHookRequest request) {
      if (!tools.isEmpty()
          && tools.stream().noneMatch(tool -> "*".equals(tool) || tool.equalsIgnoreCase(request.toolName())))
        return false;
      if (!effects.isEmpty()
          && effects.stream()
              .noneMatch(
                  effect ->
                      effect.equalsIgnoreCase(request.effect().name())
                          || ("READ".equalsIgnoreCase(effect)
                              && request.effect() == ToolEffect.READ_ONLY)))
        return false;
      if (maxArgumentBytes != null
          && request.argsJson().getBytes(StandardCharsets.UTF_8).length > maxArgumentBytes) {
        // Byte threshold is one condition; path globs below must still match when present.
      } else if (maxArgumentBytes != null) {
        return false;
      }
      if (pathGlobs.isEmpty()) return true;
      for (String target : request.targetPaths()) {
        String normalized = normalizePath(target);
        Path candidate;
        try {
          candidate = Path.of(normalized);
        } catch (RuntimeException invalidPath) {
          continue;
        }
        for (PathMatcher matcher : compiledGlobs) {
          if (matcher.matches(candidate)) return true;
        }
      }
      return false;
    }

    private static String normalizePath(String raw) {
      if (raw == null || raw.isBlank()) return "";
      String value = raw.strip().replace('\\', '/');
      while (value.startsWith("./")) value = value.substring(2);
      try {
        Path normalized = Path.of(value).normalize();
        if (normalized.isAbsolute() || normalized.startsWith("..")) return value;
        return normalized.toString().replace('\\', '/');
      } catch (RuntimeException ignored) {
        return value;
      }
    }
  }
}
