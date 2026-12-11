package dev.workbench.task;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.domain.ModelKind;
import dev.workbench.domain.ModelMode;
import dev.workbench.domain.StopCause;
import dev.workbench.framework.control.StopExecution;
import dev.workbench.persistence.entity.CostReservationEntity;
import dev.workbench.persistence.entity.ProviderPriceVersionEntity;
import dev.workbench.persistence.entity.RunCostLimitEntity;
import dev.workbench.persistence.repository.CostReservationRepository;
import dev.workbench.persistence.repository.ProviderPriceVersionRepository;
import dev.workbench.persistence.repository.RunCostLimitRepository;
import jakarta.annotation.PostConstruct;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 费用估算与硬预算。
 *
 * <p>派发模型调用前按价格版本的可计价上界预留；完成后按实际 Token 结算。未知用量不会按零处理，会保留预留并标记人工核对。并发调用通过运行费用行锁串行化。
 */
@Service
public class CostService
    implements dev.workbench.planning.CandidateBudgetValidator,
        dev.workbench.planning.CostLimitPort {
  private static final String PROVIDER = "default";
  /** BYOK 参考单价的供应方标记：与平台内置模型价格物理隔离，管理员价格表不会覆盖它。 */
  private static final String BYOK_PROVIDER = "byok";
  /** 新格式 BYOK 绑定键前缀：{@code "user_connection:" + connectionId}。 */
  private static final String BYOK_BINDING_PREFIX = "user_connection:";
  /** 历史 BYOK 账本的真实旧键（{@link ModelKind#USER_CONNECTION#code()}）。 */
  private static final String LEGACY_BYOK_KEY = ModelKind.USER_CONNECTION.code();
  /** BYOK 单次调用的可计价 Token 上界：用于预留最坏情况，仍受运行费用上限约束。 */
  private static final int BYOK_INPUT_UPPER_BOUND = 64_000;
  private static final int BYOK_OUTPUT_UPPER_BOUND = 8_000;
  private final ProviderPriceVersionRepository prices;
  private final RunCostLimitRepository limits;
  private final CostReservationRepository reservations;
  private final TransactionTemplate tx;
  private final TransactionTemplate settlementTx;
  private final ObjectMapper json;
  private final dev.workbench.modelconnection.ModelConnectionService connections;
  /**
   * 父运行→任务只读投影：仅用于确认历史旧账本的 BYOK 连接是否与本次分叉目标一致。
   *
   * <p>旧账本只把价格绑在历史键 {@code user-connection} 上，没有连接标识；这里通过父运行所属任务
   * 的 {@code model_connection_id} 复验「是否同一连接」，避免把父冻结单价错套到另一条连接上。
   */
  private final dev.workbench.persistence.repository.RunRepository runRows;
  private final dev.workbench.persistence.repository.TaskRepository taskRows;
  /** 同任务迭代覆写记录：历史旧账本按父运行实际轮次连接判断，而不是只看任务初始连接。 */
  private final dev.workbench.persistence.repository.RunIterationRepository runIterations;

  /** 生产装配：注入轮次覆写表，保证旧键账本与 effectiveSource 同口径。 */
  @org.springframework.beans.factory.annotation.Autowired
  public CostService(
      ProviderPriceVersionRepository prices,
      RunCostLimitRepository limits,
      CostReservationRepository reservations,
      TransactionTemplate tx,
      PlatformTransactionManager transactionManager,
      ObjectMapper json,
      dev.workbench.modelconnection.ModelConnectionService connections,
      dev.workbench.persistence.repository.RunRepository runRows,
      dev.workbench.persistence.repository.TaskRepository taskRows,
      dev.workbench.persistence.repository.RunIterationRepository runIterations) {
    this.prices = prices;
    this.limits = limits;
    this.reservations = reservations;
    this.tx = tx;
    this.json = json;
    this.connections = connections;
    this.runRows = runRows;
    this.taskRows = taskRows;
    this.runIterations = runIterations;
    this.settlementTx = new TransactionTemplate(transactionManager);
    this.settlementTx.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
  }

  /** 兼容既有直接构造 CostService 的单元测试；无轮次表时回退任务连接。 */
  public CostService(
      ProviderPriceVersionRepository prices,
      RunCostLimitRepository limits,
      CostReservationRepository reservations,
      TransactionTemplate tx,
      PlatformTransactionManager transactionManager,
      ObjectMapper json,
      dev.workbench.modelconnection.ModelConnectionService connections,
      dev.workbench.persistence.repository.RunRepository runRows,
      dev.workbench.persistence.repository.TaskRepository taskRows) {
    this(prices, limits, reservations, tx, transactionManager, json, connections, runRows, taskRows, null);
  }

  /** 模拟模型默认价格为零，便于没有费用配置时保持原行为。 */
  @PostConstruct
  void ensureMockPrice() {
    if (prices
        .findFirstByProviderAndModelAndActiveTrueOrderByVersionDesc(PROVIDER, ModelKind.MOCK.code())
        .isEmpty()) {
      publish(PROVIDER, ModelKind.MOCK.code(), "CNY", 0, 0, 4096, 4096, "system");
    }
  }

  @Transactional
  public Price publish(
      String provider,
      String model,
      String currency,
      long inputMicrosPerMillion,
      long outputMicrosPerMillion,
      int inputTokenUpperBound,
      int outputTokenUpperBound,
      String publishedBy) {
    if (provider == null || !provider.matches("[A-Za-z0-9._-]{1,60}"))
      throw new IllegalArgumentException("供应方名称无效。");
    if (model == null || !model.matches("[A-Za-z0-9._:-]{1,80}"))
      throw new IllegalArgumentException("模型名称无效。");
    if (currency == null || !currency.matches("[A-Z]{2,10}"))
      throw new IllegalArgumentException("币种无效。");
    if (inputMicrosPerMillion < 0
        || outputMicrosPerMillion < 0
        || inputTokenUpperBound < 1
        || outputTokenUpperBound < 1
        || inputTokenUpperBound > 1_000_000
        || outputTokenUpperBound > 1_000_000) throw new IllegalArgumentException("价格或单次上界无效。");
    for (var active : prices.findByProviderAndModelAndActiveTrue(provider, model))
      active.deactivate();
    int version =
        prices.findAllByOrderByProviderAscModelAscVersionDesc().stream()
                .filter(row -> row.getProvider().equals(provider) && row.getModel().equals(model))
                .mapToInt(ProviderPriceVersionEntity::getVersion)
                .max()
                .orElse(0)
            + 1;
    var saved =
        prices.saveAndFlush(
            new ProviderPriceVersionEntity(
                dev.workbench.domain.WorkbenchIds.newId(),
                provider,
                model,
                version,
                currency,
                inputMicrosPerMillion,
                outputMicrosPerMillion,
                inputTokenUpperBound,
                outputTokenUpperBound,
                true,
                Instant.now().toString()));
    return toPrice(saved, publishedBy);
  }

  /** 兼容直接创建任务的单模型预算绑定（非 BYOK 模型）。 */
  @Transactional
  public void bindLimit(String runId, ModelMode mode, Long maxCostMicros) {
    bindLimit(runId, mode, null, maxCostMicros);
  }

  /**
   * 直接创建任务的单模型预算绑定。
   *
   * <p>BYOK 运行时按连接冻结参考单价版本；未配置参考单价直接拒绝费用硬预算（Token 上限不受影响）。
   */
  @Transactional
  public void bindLimit(
      String runId, ModelMode mode, String connectionId, Long maxCostMicros) {
    if (maxCostMicros == null) return;
    ModelKind kind = ModelKind.forMode(mode);
    dev.workbench.planning.BudgetPricing pricing =
        requireBudgetPricingFor(
            List.of(new dev.workbench.planning.CandidateBudgetValidator.PriceRequest(kind, connectionId)),
            maxCostMicros);
    bindLimit(runId, pricing);
  }

  /**
   * 在任务创建事务内冻结确认时解析出的每个实际模型价格版本。
   *
   * <p>后续发布同币种新版本只会让新运行使用新价格；本运行始终按这里保存的版本结算。
   * 冻结校验与运行期取价使用同一绑定键（{@link BudgetPricing.ModelPrice#bindingKey()}），
   * 避免「写入用旧键、读取用复合键」这类静默失配。
   */
  @Transactional
  public void bindLimit(String runId, dev.workbench.planning.BudgetPricing pricing) {
    if (pricing == null) return;
    if (limits.existsById(runId)) throw new IllegalStateException("运行已绑定费用预算。");
    var byModel = new java.util.LinkedHashMap<String, String>();
    String defaultPriceId = null;
    String currency = null;
    for (var binding : pricing.prices()) {
      var price =
          prices
              .findById(binding.priceVersionId())
              .orElseThrow(() -> new IllegalArgumentException("确认时的价格版本已不存在，请重新确认。"));
      if (!price.getModel().equals(binding.bindingKey()))
        throw new IllegalArgumentException("确认时的价格版本与模型不匹配：" + binding.bindingKey());
      if (!price.getCurrency().equals(binding.currency()))
        throw new IllegalArgumentException("确认时的价格币种已变化，请重新确认。");
      if (currency == null) currency = price.getCurrency();
      else if (!currency.equals(price.getCurrency()))
        throw new IllegalArgumentException("确认时的模型价格币种不一致，请重新确认。");
      byModel.put(binding.bindingKey(), price.getId());
      if (defaultPriceId == null) defaultPriceId = price.getId();
    }
    if (defaultPriceId == null) throw new IllegalArgumentException("费用硬预算没有绑定任何模型价格。");
    String time = Instant.now().toString();
    limits.saveAndFlush(
        new RunCostLimitEntity(
            runId, pricing.maxCostMicros(), defaultPriceId, writeModelPrices(byModel), time, time));
  }

  /** 恢复子运行沿用父运行价格版本，并把已结算和未结算预留从可用额度中扣除。 */
  @Override
  @Transactional
  public void inheritLimit(String parentRunId, String childRunId) {
    inheritLimit(parentRunId, childRunId, null);
  }

  /** 分叉前同步核验跨平台模型切换所需的价格绑定，避免派发出首次预留必败的运行。 */
  @Override
  public void requireForkPricingReady(String parentRunId, ModelMode childMode) {
    if (parentRunId == null || childMode == null || childMode == ModelMode.USER) return;
    var parent = limits.findById(parentRunId).orElse(null);
    if (parent == null) return;
    resolveChildModelPrices(parent, childMode);
  }

  /**
   * 继承父运行剩余额度；显式切换到父运行未绑定的平台模型时，为子运行补齐该模型当前生效价格绑定。
   */
  @Override
  @Transactional
  public void inheritLimit(String parentRunId, String childRunId, ModelMode childMode) {
    if (parentRunId == null || childRunId == null || parentRunId.equals(childRunId)) return;
    var parent = limits.findById(parentRunId).orElse(null);
    if (parent == null || limits.existsById(childRunId)) return;
    long remaining =
        Math.max(
            0, parent.getMaxCostMicros() - parent.getSettledMicros() - parent.getReservedMicros());
    String modelPricesJson = resolveChildModelPrices(parent, childMode);
    String time = Instant.now().toString();
    limits.save(
        new RunCostLimitEntity(
            childRunId,
            remaining,
            parent.getPriceVersionId(),
            modelPricesJson,
            time,
            time));
  }

  @Override
  public java.util.Optional<dev.workbench.planning.CostLimitPort.PreparedInheritedLimit>
      prepareInheritedLimit(String parentRunId, ModelMode childMode) {
    return prepareInheritedLimit(parentRunId, childMode, null);
  }

  /**
   * BYOK 感知的预算继承解析：父运行有硬预算时，同连接沿用冻结价、换连接先按新连接冻结参考单价并校验币种。
   *
   * <p>父运行没有账本时返回空，子运行维持无硬预算。剩余额度为 0 时仍会写出一条 {@code maxCostMicros=0}
   * 的子账本：这样首次 {@link #reserve(String, ModelKind, String)} 必然因 {@code 0 + estimate > 0} 抛出
   * {@code StopExecution(COST_LIMIT)}，而不是让子运行在没有预算行的情况下继续跑。
   */
  @Override
  public java.util.Optional<dev.workbench.planning.CostLimitPort.PreparedInheritedLimit>
      prepareInheritedLimit(String parentRunId, ModelMode childMode, String childConnectionId) {
    if (parentRunId == null || childMode == null) return java.util.Optional.empty();
    var parent = limits.findById(parentRunId).orElse(null);
    if (parent == null) return java.util.Optional.empty();
    long remaining =
        Math.max(0, parent.getMaxCostMicros() - parent.getSettledMicros() - parent.getReservedMicros());
    String modelPricesJson =
        resolveChildModelPrices(parentRunId, parent, childMode, childConnectionId);
    return java.util.Optional.of(
        new dev.workbench.planning.CostLimitPort.PreparedInheritedLimit(
            remaining, parent.getPriceVersionId(), modelPricesJson));
  }

  @Override
  public void applyPreparedLimit(
      String childRunId, dev.workbench.planning.CostLimitPort.PreparedInheritedLimit prepared) {
    if (childRunId == null || prepared == null || limits.existsById(childRunId)) return;
    String time = Instant.now().toString();
    limits.save(
        new RunCostLimitEntity(
            childRunId,
            prepared.remainingMicros(),
            prepared.defaultPriceVersionId(),
            prepared.modelPriceVersionsJson(),
            time,
            time));
  }

  private String resolveChildModelPrices(RunCostLimitEntity parent, ModelMode childMode) {
    return resolveChildModelPrices(null, parent, childMode, null);
  }

  private String resolveChildModelPrices(
      String parentRunId, RunCostLimitEntity parent, ModelMode childMode, String childConnectionId) {
    String existingJson = parent.getModelPriceVersionsJson();
    if (childMode == null) return existingJson;
    if (childMode == ModelMode.USER) {
      // 无目标连接（如恢复场景）时保持既有账本，由 boundPrice 在派发前失败关闭。
      if (childConnectionId == null || childConnectionId.isBlank()) return existingJson;
      var byokBindings = readModelPrices(existingJson);
      String targetKey = BYOK_BINDING_PREFIX + childConnectionId;
      if (byokBindings.containsKey(targetKey)) return existingJson;
      // 历史旧账本：价格只绑在 user-connection 历史键上；仅当目标连接就是父运行所属任务的连接时才沿用，
      // 否则按「换连接」重新冻结单价，绝不错套另一条连接的参考价。
      if (byokBindings.containsKey(LEGACY_BYOK_KEY)
          && sameAsParentConnection(parentRunId, childConnectionId)) return existingJson;
      var targetPrice = byokPrice(childConnectionId);
      var parentPrice = resolveParentPrice(parent, byokBindings);
      if (parentPrice != null && !parentPrice.getCurrency().equals(targetPrice.getCurrency()))
        throw new dev.workbench.framework.api.CodedClientException(
            dev.workbench.modelconnection.ModelPolicyService.INCONSISTENT_BUDGET_CURRENCY,
            "目标 BYOK 连接参考单价币种（"
                + targetPrice.getCurrency()
                + "）与源运行预算币种（"
                + parentPrice.getCurrency()
                + "）不一致，无法直接继承预算。");
      var switched = new java.util.LinkedHashMap<>(byokBindings);
      // 换连接后不再保留历史旧键：避免后续分叉把 A 的账本误读成 B 的历史价。
      switched.remove(LEGACY_BYOK_KEY);
      switched.put(targetKey, targetPrice.getId());
      return writeModelPrices(switched);
    }
    var bindings = readModelPrices(existingJson);
    String modelCode = ModelKind.forMode(childMode).code();
    if (bindings.containsKey(modelCode)) return existingJson;
    // 旧账本（modelPriceVersionsJson 为空、仅靠 priceVersionId 冻结单价）：
    // 子运行未切模型（与父默认价格版本同模型）时，必须冻结继承父运行原价格版本，绝不静默换成当前最新单价。
    if (bindings.isEmpty() && parent.getPriceVersionId() != null) {
      var legacyParentPrice = prices.findById(parent.getPriceVersionId()).orElse(null);
      if (legacyParentPrice != null && legacyParentPrice.getModel().equals(modelCode)) {
        var frozen = new java.util.LinkedHashMap<String, String>();
        frozen.put(modelCode, legacyParentPrice.getId());
        return writeModelPrices(frozen);
      }
    }
    var active =
        prices
            .findFirstByProviderAndModelAndActiveTrueOrderByVersionDesc(PROVIDER, modelCode)
            .orElseThrow(
                () ->
                    new IllegalStateException(
                        "平台未配置模型 " + modelCode + " 的生效价格版本，无法继承预算并切换该模型。"));
    // 历史空映射也要有币种基线：优先父预算默认价格版本；缺失时从已有映射的任一价格版本解析。
    var parentPrice = resolveParentPrice(parent, bindings);
    if (parentPrice != null && !parentPrice.getCurrency().equals(active.getCurrency())) {
      throw new IllegalStateException(
          "目标模型价格币种（"
              + active.getCurrency()
              + "）与源运行预算币种（"
              + parentPrice.getCurrency()
              + "）不一致，无法直接继承预算。");
    }
    var updated = new java.util.LinkedHashMap<>(bindings);
    // 跨模型分叉旧账本时一并保留父模型冻结价格版本，确保子映射完整且不丢失原基线。
    if (bindings.isEmpty()
        && parentPrice != null
        && parent.getPriceVersionId() != null
        && parent.getPriceVersionId().equals(parentPrice.getId())) {
      updated.put(parentPrice.getModel(), parentPrice.getId());
    }
    updated.put(modelCode, active.getId());
    return writeModelPrices(updated);
  }

  /**
   * 旧账本历史键的连接归属复验：父运行所属任务记录的连接必须与本次目标连接一致。
   *
   * <p>只读投影缺失（历史数据、单测裸装配）时保守返回 false，按换连接重新取价并在缺价时失败关闭。
   */
  private boolean sameAsParentConnection(String parentRunId, String childConnectionId) {
    if (parentRunId == null || parentRunId.isBlank() || childConnectionId == null) return false;
    // 优先按父运行实际轮次的覆写记录判定：与 RunIterationService/RunForkService 的 effectiveSource 同口径。
    if (runIterations != null) {
      var note = runIterations.findById(parentRunId).orElse(null);
      if (note != null && note.getModelMode() != null && !note.getModelMode().isBlank()) {
        if (!ModelMode.USER.code().equalsIgnoreCase(note.getModelMode())) return false;
        return childConnectionId.equals(note.getModelConnectionId());
      }
    }
    var run = runRows.findRunById(parentRunId).orElse(null);
    if (run == null || run.taskId() == null || run.taskId().isBlank()) return false;
    var task = taskRows.findTaskById(run.taskId()).orElse(null);
    return task != null && childConnectionId.equals(task.modelConnectionId());
  }

  /** 父预算币种解析：默认价格版本优先，其次任意已绑定模型的价格版本。 */
  private dev.workbench.persistence.entity.ProviderPriceVersionEntity resolveParentPrice(
      RunCostLimitEntity parent, Map<String, String> bindings) {
    if (parent.getPriceVersionId() != null) {
      var direct = prices.findById(parent.getPriceVersionId()).orElse(null);
      if (direct != null) return direct;
    }
    for (String priceId : bindings.values()) {
      var candidate = prices.findById(priceId).orElse(null);
      if (candidate != null) return candidate;
    }
    return null;
  }

  /** 每次 ModelCall 使用实际模型的价格版本，支持同一运行混用不同模型。 */
  private ProviderPriceVersionEntity priceFor(ModelKind model) {
    return prices
        .findFirstByProviderAndModelAndActiveTrueOrderByVersionDesc(PROVIDER, model.code())
        .orElseThrow(
            () ->
                new StopExecution(
                    StopCause.COST_LIMIT, "模型 " + model.code() + " 未配置生效价格版本，无法继续执行费用硬预算。"));
  }

  /** 已确认运行固定使用绑定价格；仅旧运行缺少绑定映射时回退到原默认价格/当前生效价格。 */
  private ProviderPriceVersionEntity boundPrice(RunCostLimitEntity limit, ModelKind model) {
    return boundPrice(limit, model, null);
  }

  /**
   * 已确认运行固定使用绑定价格，并对 BYOK 连接执行双格式校验。
   *
   * <p>① 新格式：{@code model == USER_CONNECTION && connectionId != null} 时优先按
   * {@code "user_connection:" + connectionId} 取价，并严格校验价格版本的 {@code model} 与该复合键一致；
   * ② 历史格式：新复合键缺失时按真实历史键 {@code "user-connection"} 兼容读取并校验；旧账本仅有
   * {@code price_version_id} 时，只有该价格版本本身就是 {@code "user-connection"} 才允许继续；
   * ③ 任一取价失败一律抛 {@link StopExecution}，绝不回退到「当前最新价格」静默计费。
   */
  private ProviderPriceVersionEntity boundPrice(
      RunCostLimitEntity limit, ModelKind model, String connectionId) {
    var bindings = readModelPrices(limit.getModelPriceVersionsJson());
    if (model == ModelKind.USER_CONNECTION && connectionId != null && !connectionId.isBlank()) {
      String key = BYOK_BINDING_PREFIX + connectionId;
      String priceId = bindings.get(key);
      if (priceId != null) {
        var bound = requireBoundPrice(priceId);
        if (!bound.getModel().equals(key))
          throw new StopExecution(
              StopCause.COST_LIMIT, "运行绑定的价格版本与 BYOK 连接 " + connectionId + " 不匹配，不能继续派发。");
        return bound;
      }
      String legacyId = bindings.get(LEGACY_BYOK_KEY);
      if (legacyId != null) {
        var legacy = requireBoundPrice(legacyId);
        if (!legacy.getModel().equals(LEGACY_BYOK_KEY))
          throw new StopExecution(
              StopCause.COST_LIMIT, "历史 BYOK 价格版本与真实历史键 " + LEGACY_BYOK_KEY + " 不匹配，不能继续派发。");
        return legacy;
      }
      if (bindings.isEmpty() && limit.getPriceVersionId() != null) {
        var legacy = prices.findById(limit.getPriceVersionId()).orElse(null);
        if (legacy != null && legacy.getModel().equals(LEGACY_BYOK_KEY)) return legacy;
      }
      throw new StopExecution(
          StopCause.COST_LIMIT,
          "运行未绑定 BYOK 连接 " + connectionId + " 的确认价格版本，不能继续派发。");
    }
    if (!bindings.isEmpty()) {
      String priceId = bindings.get(model.code());
      if (priceId == null)
        throw new StopExecution(
            StopCause.COST_LIMIT, "运行未绑定模型 " + model.code() + " 的确认价格版本，不能继续派发。");
      var bound = requireBoundPrice(priceId);
      if (!bound.getModel().equals(model.code()))
        throw new StopExecution(
            StopCause.COST_LIMIT, "运行绑定的价格版本与模型 " + model.code() + " 不匹配，不能继续派发。");
      return bound;
    }
    // 旧账本没有逐模型映射：沿用默认价格，模型不匹配时才回退到当前生效价格。
    String legacyId = limit.getPriceVersionId();
    if (legacyId != null) {
      var legacy = prices.findById(legacyId);
      if (legacy.isPresent() && legacy.get().getModel().equals(model.code())) return legacy.get();
    }
    return priceFor(model);
  }

  private ProviderPriceVersionEntity requireBoundPrice(String priceId) {
    return prices
        .findById(priceId)
        .orElseThrow(
            () -> new StopExecution(StopCause.COST_LIMIT, "运行绑定的模型价格版本已不存在，不能继续派发。"));
  }

  /**
   * 确认前核对实际模型集合：每个模型都必须有生效价格，且硬预算只能在一个币种内汇总。
   *
   * <p>不同模型可以有不同的输入/输出单价与版本；拒绝的只是缺价和跨币种直接相加。
   */
  @Override
  public dev.workbench.planning.BudgetPricing requireBudgetPricing(
      java.util.Collection<ModelKind> models, long maxCostMicros) {
    if (maxCostMicros < 1 || maxCostMicros > 1_000_000_000L)
      throw new IllegalArgumentException("费用硬预算须在 1 到 1000000000 微单位之间。");
    var missing = new java.util.ArrayList<String>();
    var bindings = new java.util.ArrayList<dev.workbench.planning.BudgetPricing.ModelPrice>();
    String currency = null;
    for (ModelKind model : models) {
      var price =
          prices.findFirstByProviderAndModelAndActiveTrueOrderByVersionDesc(PROVIDER, model.code());
      if (price.isEmpty()) {
        missing.add(model.code());
        continue;
      }
      if (currency == null) currency = price.get().getCurrency();
      else if (!currency.equals(price.get().getCurrency()))
        throw new IllegalArgumentException(
            "实际模型价格币种不一致（" + currency + ", " + price.get().getCurrency() + "），不能汇总到同一硬预算。");
      bindings.add(
          new dev.workbench.planning.BudgetPricing.ModelPrice(
              model, price.get().getId(), price.get().getCurrency()));
    }
    if (!missing.isEmpty())
      throw new IllegalArgumentException("以下实际模型缺少生效价格，不能启用费用硬预算：" + String.join(", ", missing));
    return new dev.workbench.planning.BudgetPricing(maxCostMicros, bindings);
  }

  /**
   * BYOK 感知的预算冻结：每个 BYOK 连接按自身参考单价生成不可变价格版本。
   *
   * <p>约束：① 任一带费用的 BYOK 连接缺少参考单价 → {@code 400 MODEL_REFERENCE_PRICE_REQUIRED}；
   * ② 全部条目必须同币种 → 否则 {@code 400 INCONSISTENT_BUDGET_CURRENCY}；③ 同一连接在一次运行里只冻结一次。
   */
  @Override
  public dev.workbench.planning.BudgetPricing requireBudgetPricingFor(
      java.util.List<dev.workbench.planning.CandidateBudgetValidator.PriceRequest> requests,
      long maxCostMicros) {
    if (maxCostMicros < 1 || maxCostMicros > 1_000_000_000L)
      throw new IllegalArgumentException("费用硬预算须在 1 到 1000000000 微单位之间。");
    if (requests == null || requests.isEmpty())
      throw new IllegalArgumentException("费用硬预算没有绑定任何模型价格。");
    var bindings = new java.util.ArrayList<dev.workbench.planning.BudgetPricing.ModelPrice>();
    var seen = new java.util.LinkedHashSet<String>();
    var missing = new java.util.ArrayList<String>();
    String currency = null;
    for (var request : requests) {
      if (request == null || request.model() == null) continue;
      ProviderPriceVersionEntity price;
      String currencyOfPrice;
      if (request.model() == ModelKind.USER_CONNECTION) {
        String connectionId = request.connectionId();
        if (connectionId == null || connectionId.isBlank())
          throw new dev.workbench.framework.api.CodedClientException(
              dev.workbench.modelconnection.ModelPolicyService.MODEL_REFERENCE_PRICE_REQUIRED,
              "费用硬预算要求每个自带 Key 连接都显式选择连接并配置参考单价；仅限制 Token 时请改用 maxReportedTokens。");
        String key = BYOK_BINDING_PREFIX + connectionId;
        if (!seen.add(key)) continue;
        price = byokPrice(connectionId);
        currencyOfPrice = price.getCurrency();
        if (currency == null) currency = currencyOfPrice;
        else if (!currency.equals(currencyOfPrice))
          throw new dev.workbench.framework.api.CodedClientException(
              dev.workbench.modelconnection.ModelPolicyService.INCONSISTENT_BUDGET_CURRENCY,
              "BYOK 连接参考单价币种不一致（" + currency + ", " + currencyOfPrice + "），不能汇总到同一硬预算。");
        bindings.add(
            new dev.workbench.planning.BudgetPricing.ModelPrice(
                ModelKind.USER_CONNECTION, price.getId(), price.getCurrency(), connectionId));
      } else {
        var active =
            prices.findFirstByProviderAndModelAndActiveTrueOrderByVersionDesc(
                PROVIDER, request.model().code());
        if (active.isEmpty()) {
          missing.add(request.model().code());
          continue;
        }
        price = active.get();
        currencyOfPrice = price.getCurrency();
        if (currency == null) currency = currencyOfPrice;
        else if (!currency.equals(currencyOfPrice))
          throw new dev.workbench.framework.api.CodedClientException(
              dev.workbench.modelconnection.ModelPolicyService.INCONSISTENT_BUDGET_CURRENCY,
              "实际模型价格币种不一致（" + currency + ", " + currencyOfPrice + "），不能汇总到同一硬预算。");
        bindings.add(
            new dev.workbench.planning.BudgetPricing.ModelPrice(
                request.model(), price.getId(), price.getCurrency()));
      }
    }
    if (!missing.isEmpty())
      throw new IllegalArgumentException("以下实际模型缺少生效价格，不能启用费用硬预算：" + String.join(", ", missing));
    return new dev.workbench.planning.BudgetPricing(maxCostMicros, bindings);
  }

  /**
   * 复用或新建 BYOK 连接的不可变参考价格版本。
   *
   * <p>连接改价时发布新版本并让旧行失效，旧运行仍按各自冻结的 {@code price_version_id} 结算。
   */
  private ProviderPriceVersionEntity byokPrice(String connectionId) {
    var reference =
        connections == null
            ? java.util.Optional.<dev.workbench.modelconnection.ModelConnectionService.ReferencePrice>
                empty()
            : connections.referencePrice(connectionId);
    var price =
        reference
            .filter(dev.workbench.modelconnection.ModelConnectionService.ReferencePrice::configured)
            .orElseThrow(
                () ->
                    new dev.workbench.framework.api.CodedClientException(
                        dev.workbench.modelconnection.ModelPolicyService.MODEL_REFERENCE_PRICE_REQUIRED,
                        "自带 Key 连接未配置参考单价；请补充输入/输出单价，或改用 maxReportedTokens 仅限制 Token。"));
    String model = BYOK_BINDING_PREFIX + connectionId;
    long inputMicros = Math.round(price.inputPricePer1m() * 1_000_000d);
    long outputMicros = Math.round(price.outputPricePer1m() * 1_000_000d);
    String currency = price.currency() == null ? "CNY" : price.currency();
    var existing =
        prices.findFirstByProviderAndModelAndActiveTrueOrderByVersionDesc(BYOK_PROVIDER, model);
    if (existing.isPresent()
        && existing.get().getCurrency().equals(currency)
        && existing.get().getInputMicrosPerMillion() == inputMicros
        && existing.get().getOutputMicrosPerMillion() == outputMicros)
      return existing.get();
    publish(
        BYOK_PROVIDER,
        model,
        currency,
        inputMicros,
        outputMicros,
        BYOK_INPUT_UPPER_BOUND,
        BYOK_OUTPUT_UPPER_BOUND,
        "byok");
    return prices
        .findFirstByProviderAndModelAndActiveTrueOrderByVersionDesc(BYOK_PROVIDER, model)
        .orElseThrow(() -> new IllegalStateException("BYOK 参考价格版本发布后未生效。"));
  }

  private String writeModelPrices(java.util.Map<String, String> byModel) {
    try {
      return json.writeValueAsString(byModel);
    } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
      throw new IllegalStateException("无法保存运行模型价格绑定。", e);
    }
  }

  private java.util.Map<String, String> readModelPrices(String value) {
    if (value == null || value.isBlank()) return java.util.Map.of();
    try {
      return json.readValue(
          value,
          json.getTypeFactory()
              .constructMapType(java.util.LinkedHashMap.class, String.class, String.class));
    } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
      throw new IllegalStateException("无法读取运行模型价格绑定。", e);
    }
  }

  /** 派发前预留可计价上界；额度不足时抛出受控停止，不启动模型调用。 */
  public Reservation reserve(String runId, ModelKind model) {
    return reserve(runId, model, null);
  }

  /**
   * 派发前预留可计价上界；BYOK 连接按 {@code "user_connection:" + connectionId} 取冻结价格。
   *
   * <p>{@code connectionId} 来自节点最终生效的模型覆盖（节点覆盖 &gt; 私有 Agent 固定模型 &gt; 任务级连接），
   * 因此同一运行内的多个 BYOK 连接各自预留、各自结算，互不覆盖。
   */
  public Reservation reserve(String runId, ModelKind model, String connectionId) {
    return tx.execute(
        ignored -> {
          RunCostLimitEntity limit = limits.lockByRunId(runId).orElse(null);
          if (limit == null) return Reservation.NONE;
          ProviderPriceVersionEntity price = boundPrice(limit, model, connectionId);
          var base = prices.findById(limit.getPriceVersionId()).orElse(null);
          if (base != null && !base.getCurrency().equals(price.getCurrency()))
            throw new StopExecution(
                StopCause.COST_LIMIT,
                "本次模型价格币种 "
                    + price.getCurrency()
                    + " 与运行预算币种 "
                    + base.getCurrency()
                    + " 不一致，已停止派发。");
          long estimate = price.upperBoundMicros();
          long committed = Math.addExact(limit.getReservedMicros(), limit.getSettledMicros());
          // 显式拦截零余额/零上界：极小单价整数除法可能把 estimate 归零，不能让已耗尽账本继续放行。
          if (limit.getMaxCostMicros() <= 0
              || committed >= limit.getMaxCostMicros()
              || Math.addExact(committed, estimate) > limit.getMaxCostMicros())
            throw new StopExecution(
                StopCause.COST_LIMIT,
                "费用硬预算不足：已预留 "
                    + limit.getReservedMicros()
                    + "，已结算 "
                    + limit.getSettledMicros()
                    + "，本次上界 "
                    + estimate
                    + "，上限 "
                    + limit.getMaxCostMicros()
                    + " 微单位。");
          String time = Instant.now().toString();
          var row =
              reservations.save(
                  new CostReservationEntity(
                      dev.workbench.domain.WorkbenchIds.newId(),
                      runId,
                      estimate,
                      price.getId(),
                      "RESERVED",
                      time,
                      time));
          limit.reserve(estimate, time);
          limits.save(limit);
          return new Reservation(
              row.getId(),
              estimate,
              price.getInputTokenUpperBound(),
              price.getOutputTokenUpperBound(),
              row.getRunId());
        });
  }

  /**
   * 在独立事务中持久化实际用量和超支结果，再返回给调用方停止后续调用。
   *
   * <p>结算不能被外层运行事务回滚；否则账本会丢失已实际发生的费用。
   */
  public Settlement settle(Reservation reservation, Integer input, Integer output) {
    if (reservation == null || reservation.id() == null) return Settlement.none();
    Settlement result =
        settlementTx.execute(
            ignored -> {
              // 先锁运行预算行，再首次读取预留：提前 findById 会让实体进入 Hibernate 一级缓存，锁后重查仍拿到旧快照。
              String runId = reservation.runId();
              if (runId == null) return Settlement.none();
              RunCostLimitEntity limit =
                  limits
                      .lockByRunId(runId)
                      .orElseThrow(() -> new IllegalStateException("费用预算记录缺失。"));
              var row = reservations.findById(reservation.id()).orElse(null);
              if (row == null || !"RESERVED".equals(row.getStatus())) return Settlement.none();
              String priceId =
                  row.getPriceVersionId() == null
                      ? limit.getPriceVersionId()
                      : row.getPriceVersionId();
              ProviderPriceVersionEntity price =
                  prices.findById(priceId).orElseThrow(() -> new IllegalStateException("价格版本缺失。"));
              boolean unknown = input == null || output == null;
              Long actual = unknown ? null : price.cost(Math.max(0, input), Math.max(0, output));
              String time = Instant.now().toString();
              limit.settle(row.getReservedMicros(), actual == null ? 0 : actual, unknown, time);
              limits.save(limit);
              long overage =
                  unknown ? 0 : Math.max(0, limit.getSettledMicros() - limit.getMaxCostMicros());
              row.settle(actual, unknown, overage, time);
              reservations.save(row);
              return new Settlement(
                  row.getId(),
                  actual,
                  unknown,
                  overage,
                  limit.getSettledMicros(),
                  limit.getMaxCostMicros());
            });
    return result == null ? Settlement.none() : result;
  }

  /** 输入未通过价格上界校验时释放预留，不记为已结算或未知用量。 */
  public void cancel(Reservation reservation) {
    if (reservation == null || reservation.id() == null) return;
    settlementTx.executeWithoutResult(
        ignored -> {
          String runId = reservation.runId();
          if (runId == null) return;
          // 与结算同序加锁：先锁运行预算行，再首次读取预留，避免一级缓存旧快照与并发双释放。
          RunCostLimitEntity limit = limits.lockByRunId(runId).orElse(null);
          var row = reservations.findById(reservation.id()).orElse(null);
          if (row == null || !"RESERVED".equals(row.getStatus())) return;
          if (limit != null) {
            limit.release(row.getReservedMicros(), Instant.now().toString());
            limits.save(limit);
          }
          row.cancel(Instant.now().toString());
          reservations.save(row);
        });
  }

  /**
   * 只读子分队的费用归因：按运行已冻结的价格版本对一组真实 Token 计价。
   *
   * <p>只读归因，不预留、不结算、不改账本：子分队自己的模型调用已经经过 {@link #reserve} /
   * {@link #settle} 计入同一运行预算，这里再预留一次会造成双扣。Token 未知时返回 {@code null}，
   * 绝不用估算值冒充真实账单。
   */
  public Long microsFor(
      String runId, ModelKind model, String connectionId, Integer input, Integer output) {
    if (runId == null || model == null || input == null || output == null) return null;
    var limit = limits.findById(runId).orElse(null);
    if (limit == null) return null;
    var price = boundPrice(limit, model, connectionId);
    return price.cost(Math.max(0, input), Math.max(0, output));
  }

  public Map<String, Object> estimate(String runId) {
    var limit = limits.findById(runId).orElse(null);
    if (limit == null) return null;
    var price = prices.findById(limit.getPriceVersionId()).orElse(null);
    var result = new LinkedHashMap<String, Object>();
    result.put("CURRENCY", price == null ? null : price.getCurrency());
    result.put("MAX_COST_MICROS", limit.getMaxCostMicros());
    result.put("RESERVED_MICROS", limit.getReservedMicros());
    result.put("SETTLED_MICROS", limit.getSettledMicros());
    result.put("UNKNOWN_CALLS", limit.getUnknownCalls());
    result.put("OVERAGE_MICROS", limit.getOverageMicros());
    result.put("OVER_BUDGET", limit.getOverageMicros() > 0);
    result.put("PRICE_PROVIDER", price == null ? null : price.getProvider());
    result.put("PRICE_MODEL", price == null ? null : price.getModel());
    result.put("PRICE_VERSION", price == null ? null : price.getVersion());
    result.put("INPUT_MICROS_PER_MILLION", price == null ? null : price.getInputMicrosPerMillion());
    result.put(
        "OUTPUT_MICROS_PER_MILLION", price == null ? null : price.getOutputMicrosPerMillion());
    result.put("PER_CALL_UPPER_BOUND_MICROS", price == null ? null : price.upperBoundMicros());
    result.put("INPUT_TOKEN_UPPER_BOUND", price == null ? null : price.getInputTokenUpperBound());
    result.put("OUTPUT_TOKEN_UPPER_BOUND", price == null ? null : price.getOutputTokenUpperBound());
    result.put("REMAINING_MICROS", limit.getMaxCostMicros() - limit.getSettledMicros());
    result.put(
        "RESERVATIONS",
        reservations.findByRunIdOrderByCreatedAtAsc(runId).stream().map(this::map).toList());
    return result;
  }

  public List<Price> listPrices() {
    return prices.findAllByOrderByProviderAscModelAscVersionDesc().stream()
        .map(row -> toPrice(row, null))
        .toList();
  }

  private Map<String, Object> map(CostReservationEntity row) {
    var price =
        row.getPriceVersionId() == null
            ? null
            : prices.findById(row.getPriceVersionId()).orElse(null);
    Map<String, Object> item = new LinkedHashMap<>();
    item.put("ID", row.getId());
    item.put("RESERVED_MICROS", row.getReservedMicros());
    item.put("SETTLED_MICROS", row.getSettledMicros());
    item.put("OVER_BUDGET_MICROS", row.getOverBudgetMicros());
    item.put("STATUS", row.getStatus());
    item.put("CREATED_AT", row.getCreatedAt());
    item.put("PRICE_VERSION_ID", row.getPriceVersionId());
    item.put("PRICE_MODEL", price == null ? null : price.getModel());
    item.put("CURRENCY", price == null ? null : price.getCurrency());
    item.put("INPUT_MICROS_PER_MILLION", price == null ? null : price.getInputMicrosPerMillion());
    item.put("OUTPUT_MICROS_PER_MILLION", price == null ? null : price.getOutputMicrosPerMillion());
    item.put("PRICE_VERSION", price == null ? null : price.getVersion());
    return item;
  }

  private static Price toPrice(ProviderPriceVersionEntity row, String publishedBy) {
    return new Price(
        row.getId(),
        row.getProvider(),
        row.getModel(),
        row.getVersion(),
        row.getCurrency(),
        row.getInputMicrosPerMillion(),
        row.getOutputMicrosPerMillion(),
        row.getInputTokenUpperBound(),
        row.getOutputTokenUpperBound(),
        row.isActive(),
        row.getCreatedAt(),
        publishedBy);
  }

  public record Reservation(
      String id,
      long reservedMicros,
      Integer inputTokenUpperBound,
      Integer outputTokenUpperBound,
      String runId) {
    public static final Reservation NONE = new Reservation(null, 0, null, null, null);

    /** 兼容既有四参调用。 */
    public Reservation(String id, long reservedMicros, Integer input, Integer output) {
      this(id, reservedMicros, input, output, null);
    }
  }

  public record Settlement(
      String reservationId,
      Long actualMicros,
      boolean unknown,
      long overBudgetMicros,
      long settledMicros,
      long maxCostMicros) {
    public static final Settlement NONE = new Settlement(null, null, false, 0, 0, 0);

    public static Settlement none() {
      return NONE;
    }
  }

  public record Price(
      String id,
      String provider,
      String model,
      int version,
      String currency,
      long inputMicrosPerMillion,
      long outputMicrosPerMillion,
      int inputTokenUpperBound,
      int outputTokenUpperBound,
      boolean active,
      String createdAt,
      String publishedBy) {}
}
