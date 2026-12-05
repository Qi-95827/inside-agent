import { useEffect, useState } from 'react';
import {
  Box,
  Button,
  Chip,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Typography
} from '@mui/material';
import ArrowBackRounded from '@mui/icons-material/ArrowBackRounded';
import ArrowForwardRounded from '@mui/icons-material/ArrowForwardRounded';
import CodeRounded from '@mui/icons-material/CodeRounded';
import SubdirectoryArrowRightRounded from '@mui/icons-material/SubdirectoryArrowRightRounded';
import TouchAppOutlined from '@mui/icons-material/TouchAppOutlined';
import ArchitectureDiagram from './ArchitectureDiagrams';
import {
  getArchitectureTopic,
  getChildTopics,
  getParentTopic,
  pickText
} from './architectureCatalog';
import { googleTokens } from '../../theme/googleTheme';
import { useI18n } from '../../i18n/I18nProvider';

const SPOTLIGHT_TONES = {
  blue: {
    bg: 'var(--wb-primary-tint)',
    border: 'var(--wb-primary-border-soft)',
    chipBg: 'var(--wb-primary-softer)',
    chipFg: 'var(--wb-primary-deep)'
  },
  green: {
    bg: 'var(--wb-success-tint)',
    border: 'var(--wb-success-border)',
    chipBg: 'var(--wb-success-bg)',
    chipFg: 'var(--wb-success-fg)'
  },
  amber: {
    bg: 'var(--wb-warning-surface)',
    border: 'var(--wb-warning-border)',
    chipBg: 'var(--wb-warning-bg)',
    chipFg: 'var(--wb-warning-fg)'
  },
  purple: {
    bg: 'var(--wb-purple-surface)',
    border: 'var(--wb-purple-border-soft)',
    chipBg: 'var(--wb-purple-bg)',
    chipFg: 'var(--wb-purple-fg)'
  },
  red: {
    bg: 'var(--wb-error-surface)',
    border: 'var(--wb-error-border)',
    chipBg: 'var(--wb-error-bg)',
    chipFg: 'var(--wb-error-deep)'
  }
};

/**
 * 单张架构图聚焦画布：支持 C4 渐进式下钻（主图 → 专题子图 → 返回主图）。
 */
