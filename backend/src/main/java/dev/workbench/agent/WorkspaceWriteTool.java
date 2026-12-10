package dev.workbench.agent;

import dev.workbench.framework.prompt.PromptResourceLoader;
import dev.workbench.framework.tool.ToolSpecification;
import dev.workbench.workspace.WorkspaceService;
import java.nio.charset.StandardCharsets;
import java.util.List;

/** 单文件写入要求任务写授权，并在工作区服务内核对文件版本。 */
public final class WorkspaceWriteTool {
  static final ToolSpecification.Parameter EXPECTED =
      new ToolSpecification.Parameter(
          "expectedSha256",
          PromptResourceLoader.tool("workspace_write_single").parameter("expectedSha256"));
  static final ToolSpecification.Parameter CONTENT =
      new ToolSpecification.Parameter(
          "content", PromptResourceLoader.tool("workspace_write_single").parameter("content"));

  private WorkspaceWriteTool() {}

  static ToolSpecification<WriteReceipt> specification(
      WorkspaceService service, String id, String scope) {
    return specification(service, id, scope, null);
  }

  static ToolSpecification<WriteReceipt> specification(
      WorkspaceService service, String id, String scope, String locale) {
    var copy = PromptResourceLoader.tool(locale, "workspace_write_single");
    boolean english = PromptResourceLoader.isEnglish(locale);
    var expected = new ToolSpecification.Parameter("expectedSha256", copy.parameter("expectedSha256"));
    var content = new ToolSpecification.Parameter("content", copy.parameter("content"));
    return new ToolSpecification<>(
        "write_authorized_file",
        copy.description(),
        List.of(expected, content),
        List.of(id, scope),
        english
            ? "Modify a workspace file authorized by the user."
            : "修改用户授权的工作区文件。",
        arguments -> validateInput(arguments.get("expectedSha256"), arguments.get("content")),
        (arguments, check) ->
            writeFile(
                service, id, scope, arguments.get("expectedSha256"), arguments.get("content")),
        (arguments, receipt) ->
            receipt.sha256() == null
                ? (english
                    ? "Atomic write completed, but the post-write read failed; the new digest is unverified."
                    : "文件已原子写入，但写后重读失败，新摘要未确认。")
                : (english
                    ? "Authorized file modified; review and tests are still required."
                    : "已修改授权文件，尚需审查和测试。"),
        (arguments, receipt) ->
            receipt.sha256() == null
                ? null
                : dev.workbench.framework.tool.ResourceVersion.encode(
                    java.util.Map.of(scope, receipt.sha256())));
  }

  /** 只检查参数/版本契约，不读取或修改工作区；单次写入字节限额由网关 04 门单独校验。 */
  static void validateInput(String expected, String content) {
    if (expected == null
        || !expected.matches("[0-9a-fA-F]{64}")
        || content == null)
      throw new IllegalArgumentException("写入参数无效。");
  }

  /** 单次写入字节上限（1,000,000 UTF-8 字节）；由 ToolGateway 的 04 门与写文件动作共同执行。 */
  static void validateByteLimit(String content) {
    if (content == null || content.getBytes(StandardCharsets.UTF_8).length > 1_000_000)
      throw new IllegalArgumentException("单次写入超过 1,000,000 字节上限。");
  }

  static WriteReceipt writeFile(
      WorkspaceService service, String id, String scope, String expected, String content) {
    var written = service.writeWithEvidence(id, scope, expected, content);
    return new WriteReceipt(
        written.afterSha256(),
        scope,
        written.beforeSha256(),
        written.afterSha256(),
        true,
        written.postWriteSampled(),
        written.matchesWrittenContent(),
        written.expectedWrittenSha256(),
        written.postWriteSampleError());
  }

  /** 写入回执保留原子落盘、同次写后读盘、一致性与失败原因证据；兼容构造器不伪造采样。 */
  public record WriteReceipt(
      String sha256,
      String targetPath,
      String beforeSha256,
      String afterSha256,
      boolean atomicReplace,
      boolean postWriteSampled,
      boolean matchesWrittenContent,
      String expectedWrittenSha256,
      String postWriteSampleError) {
    public WriteReceipt(String sha256) {
      this(sha256, null, null, sha256, false, false, false, null, null);
    }

    public WriteReceipt(
        String sha256,
        String targetPath,
        String beforeSha256,
        String afterSha256,
        boolean atomicReplace) {
      this(
          sha256,
          targetPath,
          beforeSha256,
          afterSha256,
          atomicReplace,
          false,
          false,
          null,
          null);
    }
  }
}
