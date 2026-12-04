import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Divider,
  IconButton,
  InputAdornment,
  ListItemButton,
  ListItemText,
  Paper,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
  useMediaQuery
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import ArrowBackRounded from '@mui/icons-material/ArrowBackRounded';
import ArrowForwardRounded from '@mui/icons-material/ArrowForwardRounded';
import PlayArrowRounded from '@mui/icons-material/PlayArrowRounded';
import PauseRounded from '@mui/icons-material/PauseRounded';
import GpsFixedRounded from '@mui/icons-material/GpsFixedRounded';
import { ChevronDown, ChevronRight, Search, X } from 'lucide-react';
import { runsApi } from '../../api/runs';
import VirtualList from '../../components/VirtualList';
import { TraceSection, Readout } from '../../components/WorkbenchDialog';
import { clock } from '../../utils/format';
import { googleTokens } from '../../theme/googleTheme';
import { useI18n } from '../../i18n/I18nProvider';

const filters = ['all', 'control', 'call'];

/** 行内展开/收起的默认估计行高；真实高度由 VirtualList 的动态测量接管。 */
const ROW_ESTIMATE = 56;
/** 稳定引用：避免每次重渲染使虚拟器重建全表尺寸缓存。 */
const estimateRowSize = () => ROW_ESTIMATE;
const getEventKey = item => item.ID;

const group = event => (/^(MODEL|TOOL)_/.test(event.EVENT_TYPE) ? 'call' : 'control');

/**
 * 关键词匹配：只做大小写不敏感的纯子串比较。
 *
 * <p>刻意不用 `new RegExp(keyword)`：用户输入 `[foo](bar)*` 这类正则元字符会直接抛错，
 * 开放输入还可能被构造成 ReDoS。子串匹配对「找某条事件」已经足够。
 */
export function matchesKeyword(event, keyword, eventNames = {}) {
  const query = String(keyword ?? '')
    .trim()
    .toLowerCase();
  if (!query) return true;
  const type = event?.EVENT_TYPE ?? '';
  const fields = [
    type,
    eventNames[type] ?? '',
    event?.MESSAGE ?? '',
    event?.REASON_CODE ?? '',
    `#${event?.RUN_SEQ ?? event?.ID ?? ''}`
  ];
  return fields.some(field => String(field).toLowerCase().includes(query));
}

const roleKey = event => {
  if (event.EVENT_TYPE?.startsWith('MODEL_')) return 'replay.role.model';
  if (event.EVENT_TYPE?.startsWith('TOOL_')) return 'replay.role.tool';
  if (event.EVENT_TYPE?.startsWith('CHECK_')) return 'replay.role.check';
  if (event.EVENT_TYPE?.startsWith('HANDOFF')) return 'replay.role.handoff';
  if (event.EVENT_TYPE?.startsWith('AGENT_')) return 'replay.role.agent';
  return 'replay.role.control';
};

const findById = (items, id) => (id ? items?.find(item => item.ID === id) : undefined);

