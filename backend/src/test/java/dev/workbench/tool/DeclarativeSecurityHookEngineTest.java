package dev.workbench.tool;

import static org.junit.jupiter.api.Assertions.*;

import dev.workbench.framework.tool.SecurityHookDecision;
import dev.workbench.framework.tool.SecurityHookRequest;
import dev.workbench.framework.tool.ToolEffect;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.core.io.DefaultResourceLoader;

/** H1 引擎只做白名单声明式匹配；默认规则必须真实阻断敏感写入，启用但坏规则必须 fail-closed。 */
class DeclarativeSecurityHookEngineTest {
  private static DeclarativeSecurityHookEngine engine(boolean enabled, String path) {
    return new DeclarativeSecurityHookEngine(enabled, path, new DefaultResourceLoader());
  }

  private static SecurityHookRequest write(String path) {
    return new SecurityHookRequest(
        "write_file",
        ToolEffect.WRITE,
        "{\"path\":\"" + path + "\"}",
        List.of(path),
        SecurityHookRequest.Stage.PRE_TOOL_CALL);
  }

  @Test
  void disabledStillLoadsRulesButNeverDenies() {
    var hooks = engine(false, "classpath:config/security-hooks.yaml");
    assertFalse(hooks.enabled());
    assertNotNull(hooks.ruleSetSha256());
    assertEquals(
        SecurityHookDecision.Action.ALLOW, hooks.evaluate(write(".env.secret")).action());
  }

  @Test
  void defaultRuleBlocksSensitiveWritesAfterPathNormalization() {
    var hooks = engine(true, "classpath:config/security-hooks.yaml");
    assertTrue(hooks.enabled());
    assertEquals(64, hooks.ruleSetSha256().length());
    for (String path : List.of(".env", ".env.secret", "keys/id_rsa", "a/b.secret")) {
      var decision = hooks.evaluate(write(path));
      assertEquals(SecurityHookDecision.Action.HARD_DENY, decision.action(), path);
      assertEquals("block-sensitive-env", decision.ruleId(), path);
      assertEquals(hooks.ruleSetSha256(), decision.ruleSetSha256());
    }
    assertEquals(
        SecurityHookDecision.Action.ALLOW, hooks.evaluate(write("src/App.jsx")).action());
    assertEquals(
        SecurityHookDecision.Action.ALLOW,
        hooks.evaluate(
                new SecurityHookRequest(
                    "read_file",
                    ToolEffect.READ_ONLY,
                    "{\"path\":\".env.secret\"}",
                    List.of(".env.secret"),
                    SecurityHookRequest.Stage.PRE_TOOL_CALL))
            .action());
  }

  @Test
  void requireApprovalRuleMatchesToolAndEffect(@TempDir Path temp) throws Exception {
    Path rules = temp.resolve("hooks.yaml");
    Files.writeString(
        rules,
        """
        version: 1
        rules:
          - id: approve-mcp
            description: MCP 写操作需要人工确认
            action: REQUIRE_APPROVAL
            tools: [MCP]
            effects: [WRITE]
            allowOverrideByLlm: true
        """);
    var hooks = engine(true, rules.toUri().toString());
    var decision =
        hooks.evaluate(
            new SecurityHookRequest(
                "mcp",
                ToolEffect.WRITE,
                "{}",
                List.of(),
                SecurityHookRequest.Stage.PRE_TOOL_CALL));
    assertEquals(SecurityHookDecision.Action.REQUIRE_APPROVAL, decision.action());
    assertEquals("approve-mcp", decision.ruleId());
    assertEquals(
        SecurityHookDecision.Action.ALLOW,
        hooks.evaluate(
                new SecurityHookRequest(
                    "mcp",
                    ToolEffect.READ_ONLY,
                    "{}",
                    List.of(),
                    SecurityHookRequest.Stage.PRE_TOOL_CALL))
            .action());
  }

  @Test
  void unreadableRuleSetFailsClosedAndDoesNotPass() {
    var hooks = engine(true, "classpath:config/does-not-exist.yaml");
    assertNull(hooks.ruleSetSha256());
    var decision = hooks.evaluate(write("src/App.jsx"));
    assertEquals(SecurityHookDecision.Action.HARD_DENY, decision.action());
    assertEquals("rule-set-load-error", decision.ruleId());
    assertNotNull(hooks.loadError());
  }

  @Test
  void invalidPathGlobFailsClosedAtLoadTimeInsteadOfSilentlyIgnoring() throws Exception {
    Path rules = Files.createTempFile("invalid-hook-glob", ".yaml");
    Files.writeString(
        rules,
        """
        version: 1
        rules:
          - id: broken-glob
            action: HARD_DENY
            pathGlobs: ["["]
        """);
    var hooks = engine(true, rules.toUri().toString());
    assertNull(hooks.ruleSetSha256());
    assertNotNull(hooks.loadError());
    var decision = hooks.evaluate(write("src/App.jsx"));
    assertEquals(SecurityHookDecision.Action.HARD_DENY, decision.action());
    assertEquals("rule-set-load-error", decision.ruleId());
  }