export default function ArchitectureCanvas({
  topicId,
  initialNodeId = null,
  compact = false,
  onNavigateTopic
}) {
  const { locale, t } = useI18n();
  const topic = getArchitectureTopic(topicId);
  const parentTopic = getParentTopic(topic);
  const childTopics = getChildTopics(topic.id);
  const [subView, setSubView] = useState(topic.subViews?.[0]?.id ?? null);
  const resolvedInitialNode =
    initialNodeId && topic.nodes?.[initialNodeId] ? initialNodeId : topic.defaultNode;
  const [selectedNodeId, setSelectedNodeId] = useState(resolvedInitialNode);

  useEffect(() => {
    const initialSub = topic.subViews?.[0]?.id ?? null;
    setSubView(initialSub);
    const nextNode =
      initialNodeId && topic.nodes?.[initialNodeId] ? initialNodeId : topic.defaultNode;
    setSelectedNodeId(nextNode);
  }, [topic.id, topic.defaultNode, topic.subViews, topic.nodes, initialNodeId]);

  const handleSubViewChange = (_, next) => {
    if (!next) return;
    setSubView(next);
    if (topic.id === 'layers-stack') {
      setSelectedNodeId(next === 'frontend' ? 'fe-features' : 'be-app');
    }
  };

  const activeNode = topic.nodes?.[selectedNodeId] ?? Object.values(topic.nodes ?? {})[0] ?? null;
  const drillTarget = activeNode?.drillTo ? getArchitectureTopic(activeNode.drillTo) : null;
  const spotlightTone = SPOTLIGHT_TONES[activeNode?.tone] ?? SPOTLIGHT_TONES.blue;

  return (
    <Stack spacing={compact ? 2 : 2.5}>
      {/* 子图顶部的返航面包屑 */}
      {parentTopic && onNavigateTopic && (
        <Box>
          <Button
            size="small"
            startIcon={<ArrowBackRounded sx={{ fontSize: 15 }} />}
            onClick={() => onNavigateTopic(parentTopic.id)}
            sx={{
              px: 1.25,
              py: 0.3,
              borderRadius: 8,
              textTransform: 'none',
              fontSize: 12.5,
              color: 'var(--wb-info-fg)',
              bgcolor: 'var(--wb-primary-soft)',
              '&:hover': { bgcolor: 'var(--wb-primary-soft)' }
            }}
          >
            {t('architecture.backToParent', {
              badge: parentTopic.badge,
              title: pickText(parentTopic.shortTitle, locale)
            })}
          </Button>
        </Box>
      )}

      {/* 顶部：编号 + 标题 + 一句话定位 + 可选子视图切换 */}
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        spacing={1.5}
        sx={{ justifyContent: 'space-between', alignItems: { sm: 'flex-start' } }}
      >
        <Box sx={{ minWidth: 0 }}>
          <Stack
            direction="row"
            spacing={1}
            sx={{ alignItems: 'center', mb: 0.5, flexWrap: 'wrap' }}
          >
            <Chip
              size="small"
              label={topic.badge}
              sx={{
                height: 22,
                fontSize: 11.5,
                fontWeight: 700,
                bgcolor: parentTopic ? 'var(--wb-purple-bg)' : 'var(--wb-primary-softer)',
                color: parentTopic ? 'var(--wb-purple-fg)' : 'var(--wb-info-fg)'
              }}
            />
            <Typography
              component={compact ? 'h2' : 'h1'}
              sx={{ fontSize: compact ? 18 : 21, fontWeight: 600, letterSpacing: '-0.015em' }}
            >
              {pickText(topic.title, locale)}
            </Typography>
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.6 }}>
            {pickText(topic.tagline, locale)}
          </Typography>

          {/* 主图拥有的深潜子图快捷入口 */}
          {childTopics.length > 0 && onNavigateTopic && (
            <Stack
              direction="row"
              spacing={0.75}
              useFlexGap
              sx={{ mt: 1.25, flexWrap: 'wrap', alignItems: 'center' }}
            >
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ fontWeight: 600, mr: 0.25 }}
              >
                {t('architecture.deepDivesLabel')}
              </Typography>
              {childTopics.map(sub => (
                <Chip
                  key={sub.id}
                  size="small"
                  clickable
                  icon={<SubdirectoryArrowRightRounded sx={{ fontSize: 14 }} />}
                  label={`${sub.badge} ${pickText(sub.shortTitle, locale)}`}
                  onClick={() => onNavigateTopic(sub.id)}
                  sx={{
                    height: 26,
                    fontSize: 12,
                    fontWeight: 500,
                    bgcolor: 'var(--wb-surface)',
                    color: 'var(--wb-info-fg)',
                    border: '1px solid var(--wb-primary-border-soft)',
                    '&:hover': {
                      bgcolor: 'var(--wb-primary-softer)',
                      borderColor: 'var(--wb-primary-border)'
                    }
                  }}
                />
              ))}
            </Stack>
          )}
        </Box>

        {topic.subViews && topic.subViews.length > 0 && (
          <ToggleButtonGroup
            size="small"
            exclusive
            value={subView}
            onChange={handleSubViewChange}
            sx={{
              flexShrink: 0,
              bgcolor: 'var(--wb-neutral-bg)',
              p: 0.4,
              borderRadius: 8,
              '& .MuiToggleButton-root': {
                border: 0,
                borderRadius: '6px !important',
                px: 1.5,
                py: 0.45,
                fontSize: 12.5,
                textTransform: 'none',
                color: 'var(--wb-text-secondary)',
                '&.Mui-selected': {
                  bgcolor: 'var(--wb-surface)',
                  color: 'var(--wb-info-fg)',
                  fontWeight: 600,
                  boxShadow: '0 1px 2px rgba(var(--wb-shadow-rgb), 0.18)'
                }
              }
            }}
          >
            {topic.subViews.map(item => (
              <ToggleButton key={item.id} value={item.id}>
                {pickText(item.label, locale)}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
        )}
      </Stack>

      {/* 主角：高清交互式 SVG 架构图 */}
      <Box>
        <ArchitectureDiagram
          topicId={topic.id}
          subView={subView}
          locale={locale}
          selectedNodeId={selectedNodeId}
          onSelectNode={setSelectedNodeId}
        />
        <Stack
          direction="row"
          spacing={0.6}
          sx={{ mt: 0.9, px: 0.5, alignItems: 'center', color: 'text.secondary' }}
        >
          <TouchAppOutlined sx={{ fontSize: 14 }} />
          <Typography variant="caption" color="text.secondary">
            {t('architecture.clickNodeHint')}
          </Typography>
        </Stack>
      </Box>

      {/* 节点代码透视条（点击图上任意模块实时联动，支持一键下钻到专题子图） */}
      {activeNode && (
        <Box
          data-testid="architecture-node-spotlight"
          sx={{
            p: { xs: 1.75, sm: 2 },
            borderRadius: 3,
            bgcolor: spotlightTone.bg,
            border: `1px solid ${spotlightTone.border}`,
            transition: 'background-color 180ms ease, border-color 180ms ease'
          }}
        >
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1}
            sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' }, mb: 0.75 }}
          >
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
              <Chip
                size="small"
                label={pickText(activeNode.role, locale)}
                sx={{
                  height: 22,
                  fontSize: 11,
                  fontWeight: 600,
                  bgcolor: spotlightTone.chipBg,
                  color: spotlightTone.chipFg
                }}
              />
              <Typography sx={{ fontSize: 14.5, fontWeight: 600, color: 'var(--wb-text-strong)' }}>
                {pickText(activeNode.label, locale)}
              </Typography>
            </Stack>

            {activeNode.codeRefs?.length > 0 && (
              <Stack direction="row" spacing={0.6} useFlexGap sx={{ flexWrap: 'wrap' }}>
                {activeNode.codeRefs.map(ref => (
                  <Chip
                    key={ref}
                    size="small"
                    icon={<CodeRounded sx={{ fontSize: 13 }} />}
                    label={ref}
                    sx={{
                      height: 23,
                      fontSize: 11.5,
                      fontFamily: "'JetBrains Mono', 'Cascadia Code', monospace",
                      bgcolor: 'var(--wb-surface)',
                      border: `1px solid ${googleTokens.outline}`,
                      color: 'var(--wb-text-secondary)'
                    }}
                  />
                ))}
              </Stack>
            )}
          </Stack>

          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1.25}
            sx={{ justifyContent: 'space-between', alignItems: { sm: 'flex-end' } }}
          >
            <Typography
              variant="body2"
              sx={{ color: 'var(--wb-text-secondary)', lineHeight: 1.65, flex: 1 }}
            >
              {pickText(activeNode.intent, locale)}
            </Typography>
            {drillTarget && onNavigateTopic && (
              <Button
                size="small"
                variant="contained"
                disableElevation
                endIcon={<ArrowForwardRounded sx={{ fontSize: 15 }} />}
                onClick={() => onNavigateTopic(drillTarget.id)}
                sx={{
                  flexShrink: 0,
                  borderRadius: 8,
                  px: 1.75,
                  py: 0.45,
                  fontSize: 12.5,
                  textTransform: 'none',
                  fontWeight: 500
                }}
              >
                {t('architecture.drillInto', {
                  badge: drillTarget.badge,
                  title: pickText(drillTarget.shortTitle, locale)
                })}
              </Button>
            )}
          </Stack>

          {/* 生产级安全边界扩展透视：防护清单 / 真实类职责表 / 向后与单机兼容策略 */}
          {(activeNode.controls?.length > 0 ||
            activeNode.classDetails?.length > 0 ||
            activeNode.compatibility?.length > 0) && (
            <Stack
              spacing={1.5}
              sx={{ mt: 1.75, pt: 1.5, borderTop: `1px dashed ${spotlightTone.border}` }}
            >
              {activeNode.controls?.length > 0 && (
                <Box>
                  <Typography
                    variant="caption"
                    sx={{
                      fontWeight: 700,
                      color: 'var(--wb-text-strong)',
                      display: 'block',
                      mb: 0.5
                    }}
                  >
                    {t('architecture.safety.controlsHeading')}
                  </Typography>
                  <Stack spacing={0.4}>
                    {activeNode.controls.map(item => (
                      <Typography
                        key={item['zh-CN']}
                        variant="caption"
                        sx={{ color: 'var(--wb-text-secondary)', lineHeight: 1.55 }}
                      >
                        • {pickText(item, locale)}
                      </Typography>
                    ))}
                  </Stack>
                </Box>
              )}

              {activeNode.classDetails?.length > 0 && (
                <Box>
                  <Typography
                    variant="caption"
                    sx={{
                      fontWeight: 700,
                      color: 'var(--wb-text-strong)',
                      display: 'block',
                      mb: 0.6
                    }}
                  >
                    {t('architecture.safety.classesHeading')}
                  </Typography>
                  <Box
                    sx={{
                      display: 'grid',
                      gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0, 1fr))' },
                      gap: 1
                    }}
                  >
                    {activeNode.classDetails.map(detail => (
                      <Box
                        key={detail.sourcePath}
                        sx={{
                          p: 1.1,
                          borderRadius: 2,
                          bgcolor: 'var(--wb-surface)',
                          border: `1px solid ${googleTokens.outline}`
                        }}
                      >
                        <Typography
                          sx={{
                            fontSize: 12,
                            fontWeight: 700,
                            fontFamily: "'JetBrains Mono', 'Cascadia Code', monospace",
                            color: 'var(--wb-primary-deep)'
                          }}
                        >
                          {detail.className}
                        </Typography>
                        <Typography
                          variant="caption"
                          sx={{
                            display: 'block',
                            fontFamily: "'JetBrains Mono', 'Cascadia Code', monospace",
                            fontSize: 10.5,
                            color: 'text.secondary',
                            wordBreak: 'break-all',
                            mb: 0.35
                          }}
                        >
                          {detail.sourcePath}
                        </Typography>
                        <Typography
                          variant="caption"
                          sx={{ color: 'var(--wb-text-secondary)', lineHeight: 1.45 }}
                        >
                          {pickText(detail.summary, locale)}
                        </Typography>
                      </Box>
                    ))}
                  </Box>
                </Box>
              )}

              {activeNode.compatibility?.length > 0 && (
                <Box>
                  <Typography
                    variant="caption"
                    sx={{
                      fontWeight: 700,
                      color: 'var(--wb-success-fg)',
                      display: 'block',
                      mb: 0.6
                    }}
                  >
                    {t('architecture.safety.compatibilityHeading')}
                  </Typography>
                  <Stack spacing={0.75}>
                    {activeNode.compatibility.map(item => (
                      <Box
                        key={item.scenario['zh-CN']}
                        sx={{
                          p: 1.1,
                          borderRadius: 2,
                          bgcolor: 'var(--wb-surface)',
                          border: '1px solid var(--wb-success-border)'
                        }}
                      >
                        <Typography
                          sx={{
                            fontSize: 12,
                            fontWeight: 700,
                            color: 'var(--wb-success-fg)',
                            mb: 0.25
                          }}
                        >
                          {pickText(item.scenario, locale)}
                        </Typography>
                        <Typography
                          variant="caption"
                          sx={{ color: 'var(--wb-text-secondary)', lineHeight: 1.5 }}
                        >
                          {pickText(item.strategy, locale)}
                        </Typography>
                      </Box>
                    ))}
                  </Stack>
                </Box>
              )}
            </Stack>
          )}
        </Box>
      )}

      {/* 底部：3 张精炼设计原则卡片 */}
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: '1fr', md: 'repeat(3, minmax(0, 1fr))' },
          gap: 1.5
        }}
      >
        {(topic.principles ?? []).map(item => (
          <Box
            key={item.title['zh-CN']}
            sx={{
              p: 1.75,
              borderRadius: 3,
              bgcolor: 'var(--wb-surface)',
              border: `1px solid ${googleTokens.outline}`
            }}
          >
            <Typography
              sx={{ fontSize: 13.5, fontWeight: 600, color: 'var(--wb-text-strong)', mb: 0.5 }}
            >
              {pickText(item.title, locale)}
            </Typography>
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ display: 'block', lineHeight: 1.6 }}
            >
              {pickText(item.body, locale)}
            </Typography>
          </Box>
        ))}
      </Box>
    </Stack>
  );
}
