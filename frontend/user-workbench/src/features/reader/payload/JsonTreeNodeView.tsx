import { useState } from 'react';
import { Box, Button, ButtonBase, Chip, Stack, Typography } from '@mui/material';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useI18n } from '../../../i18n/I18nProvider';
import { googleTokens } from '../../../theme/googleTheme';
import type { RawJsonNode } from '../rawJsonTree';

const LONG_STRING_THRESHOLD = 160;

interface JsonTreeNodeViewProps {
  node: RawJsonNode;
  depth?: number;
  expandedIds: Set<string>;
  onToggle: (id: string) => void;
}

/** 原始保真 JSON 树节点：保留重复键标记、长字符串折叠与嵌套 JSON 按需解码。 */
export function JsonTreeNodeView({
  node,
  depth = 0,
  expandedIds,
  onToggle
}: JsonTreeNodeViewProps) {
  const { t } = useI18n();
  const [showNested, setShowNested] = useState(false);
  const [showFullStr, setShowFullStr] = useState(false);

  const hasChildren = (node.children?.length ?? 0) > 0;
  const isExpanded = expandedIds.has(node.id);
  const isLongString =
    node.kind === 'string' && (node.decodedString?.length ?? 0) > LONG_STRING_THRESHOLD;

  return (
    <Box sx={{ pl: depth > 0 ? 2 : 0 }}>
      <Stack
        direction="row"
        spacing={0.75}
        sx={{
          alignItems: 'flex-start',
          py: 0.35,
          fontFamily: googleTokens.mono,
          fontSize: 12.5
        }}
      >
        {hasChildren ? (
          <ButtonBase
            onClick={() => onToggle(node.id)}
            aria-label={isExpanded ? t('reader.collapseNode') : t('reader.expandNode')}
            sx={{ p: 0.25, borderRadius: '4px', mt: 0.1 }}
          >
            {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </ButtonBase>
        ) : (
          <Box sx={{ width: 18, flexShrink: 0 }} />
        )}

        <Box sx={{ flex: 1, minWidth: 0, wordBreak: 'break-all' }}>
          {node.key !== null && (
            <Typography
              component="span"
              sx={{
                fontFamily: googleTokens.mono,
                fontSize: 12.5,
                color: 'var(--ia-accent-main)',
                fontWeight: 600,
                mr: 0.75
              }}
            >
              {node.key}:
            </Typography>
          )}

          {node.duplicateIndex && (
            <Chip
              size="small"
              color="warning"
              label={`dup#${node.duplicateIndex}`}
              sx={{ height: 16, fontSize: 10, mr: 0.75 }}
            />
          )}

          {hasChildren ? (
            <Typography component="span" variant="caption" color="text.secondary">
              {node.kind === 'array'
                ? `[${node.children?.length ?? 0}]`
                : `{${node.children?.length ?? 0}}`}
            </Typography>
          ) : node.kind === 'string' ? (
            <>
              <Typography component="span" sx={{ fontFamily: googleTokens.mono, fontSize: 12.5 }}>
                {isLongString && !showFullStr
                  ? `"${node.decodedString?.slice(0, LONG_STRING_THRESHOLD)}…"`
                  : node.rawValue}
              </Typography>
              {isLongString && (
                <Button
                  size="small"
                  variant="text"
                  onClick={() => setShowFullStr(v => !v)}
                  sx={{ fontSize: 11, py: 0, px: 0.5, minWidth: 0, ml: 0.5 }}
                >
                  {showFullStr ? t('reader.collapseString') : t('reader.expandString')}
                </Button>
              )}
              {node.nestedJson && (
                <Button
                  size="small"
                  variant="outlined"
                  onClick={() => setShowNested(v => !v)}
                  sx={{
                    fontSize: 10.5,
                    py: 0,
                    px: 0.75,
                    minWidth: 0,
                    ml: 0.75,
                    borderRadius: '6px'
                  }}
                >
                  {showNested ? t('reader.hideNestedJson') : t('reader.decodeNestedJson')}
                </Button>
              )}
            </>
          ) : (
            <Typography component="span" sx={{ fontFamily: googleTokens.mono, fontSize: 12.5 }}>
              {node.rawValue}
            </Typography>
          )}
        </Box>
      </Stack>

      {node.nestedJson && showNested && (
        <Box
          sx={{
            ml: 3,
            my: 0.5,
            p: 1,
            borderRadius: '8px',
            bgcolor: 'var(--wb-surface-subtle)',
            border: `1px solid ${googleTokens.outline}`
          }}
        >
          <JsonTreeNodeView
            node={node.nestedJson}
            depth={0}
            expandedIds={expandedIds}
            onToggle={onToggle}
          />
        </Box>
      )}

      {hasChildren &&
        isExpanded &&
        node.children?.map(child => (
          <JsonTreeNodeView
            key={child.id}
            node={child}
            depth={depth + 1}
            expandedIds={expandedIds}
            onToggle={onToggle}
          />
        ))}
    </Box>
  );
}
