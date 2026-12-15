import { useState, type ReactNode } from 'react';
import MarkdownView from '../../components/MarkdownView';
import { Box, Button, ButtonBase, Stack, Typography } from '@mui/material';
import {
  ChevronRight,
  ArrowRight,
  CheckCircle2,
  CircleDashed,
  FileCode2,
  FileCheck2,
  ArrowDownToLine,
  MessageSquareText,
  Files,
  GitCompareArrows,
  Equal,
  ArrowDown
} from 'lucide-react';
import type {
  ReaderActionSummary as Action,
  ReaderRecordSummary as RecordItem
} from '../../api/reader';
import { useI18n } from '../../i18n/I18nProvider';
import { changeLabel, inputs, phase, writes } from './teaching';
import { humanActionTitle } from './readerCopy';
import type { WriteFacts } from './teaching';

export function VersionRows({ fact }: { fact: WriteFacts }) {
  const { t } = useI18n();
  const pairs = [
    ['expected', fact.expected],
    ['observed', fact.observed],
    ['before', fact.before],
    ['after', fact.after]
  ];
  const distinct = [...new Set(pairs.map(x => x[1]).filter(Boolean))];
  const short = (v: string) =>
    distinct.some(x => x !== v && x?.slice(0, 10) === v.slice(0, 10)) ? v : v.slice(0, 10) + '…';
  return (
    <Stack spacing={1}>
      {pairs.map(
        ([label, v]) =>
          v && (
            <Box
              component="details"
              key={label}
              sx={{
                '& summary': { cursor: 'pointer', minHeight: 44, py: 1 },
                overflowWrap: 'anywhere'
              }}
            >
              <summary>
                {t('learn.' + label)}　<code>{short(v)}</code>
              </summary>
              <code>{v}</code>
            </Box>
          )
      )}
    </Stack>
  );
}

// 长运行按需展开，完整目录及原始记录始终独立可达。
function EvidenceRows({
  rows,
  label,
  render,
  limit = 4
}: {
  rows: Action[];
  label: string;
  render: (a: Action) => ReactNode;
  limit?: number;
}) {
  const { t } = useI18n();
  const [visible, setVisible] = useState(limit);
  if (!rows.length) return null;
  const Icon =
    rows[0].kind === 'MODEL_CALL'
      ? MessageSquareText
      : rows[0].args.effect === 'WRITE'
        ? FileCheck2
        : Files;
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography
        component="div"
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          mb: 1,
          color: 'var(--wb-text)',
          fontWeight: 600,
          fontSize: 14
        }}
      >
        <Icon size={16} strokeWidth={1.8} />
        {label}{' '}
        <Box
          component="span"
          sx={{
            fontVariantNumeric: 'tabular-nums',
            borderRadius: '6px',
            fontSize: 11,
            px: 0.75,
            color: 'var(--wb-text-secondary)',
            bgcolor: 'var(--wb-hover)'
          }}
        >
          {rows.length}
        </Box>
      </Typography>
      <Stack direction="row" sx={{ flexWrap: 'wrap', alignItems: 'center', gap: 0.6 }}>
        {rows.slice(0, visible).map(render)}
        {rows.length > visible && (
          <Button size="small" onClick={() => setVisible(n => n + 12)}>
            {t('learn.showMore', { n: Math.min(rows.length - visible, 12) })}
          </Button>
        )}
      </Stack>
    </Box>
  );
}

