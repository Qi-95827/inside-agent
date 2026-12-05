import type { KeyboardEvent } from 'react';
import { Box } from '@mui/material';
import type { DiagramTone } from '../../types/architectureInternals';

interface SafetyArchitectureDiagramsProps {
  topicId: string;
  locale: string;
  selectedNodeId: string;
  onSelectNode: (nodeId: string) => void;
}

const TONES: Record<DiagramTone, { accent: string; soft: string; border: string; text: string }> = {
  blue: {
    accent: 'var(--wb-primary)',
    soft: 'var(--wb-primary-softer)',
    border: 'var(--wb-primary-border)',
    text: 'var(--wb-primary-deep)'
  },
  green: {
    accent: 'var(--wb-success-accent)',
    soft: 'var(--wb-success-bg)',
    border: 'var(--wb-success-border)',
    text: 'var(--wb-success-fg)'
  },
  amber: {
    accent: 'var(--wb-warning-deep)',
    soft: 'var(--wb-warning-bg)',
    border: 'var(--wb-warning-border)',
    text: 'var(--wb-warning-fg)'
  },
  purple: {
    accent: 'var(--wb-purple-accent)',
    soft: 'var(--wb-purple-bg)',
    border: 'var(--wb-purple-border)',
    text: 'var(--wb-purple-fg)'
  },
  red: {
    accent: 'var(--wb-error-accent)',
    soft: 'var(--wb-error-bg)',
    border: 'var(--wb-error-border)',
    text: 'var(--wb-error-deep)'
  }
};

interface SvgNodeProps {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  subtitle: string;
  badge?: string;
  tone: DiagramTone;
  selected: boolean;
  idPrefix: string;
  onSelect: (id: string) => void;
}

function SvgNode({
  id,
  x,
  y,
  w,
  h,
  title,
  subtitle,
  badge,
  tone,
  selected,
  idPrefix,
  onSelect
}: SvgNodeProps) {
  const palette = TONES[tone];
  const handleKeyDown = (event: KeyboardEvent<SVGGElement>) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onSelect(id);
    }
  };

  return (
    <g
      role="button"
      tabIndex={0}
      aria-label={title}
      aria-pressed={selected}
      onClick={() => onSelect(id)}
      onKeyDown={handleKeyDown}
      style={{ cursor: 'pointer', outline: 'none' }}
      filter={selected ? `url(#${idPrefix}-glow)` : `url(#${idPrefix}-shadow)`}
    >
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx={14}
        fill={selected ? palette.soft : 'var(--wb-surface)'}
        stroke={selected ? palette.accent : palette.border}
        strokeWidth={selected ? 2.4 : 1.4}
      />
      <rect x={x} y={y} width={6} height={h} rx={3} fill={palette.accent} />
      {badge && (
        <g>
          <rect
            x={x + 16}
            y={y + 11}
            width={Math.max(46, badge.length * 7 + 16)}
            height={19}
            rx={9.5}
            fill={palette.soft}
          />
          <text
            x={x + 24}
            y={y + 24}
            fill={palette.text}
            fontSize={10.5}
            fontWeight={700}
            fontFamily="Inter, 'Noto Sans SC', system-ui, sans-serif"
          >
            {badge}
          </text>
        </g>
      )}
      <text
        x={x + 16}
        y={badge ? y + 48 : y + 32}
        fill="var(--wb-text-strong)"
        fontSize={13.5}
        fontWeight={700}
        fontFamily="Inter, 'Noto Sans SC', system-ui, sans-serif"
      >
        {title}
      </text>
      <text
        x={x + 16}
        y={badge ? y + 68 : y + 54}
        fill="var(--wb-text-secondary)"
        fontSize={11.5}
        fontFamily="Inter, 'Noto Sans SC', system-ui, sans-serif"
      >
        {subtitle}
      </text>
    </g>
  );
}

