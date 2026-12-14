package dev.workbench.modelconnection;

import dev.workbench.auth.AuthService;
import dev.workbench.domain.WorkbenchIds;
import dev.workbench.domain.WorkbenchTime;
import dev.workbench.framework.outbound.OutboundUrlGuard;
import dev.workbench.framework.secret.ApiKeyMasker;
import dev.workbench.framework.secret.SecretCipher;
import dev.workbench.framework.trace.SensitiveDataMasker;
import dev.workbench.persistence.entity.UserModelConnectionEntity;
import dev.workbench.persistence.repository.UserModelConnectionRepository;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 用户自带模型连接（BYOK）配置。
 *
 * <p>密钥只以 AES-256-GCM 密文落库，任何返回值只含掩码。任务创建、想法整理与计划生成在发起 模型调用前校验连接归属与启用状态；运行时按连接标识解密一次，用完即丢。
 */
@Service
public class ModelConnectionService {
  private static final int MESSAGE_LIMIT = 500;
  private static final Path LEGACY_DEEPSEEK_KEY = Path.of("config", "deepseek-api-key.txt");
  /** 本机 Ollama 免密占位串：仍以 AES-256-GCM 密文落库，只是不携带任何真实凭据。 */
  private static final String OLLAMA_PLACEHOLDER_KEY = "ollama";
  /** 免密连接的展示掩码；与占位串一起明确告诉用户「这里没有真实密钥」。 */
  private static final String OLLAMA_KEY_MASK = "本地免密 (Ollama)";

  private final UserModelConnectionRepository connections;
  private final SecretCipher cipher;
  private final ModelProbe probe;
  private final AuthService auth;
  private final OutboundUrlGuard guard;
  private final java.util.function.BooleanSupplier legacyKeyExists;

  @org.springframework.beans.factory.annotation.Autowired
  public ModelConnectionService(
      UserModelConnectionRepository connections,
      ModelProbe probe,
      AuthService auth,
      OutboundUrlGuard guard) {
    this(connections, probe, auth, SecretCipher.shared(), guard);
  }

  /** 单元测试可注入固定主密钥，避免依赖本机 config/master.key。 */
  ModelConnectionService(
      UserModelConnectionRepository connections,
      ModelProbe probe,
      AuthService auth,
      SecretCipher cipher) {
    this(connections, probe, auth, cipher, OutboundUrlGuard.strict());
  }

  /** 单元测试可同时替换出站校验策略，覆盖回环开关与 DNS 结果。 */
  ModelConnectionService(
      UserModelConnectionRepository connections,
      ModelProbe probe,
      AuthService auth,
      SecretCipher cipher,
      OutboundUrlGuard guard) {
    this(connections, probe, auth, cipher, guard, () -> Files.exists(LEGACY_DEEPSEEK_KEY));
  }

  /** 单元测试可注入遗留密钥文件存在性，避免结果受宿主机是否放置 config/deepseek-api-key.txt 影响。 */
  ModelConnectionService(
      UserModelConnectionRepository connections,
      ModelProbe probe,
      AuthService auth,
      SecretCipher cipher,
      OutboundUrlGuard guard,
      java.util.function.BooleanSupplier legacyKeyExists) {
    this.connections = connections;
    this.probe = probe;
    this.auth = auth;
    this.cipher = cipher;
    this.guard = guard == null ? OutboundUrlGuard.strict() : guard;
    this.legacyKeyExists =
        legacyKeyExists == null ? () -> Files.exists(LEGACY_DEEPSEEK_KEY) : legacyKeyExists;
  }

  public record SaveRequest(
      String displayName,
      String providerType,
      String baseUrl,
      String modelName,
      String apiKey,
      Boolean enabled,
      Boolean isDefault,
      Double inputPricePer1m,
      Double outputPricePer1m,
      String currency) {}

  public record TestDraftRequest(
      String connectionId, String providerType, String baseUrl, String modelName, String apiKey) {}

