import { useEffect, useMemo, useState } from 'react';
import { Box, Chip, Stack, Typography } from '@mui/material';
import PsychologyOutlined from '@mui/icons-material/PsychologyOutlined';
import BuildOutlined from '@mui/icons-material/BuildOutlined';
import GatePipeline, { defaultGateIndex } from './GatePipeline';
import EmptyState from '../../../components/EmptyState';
import MarkdownView from '../../../components/MarkdownView';
import ReasoningCollapsible from '../../../components/ReasoningCollapsible';
import { Readout } from '../../../components/WorkbenchDialog';
import { duration } from '../../../utils/format';
import { googleTokens } from '../../../theme/googleTheme';
import { useI18n } from '../../../i18n/I18nProvider';

const timeOf = value => {
  const parsed = Date.parse(value ?? '');
  return Number.isNaN(parsed) ? Number.MAX_SAFE_INTEGER : parsed;
};

/**
 * 把一次节点尝试拆成 ReAct 轮次。
 *
 * <p>判定规则完全基于服务端记录的时间顺序：每次模型调用开启一个新 Turn，
 * 紧随其后、在下一次模型调用之前的工具调用属于该 Turn。这是 ReAct 循环的真实结构，
 * 不是按数组下标硬切——模型可能在同一 Turn 内连续调多个工具，也可能直接给出结论。
 *
 * @param attempts 节点详情中的尝试列表，每项含 models 与 tools。
 * @returns 按时间排序的轮次数组；每轮含模型调用（可能为空）与所属工具调用。
 */
export function buildReActTurns(attempts) {
  const turns = [];
  for (const attempt of attempts ?? []) {
    const items = [
      ...(attempt.models ?? []).map(call => ({ kind: 'model', call })),
      ...(attempt.tools ?? []).map(call => ({ kind: 'tool', call }))
    ].sort((left, right) => timeOf(left.call.createdAt) - timeOf(right.call.createdAt));

    let current = null;
    for (const item of items) {
      if (item.kind === 'model') {
        current = {
          number: turns.length + 1,
          attemptNumber: attempt.number ?? null,
          model: item.call,
          tools: []
        };
        turns.push(current);
        continue;
      }
      if (!current) {
        // 历史数据里可能出现「先有工具调用、没有模型记录」的尝试，单独成轮而不是丢弃。
        current = {
          number: turns.length + 1,
          attemptNumber: attempt.number ?? null,
          model: null,
          tools: []
        };
        turns.push(current);
      }
      current.tools.push(item.call);
    }
  }
  return turns;
}

function ToolCallBlock({ call }) {
  const { t } = useI18n();
  const checks = call.trace?.gatewayChecks ?? [];
  const [selectedGate, setSelectedGate] = useState(() => defaultGateIndex(checks));

  return (
    <Box
      data-testid="swimlane-tool"
      sx={{
        p: 1.25,
        borderRadius: 2.5,
        border: `1px solid ${googleTokens.outline}`,
        bgcolor: 'background.paper'
      }}
    >
      <Stack
        direction="row"
        spacing={0.75}
        sx={{ alignItems: 'center', flexWrap: 'wrap', mb: 0.75 }}
      >
        <BuildOutlined sx={{ fontSize: 15, color: 'text.secondary' }} />
        <Typography sx={{ fontSize: 13, fontWeight: 600 }}>{call.name}</Typography>
        {call.version != null && (
          <Chip size="small" label={`v${call.version}`} sx={{ height: 19, fontSize: 10.5 }} />
        )}
        <Chip
          size="small"
          label={call.status}
          sx={{
            height: 19,
            fontSize: 10.5,
            fontWeight: 600,
            bgcolor: call.status === 'FAILED' ? googleTokens.errorBg : googleTokens.successBg,
            color: call.status === 'FAILED' ? googleTokens.errorFg : googleTokens.successFg
          }}
        />
        <Typography variant="caption" color="text.secondary">
          {duration(call.durationMs)}
        </Typography>
      </Stack>

      <GatePipeline checks={checks} selected={selectedGate} onSelect={setSelectedGate} />

      {(call.trace?.fullResult || call.result || call.errorMessage) && (
        <Box sx={{ mt: 0.9 }}>
          <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>
            {t('gateway.resultTitle')}
          </Typography>
          <Readout mono maxHeight={140}>
            {call.errorMessage || call.trace?.fullResult || call.result}
          </Readout>
        </Box>
      )}
    </Box>
  );
}