function Evidence({ event, run, nodeDetail }) {
  const { t } = useI18n();
  const tool = findById(run?.tools, event.TOOL_CALL_ID);
  const model = findById(run?.models, event.MODEL_CALL_ID);
  const agent = findById(run?.agents, event.AGENT_ID);
  const check = event.CHECK_ID
    ? nodeDetail?.checks?.find(item => item.id === event.CHECK_ID)
    : undefined;
  const handoffs =
    event.EVENT_TYPE?.startsWith('HANDOFF') && event.ATTEMPT_ID
      ? (nodeDetail?.inboundHandoffs?.filter(row => row.receiverAttemptId === event.ATTEMPT_ID) ??
        [])
      : [];
  const starting = event.EVENT_TYPE?.endsWith('_STARTED');

  return (
    <Stack spacing={1.5}>
      {tool && (
        <Box>
          <Typography variant="subtitle2">
            {tool.TOOL_NAME} · {starting ? t('replay.started') : tool.STATUS}
          </Typography>
          {!starting && tool.RESULT && <Readout>{tool.RESULT}</Readout>}
          {!starting && tool.ERROR_MESSAGE && <Readout>{tool.ERROR_MESSAGE}</Readout>}
          {!starting && tool.RESOURCE_VERSION && (
            <TraceSection title={t('replay.resourceVersion')} dense>
              <Readout mono>{tool.RESOURCE_VERSION}</Readout>
            </TraceSection>
          )}
        </Box>
      )}
      {model && (
        <Box>
          <Typography variant="subtitle2">
            {model.MODEL_NAME} · {starting ? t('replay.started') : model.STATUS}
          </Typography>
          {!starting && (
            <Typography variant="body2">
              {t('replay.tokens', {
                input: model.INPUT_TOKENS ?? t('common.unknown'),
                output: model.OUTPUT_TOKENS ?? t('common.unknown')
              })}
            </Typography>
          )}
          {!starting && model.ERROR_MESSAGE && <Readout>{model.ERROR_MESSAGE}</Readout>}
        </Box>
      )}
      {check && (
        <Box>
          <Typography variant="subtitle2">
            {check.checkId} · {starting ? t('replay.checkStarted') : check.status}
          </Typography>
          {!starting && check.summary && <Readout>{check.summary}</Readout>}
          {!starting && check.evidence && <Readout>{check.evidence}</Readout>}
        </Box>
      )}
      {handoffs.map(row => (
        <Box key={`${row.receiverAttemptId}:${row.dependencyNodeId}`}>
          <Typography variant="subtitle2">
            {row.senderNodeLabel || row.dependencyNodeLabel || t('glassbox.sender')} →{' '}
            {row.receiverNodeLabel || t('glassbox.receiver')}
          </Typography>
          <Readout>{row.sourceResult || t('glassbox.noBody')}</Readout>
          {row.toolEvidence?.map(evidence => (
            <Typography
              key={evidence.toolCallId}
              variant="caption"
              color="text.secondary"
              sx={{ display: 'block' }}
            >
              {evidence.tool} v{evidence.version} · {evidence.toolCallId}
            </Typography>
          ))}
        </Box>
      ))}
      {!starting && agent?.RESULT && !tool && !model && (
        <Box>
          <Typography variant="subtitle2">{t('replay.agentResult')}</Typography>
          <Readout>{agent.RESULT}</Readout>
        </Box>
      )}
      {!tool && !model && !check && handoffs.length === 0 && !agent?.RESULT && (
        <Typography variant="body2" color="text.secondary">
          {t('replay.noEvidence')}
        </Typography>
      )}
      <TraceSection title={t('replay.rawRecord')} subtitle={t('replay.rawRecordHint')}>
        <Readout mono maxHeight={220}>
          {JSON.stringify(
            [
              [t('replay.raw.event'), event],
              [t('replay.raw.tool'), tool],
              [t('replay.raw.model'), model],
              [t('replay.raw.check'), check],
              [t('replay.raw.agent'), agent]
            ].filter(([, record]) => record),
            null,
            2
          )}
        </Readout>
      </TraceSection>
    </Stack>
  );
}

/** 只保留当前运行的事件；历史事件缺少运行标识时按兼容处理保留。 */
export function scopeEvents(events, runId) {
  if (!runId) return [];
  return (events ?? []).filter(event => !event.RUN_ID || event.RUN_ID === runId);
}