  public record ConnectionView(
      String id,
      String displayName,
      String providerType,
      String providerLabel,
      String baseUrl,
      String modelName,
      String keyMasked,
      boolean enabled,
      boolean isDefault,
      Double inputPricePer1m,
      Double outputPricePer1m,
      String currency,
      String lastTestStatus,
      String lastTestMessage,
      String lastTestedAt,
      String createdAt,
      String updatedAt,
      boolean builtIn,
      boolean readOnly,
      String note) {}

  public record PresetView(
      String providerType,
      String label,
      String defaultBaseUrl,
      List<String> models,
      String docsUrl) {}

  public record ListView(
      List<ConnectionView> connections, List<ConnectionView> builtIns, List<PresetView> presets) {}

  public record TestResult(
      boolean ok, String status, long latencyMs, String message, String testedAt) {}

  /** 连接上配置的参考单价；两项都非空才算「已配置」，费用硬预算据此冻结 BYOK 价格版本。 */
  public record ReferencePrice(
      String connectionId,
      Double inputPricePer1m,
      Double outputPricePer1m,
      String currency) {
    public boolean configured() {
      return inputPricePer1m != null && outputPricePer1m != null;
    }
  }

  @Transactional(readOnly = true)
  public List<PresetView> presets() {
    return ModelProviderType.presets().stream()
        .map(
            type ->
                new PresetView(
                    type.name(),
                    type.label(),
                    type.defaultBaseUrl(),
                    type.models(),
                    type.docsUrl()))
        .toList();
  }

  @Transactional(readOnly = true)
  public ListView list() {
    String owner = ownerId();
    List<ConnectionView> mine =
        connections.findByOwnerUserIdOrderByCreatedAtAsc(owner).stream()
            .map(ModelConnectionService::view)
            .toList();
    // M1 收口：不再下发 "mock" 与 "legacy-deepseek" 两个内置条目。纯 BYOK/Ollama 模式下，
    // 任何「免 Key 跑真实运行」的入口都会绕开连接归属与计费边界，因此内置条目一律清空。
    return new ListView(mine, List.of(), presets());
  }

  /**
   * 当前连接配置的参考单价（费用硬预算的 BYOK 依据）。
   *
   * <p>运行在主线程之外的结算线程没有浏览器会话，因此这里按连接标识直接读取已授权运行的冻结连接，不再做归属过滤。
   */
  @Transactional(readOnly = true)
  public Optional<ReferencePrice> referencePrice(String connectionId) {
    if (connectionId == null || connectionId.isBlank()) return Optional.empty();
    return connections
        .findById(connectionId)
        .map(
            row ->
                new ReferencePrice(
                    row.getId(),
                    row.getInputPricePer1m(),
                    row.getOutputPricePer1m(),
                    row.getCurrency()));
  }

  @Transactional
  public ConnectionView create(SaveRequest request) {
    String owner = ownerId();
    Input input = validate(request, true, null);
    boolean first = !connections.existsByOwnerUserId(owner);
    boolean makeDefault = first || Boolean.TRUE.equals(request.isDefault());
    String now = WorkbenchTime.now();
    if (makeDefault) connections.clearDefault(owner, now);
    var saved =
        connections.save(
            new UserModelConnectionEntity(
                WorkbenchIds.newId(),
                owner,
                input.displayName(),
                input.provider().name(),
                input.baseUrl(),
                input.modelName(),
                cipher.encrypt(input.apiKey()),
                input.keyMasked(),
                input.enabled(),
                makeDefault,
                input.inputPrice(),
                input.outputPrice(),
                input.currency(),
                now,
                now));
    return view(saved);
  }