function TurnCard({ turn }) {
  const { t } = useI18n();
  const payload = turn.model?.payload;
  const reasoning = payload?.reasoningContent ?? '';
  const content = payload?.responseContent ?? '';

  return (
    <Box
      data-testid="swimlane-turn"
      data-turn={turn.number}
      sx={{ display: 'flex', gap: 1.25, alignItems: 'flex-start' }}
    >
      <Stack sx={{ alignItems: 'center', pt: 0.4, width: 44, flexShrink: 0 }}>
        <Box
          sx={{
            width: 30,
            height: 30,
            borderRadius: '50%',
            display: 'grid',
            placeItems: 'center',
            bgcolor: 'action.selected',
            color: 'primary.main',
            fontSize: 12.5,
            fontWeight: 700
          }}
        >
          T{turn.number}
        </Box>
        <Box sx={{ flex: 1, width: 2, bgcolor: googleTokens.outline, mt: 0.5, minHeight: 12 }} />
      </Stack>

      <Stack spacing={1} sx={{ flex: 1, minWidth: 0, pb: 1.5 }}>
        <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <PsychologyOutlined sx={{ fontSize: 16, color: 'text.secondary' }} />
          <Typography sx={{ fontSize: 13.5, fontWeight: 600 }}>
            {turn.model?.name || t('swimlane.noModel')}
          </Typography>
          {turn.attemptNumber != null && (
            <Chip
              size="small"
              label={t('glassbox.attempt', { number: turn.attemptNumber })}
              sx={{ height: 19, fontSize: 10.5 }}
            />
          )}
          {turn.model && (
            <Typography variant="caption" color="text.secondary">
              {duration(turn.model.durationMs)}
            </Typography>
          )}
          {payload?.streamed && (
            <Chip
              size="small"
              label={t('swimlane.streamed')}
              sx={{
                height: 19,
                fontSize: 10.5,
                bgcolor: googleTokens.successBg,
                color: googleTokens.successFg
              }}
            />
          )}
        </Stack>

        {reasoning && (
          <ReasoningCollapsible
            reasoning={reasoning}
            label={t('swimlane.reasoning', { count: reasoning.length })}
            toggleTestId="swimlane-reasoning-toggle"
            panelTestId="swimlane-reasoning"
          />
        )}

        {payload?.truncated === true && (
          <Typography
            variant="caption"
            color="text.secondary"
            data-testid="swimlane-payload-truncated"
            sx={{ display: 'block' }}
          >
            {/* 只陈述「整份模型调用载荷」存在截断，独立于思考链呈现，绝不归因于思考链专属截断。 */}
            {t('swimlane.payloadTruncated')}
          </Typography>
        )}

        {(content || turn.model?.errorMessage) && (
          <Readout mono maxHeight={180}>
            {turn.model?.errorMessage || content}
          </Readout>
        )}

        {turn.tools.map(call => (
          <ToolCallBlock key={call.id} call={call} />
        ))}
      </Stack>
    </Box>
  );
}

/**
 * 实时输出块：运行中的节点在泳道底部持续追加正文、思考链与当前过检关卡。
 *
 * <p>数据来自 SSE 瞬态帧（按 `nodeId` 分桶），只在内存中；运行结束后由落库快照接管，
 * 因此这里没有任何「补造历史」的逻辑——没有增量帧就明确显示等待状态。
 */
