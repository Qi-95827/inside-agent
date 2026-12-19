import { Box, ButtonBase, Stack, Typography } from '@mui/material';
import type { ReaderBlockMeta } from '../../../api/reader';
import { useI18n } from '../../../i18n/I18nProvider';
import { googleTokens } from '../../../theme/googleTheme';

interface PayloadBlockSidebarProps {
  blocks: ReaderBlockMeta[];
  selectedBlockId: string | null;
  onToggleBlock: (blockId: string) => void;
}

/** 左侧块级导航列表。 */
export function PayloadBlockSidebar({
  blocks,
  selectedBlockId,
  onToggleBlock
}: PayloadBlockSidebarProps) {
  const { t } = useI18n();
  if (blocks.length === 0) return null;
  return (
    <Box
      sx={{
        border: `1px solid ${googleTokens.outline}`,
        borderRadius: '12px',
        p: 1.25,
        maxHeight: 480,
        overflowY: 'auto'
      }}
    >
      <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, px: 0.5 }}>
        {t('reader.blocksListTitle', { count: blocks.length })}
      </Typography>
      <Stack spacing={0.5} sx={{ mt: 1 }}>
        {blocks.map(blk => {
          const selected = selectedBlockId === blk.blockId;
          return (
            <ButtonBase
              key={blk.blockId}
              onClick={() => onToggleBlock(blk.blockId)}
              data-testid={`payload-block-item-${blk.blockId}`}
              sx={{
                width: '100%',
                textAlign: 'left',
                p: 1,
                borderRadius: '8px',
                bgcolor: selected ? 'var(--ia-accent-soft)' : 'transparent',
                display: 'block'
              }}
            >
              <Typography sx={{ fontSize: 12.5, fontWeight: 600 }} noWrap>
                #{blk.messageIndex}.{blk.blockIndex} · {blk.role}
              </Typography>
              <Typography variant="caption" color="text.secondary" noWrap>
                {blk.blockKind} · {blk.coverage}
              </Typography>
            </ButtonBase>
          );
        })}
      </Stack>
    </Box>
  );
}