/** 按服务端事件序号逐步回放；事件与运行快照来自真实持久化记录。 */
export default function RunReplayPanel({
  view,
  detail,
  events,
  eventsLoading = false,
  eventNames = {},
  onLocate
}) {
  const { t, locale } = useI18n();
  const theme = useTheme();
  const wide = useMediaQuery(theme.breakpoints.up('lg'));
  const [filter, setFilter] = useState('all');
  const [keyword, setKeyword] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [playing, setPlaying] = useState(false);
  // 关联节点详情与错误严格绑定到请求目标（runId + nodeId + RUN_ID + CHECK_ID + EVENT_TYPE），
  // 渲染期同步校验身份：跨节点或同节点切换检查/事件类型后的首次提交即隔离旧正文与旧错误，并按基线语义重新取证。
  const [nodeDetailState, setNodeDetailState] = useState({ key: null, data: null, error: null });
  // 行内正文展开态严格按事件 ID 存储：筛选重排后仍然跟随同一条事件，而不是数组下标。
  const [expandedOverrides, setExpandedOverrides] = useState({});
  const listRef = useRef(null);

  const ready = Boolean(detail?.run && view?.runId);
  // 引用稳定：千级事件下避免每次渲染都重建过滤结果与虚拟器选项。
  const scopedEvents = useMemo(() => scopeEvents(events, view?.runId), [events, view?.runId]);

  // 窗口虚拟滚动：千级事件只渲染可视区域；动态行高由 VirtualList 真实测量。
  const listHeight = wide ? 540 : 220;

  const visible = useMemo(
    () =>
      scopedEvents.filter(
        event =>
          (filter === 'all' || group(event) === filter) &&
          matchesKeyword(event, keyword, eventNames)
      ),
    [eventNames, filter, keyword, scopedEvents]
  );
  const index = Math.max(
    0,
    visible.findIndex(event => event.ID === selectedId)
  );
  const event = visible[index];
  const nextId = visible[index + 1]?.ID;
  const nodeId = event?.NODE_ID;
  const detailTargetKey =
    view?.runId &&
    nodeId &&
    !(event?.RUN_ID && event.RUN_ID !== view.runId) &&
    (event?.CHECK_ID || event?.EVENT_TYPE?.startsWith('HANDOFF'))
      ? JSON.stringify([
          view.runId,
          nodeId,
          event?.RUN_ID ?? null,
          event?.CHECK_ID ?? null,
          event?.EVENT_TYPE ?? null
        ])
      : null;
  const nodeDetail =
    detailTargetKey && nodeDetailState.key === detailTargetKey ? nodeDetailState.data : null;
  const error =
    detailTargetKey && nodeDetailState.key === detailTargetKey ? nodeDetailState.error : null;

  useEffect(() => {
    if (!playing) return undefined;
    const timer = setTimeout(() => {
      if (nextId == null) setPlaying(false);
      else setSelectedId(nextId);
    }, 1200);
    return () => clearTimeout(timer);
  }, [playing, nextId]);

  // 切换运行：关键词、筛选、展开态、选中、播放与关联详情全部复位，绝不跨运行串状态。
  useEffect(() => {
    setFilter('all');
    setKeyword('');
    setExpandedOverrides({});
    setSelectedId(null);
    setPlaying(false);
    setNodeDetailState({ key: null, data: null, error: null });
  }, [view?.runId]);

  // 筛选条件变化后：仍命中的选中项保持选中，否则回退到首条；输入关键词同时停止自动播放。
  useEffect(() => {
    setSelectedId(previous => {
      if (visible.length === 0) return null;
      if (previous != null && visible.some(item => item.ID === previous)) return previous;
      return visible[0]?.ID ?? null;
    });
    // 仅在筛选条件变化时校正；visible 由同一批状态派生，不需要单独依赖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, keyword, view?.runId]);

  // 把当前选中行滚动进视口：只在选中/筛选变化时触发，不打断用户手动滚动浏览。
  useEffect(() => {
    if (selectedId == null) return;
    const target = visible.findIndex(item => item.ID === selectedId);
    if (target < 0) return;
    listRef.current?.scrollToIndex(target, { align: 'auto' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, filter, keyword]);

  useEffect(() => {
    if (!detailTargetKey || !view?.runId || !nodeId) {
      setNodeDetailState({ key: null, data: null, error: null });
      return undefined;
    }
    const requestKey = detailTargetKey;
    // 每次发起新目标请求先归零状态（防止同目标 ABA 切回时复用过期错误或详情）。
    setNodeDetailState({ key: requestKey, data: null, error: null });
    let active = true;
    runsApi
      .nodeDetail(view.runId, nodeId)
      .then(row => {
        if (active) setNodeDetailState({ key: requestKey, data: row, error: null });
      })
      .catch(failure => {
        if (active) setNodeDetailState({ key: requestKey, data: null, error: failure.message });
      });
    return () => {
      active = false;
    };
  }, [detailTargetKey, view?.runId, nodeId]);

  const toggleRow = (id, expanded) => {
    setExpandedOverrides(previous => ({ ...previous, [String(id)]: !expanded }));
  };

  if (!ready) {
    return (
      <Box sx={{ height: '100%', display: 'grid', placeItems: 'center', px: 3 }}>
        <Stack spacing={1.2} sx={{ alignItems: 'center' }}>
          <CircularProgress size={22} />
          <Typography variant="body2" color="text.secondary">
            {t('replay.loadingRun')}
          </Typography>
        </Stack>
      </Box>
    );
  }

  return (
    <Box sx={{ overflowY: 'auto', height: '100%' }}>
      <Stack spacing={2} sx={{ maxWidth: 1180, mx: 'auto', px: { xs: 2, sm: 3 }, py: 2.5 }}>
        <Paper
          variant="outlined"
          sx={{
            p: 1.5,
            borderRadius: 3,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 1.5,
            flexWrap: 'wrap'
          }}
        >
          <Stack
            direction="row"
            spacing={1}
            sx={{ alignItems: 'center', flexWrap: 'wrap', minWidth: 0 }}
          >
            <ToggleButtonGroup
              exclusive
              size="small"
              value={filter}
              onChange={(_, value) => {
                if (!value) return;
                setFilter(value);
                setPlaying(false);
              }}
            >
              {filters.map(value => (
                <ToggleButton key={value} value={value}>
                  {t(`replay.filter.${value}`)}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
            <TextField
              size="small"
              value={keyword}
              onChange={event => {
                setKeyword(event.target.value);
                // 输入关键词即视为人工接管：先停下自动播放，避免边筛边跳。
                setPlaying(false);
              }}
              placeholder={t('replay.searchPlaceholder')}
              data-testid="replay-keyword"
              sx={{ width: { xs: '100%', sm: 240 } }}
              slotProps={{
                input: {
                  startAdornment: (
                    <InputAdornment position="start">
                      <Search size={16} />
                    </InputAdornment>
                  ),
                  endAdornment: keyword ? (
                    <InputAdornment position="end">
                      <IconButton
                        size="small"
                        aria-label={t('replay.clearKeyword')}
                        data-testid="replay-keyword-clear"
                        onClick={() => setKeyword('')}
                      >
                        <X size={16} />
                      </IconButton>
                    </InputAdornment>
                  ) : null
                }
              }}
            />
          </Stack>
          <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Typography variant="caption" color="text.secondary" sx={{ mr: 0.5 }}>
              {visible.length ? index + 1 : 0} / {visible.length}
            </Typography>
            <Button
              size="small"
              startIcon={<ArrowBackRounded />}
              disabled={index === 0}
              onClick={() => {
                setPlaying(false);
                setSelectedId(visible[index - 1]?.ID);
              }}
            >
              {t('replay.previous')}
            </Button>
            <Button
              size="small"
              variant="outlined"
              startIcon={playing ? <PauseRounded /> : <PlayArrowRounded />}
              disabled={!playing && nextId == null}
              onClick={() => setPlaying(value => !value)}
            >
              {playing ? t('replay.pause') : t('replay.play')}
            </Button>
            <Button
              size="small"
              endIcon={<ArrowForwardRounded />}
              disabled={nextId == null}
              onClick={() => {
                setPlaying(false);
                setSelectedId(nextId);
              }}
            >
              {t('replay.next')}
            </Button>
          </Stack>
        </Paper>

        {!event ? (
          <Alert severity="info">
            {eventsLoading
              ? t('replay.loadingEvents')
              : scopedEvents.length
                ? keyword.trim()
                  ? t('replay.emptyKeyword')
                  : t('replay.emptyCategory')
                : t('replay.emptyRun')}
          </Alert>
        ) : (
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', lg: '260px minmax(0, 1fr)' },
              gap: 2,
              alignItems: 'start'
            }}
          >
            <Paper variant="outlined" sx={{ borderRadius: 3, overflow: 'hidden' }}>
              <Typography sx={{ px: 1.5, py: 1.2, fontSize: 13, fontWeight: 600 }}>
                {t('replay.order')}
              </Typography>
              <Divider />
              <VirtualList
                ref={listRef}
                items={visible}
                dynamic
                estimateSize={estimateRowSize}
                rowHeight={ROW_ESTIMATE}
                height={listHeight}
                ariaLabel={t('replay.order')}
                testId="replay-event-list"
                getKey={getEventKey}
                scrollResetKey={JSON.stringify([view?.runId ?? '', filter, keyword])}
                renderRow={item => {
                  const selected = item.ID === event?.ID;
                  const hasBody = Boolean(item.MESSAGE || item.REASON_CODE);
                  // 选中行默认展示摘要；用户可手动收起，未选中行也可独立展开。
                  const expanded = expandedOverrides[String(item.ID)] ?? selected;
                  const label = eventNames[item.EVENT_TYPE] || item.EVENT_TYPE;
                  return (
                    <>
                      {/*
                        行内容用非按钮的 Flex 容器：选中的 ListItemButton 与展开按钮是兄弟节点，
                        因此不存在 <button> 嵌套 <button> 的非法 DOM。
                      */}
                      <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 0.25, mx: 0.6 }}>
                        <ListItemButton
                          selected={selected}
                          onClick={() => {
                            setPlaying(false);
                            setSelectedId(item.ID);
                          }}
                          data-testid={`replay-row-${item.ID}`}
                          sx={{
                            flex: 1,
                            minWidth: 0,
                            minHeight: 52,
                            py: 0.75,
                            borderRadius: 2,
                            alignItems: 'flex-start'
                          }}
                        >
                          <ListItemText
                            primary={label}
                            secondary={`#${item.RUN_SEQ ?? item.ID} · ${clock(item.CREATED_AT, locale)}`}
                            slotProps={{
                              // 长事件名自然折行，不做单行截断；样式放进 sx 避免透传未知 DOM 属性。
                              primary: {
                                sx: {
                                  fontSize: 13,
                                  whiteSpace: 'normal',
                                  overflowWrap: 'anywhere'
                                }
                              },
                              secondary: { sx: { fontSize: 11.5 } }
                            }}
                          />
                        </ListItemButton>
                        {hasBody && (
                          <IconButton
                            size="small"
                            aria-expanded={expanded}
                            aria-label={
                              expanded
                                ? t('replay.collapseRow', { name: label })
                                : t('replay.expandRow', { name: label })
                            }
                            data-testid={`replay-row-toggle-${item.ID}`}
                            onClick={() => toggleRow(item.ID, expanded)}
                            sx={{ mt: 0.75 }}
                          >
                            {expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                          </IconButton>
                        )}
                      </Box>
                      {expanded && hasBody && (
                        <Box
                          data-testid={`replay-row-body-${item.ID}`}
                          sx={{
                            mx: 0.6,
                            mb: 0.5,
                            px: 1,
                            py: 0.5,
                            borderRadius: 2,
                            bgcolor: 'action.hover',
                            whiteSpace: 'pre-wrap',
                            overflowWrap: 'anywhere',
                            fontSize: 12,
                            lineHeight: 1.65,
                            color: 'text.secondary'
                          }}
                        >
                          {item.MESSAGE}
                          {item.REASON_CODE && (
                            <Typography
                              variant="caption"
                              sx={{ display: 'block', mt: 0.25, fontWeight: 600 }}
                            >
                              {t('replay.reasonCode', { code: item.REASON_CODE })}
                            </Typography>
                          )}
                        </Box>
                      )}
                    </>
                  );
                }}
              />
            </Paper>

            <Paper variant="outlined" sx={{ p: { xs: 1.75, sm: 2.25 }, borderRadius: 3 }}>
              <Stack spacing={1.4}>
                <Stack
                  direction="row"
                  spacing={0.75}
                  sx={{ alignItems: 'center', flexWrap: 'wrap' }}
                >
                  <Chip
                    size="small"
                    label={t(roleKey(event))}
                    sx={{ bgcolor: googleTokens.infoBg, color: googleTokens.infoFg }}
                  />

                  <Typography variant="caption" color="text.secondary">
                    {clock(event.CREATED_AT, locale)} ·{' '}
                    {t('replay.eventNumber', { id: event.RUN_SEQ ?? '—' })}
                  </Typography>
                </Stack>
                <Typography sx={{ fontSize: 16, fontWeight: 500 }}>
                  {eventNames[event.EVENT_TYPE] || event.EVENT_TYPE}
                </Typography>
                <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
                  {event.MESSAGE || t('replay.noMessage')}
                </Typography>
                {event.REASON_CODE && (
                  <Typography variant="caption" color="text.secondary">
                    {t('replay.reasonCode', { code: event.REASON_CODE })}
                  </Typography>
                )}
                {nodeId && (
                  <Button
                    size="small"
                    startIcon={<GpsFixedRounded />}
                    onClick={() => onLocate?.(nodeId, event.EVENT_TYPE)}
                    sx={{ alignSelf: 'flex-start' }}
                  >
                    {t('replay.locate')}
                  </Button>
                )}
                {error && (
                  <Alert severity="warning">{t('replay.relatedFailed', { message: error })}</Alert>
                )}
                <Divider />
                <Evidence event={event} run={detail} nodeDetail={nodeDetail} />
              </Stack>
            </Paper>
          </Box>
        )}
      </Stack>
    </Box>
  );
}