function Frame({
  idPrefix,
  viewBox,
  ariaLabel,
  children
}: {
  idPrefix: string;
  viewBox: string;
  ariaLabel: string;
  children: React.ReactNode;
}) {
  return (
    <Box
      sx={{
        borderRadius: 3.5,
        overflow: 'hidden',
        border: '1px solid var(--wb-outline-strong)',
        bgcolor: 'var(--wb-surface-subtle)',
        '& svg': { display: 'block', width: '100%', height: 'auto' }
      }}
    >
      <svg viewBox={viewBox} role="img" aria-label={ariaLabel}>
        <defs>
          <pattern id={`${idPrefix}-grid`} width="20" height="20" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="2" r="1" fill="var(--wb-grid-dot)" />
          </pattern>
          <filter id={`${idPrefix}-shadow`} x="-8%" y="-10%" width="116%" height="128%">
            <feDropShadow
              dx="0"
              dy="2"
              stdDeviation="3"
              floodColor="var(--wb-diagram-shadow)"
              floodOpacity="0.06"
            />
          </filter>
          <filter id={`${idPrefix}-glow`} x="-10%" y="-14%" width="120%" height="136%">
            <feDropShadow
              dx="0"
              dy="3"
              stdDeviation="5"
              floodColor="var(--wb-primary)"
              floodOpacity="0.2"
            />
          </filter>
          <marker
            id={`${idPrefix}-arrow`}
            viewBox="0 0 10 10"
            refX="8.5"
            refY="5"
            markerWidth="6.5"
            markerHeight="6.5"
            orient="auto-start-reverse"
          >
            <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--wb-text-secondary)" />
          </marker>
        </defs>
        <rect width="100%" height="100%" fill={`url(#${idPrefix}-grid)`} />
        {children}
      </svg>
    </Box>
  );
}

