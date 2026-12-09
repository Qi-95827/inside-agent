package dev.workbench.modelconnection;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

import dev.workbench.auth.AuthService;
import dev.workbench.framework.outbound.OutboundUrlGuard;
import dev.workbench.framework.secret.SecretCipher;
import dev.workbench.persistence.entity.UserModelConnectionEntity;
import dev.workbench.persistence.repository.UserModelConnectionRepository;
import java.security.SecureRandom;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

/**
 * B5：Ollama 预设与 5 条出站/保存路径的统一目标与凭据校验。
 *
 * <p>核心安全断言：换目标时绝不复用旧密文、Ollama 免密严格限本机回环、回环开关关闭时统一返回
 * {@code LOOPBACK_DISABLED}、{@code create/update} 绝不隐式探测。
 */
@ExtendWith(MockitoExtension.class)
class OllamaEndpointValidationTest {
  @Mock UserModelConnectionRepository repository;
  @Mock ModelProbe probe;
  @Mock AuthService auth;

  private SecretCipher cipher;

  @BeforeEach
  void setUp() {
    byte[] key = new byte[32];
    new SecureRandom(new byte[] {7, 7, 7}).nextBytes(key);
    cipher = new SecretCipher(key);
  }

  private ModelConnectionService service(boolean allowLoopback) {
    return new ModelConnectionService(
        repository,
        probe,
        auth,
        cipher,
        new OutboundUrlGuard(allowLoopback, InetAddressResolver.local()));
  }

  /** 不依赖真实 DNS 的解析器：只把 localhost 解析为回环，其余地址视为公网。 */
  private static final class InetAddressResolver {
    static OutboundUrlGuard.HostResolver local() {
      return host -> {
        if ("localhost".equalsIgnoreCase(host) || host.endsWith(".localhost"))
          return new java.net.InetAddress[] {java.net.InetAddress.getByName("127.0.0.1")};
        return new java.net.InetAddress[] {java.net.InetAddress.getByName("8.8.8.8")};
      };
    }
  }

  private static ModelConnectionService.SaveRequest ollama(String baseUrl, String apiKey) {
    return new ModelConnectionService.SaveRequest(
        "本地 Ollama", "OLLAMA", baseUrl, "qwen2.5-coder:14b", apiKey, true, false, null, null, "CNY");
  }

  private UserModelConnectionEntity storedRow(
      String provider, String baseUrl, String plainKey) {
    return new UserModelConnectionEntity(
        "c-existing",
        "LOCAL",
        "旧连接",
        provider,
        baseUrl,
        "deepseek-chat",
        cipher.encrypt(plainKey),
        "sk-****",
        true,
        true,
        null,
        null,
        "CNY",
        "t1",
        "t1");
  }

  @Test
  void createAllowsLoopbackOllamaWithoutApiKeyAndStoresPlaceholder() {
    when(repository.existsByOwnerUserId(any())).thenReturn(false);
    when(repository.save(any())).thenAnswer(invocation -> invocation.getArgument(0));

    var view = service(true).create(ollama(null, null));

    ArgumentCaptor<UserModelConnectionEntity> saved =
        ArgumentCaptor.forClass(UserModelConnectionEntity.class);
    verify(repository).save(saved.capture());
    assertEquals("ollama", cipher.decrypt(saved.getValue().getEncryptedApiKey()));
    assertEquals("本地免密 (Ollama)", view.keyMasked());
    assertEquals("OLLAMA", view.providerType());
    assertEquals("http://127.0.0.1:11434/v1", view.baseUrl());
    verify(probe, never()).probe(any());
  }

  @Test
  void remoteOllamaIsRejectedEvenWithApiKey() {
    var error =
        assertThrows(
            IllegalArgumentException.class,
            () -> service(true).create(ollama("https://ollama.example.com/v1", "sk-remote-key")));
    assertTrue(error.getMessage().contains("回环"), error.getMessage());
    verify(repository, never()).save(any());
  }

  @Test
  void loopbackDisabledReturnsStableErrorCodeOnSaveProbeAndResolve() {
    when(repository.findByIdAndOwnerUserId("c-existing", "LOCAL"))
        .thenReturn(Optional.of(storedRow("OLLAMA", "http://127.0.0.1:11434/v1", "ollama")));
    when(repository.findById("c-existing"))
        .thenReturn(Optional.of(storedRow("OLLAMA", "http://127.0.0.1:11434/v1", "ollama")));

    var createRejected =
        assertThrows(
            dev.workbench.framework.api.CodedClientException.class,
            () -> service(false).create(ollama(null, null)));
    assertEquals(ModelPolicyService.LOOPBACK_DISABLED, createRejected.errorCode());

    var probeRejected =
        assertThrows(
            dev.workbench.framework.api.CodedClientException.class,
            () ->
                service(false)
                    .testDraft(
                        new ModelConnectionService.TestDraftRequest(
                            null, "OLLAMA", null, "qwen2.5:7b", null)));
    assertEquals(ModelPolicyService.LOOPBACK_DISABLED, probeRejected.errorCode());

    var testRejected =
        assertThrows(
            dev.workbench.framework.api.CodedClientException.class,
            () -> service(false).test("c-existing"));
    assertEquals(ModelPolicyService.LOOPBACK_DISABLED, testRejected.errorCode());

    var resolveRejected =
        assertThrows(
            dev.workbench.framework.api.CodedClientException.class,
            () -> service(false).resolveForExecution("c-existing"));
    assertEquals(ModelPolicyService.LOOPBACK_DISABLED, resolveRejected.errorCode());
    verify(probe, never()).probe(any());
  }