  @Transactional
  public ConnectionView update(String id, SaveRequest request) {
    String owner = ownerId();
    var row = requireOwned(id, owner);
    Input input = validate(request, false, row);
    String now = WorkbenchTime.now();
    boolean makeDefault = request.isDefault() == null ? row.isDefaultFlag() : request.isDefault();
    if (makeDefault && !row.isDefaultFlag()) connections.clearDefault(owner, now);
    row.setDisplayName(input.displayName());
    row.setProviderType(input.provider().name());
    row.setBaseUrl(input.baseUrl());
    row.setModelName(input.modelName());
    row.setInputPricePer1m(input.inputPrice());
    row.setOutputPricePer1m(input.outputPrice());
    row.setCurrency(input.currency());
    row.setEnabled(input.enabled());
    row.setDefaultFlag(makeDefault);
    // 目标未变且本次未输入新 Key 时保留原密文与掩码：重复加密会无谓轮换密文并让「未改动」变成写入。
    if (!input.reusedKey()) {
      row.setEncryptedApiKey(cipher.encrypt(input.apiKey()));
      row.setKeyMasked(input.keyMasked());
    }
    row.setUpdatedAt(now);
    return view(connections.save(row));
  }

  @Transactional
  public void delete(String id) {
    String owner = ownerId();
    var row = requireOwned(id, owner);
    connections.delete(row);
    if (row.isDefaultFlag()) {
      connections.findByOwnerUserIdOrderByCreatedAtAsc(owner).stream()
          .filter(UserModelConnectionEntity::isEnabled)
          .findFirst()
          .ifPresent(
              next -> {
                next.setDefaultFlag(true);
                next.setUpdatedAt(WorkbenchTime.now());
                connections.save(next);
              });
    }
  }

  @Transactional
  public ConnectionView setDefault(String id) {
    String owner = ownerId();
    var row = requireOwned(id, owner);
    if (!row.isEnabled())
      throw new IllegalStateException(
          dev.workbench.framework.i18n.LocalizedMessages.get("modelConnection.disabled"));
    String now = WorkbenchTime.now();
    connections.clearDefault(owner, now);
    row.setDefaultFlag(true);
    row.setUpdatedAt(now);
    return view(connections.save(row));
  }

  @Transactional
  public TestResult test(String id) {
    var row = requireOwned(id, ownerId());
    // 已存连接探测同样走统一裁决：只有目标未变才复用旧密文，Ollama 免密只在本机回环成立。
    RuntimeModelConnection runtime =
        runtime(row, resolveAndValidateEndpoint(providerOf(row), row.getBaseUrl(), null, row));
    TestResult result = runProbe(runtime);
    row.setLastTest(result.ok() ? "OK" : "FAILED", result.message(), result.testedAt());
    row.setUpdatedAt(result.testedAt());
    connections.save(row);
    return result;
  }

  /**
   * 未保存草稿探测。
   *
   * <p>编辑已有连接的草稿（{@code connectionId != null}）只有在目标归一化后完全未变时才允许复用原密文；
   * 一旦改写了 {@code baseUrl} 或服务商，必须重新输入 Key，或在新目标为本机 Ollama 时显式切换为免密占位。
   */
  public TestResult testDraft(TestDraftRequest request) {
    if (request == null)
      throw new IllegalArgumentException(
          dev.workbench.framework.i18n.LocalizedMessages.get("modelConnection.missing"));
    UserModelConnectionEntity row =
        request.connectionId() == null || request.connectionId().isBlank()
            ? null
            : requireOwned(request.connectionId(), ownerId());
    ModelProviderType provider =
        request.providerType() == null || request.providerType().isBlank()
            ? row == null ? requiredProvider(null) : providerOf(row)
            : ModelProviderType.fromCode(request.providerType());
    String baseUrl =
        request.baseUrl() == null || request.baseUrl().isBlank()
            ? row == null ? provider.defaultBaseUrl() : row.getBaseUrl()
            : request.baseUrl();
    String modelName =
        request.modelName() == null || request.modelName().isBlank()
            ? row == null ? null : row.getModelName()
            : request.modelName();
    Endpoint endpoint =
        resolveAndValidateEndpoint(provider, baseUrl, request.apiKey(), row);
    RuntimeModelConnection runtime =
        new RuntimeModelConnection(
            row == null ? "draft" : row.getId(),
            row == null ? "草稿连接" : row.getDisplayName(),
            endpoint.provider(),
            endpoint.baseUrl(),
            validateModelName(modelName),
            endpoint.apiKey(),
            row == null ? null : row.getInputPricePer1m(),
            row == null ? null : row.getOutputPricePer1m(),
            row == null ? "CNY" : row.getCurrency());
    return runProbe(runtime);
  }