/** 09 · 生产级 Agent 安全边界全景（6 道纵深防线） */
function SafetyOverviewDiagram({
  isEn,
  selectedId,
  onSelect
}: {
  isEn: boolean;
  selectedId: string;
  onSelect: (id: string) => void;
}) {
  const idPrefix = 'safety-09';
  return (
    <Frame
      idPrefix={idPrefix}
      viewBox="0 0 980 430"
      ariaLabel={isEn ? 'Production Agent Safety Boundaries' : '生产级 Agent 安全边界全景'}
    >
      {/* 上半部标题带 */}
      <text
        x={28}
        y={32}
        fill="var(--wb-text-secondary)"
        fontSize={12}
        fontWeight={700}
        fontFamily="Inter, 'Noto Sans SC', system-ui, sans-serif"
      >
        {isEn
          ? 'UNTRUSTED INPUT (USER / LLM / MCP / HANDOFF)  →  6-LAYER FAIL-CLOSED PIPELINE'
          : '不可信输入（用户 / 模型 / MCP / 上游交接） →  六道纵深 Fail-Closed 防线'}
      </text>

      {/* Row 1: 防线 1 -> 防线 2 -> 防线 3 */}
      <SvgNode
        id="boundary-access"
        x={28}
        y={52}
        w={284}
        h={98}
        badge={isEn ? 'LAYER 1 · 404' : '防线 1 · 归属隔离'}
        title={isEn ? 'Access, CSRF & Ownership' : '接入、鉴权与对象隔离'}
        subtitle={
          isEn ? 'Session · LocalOrigin · Unified 404' : '会话/CSRF · 同源过滤 · 跨用户统一 404'
        }
        tone="blue"
        selected={selectedId === 'boundary-access'}
        idPrefix={idPrefix}
        onSelect={onSelect}
      />
      <line
        x1={312}
        y1={101}
        x2={348}
        y2={101}
        stroke="var(--wb-text-secondary)"
        strokeWidth={1.8}
        markerEnd={`url(#${idPrefix}-arrow)`}
      />

      <SvgNode
        id="boundary-grant"
        x={350}
        y={52}
        w={284}
        h={98}
        badge={isEn ? 'LAYER 2 · 5-POINT' : '防线 2 · 同源契约'}
        title={isEn ? 'Unified Grants & 4-Way Write' : '同源能力契约与四重交集'}
        subtitle={
          isEn
            ? 'EffectiveToolGrant · writePaths · Live MCP'
            : '五处同源 · 写集四重交集 · MCP 实时绑定'
        }
        tone="green"
        selected={selectedId === 'boundary-grant'}
        idPrefix={idPrefix}
        onSelect={onSelect}
      />
      <line
        x1={634}
        y1={101}
        x2={670}
        y2={101}
        stroke="var(--wb-text-secondary)"
        strokeWidth={1.8}
        markerEnd={`url(#${idPrefix}-arrow)`}
      />

      <SvgNode
        id="boundary-approval"
        x={672}
        y={52}
        w={280}
        h={98}
        badge={isEn ? 'LAYER 3 · GATE 5.5' : '防线 3 · 审批与轮换'}
        title={isEn ? 'Dual-Digest HITL & Lock' : '双摘要审批与凭据轮换锁'}
        subtitle={
          isEn
            ? 'specSha + finalArgs · WriteLock Commit'
            : '双摘要防重放 · 写锁包提交 · 撤销 0 偷跑'
        }
        tone="amber"
        selected={selectedId === 'boundary-approval'}
        idPrefix={idPrefix}
        onSelect={onSelect}
      />

      {/* S 形连接线：防线 3 下行至防线 4 */}
      <path
        d="M 812 150 L 812 174 L 170 174 L 170 198"
        fill="none"
        stroke="var(--wb-text-secondary)"
        strokeWidth={1.8}
        strokeDasharray="5 4"
        markerEnd={`url(#${idPrefix}-arrow)`}
      />

      {/* Row 2: 防线 4 -> 防线 5 -> 防线 6 */}
      <SvgNode
        id="boundary-outbound"
        x={28}
        y={200}
        w={284}
        h={98}
        badge={isEn ? 'LAYER 4 · PINNED IP' : '防线 4 · 出站固定'}
        title={isEn ? 'Pinned HTTP & Zero-Leak' : '出站套接字固定与凭据零泄露'}
        subtitle={
          isEn
            ? '1×DNS · Socket Check · HTTPS · 256KB'
            : '单次 DNS · 对端核验注密 · HTTPS · 擦除回显'
        }
        tone="red"
        selected={selectedId === 'boundary-outbound'}
        idPrefix={idPrefix}
        onSelect={onSelect}
      />
      <line
        x1={312}
        y1={249}
        x2={348}
        y2={249}
        stroke="var(--wb-text-secondary)"
        strokeWidth={1.8}
        markerEnd={`url(#${idPrefix}-arrow)`}
      />

      <SvgNode
        id="boundary-tx-plan"
        x={350}
        y={200}
        w={284}
        h={98}
        badge={isEn ? 'LAYER 5 · V9 + TX' : '防线 5 · 原子防篡改'}
        title={isEn ? 'After-Commit & Live v9' : '提交后派发与计划防篡改'}
        subtitle={
          isEn ? '0 Dispatch on Rollback · Live v9 Hash' : '回滚 0 派发 · 并发幂等 · v9 现场重算'
        }
        tone="purple"
        selected={selectedId === 'boundary-tx-plan'}
        idPrefix={idPrefix}
        onSelect={onSelect}
      />
      <line
        x1={634}
        y1={249}
        x2={670}
        y2={249}
        stroke="var(--wb-text-secondary)"
        strokeWidth={1.8}
        markerEnd={`url(#${idPrefix}-arrow)`}
      />

      <SvgNode
        id="boundary-audit"
        x={672}
        y={200}
        w={280}
        h={98}
        badge={isEn ? 'LAYER 6 · HONEST' : '防线 6 · 脱敏与守卫'}
        title={isEn ? 'Redacted Audit & ArchUnit' : '脱敏审计、清理凭证与 ArchUnit'}
        subtitle={
          isEn ? 'Mask-Then-Cut · Purge Proof · 9 Rules' : '先脱敏后截断 · 四态凭证 · ArchUnit 9/9'
        }
        tone="green"
        selected={selectedId === 'boundary-audit'}
        idPrefix={idPrefix}
        onSelect={onSelect}
      />

      {/* 底部横切底座：兼容层与防退化守卫 */}
      <rect
        x={28}
        y={326}
        width={924}
        height={78}
        rx={14}
        fill="var(--wb-surface)"
        stroke="var(--wb-primary-border)"
        strokeWidth={1.4}
        strokeDasharray="6 4"
      />
      <text
        x={48}
        y={354}
        fill="var(--wb-primary-deep)"
        fontSize={12.5}
        fontWeight={700}
        fontFamily="Inter, 'Noto Sans SC', system-ui, sans-serif"
      >
        {isEn
          ? 'CROSS-CUTTING COMPATIBILITY & CI GUARDRAILS (ZERO BREAKAGE FOR LEGACY DATA)'
          : '横切向后兼容底座与自动化守卫（老数据 / 老协议 / 单机模式零破坏）'}
      </text>
      <text
        x={48}
        y={380}
        fill="var(--wb-text-secondary)"
        fontSize={11.5}
        fontFamily="Inter, 'Noto Sans SC', system-ui, sans-serif"
      >
        {isEn
          ? 'spec_protocol (v1 vs v2)  ·  v1–v8 Byte-Identical Plans  ·  LOCAL Single-Machine Mode  ·  H2 V1–V18 / PG V1–V8 Frozen  ·  ArchUnit 9/9'
          : '显式协议 spec_protocol（v1/v2） ·  v1–v8 摘要逐字节兼容  ·  单机 LOCAL 模式  ·  H2 V1–V18 / PG V1–V8 永久冻结  ·  ArchUnit 9/9'}
      </text>
    </Frame>
  );
}