  @Test
  void draftProbeOnChangedTargetNeverReusesTheStoredCiphertext() {
    when(repository.findByIdAndOwnerUserId("c-existing", "LOCAL"))
        .thenReturn(Optional.of(storedRow("DEEPSEEK", "https://api.deepseek.com", "sk-old-secret")));

    // 换到外部新目标且不提供新 Key：必须拒绝，绝不能把旧密文发到新目标。
    var rejected =
        assertThrows(
            IllegalArgumentException.class,
            () ->
                service(true)
                    .testDraft(
                        new ModelConnectionService.TestDraftRequest(
                            "c-existing",
                            "DEEPSEEK",
                            "https://evil.example.com/v1",
                            "deepseek-chat",
                            null)));
    assertTrue(rejected.getMessage().contains("重新输入"), rejected.getMessage());
    verify(probe, never()).probe(any());

    // 目标未变：安全复用原密文。
    when(probe.probe(any())).thenReturn(new ModelProbe.ProbeResult(true, "已连通"));
    service(true)
        .testDraft(
            new ModelConnectionService.TestDraftRequest(
                "c-existing", "DEEPSEEK", "https://api.deepseek.com", "deepseek-chat", null));
    ArgumentCaptor<RuntimeModelConnection> reused =
        ArgumentCaptor.forClass(RuntimeModelConnection.class);
    verify(probe).probe(reused.capture());
    assertEquals("sk-old-secret", reused.getValue().apiKey());
  }

  @Test
  void draftProbeCanSwitchToLoopbackOllamaWithoutReusingTheOldKey() {
    when(repository.findByIdAndOwnerUserId("c-existing", "LOCAL"))
        .thenReturn(Optional.of(storedRow("DEEPSEEK", "https://api.deepseek.com", "sk-old-secret")));
    when(probe.probe(any())).thenReturn(new ModelProbe.ProbeResult(true, "已连通"));

    service(true)
        .testDraft(
            new ModelConnectionService.TestDraftRequest(
                "c-existing", "OLLAMA", "http://127.0.0.1:11434/v1", "qwen2.5:7b", null));

    ArgumentCaptor<RuntimeModelConnection> runtime =
        ArgumentCaptor.forClass(RuntimeModelConnection.class);
    verify(probe).probe(runtime.capture());
    assertEquals("ollama", runtime.getValue().apiKey(), "切到本机 Ollama 必须使用免密占位串");
    assertEquals(ModelProviderType.OLLAMA, runtime.getValue().providerType());
  }

  @Test
  void storedOllamaProbeAndRuntimeResolutionUseThePlaceholder() {
    when(repository.findByIdAndOwnerUserId("c-existing", "LOCAL"))
        .thenReturn(Optional.of(storedRow("OLLAMA", "http://127.0.0.1:11434/v1", "ollama")));
    when(repository.findById("c-existing"))
        .thenReturn(Optional.of(storedRow("OLLAMA", "http://127.0.0.1:11434/v1", "ollama")));
    when(probe.probe(any())).thenReturn(new ModelProbe.ProbeResult(true, "已连通"));

    assertTrue(service(true).test("c-existing").ok());
    var runtime = service(true).resolveForExecution("c-existing");
    assertEquals("ollama", runtime.apiKey());
    assertEquals("http://127.0.0.1:11434/v1", runtime.baseUrl());
  }

  @Test
  void updateWithChangedTargetRequiresANewKey() {
    when(repository.findByIdAndOwnerUserId("c-existing", "LOCAL"))
        .thenReturn(Optional.of(storedRow("DEEPSEEK", "https://api.deepseek.com", "sk-old-secret")));

    var rejected =
        assertThrows(
            IllegalArgumentException.class,
            () ->
                service(true)
                    .update(
                        "c-existing",
                        new ModelConnectionService.SaveRequest(
                            "改到新目标",
                            "DEEPSEEK",
                            "https://new-target.example.com/v1",
                            "deepseek-chat",
                            null,
                            true,
                            true,
                            null,
                            null,
                            "CNY")));
    assertTrue(rejected.getMessage().contains("重新输入"), rejected.getMessage());
    verify(probe, never()).probe(any());
  }
}