  /** 任务创建入口：只接受当前登录用户且已启用的连接。 */
  @Transactional(readOnly = true)
  public String requireEnabledOwned(String id) {
    return requireEnabledOwnedForUser(id, ownerId());
  }

  /** 显式归属核验：供受控异步工作流在捕获了启动者身份后校验证书归属与启用状态。 */
  @Transactional(readOnly = true)
  public String requireEnabledOwnedForUser(String id, String ownerUserId) {
    var row = requireOwned(id, ownerUserId == null || ownerUserId.isBlank() ? ownerId() : ownerUserId);
    if (!row.isEnabled())
      throw new IllegalStateException(
          dev.workbench.framework.i18n.LocalizedMessages.get("modelConnection.disabled"));
    return row.getId();
  }

  /** 读取当前用户的连接只读视图（跨归属返回 404）；绝不发起外呼探测或解密凭据。 */
  @Transactional(readOnly = true)
  public ConnectionView ownedView(String id) {
    return view(requireOwned(id, ownerId()));
  }

  /** 当前认证主体对应的连接归属标识（UUID 或 {@code LOCAL}）。 */
  public String currentOwnerId() {
    return ownerId();
  }

  /** 未显式选择模型时回退到当前用户的默认连接。 */
  @Transactional(readOnly = true)
  public Optional<String> defaultConnectionId() {
    return connections
        .findFirstByOwnerUserIdAndDefaultFlagTrueAndEnabledTrueOrderByCreatedAtAsc(ownerId())
        .map(UserModelConnectionEntity::getId);
  }

  /**
   * 当前操作人是否可以使用宿主机遗留明文密钥 {@code config/deepseek-api-key.txt}。
   *
   * <p>该文件是全平台唯一的全局凭据：多用户模式下普通用户借它发起模型调用，等于白用管理员的额度， 且请求内容会发往与本人无关的账号。只有管理员或已显式领取历史数据的账号可以使用；
   * 尚未初始化账号的单机本地模式保持历史行为。
   */
  @Transactional(readOnly = true)
  public boolean legacyKeyAllowed() {
    if (!auth.initialized()) return true;
    return auth.current()
        .map(user -> "ADMIN".equals(user.getRole()) || user.isLegacyClaimed())
        .orElse(false);
  }

  /** 即将使用宿主机全局模型时调用；无权限则直接拒绝并给出可操作提示。 */
  public void requireLegacyKeyAccess() {
    if (legacyKeyAllowed()) return;
    throw new AuthService.AccessDeniedException("宿主机全局 DeepSeek 密钥仅限管理员使用，请先在设置中配置并启用你自己的模型连接。");
  }

  /** 运行时解析：连接标识来自已校验并冻结的任务，不再读取浏览器会话。 */
  @Transactional(readOnly = true)
  public RuntimeModelConnection resolveForExecution(String id) {
    if (id == null || id.isBlank())
      throw new IllegalStateException(
          dev.workbench.framework.i18n.LocalizedMessages.get("modelConnection.idMissing"));
    var row =
        connections
            .findById(id)
            .orElseThrow(
                () ->
                    new IllegalStateException(
                        dev.workbench.framework.i18n.LocalizedMessages.get(
                            "modelConnection.notFound")));
    if (!row.isEnabled())
      throw new IllegalStateException(
          dev.workbench.framework.i18n.LocalizedMessages.get("modelConnection.disabled"));
    return runtime(row, resolveAndValidateEndpoint(providerOf(row), row.getBaseUrl(), null, row));
  }

  private RuntimeModelConnection runtime(UserModelConnectionEntity row, Endpoint endpoint) {
    return new RuntimeModelConnection(
        row.getId(),
        row.getDisplayName(),
        endpoint.provider(),
        endpoint.baseUrl(),
        row.getModelName(),
        endpoint.apiKey(),
        row.getInputPricePer1m(),
        row.getOutputPricePer1m(),
        row.getCurrency());
  }

