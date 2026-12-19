import { useState } from 'react';
import { Box, Button, ButtonBase, Chip, Collapse, Divider, Stack, Typography } from '@mui/material';
import { ArrowRight, ArrowUpRight, Code2, Eye } from 'lucide-react';
import type {
  MechanismDefinition,
  ReaderActionDetail,
  ReaderActionSummary,
  ReaderModuleOccurrence,
  ReaderRecordSummary,
  TeachingCard
} from '../../api/reader';
import { useI18n } from '../../i18n/I18nProvider';
import { googleTokens } from '../../theme/googleTheme';
import { MODULE_DOC_META } from './readerCopy';
import { KeyedText } from './teaching/KeyedText';

interface Props {
  action: ReaderActionSummary | null;
  detail: ReaderActionDetail | null;
  selectedOccurrence: ReaderModuleOccurrence | null;
  mechanismDef: MechanismDefinition | null;
  teachingCard?: TeachingCard | null;
  onOpenMechanisms: (topicKey?: string) => void;
  onInspectRecord: (record: ReaderRecordSummary) => void;
}

/**
 * 右侧「本步检视」浮空玻璃片（对齐 Figma F03）：
 *
 * <p>严格遵守流式 Flex 布局，避免长中文换行与源码参考重叠；
 * 仅通过 `.ia-glass` 类消费主题变量。
 */
