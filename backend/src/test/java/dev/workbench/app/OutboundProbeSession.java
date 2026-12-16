package dev.workbench.app;

import java.io.IOException;
import java.net.Proxy;
import java.net.ProxySelector;
import java.net.SocketAddress;
import java.net.URI;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.platform.launcher.LauncherSession;
import org.junit.platform.launcher.LauncherSessionListener;

/**
 * JDK HttpClient 在构造时保留默认代理选择器。其他测试可能先初始化共享客户端，
 * 因此在 JUnit 会话启动时安装委托，仅在 A0 测量窗口内记录目标。
 */
public final class OutboundProbeSession implements LauncherSessionListener {
  private static final List<URI> URIS = new CopyOnWriteArrayList<>();
  private static volatile boolean active;
  private ProxySelector original;
  private ProxySelector observer;

  @Override
  public void launcherSessionOpened(LauncherSession session) {
    original = ProxySelector.getDefault();
    observer =
        new ProxySelector() {
          @Override
          public List<Proxy> select(URI uri) {
            if (active && uri != null) URIS.add(uri);
            return original == null ? List.of(Proxy.NO_PROXY) : original.select(uri);
          }

          @Override
          public void connectFailed(URI uri, SocketAddress address, IOException error) {
            if (original != null) original.connectFailed(uri, address, error);
          }
        };
    ProxySelector.setDefault(observer);
  }

  @Override
  public void launcherSessionClosed(LauncherSession session) {
    active = false;
    clear();
    if (ProxySelector.getDefault() == observer) ProxySelector.setDefault(original);
  }

  static void setActive(boolean enabled) {
    active = enabled;
  }

  static void clear() {
    URIS.clear();
  }

  static List<URI> snapshot() {
    return List.copyOf(URIS);
  }
}