  private TestResult runProbe(RuntimeModelConnection runtime) {
    long started = System.nanoTime();
    ModelProbe.ProbeResult result = probe.probe(runtime);
    long latency = Math.max(0, (System.nanoTime() - started) / 1_000_000);
    String message = SensitiveDataMasker.maskAndTruncate(result.message(), MESSAGE_LIMIT).text();
    return new TestResult(
        result.ok(), result.ok() ? "OK" : "FAILED", latency, message, WorkbenchTime.now());
  }

  private UserModelConnectionEntity requireOwned(String id, String owner) {
    return connections
        .findByIdAndOwnerUserId(id, owner)
        .orElseThrow(() -> new EmptyResultDataAccessException(1));
  }

  private String ownerId() {
    return auth.current().map(user -> user.getId()).orElse("LOCAL");
  }

  private static ConnectionView view(UserModelConnectionEntity row) {
    ModelProviderType type;
    try {
      type = ModelProviderType.fromCode(row.getProviderType());
    } catch (IllegalArgumentException e) {
      type = ModelProviderType.CUSTOM_OPENAI;
    }
    return new ConnectionView(
        row.getId(),
        row.getDisplayName(),
        row.getProviderType(),
        type.label(),
        row.getBaseUrl(),
        row.getModelName(),
        row.getKeyMasked(),
        row.isEnabled(),
        row.isDefaultFlag(),
        row.getInputPricePer1m(),
        row.getOutputPricePer1m(),
        row.getCurrency(),
        row.getLastTestStatus(),
        row.getLastTestMessage(),
        row.getLastTestedAt(),
        row.getCreatedAt(),
        row.getUpdatedAt(),
        false,
        false,
        null);
  }

  private Input validate(
      SaveRequest request, boolean creating, UserModelConnectionEntity existing) {
    if (request == null)
      throw new IllegalArgumentException(
          dev.workbench.framework.i18n.LocalizedMessages.get("modelConnection.missing"));
    ModelProviderType provider = requiredProvider(request.providerType());
    String displayName =
        request.displayName() == null || request.displayName().isBlank()
            ? provider.label() + " · " + safeModel(request.modelName())
            : request.displayName().strip();
    if (displayName.length() > 80)
      throw new IllegalArgumentException(
          dev.workbench.framework.i18n.LocalizedMessages.get("modelConnection.nameTooLong"));
    String modelName = validateModelName(request.modelName());
    Endpoint endpoint =
        resolveAndValidateEndpoint(provider, request.baseUrl(), request.apiKey(), existing);
    boolean enabled = request.enabled() == null || request.enabled();
    double inputPrice = price(request.inputPricePer1m(), "输入参考单价");
    double outputPrice = price(request.outputPricePer1m(), "输出参考单价");
    String currency =
        request.currency() == null || request.currency().isBlank()
            ? existing == null ? "CNY" : existing.getCurrency()
            : request.currency().strip().toUpperCase(Locale.ROOT);
    if (!List.of("CNY", "USD", "EUR").contains(currency))
      throw new IllegalArgumentException(
          dev.workbench.framework.i18n.LocalizedMessages.get("modelConnection.currency"));
    return new Input(
        displayName,
        endpoint.provider(),
        endpoint.baseUrl(),
        modelName,
        endpoint.apiKey(),
        endpoint.keyMasked(),
        endpoint.reusedKey(),
        enabled,
        inputPrice == 0 ? null : inputPrice,
        outputPrice == 0 ? null : outputPrice,
        currency);
  }

  private static double price(Double value, String label) {
    if (value == null) return 0;
    if (value < 0 || value > 1_000_000)
      throw new IllegalArgumentException(
          dev.workbench.framework.i18n.LocalizedMessages.get("modelConnection.price"));
    return value;
  }