export default function ReaderInspectorPane({
  action,
  detail,
  selectedOccurrence,
  mechanismDef,
  teachingCard = null,
  onOpenMechanisms,
  onInspectRecord
}: Props) {
  const { t } = useI18n();
  const [sourceOpen, setSourceOpen] = useState(false);

  const primaryRecord = detail?.records?.[0] ?? null;
  const docMeta = selectedOccurrence ? MODULE_DOC_META[selectedOccurrence.moduleKey] : null;
  const observerOnly = docMeta?.isObserverOnly ?? false;

  const stepInspectorBody = !action ? (
    <Typography variant="body2" color="text.secondary">
      {t('reader.selectStepHint')}
    </Typography>
  ) : (
    <>
      {/* 模块或动作标题 */}
      <Box>
        <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <Typography sx={{ fontSize: 16, fontWeight: 600 }}>
            {selectedOccurrence
              ? t(`reader.module.${selectedOccurrence.moduleKey.replace(/^module\./, '')}`)
              : action.kind}
          </Typography>
          {observerOnly && (
            <Chip
              size="small"
              icon={<Eye size={12} />}
              label={t('reader.observerBadge')}
              sx={{ height: 20, fontSize: 11 }}
            />
          )}
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, lineHeight: 1.55 }}>
          {selectedOccurrence
            ? t(`reader.reaction.${selectedOccurrence.reactionKey}`)
            : action.state}
        </Typography>
      </Box>

      {/* 记录节选与完整度 */}
      {primaryRecord && (
        <Box
          sx={{
            p: 1.5,
            borderRadius: '12px',
            bgcolor: 'var(--wb-surface-subtle)',
            border: `1px solid ${googleTokens.outline}`
          }}
        >
          <Stack
            direction="row"
            sx={{ alignItems: 'center', justifyContent: 'space-between', mb: 0.75 }}
          >
            <Typography variant="caption" color="text.secondary">
              {t('reader.recordExcerptLabel')}
            </Typography>
            <Chip
              size="small"
              label={`${primaryRecord.captureState} · ${primaryRecord.storedBytes} B`}
              sx={{ height: 20, fontSize: 11, fontVariantNumeric: 'tabular-nums' }}
            />
          </Stack>
          <details>
            <summary>{t('learn.technical')}</summary>
            <Typography
              variant="caption"
              sx={{
                display: 'block',
                fontFamily: googleTokens.mono,
                wordBreak: 'break-all',
                lineHeight: 1.5
              }}
            >
              {primaryRecord.recordId}@{primaryRecord.revision} ({primaryRecord.direction} ·{' '}
              {primaryRecord.format})
            </Typography>
            {primaryRecord.blocks?.[0] && (
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{
                  display: 'block',
                  mt: 0.5,
                  fontFamily: googleTokens.mono,
                  wordBreak: 'break-all'
                }}
              >
                #{primaryRecord.blocks[0].blockId} · {primaryRecord.blocks[0].blockKind}
              </Typography>
            )}
          </details>
        </Box>
      )}

      {/* 为什么这样设计 & 输入/规则/输出/局限 */}
      {mechanismDef && (
        <Stack spacing={1.25} sx={{ minWidth: 0 }}>
          <Box>
            <Typography variant="subtitle2" sx={{ fontSize: 13.5, fontWeight: 600 }}>
              {t('reader.whyDesignTitle')}
            </Typography>
            <Typography
              variant="body2"
              color="text.secondary"
              sx={{ mt: 0.4, lineHeight: 1.6, wordBreak: 'break-word' }}
            >
              {mechanismDef.why}
            </Typography>
          </Box>

          {selectedOccurrence && (
            <Box
              sx={{
                p: 1.25,
                borderRadius: '10px',
                border: `1px solid ${googleTokens.outline}`,
                display: 'flex',
                flexDirection: 'column',
                gap: 0.5
              }}
            >
              <Typography variant="caption" color="text.secondary">
                {t('reader.moduleIoSummary', {
                  inputs: selectedOccurrence.inputRefs.length,
                  decisions: selectedOccurrence.decisionRefs.length,
                  outputs: selectedOccurrence.outputRefs.length,
                  rule: selectedOccurrence.ruleVersion
                })}
              </Typography>
            </Box>
          )}

          <Box>
            <Typography variant="subtitle2" sx={{ fontSize: 13, fontWeight: 600 }}>
              {t('reader.limitsAndUncertainty')}
            </Typography>
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ display: 'block', mt: 0.35, lineHeight: 1.55, wordBreak: 'break-word' }}
            >
              {mechanismDef.limits}
            </Typography>
          </Box>

          {/* 源码参考实现（可点击展开说明，避免重叠） */}
          <Box>
            <ButtonBase
              onClick={() => setSourceOpen(v => !v)}
              data-testid="inspector-source-toggle"
              sx={{
                width: '100%',
                textAlign: 'left',
                p: 1,
                borderRadius: '10px',
                bgcolor: 'var(--wb-surface-subtle)',
                display: 'flex',
                alignItems: 'center',
                gap: 1
              }}
            >
              <Code2 size={14} />
              <Typography
                variant="caption"
                sx={{
                  fontFamily: googleTokens.mono,
                  color: 'var(--ia-accent-main)',
                  wordBreak: 'break-all',
                  flex: 1
                }}
              >
                {mechanismDef.sourceSymbol}
              </Typography>
            </ButtonBase>
            <Collapse in={sourceOpen}>
              <Box
                sx={{
                  mt: 0.75,
                  p: 1.25,
                  borderRadius: '10px',
                  border: `1px solid ${googleTokens.outline}`
                }}
              >
                {docMeta && (
                  <>
                    <Typography
                      variant="caption"
                      sx={{
                        display: 'block',
                        fontFamily: googleTokens.mono,
                        wordBreak: 'break-all',
                        mb: 0.5
                      }}
                    >
                      {docMeta.sourceFile}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {t(docMeta.sourceNoteKey)}
                    </Typography>
                  </>
                )}
              </Box>
            </Collapse>
          </Box>
        </Stack>
      )}

      <Divider />

      {/* 拆开完整记录分片入口 */}
      {primaryRecord && (
        <Button
          variant="outlined"
          size="small"
          endIcon={<ArrowRight size={14} />}
          onClick={() => onInspectRecord(primaryRecord)}
          data-testid="reader-open-record-btn"
          sx={{ borderRadius: '9999px', alignSelf: 'flex-start', px: 2 }}
        >
          {t('reader.unpackRecordBtn')}
        </Button>
      )}
    </>
  );

  return (
    <Box
      className="ia-glass"
      data-testid="reader-inspector-pane"
      sx={{
        borderRadius: '16px',
        p: 2.25,
        display: 'flex',
        flexDirection: 'column',
        gap: 1.75
      }}
    >
      {/* 顶栏 */}
      <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
        <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>
          {t('reader.inspectorTitle')}
        </Typography>
        <Button
          size="small"
          variant="text"
          endIcon={<ArrowUpRight size={13} />}
          onClick={() => onOpenMechanisms(mechanismDef?.topicKey)}
          data-testid="inspector-open-mechanisms"
          sx={{ fontSize: 12, borderRadius: '10px', px: 1 }}
        >
          {t('reader.tabMechanisms')}
        </Button>
      </Stack>

      {/* 教学对照同步检视卡片（打开对照时实时跟随当前卡片） */}
      {teachingCard && (
        <Box
          data-testid="inspector-teaching-sync"
          sx={{
            p: 1.5,
            borderRadius: '12px',
            bgcolor: 'var(--wb-surface-subtle)',
            border: `1px solid ${googleTokens.outline}`,
            display: 'flex',
            flexDirection: 'column',
            gap: 1
          }}
        >
          <Stack
            direction="row"
            spacing={0.75}
            sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}
          >
            <Typography variant="caption" color="primary" sx={{ fontWeight: 650 }}>
              {t('reader.inspector.syncTitle')}
            </Typography>
            <Chip
              size="small"
              label={teachingCard.ruleKey}
              sx={{ height: 20, fontSize: 11, fontFamily: googleTokens.mono }}
            />
          </Stack>
          <Typography sx={{ fontSize: 14, fontWeight: 600, overflowWrap: 'anywhere' }}>
            <KeyedText keyed={teachingCard.title} />
          </Typography>
          <Stack direction="row" spacing={0.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
            <Chip
              size="small"
              variant="outlined"
              label={t(`teaching.relation.${teachingCard.relation}`)}
              sx={{ height: 20, fontSize: 11 }}
            />
            {teachingCard.dispatch && (
              <Chip
                size="small"
                variant="outlined"
                label={t(`teaching.dispatch.${teachingCard.dispatch}`)}
                sx={{ height: 20, fontSize: 11 }}
              />
            )}
            <Chip
              size="small"
              label={t('reader.inspector.syncBasisCount', { count: teachingCard.bases.length })}
              sx={{ height: 20, fontSize: 11, fontVariantNumeric: 'tabular-nums' }}
            />
          </Stack>
          {teachingCard.principleKey && (
            <Box>
              <Typography variant="caption" sx={{ fontWeight: 600, display: 'block' }}>
                {t('reader.inspector.syncPrinciple')}
              </Typography>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ display: 'block', mt: 0.25, lineHeight: 1.5, overflowWrap: 'anywhere' }}
              >
                {t(teachingCard.principleKey)}
              </Typography>
            </Box>
          )}
          {teachingCard.limits.length > 0 && (
            <Box>
              <Typography variant="caption" sx={{ fontWeight: 600, display: 'block' }}>
                {t('reader.inspector.syncLimits')}
              </Typography>
              <Stack spacing={0.35} component="ul" sx={{ m: 0, mt: 0.25, pl: 2 }}>
                {teachingCard.limits.map((limit, idx) => (
                  <Typography
                    component="li"
                    variant="caption"
                    color="text.secondary"
                    key={`${limit.key}:${idx}`}
                    sx={{ lineHeight: 1.45, overflowWrap: 'anywhere' }}
                  >
                    <KeyedText keyed={limit} />
                  </Typography>
                ))}
              </Stack>
            </Box>
          )}
          <Button
            size="small"
            variant="text"
            endIcon={<ArrowUpRight size={13} />}
            onClick={() =>
              onOpenMechanisms(teachingCard.mechanismKeys[0] ?? mechanismDef?.topicKey)
            }
            data-testid="inspector-sync-open-mechanisms"
            sx={{ alignSelf: 'flex-start', fontSize: 12, px: 0.5, borderRadius: '8px' }}
          >
            {t('reader.viewMechanismIndex')}
          </Button>
        </Box>
      )}

      {/* 原有步骤模块检视区块：同步检视存在时折叠保留，绝不删除任何既有 data-testid */}
      {teachingCard ? (
        <Box
          component="details"
          sx={{ '& summary': { cursor: 'pointer', fontSize: 12.5, color: 'text.secondary' } }}
        >
          <summary>{t('reader.inspector.stepModuleDetails')}</summary>
          <Stack spacing={1.5} sx={{ pt: 1 }}>
            {stepInspectorBody}
          </Stack>
        </Box>
      ) : (
        stepInspectorBody
      )}
    </Box>
  );
}