/** 通用 5 步横向流水线子图渲染器（复用于 09.1 / 09.2 / 09.3） */
function FiveStepPipelineDiagram({
  idPrefix,
  ariaLabel,
  banner,
  steps,
  footer,
  selectedId,
  onSelect
}: {
  idPrefix: string;
  ariaLabel: string;
  banner: string;
  steps: Array<{
    id: string;
    badge: string;
    title: string;
    subtitle: string;
    tone: DiagramTone;
  }>;
  footer: string;
  selectedId: string;
  onSelect: (id: string) => void;
}) {
  // 前 3 步在上排，后 2 步在下排居中，保证每张卡片字号清晰不挤
  const coords = [
    { x: 28, y: 56, w: 284, h: 100 },
    { x: 348, y: 56, w: 284, h: 100 },
    { x: 668, y: 56, w: 284, h: 100 },
    { x: 148, y: 212, w: 320, h: 100 },
    { x: 512, y: 212, w: 320, h: 100 }
  ];

  return (
    <Frame idPrefix={idPrefix} viewBox="0 0 980 390" ariaLabel={ariaLabel}>
      <text
        x={28}
        y={34}
        fill="var(--wb-text-secondary)"
        fontSize={12}
        fontWeight={700}
        fontFamily="Inter, 'Noto Sans SC', system-ui, sans-serif"
      >
        {banner}
      </text>

      {steps.map((step, index) => {
        const pos = coords[index];
        return (
          <SvgNode
            key={step.id}
            id={step.id}
            x={pos.x}
            y={pos.y}
            w={pos.w}
            h={pos.h}
            badge={step.badge}
            title={step.title}
            subtitle={step.subtitle}
            tone={step.tone}
            selected={selectedId === step.id}
            idPrefix={idPrefix}
            onSelect={onSelect}
          />
        );
      })}

      {/* 1 -> 2 */}
      <line
        x1={312}
        y1={106}
        x2={346}
        y2={106}
        stroke="var(--wb-text-secondary)"
        strokeWidth={1.8}
        markerEnd={`url(#${idPrefix}-arrow)`}
      />
      {/* 2 -> 3 */}
      <line
        x1={632}
        y1={106}
        x2={666}
        y2={106}
        stroke="var(--wb-text-secondary)"
        strokeWidth={1.8}
        markerEnd={`url(#${idPrefix}-arrow)`}
      />
      {/* 3 -> 4 */}
      <path
        d="M 810 156 L 810 184 L 308 184 L 308 210"
        fill="none"
        stroke="var(--wb-text-secondary)"
        strokeWidth={1.8}
        strokeDasharray="5 4"
        markerEnd={`url(#${idPrefix}-arrow)`}
      />
      {/* 4 -> 5 */}
      <line
        x1={468}
        y1={262}
        x2={510}
        y2={262}
        stroke="var(--wb-text-secondary)"
        strokeWidth={1.8}
        markerEnd={`url(#${idPrefix}-arrow)`}
      />

      <rect
        x={28}
        y={334}
        width={924}
        height={38}
        rx={10}
        fill="var(--wb-surface)"
        stroke="var(--wb-outline-strong)"
        strokeWidth={1.2}
      />
      <text
        x={44}
        y={357}
        fill="var(--wb-text-secondary)"
        fontSize={11.5}
        fontFamily="Inter, 'Noto Sans SC', system-ui, sans-serif"
      >
        {footer}
      </text>
    </Frame>
  );
}