  private static ModelProviderType requiredProvider(String code) {
    if (code == null || code.isBlank())
      throw new IllegalArgumentException(
          dev.workbench.framework.i18n.LocalizedMessages.get("modelConnection.providerRequired"));
    return ModelProviderType.fromCode(code);
  }

  private static String validateModelName(String value) {
    if (value == null || !value.strip().matches("[A-Za-z0-9._:/-]{1,120}"))
      throw new IllegalArgumentException(
          dev.workbench.framework.i18n.LocalizedMessages.get("modelConnection.modelNameInvalid"));
    return value.strip();
  }

  private static String safeModel(String value) {
    return value == null || value.isBlank() ? "未命名模型" : value.strip();
  }

  private static String validateApiKey(String value) {
    if (value == null || value.isBlank())
      throw new IllegalArgumentException(
          dev.workbench.framework.i18n.LocalizedMessages.get("modelConnection.apiKeyRequired"));
    String key = value.strip();
    if (key.length() < 4 || key.length() > 1000 || key.contains("\n") || key.contains("\r"))
      throw new IllegalArgumentException(
          dev.workbench.framework.i18n.LocalizedMessages.get("modelConnection.apiKeyInvalid"));
    return key;
  }

  /**
   * 五条出站/保存路径共用的唯一目标与凭据裁决。
   *
   * <p>覆盖 {@code create}、{@code update}、{@code testDraft}（新建/编辑草稿）、{@code test(id)} 与
   * {@code resolveForExecution(id)}，任何新增路径都必须复用本方法，禁止各自组装探测对象。
   *
   * <p>安全边界：
   * <ol>
   *   <li>换目标禁用旧密文：{@code existing != null} 且归一化 {@code baseUrl} 或服务商变化时，绝不复用
   *       {@code cipher.decrypt(existing.getEncryptedApiKey())}，必须重新输入 Key 或显式切换为「本机 Ollama 免密」；
   *   <li>Ollama 免密严格限本机回环：非回环 Ollama 一律拒绝，避免借免密预设绕过公网出站校验；
   *   <li>{@code workbench.outbound.allow-loopback=false} 时全部路径统一返回 {@code LOOPBACK_DISABLED}；
   *   <li>{@code create/update} 绝不隐式探测，只有测试入口在用户显式点击后才发起单次出站。
   * </ol>
   */
  private Endpoint resolveAndValidateEndpoint(
      ModelProviderType provider,
      String requestedBaseUrl,
      String requestedApiKey,
      UserModelConnectionEntity existing) {
    String baseUrl = normalizeBaseUrl(provider, requestedBaseUrl, existing);
    String validated = validateBaseUrl(baseUrl);
    boolean loopback = guard.isLoopbackUrl(validated);
    if (provider == ModelProviderType.OLLAMA && !loopback)
      throw new IllegalArgumentException(
          dev.workbench.framework.i18n.LocalizedMessages.get("modelConnection.ollamaLoopbackOnly"));
    boolean targetChanged = existing != null && targetChanged(existing, provider, validated);
    String submitted = requestedApiKey == null ? "" : requestedApiKey.strip();
    String apiKey;
    boolean reused = false;
    if (!submitted.isEmpty()) {
      apiKey = validateApiKey(submitted);
    } else if (existing != null && !targetChanged) {
      // 目标未变才允许复用历史密文；这正是换目标外泄旧 Key 的唯一收口点。
      apiKey = cipher.decrypt(existing.getEncryptedApiKey());
      reused = true;
    } else if (provider.requiresApiKey()) {
      throw new IllegalArgumentException(
          dev.workbench.framework.i18n.LocalizedMessages.get(
              existing == null
                  ? "modelConnection.apiKeyRequired"
                  : "modelConnection.apiKeyRequiredForNewTarget"));
    } else {
      // 本机 Ollama：写入固定免密占位串，仍以密文落库，界面显示明确的「本地免密」掩码。
      apiKey = OLLAMA_PLACEHOLDER_KEY;
    }
    String masked =
        provider == ModelProviderType.OLLAMA && OLLAMA_PLACEHOLDER_KEY.equals(apiKey)
            ? OLLAMA_KEY_MASK
            : ApiKeyMasker.mask(apiKey);
    return new Endpoint(provider, validated, apiKey, masked, reused);
  }

