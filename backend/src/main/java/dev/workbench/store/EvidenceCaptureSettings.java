package dev.workbench.store;

import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.HexFormat;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** A1 证据采集、分片配额、只读回退开关与游标签名配置。 */
@Component
public class EvidenceCaptureSettings {
  private static final byte[] EPHEMERAL_SECRET = generateEphemeralSecret();

  private volatile boolean captureEnabled;
  private volatile boolean readerEnabled;
  private volatile long maxRecordBytes;
  private volatile long maxRunContentBytes;
  private volatile long maxRunStructureBytes;
  private volatile int chunkMaxBytes;
  private volatile String maskVersion;
  private volatile String ruleVersion;
  private volatile byte[] cursorHmacKey;

  @Autowired
  public EvidenceCaptureSettings(
      @Value("${workbench.evidence.capture-enabled:true}") boolean captureEnabled,
      @Value("${workbench.evidence.reader-enabled:true}") boolean readerEnabled,
      @Value("${workbench.evidence.max-record-bytes:8388608}") long maxRecordBytes,
      @Value("${workbench.evidence.max-run-content-bytes:67108864}") long maxRunContentBytes,
      @Value("${workbench.evidence.max-run-structure-bytes:16777216}") long maxRunStructureBytes,
      @Value("${workbench.evidence.chunk-max-bytes:65536}") int chunkMaxBytes,
      @Value("${workbench.evidence.mask-version:v1}") String maskVersion,
      @Value("${workbench.evidence.rule-version:v1}") String ruleVersion,
      @Value("${workbench.evidence.cursor-secret:}") String cursorSecret) {
    this.captureEnabled = captureEnabled;
    this.readerEnabled = readerEnabled;
    this.maxRecordBytes = Math.max(4L, maxRecordBytes);
    this.maxRunContentBytes = Math.max(0L, maxRunContentBytes);
    this.maxRunStructureBytes = Math.max(0L, maxRunStructureBytes);
    this.chunkMaxBytes = Math.max(16, chunkMaxBytes);
    this.maskVersion = maskVersion == null || maskVersion.isBlank() ? "v1" : maskVersion.strip();
    this.ruleVersion = ruleVersion == null || ruleVersion.isBlank() ? "v1" : ruleVersion.strip();
    this.cursorHmacKey =
        cursorSecret == null || cursorSecret.isBlank()
            ? EPHEMERAL_SECRET
            : cursorSecret.getBytes(StandardCharsets.UTF_8);
  }

  public static EvidenceCaptureSettings defaults() {
    return new EvidenceCaptureSettings(
        true, true, 8L * 1024 * 1024, 64L * 1024 * 1024, 16L * 1024 * 1024, 64 * 1024, "v1", "v1", "");
  }

  public boolean isCaptureEnabled() {
    return captureEnabled;
  }

  public void setCaptureEnabled(boolean captureEnabled) {
    this.captureEnabled = captureEnabled;
  }

  public boolean isReaderEnabled() {
    return readerEnabled;
  }

  public void setReaderEnabled(boolean readerEnabled) {
    this.readerEnabled = readerEnabled;
  }

  public long getMaxRecordBytes() {
    return maxRecordBytes;
  }

  public void setMaxRecordBytes(long maxRecordBytes) {
    this.maxRecordBytes = Math.max(4L, maxRecordBytes);
  }

  public long getMaxRunContentBytes() {
    return maxRunContentBytes;
  }

  public void setMaxRunContentBytes(long maxRunContentBytes) {
    this.maxRunContentBytes = Math.max(0L, maxRunContentBytes);
  }

  public long getMaxRunStructureBytes() {
    return maxRunStructureBytes;
  }

  public void setMaxRunStructureBytes(long maxRunStructureBytes) {
    this.maxRunStructureBytes = Math.max(0L, maxRunStructureBytes);
  }

  public int getChunkMaxBytes() {
    return chunkMaxBytes;
  }

  public void setChunkMaxBytes(int chunkMaxBytes) {
    this.chunkMaxBytes = Math.max(16, chunkMaxBytes);
  }

  public String getMaskVersion() {
    return maskVersion;
  }

  public void setMaskVersion(String maskVersion) {
    if (maskVersion != null && !maskVersion.isBlank()) this.maskVersion = maskVersion.strip();
  }

  public String getRuleVersion() {
    return ruleVersion;
  }

  public byte[] cursorHmacKey() {
    return cursorHmacKey.clone();
  }

  private static byte[] generateEphemeralSecret() {
    byte[] raw = new byte[32];
    new SecureRandom().nextBytes(raw);
    return HexFormat.of().formatHex(raw).getBytes(StandardCharsets.UTF_8);
  }
}
