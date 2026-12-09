package dev.workbench.evaluation;

import java.util.List;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** 本地评测入口；批次完成和案例通过分别展示。 */
@RestController
@RequestMapping("/api/evaluations")
public class EvaluationController {
  private final EvaluationService service;
  private final EvaluationRepository repository;
  private final EvaluationComparisonService comparisons;
  private final BugEvidenceAssessmentService bugAssessments;
  private final EvaluationSuiteService suites;
  private final dev.workbench.ownership.OwnershipService ownership;

  public record Detail(EvaluationBatch batch, List<EvaluationCase> cases) {}

  public record Created(String id) {}

  public record Accepted(boolean accepted) {}

  public EvaluationController(
      EvaluationService service,
      EvaluationRepository repository,
      EvaluationComparisonService comparisons,
      BugEvidenceAssessmentService bugAssessments,
      EvaluationSuiteService suites,
      dev.workbench.ownership.OwnershipService ownership) {
    this.service = service;
    this.repository = repository;
    this.comparisons = comparisons;
    this.bugAssessments = bugAssessments;
    this.suites = suites;
    this.ownership = ownership;
  }

  @PostMapping
  public Created start(@RequestParam(defaultValue = SeedSuite.CODE) SeedSuite.Variant suite) {
    return new Created(service.start(suite));
  }

  /** 指定版本与预算的评测；版本必须已发布。 */
  @PostMapping("/configured")
  public Created startConfigured(@RequestBody EvaluationConfig config) {
    return new Created(service.start(config));
  }

  @GetMapping("/suites")
  public Object suiteVersions() {
    return suites.list();
  }

  @PostMapping("/suites/{suite}")
  public Object publishSuite(
      @PathVariable String suite,
      @RequestParam(defaultValue = "local-user") String requestedBy) {
    return suites.publish(suite, requestedBy);
  }

  @PostMapping("/{id}/cancel")
  public Accepted cancel(@PathVariable String id) {
    service.cancel(id);
    return new Accepted(true);
  }

  @GetMapping
  public List<EvaluationBatch> list() {
    return repository.list();
  }

  @GetMapping("/{id}")
  public Detail detail(@PathVariable String id) {
    return new Detail(repository.get(id), repository.cases(id));
  }

  /**
   * 只评估已有记录，不会启动测试或修改工作区。
   *
   * <p>该端点是管理员前缀下唯一的普通用户例外（精确 {@code GET} 路径）；归属校验必须在这里完成：
   * 运行不存在 → {@code 404}，属于他人 → {@code 403}，与全站 {@code OwnershipService} +
   * {@code ApiExceptionHandler} 的映射语义保持一致。
   */
  @GetMapping("/bug-evidence")
  public BugEvidenceAssessment assessBugEvidence(@RequestParam String runId) {
    ownership.requireRun(runId);
    return bugAssessments.assess(runId);
  }

  @GetMapping("/compare")
  public EvaluationComparison compare(
      @RequestParam String baseline, @RequestParam String candidate) {
    return comparisons.compare(baseline, candidate);
  }
}