  /** 归一化目标：缺省时沿用已存连接或服务商默认地址，并去掉单个尾斜杠。 */
  private static String normalizeBaseUrl(
      ModelProviderType provider, String requested, UserModelConnectionEntity existing) {
    String value;
    if (requested == null || requested.isBlank()) {
      value = existing == null ? provider.defaultBaseUrl() : existing.getBaseUrl();
    } else {
      value = requested;
    }
    if (value == null || value.isBlank())
      throw new IllegalArgumentException(
          dev.workbench.framework.i18n.LocalizedMessages.get("modelConnection.baseUrlRequired"));
    String text = value.strip();
    while (text.endsWith("/") && text.length() > 1) text = text.substring(0, text.length() - 1);
    return text;
  }

  private static boolean targetChanged(
      UserModelConnectionEntity existing, ModelProviderType provider, String normalizedBaseUrl) {
    if (!existing.getProviderType().equalsIgnoreCase(provider.name())) return true;
    String current = existing.getBaseUrl() == null ? "" : existing.getBaseUrl().strip();
    while (current.endsWith("/") && current.length() > 1)
      current = current.substring(0, current.length() - 1);
    return !current.equals(normalizedBaseUrl);
  }

  private static ModelProviderType providerOf(UserModelConnectionEntity row) {
    return ModelProviderType.fromCode(row.getProviderType());
  }

  /**
   * 只允许 https 公网地址；http 仅允许本机回环，避免把服务端请求引向内网。
   *
   * <p>具体网段判定统一交给 {@link OutboundUrlGuard}：这里只把受控拒绝原因映射成本模块既有的用户文案，
   * 保证前端提示与历史行为兼容。保存阶段使用宽松校验（域名暂时无法解析时放行），真实出站前由 Embedding / MCP / 模型探测各自再执行一次严格校验。
   */
  private String validateBaseUrl(String value) {
    try {
      return guard.validate(value);
    } catch (OutboundUrlGuard.Rejected rejected) {
      String message =
          dev.workbench.framework.i18n.LocalizedMessages.get(messageKey(rejected.reason()));
      if (rejected.reason() == OutboundUrlGuard.Reason.LOOPBACK_DISABLED)
        throw new dev.workbench.framework.api.CodedClientException(
            ModelPolicyService.LOOPBACK_DISABLED, message);
      throw new IllegalArgumentException(message);
    }
  }

  private static String messageKey(OutboundUrlGuard.Reason reason) {
    return switch (reason) {
      case MISSING -> "modelConnection.baseUrlRequired";
      case CREDENTIALS -> "modelConnection.baseUrlCredentials";
      case QUERY, FRAGMENT -> "modelConnection.baseUrlQuery";
      case SCHEME -> "modelConnection.baseUrlScheme";
      case HOST -> "modelConnection.baseUrlHost";
      case LOOPBACK_HTTP -> "modelConnection.baseUrlLoopback";
      case LOOPBACK_DISABLED -> "modelConnection.baseUrlLoopbackDisabled";
      case PRIVATE -> "modelConnection.baseUrlPrivate";
      case UNRESOLVED -> "modelConnection.baseUrlUnresolved";
      case INVALID -> "modelConnection.baseUrlInvalid";
    };
  }

  private record Input(
      String displayName,
      ModelProviderType provider,
      String baseUrl,
      String modelName,
      String apiKey,
      String keyMasked,
      boolean reusedKey,
      boolean enabled,
      Double inputPrice,
      Double outputPrice,
      String currency) {}

  /** 统一裁决后的出站目标与凭据；明文 Key 只在本对象生命周期内存在。 */
  private record Endpoint(
      ModelProviderType provider,
      String baseUrl,
      String apiKey,
      String keyMasked,
      boolean reusedKey) {}
}
