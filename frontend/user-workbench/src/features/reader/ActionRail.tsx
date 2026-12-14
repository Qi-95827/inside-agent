import { useRef } from 'react';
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
import { ArrowRight } from 'lucide-react';
import type { ReaderActionSummary } from '../../api/reader';
import VirtualList, { type VirtualListHandle } from '../../components/VirtualList';
import { useI18n } from '../../i18n/I18nProvider';
import { googleTokens } from '../../theme/googleTheme';
import { humanActionSubtitle, humanActionTitle } from './readerCopy';

interface Props {
  actions: ReaderActionSummary[];
  selectedActionId?: string | null;
  branches: string[];
  activeBranch: string;
  attemptLabel?: string;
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
  onSelectBranch,
  onSelectAction,
  onOpenMechanisms
}: Props) {
  const { t } = useI18n();
  const listRef = useRef<VirtualListHandle | null>(null);
  const useVirtual = actions.length > 50;

  const renderItem = (action: ReaderActionSummary, index: number) => {
    const selected = action.actionId === selectedActionId;
    const seq = String(index + 1).padStart(2, '0');
    const title = humanActionTitle(action, t);
    const subtitle = humanActionSubtitle(action, t);
    const hasGaps = (action.gapCodes?.length ?? 0) > 0;

    return (
      <ButtonBase
        key={action.actionId}
        data-testid={`reader-action-item-${action.actionId}`}
        aria-current={selected ? 'step' : undefined}
        onClick={() => onSelectAction(action)}
        sx={{
          width: '100%',
          textAlign: 'left',
          px: 1.5,
          py: 1,
          borderRadius: '12px',
          display: 'flex',
          alignItems: 'flex-start',
          gap: 1.25,
          bgcolor: selected ? 'var(--wb-surface)' : 'transparent',
          border: `1px solid ${selected ? googleTokens.outline : 'transparent'}`,
          boxShadow: selected ? 'var(--wb-shadow-sm)' : 'none',
          '&:hover': { bgcolor: selected ? 'var(--wb-surface)' : 'var(--wb-hover)' }
        }}
      >
        <Typography
          variant="caption"
          sx={{
            fontFamily: googleTokens.mono,
            fontVariantNumeric: 'tabular-nums',
            color: selected ? 'var(--ia-accent-main)' : 'var(--ia-text-secondary)',
            fontWeight: 600,
            pt: 0.25,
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
              color: selected ? 'var(--ia-text-primary)' : 'var(--ia-text-secondary)'
            }}
          >
            {title}
          </Typography>
          <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', mt: 0.15 }}>
            <Typography variant="caption" color="text.secondary" noWrap sx={{ fontSize: 11.5 }}>
              {subtitle}
            </Typography>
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
      data-testid="reader-action-rail"
      sx={{
        display: 'flex',
        flexDirection: 'column',
        gap: 1.25,
        minHeight: 0,
        height: '100%'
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
      ) : useVirtual ? (
        <Box sx={{ flex: 1, minHeight: 320 }}>
          <VirtualList
            ref={listRef}
            items={actions}
            rowHeight={58}
            height={520}
            getKey={item => item.actionId}
            renderRow={(item, idx) => renderItem(item, idx)}
            ariaLabel={t('reader.actionRailTitle')}
            testId="action-rail-virtual-list"
          />
        </Box>
      ) : (
        <Stack spacing={0.5} sx={{ flex: 1, overflowY: 'auto', pr: 0.25 }}>
          {actions.map((item, idx) => renderItem(item, idx))}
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