  @Test
  void canonicalDigestNeverCollidesAcrossListBoundariesOrDelimiters() throws Exception {
    var singleElement =
        engine(
            true,
            writeRules(
                    """
                    version: 1
                    rules:
                      - id: boundary
                        action: HARD_DENY
                        tools: ["a,b"]
                        pathGlobs: ["x|y"]
                        reason: "line1\\nline2|tail"
                    """)
                .toUri()
                .toString());
    var twoElements =
        engine(
            true,
            writeRules(
                    """
                    version: 1
                    rules:
                      - id: boundary
                        action: HARD_DENY
                        tools: ["a", "b"]
                        pathGlobs: ["x", "y"]
                        reason: "line1\\nline2|tail"
                    """)
                .toUri()
                .toString());
    assertNotNull(singleElement.ruleSetSha256());
    assertNotNull(twoElements.ruleSetSha256());
    assertNotEquals(
        singleElement.ruleSetSha256(),
        twoElements.ruleSetSha256(),
        "单个含逗号/竖线的模式与多个独立模式绝不能生成同一摘要");
  }

  @Test
  void ruleSetDigestIsDeterministic() {
    var first = engine(true, "classpath:config/security-hooks.yaml");
    var second = engine(true, "classpath:config/security-hooks.yaml");
    assertEquals(first.ruleSetSha256(), second.ruleSetSha256());
  }

  @Test
  void unsupportedActionFailsClosedInsteadOfInterpretingIt() throws Exception {
    var rules =
        writeRules(
            """
            version: 1
            rules:
              - id: sneaky-inline-code
                action: SPEL
                tools: ["write_file"]
            """);
    var hooks = engine(true, rules.toUri().toString());
    assertNull(hooks.ruleSetSha256(), "unsupported action must not produce a usable rule set");
    var decision = hooks.evaluate(write("src/App.jsx"));
    assertEquals(SecurityHookDecision.Action.HARD_DENY, decision.action());
    assertEquals("rule-set-load-error", decision.ruleId());
  }

  @Test
  void duplicateRuleIdsFailClosed() throws Exception {
    var rules =
        writeRules(
            """
            version: 1
            rules:
              - id: duplicated
                action: HARD_DENY
                tools: ["a"]
              - id: duplicated
                action: HARD_DENY
                tools: ["b"]
            """);
    var hooks = engine(true, rules.toUri().toString());
    assertNull(hooks.ruleSetSha256());
    assertEquals(SecurityHookDecision.Action.HARD_DENY, hooks.evaluate(write("x")).action());
  }

  @Test
  void byteThresholdRuleOnlyMatchesWhenArgumentSizeIsExceeded() throws Exception {
    var rules =
        writeRules(
            """
            version: 1
            rules:
              - id: oversize-payload
                action: HARD_DENY
                maxArgumentBytes: 10
            """);
    var hooks = engine(true, rules.toUri().toString());
    var small =
        new SecurityHookRequest(
            "write_file",
            ToolEffect.WRITE,
            "{\"a\":\"b\"}",
            List.of(),
            SecurityHookRequest.Stage.PRE_TOOL_CALL);
    var large =
        new SecurityHookRequest(
            "write_file",
            ToolEffect.WRITE,
            "{\"a\":\"" + "x".repeat(64) + "\"}",
            List.of(),
            SecurityHookRequest.Stage.PRE_TOOL_CALL);
    assertEquals(SecurityHookDecision.Action.ALLOW, hooks.evaluate(small).action());
    assertEquals(SecurityHookDecision.Action.HARD_DENY, hooks.evaluate(large).action());
  }

  @Test
  void shellMetacharactersInRuleValuesStayInertLiterals(@TempDir Path temp) throws Exception {
    // 规则文本只做字符串比较；绝不解释 $()、;、| 之类的 shell 语法，也不会创建任何文件。
    var rules =
        writeRules(
            """
            version: 1
            rules:
              - id: inert-literal
                action: HARD_DENY
                tools: ["$(touch pwned)"]
                pathGlobs: ["**/; rm -rf /"]
            """);
    var hooks = engine(true, rules.toUri().toString());
    assertNotNull(hooks.ruleSetSha256(), "shell-looking literals must still parse as plain strings");
    assertEquals(SecurityHookDecision.Action.ALLOW, hooks.evaluate(write("src/App.jsx")).action());
    assertFalse(
        java.nio.file.Files.exists(temp.resolve("pwned")),
        "declarative rules must never execute shell commands");
  }

  private static Path writeRules(String content) throws Exception {
    Path directory = java.nio.file.Files.createTempDirectory("security-hook-rules");
    Path rules = directory.resolve("rules.yaml");
    java.nio.file.Files.writeString(rules, content);
    rules.toFile().deleteOnExit();
    directory.toFile().deleteOnExit();
    return rules;
  }
}