type Props = {
  action: Action;
  actions: Action[];
  records: RecordItem[];
  onSelect: (a: Action) => void;
  onInspect: (r: RecordItem, blockId?: string) => void;
  onExperiment: () => void;
  template?: string;
  contextSlot?: ReactNode;
};
export default function TeachingBody({
  action,
  actions,
  records,
  onSelect,
  onInspect,
  onExperiment,
  contextSlot,
  template
}: Props) {
  const { t } = useI18n();
  const a = action.args,
    fact = writes(action),
    consumed = inputs(action);
  const result = action.kind === 'OUTCOME',
    model = action.kind === 'MODEL_CALL',
    node = action.kind === 'NODE',
    handoff = action.kind === 'HANDOFF';
  const request = action.kind === 'TOOL_REQUEST';
  const jump = (id: unknown) => actions.find(x => x.actionId === id);
  const target = request && a.toolCallId ? jump('act_tc_' + a.toolCallId) : null;
  const name = (id: unknown) =>
    String(
      actions.find(x => x.kind === 'NODE' && x.scope.nodeId === id)?.args.label ||
        t('learn.noRecord')
    );
  const templateExercise = template === 'activities-v1';
  const recorded = records.find(x => x.direction === 'SNAPSHOT');
  const receipts = result
    ? actions.filter(x => x.kind === 'TOOL_EXECUTION' && x.args.effect === 'WRITE')
    : [];
  const hint = result
    ? Number(a.writtenCount) > 0
      ? 'outcomeHint'
      : Number(a.completedReadCount) > 0
        ? 'readHint'
        : 'unknownCause'
    : model
      ? 'modelHint'
      : node
        ? 'nodeHint'
        : handoff
          ? 'handoffHint'
          : request
            ? 'requestHint'
            : fact
              ? 'writeHint'
              : 'toolHint';
  const gates = (a.gates ?? []) as { gate: string; state: string }[];
  const deps = (a.dependencies ?? []) as { nodeId: string; status: string }[];
  const tools = (a.assembledTools ?? []) as string[],
    skills = (a.assembledSkills ?? []) as string[];
  return (
    <Stack spacing={2} sx={{ minWidth: 0, overflowWrap: 'anywhere' }} data-testid="teaching-facts">
      {!templateExercise && (
        <Typography variant="body2" color="text.secondary">
          {t('learn.' + hint)}
        </Typography>
      )}
      {consumed.map(c => {
        const origin = jump(c.actionId),
          record = records.find(r => r.recordId === c.recordId && r.revision === c.revision);
        return (
          <Stack
            key={c.recordId + c.blockId}
            direction={{ xs: 'column', sm: 'row' }}
            sx={{
              bgcolor: 'var(--wb-primary-softer)',
              border: '1px solid var(--wb-primary-border-soft)',
              alignItems: 'center',
              justifyContent: 'space-between',
              p: 1,
              borderRadius: '13px',
              gap: 1
            }}
          >
            <Button
              startIcon={<FileCode2 size={16} />}
              disabled={!origin}
              onClick={() => origin && onSelect(origin)}
            >
              {c.resource || c.tool || t('learn.source')}
            </Button>
            <Box
              sx={{
                display: { xs: 'none', sm: 'flex' },
                flex: 1,
                height: '1px',
                bgcolor: 'var(--wb-primary-border)',
                alignItems: 'center',
                justifyContent: 'flex-end'
              }}
            >
              <ArrowRight size={16} color="var(--wb-primary)" />
            </Box>
            <Box sx={{ display: { xs: 'flex', sm: 'none' } }}>
              <ArrowDown size={15} />
            </Box>
            <Button
              startIcon={<ArrowDownToLine size={16} />}
              disabled={!record}
              onClick={() => record && onInspect(record, c.blockId)}
            >
              {t(c.kind === 'RESULT_INCLUDED' ? 'learn.included' : 'learn.derived', {
                position: c.position
              })}
              {c.coverage !== 'COMPLETE' ? ' · ' + c.coverage : ''}
            </Button>
          </Stack>
        );
      })}
      {model && contextSlot}
      {typeof a.replyExcerpt === 'string' && (
        <Box
          sx={{ p: 1.5, bgcolor: 'action.hover', borderRadius: '13px', overflowWrap: 'anywhere' }}
        >
          <Typography variant="caption" sx={{ fontWeight: 600 }} color="text.secondary">
            {t('learn.replyExcerpt')}
          </Typography>
          <MarkdownView text={a.replyExcerpt} dense maxHeight={220} />
        </Box>
      )}
      {typeof a.readExcerpt === 'string' && (
        <Box>
          <Typography variant="caption">{t('learn.excerpt')}</Typography>
          <Box
            component="pre"
            sx={{
              bgcolor: 'background.default',
              p: 1.5,
              borderRadius: '13px',
              whiteSpace: 'pre-wrap',
              overflowWrap: 'anywhere',
              m: 0
            }}
          >
            {a.readExcerpt}
          </Box>
        </Box>
      )}
      {result && (
        <>
          <EvidenceRows
            label={t('learn.changes')}
            rows={receipts}
            render={x => (
              <ButtonBase
                key={x.actionId}
                onClick={() => onSelect(x)}
                sx={{
                  width: '100%',
                  px: 1.5,
                  py: 1.25,
                  bgcolor: 'var(--wb-surface-subtle)',
                  border: '1px solid var(--wb-outline-soft)',
                  gap: 1.5,
                  justifyContent: 'space-between',
                  textAlign: 'left',
                  flexWrap: 'wrap',
                  borderRadius: '14px',
                  '&:hover': {
                    bgcolor: 'var(--wb-primary-softer)',
                    borderColor: 'var(--wb-primary-border)'
                  }
                }}
              >
                <Box
                  sx={{
                    display: 'grid',
                    placeItems: 'center',
                    width: 36,
                    height: 36,
                    borderRadius: '11px',
                    bgcolor:
                      writes(x)?.change === 'CHANGED'
                        ? 'var(--wb-primary-softer)'
                        : 'var(--wb-hover)',
                    color:
                      writes(x)?.change === 'CHANGED'
                        ? 'var(--wb-primary)'
                        : 'var(--wb-text-secondary)'
                  }}
                >
                  {writes(x)?.change === 'SAME' ? (
                    <Equal size={19} />
                  ) : (
                    <GitCompareArrows size={19} />
                  )}
                </Box>
                <Box sx={{ flex: '1 1 150px' }}>
                  <Typography variant="caption" color="text.secondary">
                    {t('learn.action', { n: actions.indexOf(x) + 1 })} ·{' '}
                    {String(x.args.resource || x.args.toolName || t('learn.subject'))}
                  </Typography>
                  <Typography
                    sx={{
                      fontWeight: 600,
                      fontSize: 15,
                      color: 'var(--wb-text-strong)'
                    }}
                  >
                    {changeLabel(x, t)}
                  </Typography>
                </Box>
                {writes(x)?.before && writes(x)?.after && (
                  <Box
                    sx={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 1.5,
                      flexWrap: 'wrap',
                      fontSize: 12.5,
                      fontVariantNumeric: 'tabular-nums',
                      color: 'var(--wb-text-secondary)'
                    }}
                  >
                    <code>{writes(x)?.before?.slice(0, 10)}…</code>
                    <ArrowRight size={15} />
                    <Box
                      component="code"
                      sx={{
                        color: writes(x)?.change === 'CHANGED' ? 'var(--wb-success-fg)' : 'inherit',
                        fontWeight: 600
                      }}
                    >
                      {writes(x)?.after?.slice(0, 10)}…
                    </Box>
                  </Box>
                )}
                <ChevronRight size={16} />
              </ButtonBase>
            )}
          />
          {Number(a.writtenCount) > 0 && (
            <Stack
              spacing={1}
              sx={{
                py: 1.5,
                borderBlock: '1px solid var(--wb-outline-soft)',
                '& > p': { display: 'flex', gap: 1, alignItems: 'flex-start', lineHeight: 1.7 },
                '& svg': { flexShrink: 0, mt: 0.4 }
              }}
            >
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                {Number(a.readbackMatches) > 0 ? (
                  <CheckCircle2 size={16} color="var(--wb-success-fg)" />
                ) : (
                  <CircleDashed size={16} />
                )}
                {t('learn.readbacks', { count: a.readbackMatches ?? '—' })}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                <CircleDashed size={16} />
                <span>
                  {t('learn.unverified')} {template === 'shipping-v1' && t('learn.shipping')}
                </span>
              </Typography>
            </Stack>
          )}
          {(!!a.stopCause || action.state === 'BLOCKED') && (
            <Typography variant="body2" sx={{ color: 'var(--wb-warning-fg)', fontWeight: 600 }}>
              {a.stopCause
                ? t('learn.stopReason') + t('labels.stopCause.' + String(a.stopCause))
                : t('learn.reason')}
            </Typography>
          )}
          <EvidenceRows
            label={t('learn.reads')}
            rows={actions.filter(
              x =>
                x.kind === 'TOOL_EXECUTION' && x.args.effect === 'READ' && x.state === 'COMPLETED'
            )}
            render={x => (
              <Button size="small" variant="outlined" key={x.actionId} onClick={() => onSelect(x)}>
                {t('learn.action', { n: actions.indexOf(x) + 1 })} ·{' '}
                {String(x.args.resource || t('learn.read'))}
              </Button>
            )}
          />
          <EvidenceRows
            label={t('learn.replies')}
            rows={actions.filter(
              x => x.kind === 'MODEL_CALL' && !!x.args.hasTextResponse && !x.args.requestedToolCount
            )}
            render={x => (
              <Button
                size="small"
                key={x.actionId}
                endIcon={<ChevronRight size={14} />}
                onClick={() => onSelect(x)}
              >
                {humanActionTitle(x, t)} · {t('learn.viewReply')}
              </Button>
            )}
          />
        </>
      )}
      {request &&
        (target ? (
          <Button onClick={() => onSelect(target)}>
            {t('learn.matched')} · {phase(target.state, t)}
          </Button>
        ) : (
          <Typography variant="body2">{t('learn.noMatch')}</Typography>
        ))}
      {fact && (
        <>
          {fact.gate && (
            <Typography sx={{ fontWeight: 600 }}>
              {t(fact.gate === 'PASS' ? 'learn.pass' : 'learn.deny')}
            </Typography>
          )}
          <VersionRows fact={fact} />
          {fact.readback && (
            <Typography>
              {t('learn.readback')} ·{' '}
              {t(fact.readback === 'MATCH' ? 'learn.match' : 'learn.mismatch')}
            </Typography>
          )}
          {fact.gate && !templateExercise && (
            <Typography variant="body2">{t('learn.whyVersion')}</Typography>
          )}
          {fact.gate === 'PASS' && action.state === 'COMPLETED' && !templateExercise && (
            <Button onClick={onExperiment} variant="outlined">
              {t('learn.try')}
            </Button>
          )}
        </>
      )}
      {handoff && (
        <Typography sx={{ fontWeight: 600 }}>
          {t('learn.handoff', { from: name(a.senderNode), to: name(a.receiverNode) })}
        </Typography>
      )}
      {deps.length > 0 && (
        <Box>
          <Typography variant="caption">{t('learn.deps')}</Typography>
          {deps.map(d => (
            <Typography key={d.nodeId}>
              {name(d.nodeId)} · {phase(d.status, t)}
            </Typography>
          ))}
        </Box>
      )}
      {tools.length > 0 && (
        <Typography variant="body2">
          {t('learn.tools')} · {tools.join(' / ')}
        </Typography>
      )}
      {skills.length > 0 && (
        <Typography variant="body2">
          {t('learn.skills')} · {skills.join(' / ')}
        </Typography>
      )}
      {gates.length > 0 && (
        <Box component="details">
          <summary>
            {t('learn.checks')} ({gates.length})
          </summary>
          {gates.map((g, i) => (
            <Typography variant="body2" key={i}>
              {g.gate} · {g.state}
            </Typography>
          ))}
          {recorded && (
            <Button onClick={() => onInspect(recorded)}>{t('learn.sourceRecord')}</Button>
          )}
        </Box>
      )}
      {action.kind === 'TOOL_EXECUTION' && (
        <Box>
          {!actions.some(x => inputs(x).some(c => c.actionId === action.actionId)) && (
            <Typography variant="body2" color="text.secondary">
              {t(actions.some(x => x.kind === 'OUTCOME') ? 'learn.noReceiver' : 'learn.waiting')}
            </Typography>
          )}
          {actions
            .filter(x => inputs(x).some(c => c.actionId === action.actionId))
            .map(x => (
              <Button key={x.actionId} onClick={() => onSelect(x)}>
                {t('learn.traceDown')} → {humanActionTitle(x, t)}
              </Button>
            ))}
        </Box>
      )}
    </Stack>
  );
}
