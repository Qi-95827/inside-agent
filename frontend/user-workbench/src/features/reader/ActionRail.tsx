import { useMemo, useState, useRef, useEffect } from 'react';
import {
  Box,
  Button,
  ButtonBase,
  Chip,
  MenuItem,
  Stack,
  TextField,
  Typography
} from '@mui/material';
import {
  ArrowRight,
  Bot,
  FileSearch,
  FilePenLine,
  GitBranch,
  ArrowRightLeft,
  Flag,
  Wrench,
  Send
} from 'lucide-react';
import type { ReaderActionSummary } from '../../api/reader';
import VirtualList, { type VirtualListHandle } from '../../components/VirtualList';
import { useI18n } from '../../i18n/I18nProvider';
import { googleTokens } from '../../theme/googleTheme';
import { humanActionSubtitle, humanActionTitle } from './readerCopy';

import { changeLabel, moments, phase } from './teaching';
interface Props {
  actions: ReaderActionSummary[];
  selectedActionId?: string | null;
  branches: string[];
  activeBranch: string;
  attemptLabel?: string;
  trailActionIds?: ReadonlySet<string>;
  trailFilterOnly?: boolean;
  onSelectBranch: (branch: string) => void;
  onSelectAction: (action: ReaderActionSummary) => void;
  onOpenMechanisms: () => void;
}

/**
 * 左侧动作目录（对齐 Figma F03 左侧栏 + 支持 200/2000 动作虚拟滚动）。
 *
 * <p>使用初学者直白人话表达每一步，同时保留分支/尝试与技术状态标签。
 */