export default function SafetyArchitectureDiagrams({
  topicId,
  locale,
  selectedNodeId,
  onSelectNode
}: SafetyArchitectureDiagramsProps) {
  const isEn = locale === 'en-US';

  if (topicId === 'production-safety-boundaries') {
    return (
      <SafetyOverviewDiagram isEn={isEn} selectedId={selectedNodeId} onSelect={onSelectNode} />
    );
  }

  if (topicId === 'safety-outbound-http') {
    return (
      <FiveStepPipelineDiagram
        idPrefix="safety-091"
        ariaLabel={isEn ? 'L2 HTTP Socket Pinning Pipeline' : 'L2 HTTP 套接字固定与凭据零泄露链路'}
        banner={
          isEn
            ? 'MONOTONIC DEADLINE STARTS BEFORE DNS  →  SOCKET PINNED  →  SECRET INJECTED ONLY AFTER PEER CHECK'
            : '单调总时限自 DNS 前起算  →  套接字对端核验通过后才解密注密  →  流式限流与回显擦除'
        }
        steps={[
          {
            id: 'frozen-spec',
            badge: 'STEP 1',
            title: isEn ? 'Frozen Tool Spec' : '1. 冻结工具规格',
            subtitle: isEn ? 'Origin · Method · HTTPS' : '冻结 origin · 携密强制 HTTPS',
            tone: 'blue'
          },
          {
            id: 'dns-guard',
            badge: 'STEP 2',
            title: isEn ? 'Bounded 1× DNS Check' : '2. 单次有界 DNS 校验',
            subtitle: isEn ? '2-Thread Pool · No Loopback' : '有界池单次解析 · 永久禁回环',
            tone: 'green'
          },
          {
            id: 'timed-lock-https',
            badge: 'STEP 3',
            title: isEn ? 'Timed Lock & HTTPS' : '3. 限时读锁与二次 HTTPS',
            subtitle: isEn ? 'tryLock · requireLive · No TX' : '预算内取锁 · 验未撤销 · 零事务',
            tone: 'amber'
          },
          {
            id: 'network-interceptor',
            badge: 'STEP 4 · SOCKET',
            title: isEn ? 'Peer IP Check & Inject' : '4. 网络拦截器核验对端后注密',
            subtitle: isEn
              ? 'NO_PROXY · No Redirect · socket.inetAddress'
              : '禁代理禁重定向 · 核对真实对端 IP 后注入',
            tone: 'red'
          },
          {
            id: 'bounded-scrub',
            badge: 'STEP 5 · 256 KB',
            title: isEn ? '256 KB Cap & Echo Scrub' : '5. 256 KB 截断与回显擦除',
            subtitle: isEn
              ? 'Stream Abort · Raw/Base64/URL Scrub'
              : '超限即刻关流 · 擦除明文/Base64/URL 变体',
            tone: 'purple'
          }
        ]}
        footer={
          isEn
            ? 'Guarded by ArchUnit Rule 7 (OkHttpClient/HttpClient creation quarantined to framework.outbound) & HttpPrivateToolHttpsEchoIntegrationTest.'
            : '由 ArchUnit 规则 7（封堵 outbound 包外创建客户端）与 HttpPrivateToolHttpsEchoIntegrationTest 自签 HTTPS 回显实测守卫。'
        }
        selectedId={selectedNodeId}
        onSelect={onSelectNode}
      />
    );
  }

  if (topicId === 'safety-approval-rotation') {
    return (
      <FiveStepPipelineDiagram
        idPrefix="safety-092"
        ariaLabel={
          isEn ? 'Gate 5.5 Dual-Digest & Rotation Lock' : 'Gate 5.5 双摘要审批与凭据轮换锁'
        }
        banner={
          isEn
            ? 'APPROVAL BINDING (SPEC + EFFECTIVE ARGS)  +  WRITE LOCK WRAPPING TRANSACTION COMMIT'
            : '双摘要审批防重放（工具规格 + 生效参数） +  按工具 ID 读写锁包事务提交'
        }
        steps={[
          {
            id: 'risk-floor',
            badge: 'GATE 5.5',
            title: isEn ? 'Policy ∪ Grant Floor' : '1. 策略风险 ∪ 契约下限',
            subtitle: isEn ? 'WRITE / POST / Drift → HIGH' : '私有写 / 写 HTTP / MCP 漂移强制 HIGH',
            tone: 'blue'
          },
          {
            id: 'dual-digest',
            badge: 'DIGEST',
            title: isEn ? 'Dual-Digest Persist' : '2. 双摘要原子落库',
            subtitle: isEn
              ? 'tool_spec + final_args SHA256'
              : '仅批准写 final_args_sha256，拒审留空',
            tone: 'amber'
          },
          {
            id: 'reuse-recheck',
            badge: 'RE-CHECK',
            title: isEn ? 'Reuse & Edited Gate' : '3. 复用复核与改参四重交集',
            subtitle: isEn
              ? 'Recompute Digest · V2 No-Null'
              : '现场重算摘要 · 改参重过写集四重交集',
            tone: 'green'
          },
          {
            id: 'rotation-lock',
            badge: 'WRITE LOCK',
            title: isEn ? 'Lock-Wrapped Rotation' : '4. 写锁包提交原子轮换',
            subtitle: isEn
              ? 'writeLock → TransactionTemplate → commit'
              : '写锁内撤销旧密 + 写新密 + 发新工具版本',
            tone: 'red'
          },
          {
            id: 'inflight-isolation',
            badge: 'READ LOCK',
            title: isEn ? 'In-Flight & Resume Guard' : '5. 在途隔离与暂停恢复拒发',
            subtitle: isEn
              ? 'Paused Run → CREDENTIAL_VERSION_REVOKED'
              : '已批准暂停后轮换 → 恢复必拒且 0 请求',
            tone: 'purple'
          }
        ]}
        footer={
          isEn
            ? 'Legacy V8 NULL-digest approvals remain compatible for V1 tools only; verified by PrivateHttpRotateDuringApprovalIntegrationTest.'
            : 'V8 遗留空摘要审批单仅限 V1 兼容；由 ToolApprovalServiceTest 与 PrivateHttpRotateDuringApprovalIntegrationTest 全链路验证。'
        }
        selectedId={selectedNodeId}
        onSelect={onSelectNode}
      />
    );
  }

  return (
    <FiveStepPipelineDiagram
      idPrefix="safety-093"
      ariaLabel={isEn ? 'Atomic Blueprint Launch & Attribution' : '蓝图原子启动、v9 重算与诚实降级'}
      banner={
        isEn
          ? 'NORMALIZED TABLES  →  AFTER-COMMIT DISPATCH  →  LIVE V9 HASH  →  MASKED SAM ATTRIBUTION & PURGE PROOFS'
          : '规范化子表物化  →  单事务提交后派发  →  v9 现场重算  →  先脱敏后归因与逐调用清理凭证'
      }
      steps={[
        {
          id: 'subtable-glob',
          badge: 'LAUNCH',
          title: isEn ? 'Child Tables & Globs' : '1. 子表重算与授权集 Glob',
          subtitle: isEn
            ? 'Verify graph_sha256 · Disjoint'
            : '核验 graph_sha256 · 授权集内展开判冲突',
          tone: 'blue'
        },
        {
          id: 'tx-dispatch',
          badge: 'ATOMIC TX',
          title: isEn ? 'After-Commit Dispatch' : '2. 单事务物化与提交后派发',
          subtitle: isEn ? 'Rollback = 0 · Winner Lookup' : '回滚 0 派发 · 并发幂等查回胜者或 409',
          tone: 'green'
        },
        {
          id: 'v9-guard',
          badge: 'FINGERPRINT',
          title: isEn ? 'Live v9 & Fork v2' : '3. v9 现场重算与分叉保真',
          subtitle: isEn
            ? 'Recompute contract_json · v1–v8'
            : '现场重算契约正文 · 无契约保持 v1–v8',
          tone: 'purple'
        },
        {
          id: 'masked-attribution',
          badge: 'ATTRIBUTION',
          title: isEn ? 'Masked Excerpt & SAM' : '4. 先脱敏摘录与后缀自动机归因',
          subtitle: isEn
            ? 'JsonLeafMasker → 200ch · Per-Section Union'
            : '先脱敏后截 200 字 · 仅单边可证区段计数',
          tone: 'amber'
        },
        {
          id: 'purge-projection',
          badge: '4-STATE',
          title: isEn ? 'Purge Proof & 4-State' : '5. 逐调用清理凭证与四态投影',
          subtitle: isEn
            ? 'AVAILABLE / PURGED / UNAVAILABLE / N/A'
            : '删 1 行写 1 凭证 · 旧运行诚实降级',
          tone: 'green'
        }
      ]}
      footer={
        isEn
          ? 'Verified by BlueprintLaunchTransactionIntegrationTest, PlanGraphFingerprintTamperTest, HandoffAttributionDecisionTest & SchemaSegmentUpgradeTest.'
          : '由 BlueprintLaunchTransactionIntegrationTest、PlanGraphFingerprintTamperTest、HandoffEdgeProjectorOwnershipTest 与双库逐段升级验证。'
      }
      selectedId={selectedNodeId}
      onSelect={onSelectNode}
    />
  );
}