function LiveStreamBlock({ liveStream }) {
  const { t } = useI18n();
  const content = liveStream?.content ?? '';
  const reasoning = liveStream?.reasoning ?? '';
  const gate = liveStream?.gate ?? null;
  // 观察计时：只有「本轮确实观测到起点、且没有经历断线失步」时才展示；否则一个字都不显示。
  const reasoningStartedAt = liveStream?.reasoningStartedAt ?? null;
  const reasoningEndedAt = liveStream?.reasoningEndedAt ?? null;
  const timingLive = reasoningStartedAt != null && reasoningEndedAt == null;
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!timingLive) return undefined;
    // 思考进行中每 500ms 刷新一次读数：频率足够低，不会和 SSE 正文竞争主线程。
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [timingLive]);

  const observedSeconds =
    reasoningStartedAt == null
      ? null
      : Math.max(0, Math.round(((reasoningEndedAt ?? now) - reasoningStartedAt) / 1000));

  return (
    <Box
      data-testid="swimlane-live"
      sx={{
        mt: 1,
        p: 1.25,
        borderRadius: 2.5,
        border: '1px dashed',
        borderColor: 'primary.light',
        bgcolor: 'action.hover'
      }}
    >
      <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', mb: 0.6 }}>
        <Box
          component="span"
          sx={{
            width: 7,
            height: 7,
            borderRadius: '50%',
            bgcolor: 'primary.main',
            animation: 'liveBlink 1.1s ease-in-out infinite',
            '@keyframes liveBlink': {
              '0%, 100%': { opacity: 0.3 },
              '50%': { opacity: 1 }
            }
          }}
        />
        <Typography sx={{ fontSize: 12.5, fontWeight: 700, color: 'primary.main' }}>
          {t('swimlane.liveTitle')}
        </Typography>
        {gate?.gate && (
          <Chip
            size="small"
            label={t('swimlane.liveGate', {
              gate: gate.label || gate.gate,
              status: gate.status ?? ''
            })}
            sx={{
              height: 19,
              fontSize: 10.5,
              bgcolor: 'action.selected',
              color: 'primary.main'
            }}
          />
        )}
      </Stack>

      {reasoning ? (
        <Box sx={{ mb: 0.6 }}>
          <ReasoningCollapsible
            reasoning={reasoning}
            label={t('swimlane.liveReasoning', { count: reasoning.length })}
            // 只输出思考链、还没有正文时自动展开；正文一到就让位收起，除非用户手动干预。
            autoOpen={Boolean(reasoning) && !content}
            // 同一节点开启新一轮时桶号变化，折叠偏好随之复位，绝不串到下一轮。
            resetKey={liveStream?.bucketId ?? null}
            toggleTestId="swimlane-live-reasoning-toggle"
            panelTestId="swimlane-live-reasoning"
            quiet
            maxHeight={160}
            meta={
              observedSeconds == null ? null : (
                <Typography
                  variant="caption"
                  color="text.secondary"
                  data-testid="swimlane-live-reasoning-duration"
                >
                  {t('swimlane.reasoningDuration', { seconds: observedSeconds })}
                </Typography>
              )
            }
            notice={
              liveStream?.reasoningTruncated ? (
                <Typography
                  variant="caption"
                  color="text.secondary"
                  data-testid="swimlane-live-reasoning-truncated"
                  sx={{ display: 'block', mt: 0.5 }}
                >
                  {t('swimlane.reasoningTruncated')}
                </Typography>
              ) : null
            }
          />
        </Box>
      ) : null}

      {content ? (
        <Box
          data-testid="swimlane-live-content"
          sx={{
            maxHeight: 200,
            overflowY: 'auto',
            color: 'text.primary',
            '&::after': {
              content: '"▍"',
              color: 'primary.main',
              animation: 'caretBlink 1s steps(1) infinite'
            },
            '@keyframes caretBlink': { '50%': { opacity: 0 } }
          }}
        >
          {/* 流式正文走 2B 的安全 Markdown：未闭合围栏会自动退化为纯文本，闭合后再高亮。 */}
          <MarkdownView text={content} dense streaming />
        </Box>
      ) : (
        <Typography variant="caption" color="text.secondary">
          {t('swimlane.liveWaiting')}
        </Typography>
      )}
    </Box>
  );
}

/**
 * ReAct 实时泳道：按轮次串起「思考链 → 模型输出 → 工具调用 → 安检门 → 工具结果」。
 *
 * <p>全部内容来自服务端落库的模型调用快照与工具调用轨迹；运行中的增量片段在泳道底部
 * 的实时块中显示，两者都不做任何本地推断。
 */
export default function ReActSwimlane({ attempts, liveStream = null }) {
  const { t } = useI18n();
  const turns = useMemo(() => buildReActTurns(attempts), [attempts]);
  const hasLive = Boolean(liveStream?.content || liveStream?.reasoning || liveStream?.gate);

  if (turns.length === 0 && !hasLive) {
    return (
      <EmptyState
        compact
        title={t('swimlane.emptyTitle')}
        description={t('swimlane.emptyDescription')}
      />
    );
  }

  return (
    <Box data-testid="react-swimlane">
      <Stack spacing={0}>
        {turns.map(turn => (
          <TurnCard key={`${turn.number}:${turn.model?.id ?? 'tool-only'}`} turn={turn} />
        ))}
      </Stack>
      {hasLive && <LiveStreamBlock liveStream={liveStream} />}
    </Box>
  );
}