export default function ActionRail({
  actions,
  selectedActionId,
  branches,
  activeBranch,
  attemptLabel,
  trailActionIds,
  trailFilterOnly = false,
  onSelectBranch,
  onSelectAction,
  onOpenMechanisms
}: Props) {
  const { t } = useI18n();
  const listRef = useRef<VirtualListHandle | null>(null);
  const [all, setAll] = useState(false);
  const [expanded, setExpanded] = useState('');
  const filteredActions = useMemo(
    () =>
      trailFilterOnly && trailActionIds
        ? actions.filter(a => trailActionIds.has(a.actionId))
        : actions,
    [actions, trailFilterOnly, trailActionIds]
  );
  const groups = useMemo(() => moments(filteredActions), [filteredActions]);
  const visible = useMemo(
    () =>
      all || trailFilterOnly
        ? filteredActions
        : groups.flatMap(g =>
            g.main.actionId === expanded ||
            g.items.some(a => a.actionId === selectedActionId && a !== g.main)
              ? g.items
              : [g.main]
          ),
    [groups, all, trailFilterOnly, filteredActions, expanded, selectedActionId]
  );
  const groupMap = useMemo(
    () => new Map(groups.map(g => [g.main.actionId, g.items.length])),
    [groups]
  );
  const indexMap = useMemo(() => new Map(actions.map((a, i) => [a.actionId, i + 1])), [actions]);
  const useVirtual = visible.length > 50;

  const scroller = useRef<HTMLDivElement>(null);
  // 跨轮定位时只滚动目录，避免主阅读区随之跳动。
  useEffect(() => {
    const idx = visible.findIndex(x => x.actionId === selectedActionId);
    if (idx < 0) return;
    if (useVirtual) {
      listRef.current?.scrollToIndex(idx, { align: 'auto' });
      return;
    }
    const host = scroller.current;
    const item = host?.children[idx] as HTMLElement | undefined;
    if (host && item) {
      const box = host.getBoundingClientRect(),
        rect = item.getBoundingClientRect();
      if (rect.top < box.top) host.scrollTop += rect.top - box.top;
      else if (rect.bottom > box.bottom) host.scrollTop += rect.bottom - box.bottom;
    }
  }, [selectedActionId, visible, useVirtual]);
  const renderItem = (action: ReaderActionSummary, index: number) => {
    const selected = action.actionId === selectedActionId;
    const seq = String(indexMap.get(action.actionId) ?? index + 1).padStart(2, '0');
    const title =
      action.kind === 'TOOL_EXECUTION' && action.args.effect === 'WRITE'
        ? changeLabel(action, t)
        : humanActionTitle(action, t);
    const n = groupMap.get(action.actionId) ?? 0;
    const subtitle =
      !all && n > 1
        ? t('learn.group', { n })
        : String(
            action.args.resource ||
              (['NODE', 'OUTCOME'].includes(action.kind)
                ? phase(action.state, t)
                : humanActionSubtitle(action, t))
          );
    const Icon =
      action.kind === 'MODEL_CALL'
        ? Bot
        : action.kind === 'OUTCOME'
          ? Flag
          : action.kind === 'HANDOFF'
            ? ArrowRightLeft
            : action.kind === 'NODE'
              ? GitBranch
              : action.kind === 'TOOL_REQUEST'
                ? Send
                : action.args.effect === 'WRITE'
                  ? FilePenLine
                  : action.args.effect === 'READ'
                    ? FileSearch
                    : Wrench;
    const hasGaps = (action.gapCodes?.length ?? 0) > 0;
    const inTrail = Boolean(trailActionIds?.has(action.actionId));

    return (
      <ButtonBase
        key={action.actionId}
        data-testid={`reader-action-item-${action.actionId}`}
        aria-current={selected ? 'step' : undefined}
        onClick={() => {
          if (n > 1) setExpanded(expanded === action.actionId ? '' : action.actionId);
          onSelectAction(action);
        }}
        sx={{
          width: '100%',
          textAlign: 'left',
          px: 1,
          py: 0.8,
          borderRadius: '12px',
          display: 'flex',
          alignItems: 'flex-start',
          gap: 1.25,
          bgcolor: selected ? 'var(--wb-primary-soft)' : 'transparent',
          border: '1px solid',
          borderColor: selected ? 'var(--wb-primary-border-soft)' : 'transparent',
          borderLeft: inTrail ? '3px solid var(--ia-accent-main)' : undefined,
          boxShadow: 'none',
          '&:hover': { bgcolor: selected ? 'var(--wb-primary-soft)' : 'var(--wb-hover)' }
        }}
      >
        <Box
          sx={{
            alignSelf: 'center',
            display: 'grid',
            placeItems: 'center',
            borderRadius: '10px',
            width: 30,
            height: 30,
            flexShrink: 0,
            bgcolor: selected ? 'var(--wb-primary-solid)' : 'var(--wb-surface)',
            color: selected
              ? 'var(--wb-text-on-accent)'
              : action.kind === 'MODEL_CALL'
                ? 'var(--wb-purple-fg)'
                : 'var(--wb-text-secondary)',
            border: '1px solid var(--wb-outline-soft)'
          }}
        >
          <Icon size={16} strokeWidth={1.8} />
        </Box>
        <Typography
          variant="caption"
          sx={{
            fontFamily: googleTokens.mono,
            fontVariantNumeric: 'tabular-nums',
            color: selected ? 'var(--ia-accent-main)' : 'var(--ia-text-secondary)',
            fontWeight: 600,
            pt: 0.25,
            order: 2,
            fontSize: 11,
            flexShrink: 0
          }}
        >
          {seq}
        </Typography>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography
            noWrap
            sx={{
              fontSize: 13.5,
              fontWeight: selected ? 600 : 500,
              color: selected ? 'var(--wb-primary-text)' : 'var(--wb-text)'
            }}
          >
            {title}
          </Typography>
          <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', mt: 0.15 }}>
            <Typography variant="caption" color="text.secondary" noWrap sx={{ fontSize: 11.5 }}>
              {subtitle}
            </Typography>
            {inTrail && (
              <Chip
                size="small"
                color="primary"
                variant="outlined"
                data-testid="action-rail-trail-badge"
                label={t('reader.trail.stepBadge')}
                sx={{ height: 16, fontSize: 10, flexShrink: 0 }}
              />
            )}
            {hasGaps && (
              <Chip size="small" label={t('reader.gapBadge')} sx={{ height: 16, fontSize: 10 }} />
            )}
          </Stack>
        </Box>
      </ButtonBase>
    );
  };

  return (
    <Box
      className="ia-glass"
      data-testid="reader-action-rail"
      sx={{
        display: 'flex',
        flexDirection: 'column',
        gap: 1.25,
        p: 1.25,
        borderRadius: '20px',
        border: '1px solid var(--wb-outline-soft)',
        boxShadow: 'var(--wb-shadow-sm)',
        minHeight: 0,
        maxHeight: { xs: 220, md: '76vh' },
        overflow: 'auto',
        minWidth: 0
      }}
    >
      {/* 标题与分支/尝试 */}
      <Stack
        direction="row"
        sx={{ alignItems: 'center', justifyContent: 'space-between', px: 0.5 }}
      >
        <Typography sx={{ fontSize: 14, fontWeight: 600 }}>
          {t('reader.actionRailTitle')} ({actions.length})
        </Typography>
        <Typography variant="caption" color="text.secondary">
          {attemptLabel || t('reader.attemptDefault')}
        </Typography>
      </Stack>

      {groups.length < actions.length && (
        <Stack
          direction="row"
          sx={{
            p: 0.4,
            bgcolor: 'var(--wb-hover)',
            borderRadius: '12px',
            '& button': {
              flex: 1,
              fontSize: 12,
              color: 'var(--wb-text-secondary)',
              borderRadius: '9px'
            },
            '& button[aria-pressed=true]': {
              bgcolor: 'var(--wb-surface)',
              color: 'var(--wb-primary-text)',
              fontWeight: 600,
              boxShadow: 'var(--wb-shadow-sm)'
            }
          }}
        >
          <Button
            size="small"
            aria-pressed={!all}
            variant={!all ? 'contained' : 'text'}
            onClick={() => setAll(false)}
          >
            {t('learn.focus')}
          </Button>
          <Button
            size="small"
            aria-pressed={all}
            variant={all ? 'contained' : 'text'}
            onClick={() => setAll(true)}
          >
            {t('learn.all')}
          </Button>
        </Stack>
      )}
      {branches.length > 1 && (
        <TextField
          select
          size="small"
          label={t('reader.branchLabel')}
          value={activeBranch}
          onChange={e => onSelectBranch(e.target.value)}
          fullWidth
          slotProps={{ htmlInput: { 'data-testid': 'reader-branch-select' } }}
        >
          {branches.map(b => (
            <MenuItem key={b} value={b}>
              {b}
            </MenuItem>
          ))}
        </TextField>
      )}

      {/* 动作列表（大列表自动走 VirtualList） */}
      {actions.length === 0 ? (
        <Typography variant="body2" color="text.secondary" sx={{ px: 0.5, py: 2 }}>
          {t('reader.noActionsYet')}
        </Typography>
      ) : filteredActions.length === 0 ? (
        <Typography variant="body2" color="text.secondary" sx={{ px: 0.5, py: 2 }}>
          {t('reader.trail.filterEmpty')}
        </Typography>
      ) : useVirtual ? (
        <Box sx={{ flex: 1, minHeight: 160 }}>
          <VirtualList
            ref={listRef}
            items={visible}
            rowHeight={58}
            height={520}
            getKey={item => item.actionId}
            renderRow={(item, idx) => renderItem(item, idx)}
            ariaLabel={t('reader.actionRailTitle')}
            testId="action-rail-virtual-list"
          />
        </Box>
      ) : (
        <Stack ref={scroller} spacing={0.5} sx={{ flex: 1, overflowY: 'auto', pr: 0.25 }}>
          {visible.map((item, idx) => renderItem(item, idx))}
        </Stack>
      )}

      {/* 底部快捷入口（对齐 Figma F03） */}
      <Box sx={{ pt: 1, borderTop: `1px solid ${googleTokens.outline}` }}>
        <Button
          size="small"
          variant="text"
          endIcon={<ArrowRight size={13} />}
          onClick={onOpenMechanisms}
          data-testid="rail-open-mechanisms"
          sx={{ fontSize: 12.5, justifyContent: 'flex-start', borderRadius: '10px' }}
        >
          {t('reader.viewMechanismIndex')}
        </Button>
      </Box>
    </Box>
  );
}
