import { useEffect, useRef, useState } from 'react';
import { Box, Button, Chip, Stack, Typography } from '@mui/material';
import ArrowBackRounded from '@mui/icons-material/ArrowBackRounded';
import { useI18n } from '../../i18n/I18nProvider';
import { isTop, pop, push } from '../../components/overlayStack';
import GatePipeline from './glassbox/GatePipeline';
import type { RawGatewayCheck } from './glassbox/gatewayCheckProjection';

export type MicroscopeTab = 'P1' | 'P2' | 'P3' | 'P4' | 'P5' | 'P6';

export type MicroscopeOriginSnapshot = {
  originRoute: string;
  selectedNodeId: string | null;
  canvasViewport: unknown;
  sourceKind: string | null;
  sourceId: string | null;
  triggerElement: HTMLElement | null;
};

type Props = {
  open: boolean;
  onClose: () => void;
  originRoute?: string;
  selectedNodeId?: string | null;
  canvasViewport?: unknown;
  triggerElementRef?: React.RefObject<HTMLElement | null> | null;
  /** 真实点开的触发元素；优先于 ref，确保每次打开都归还到本次触发者。 */
  triggerElement?: HTMLElement | null;
  sourceKind?: string | null;
  sourceId?: string | null;
  onClosed?: (snapshot: MicroscopeOriginSnapshot | null) => void;
  initialTab?: MicroscopeTab;
  gatewayChecks?: RawGatewayCheck[];
  toolContext?: Record<string, unknown>;
  panelP1?: React.ReactNode;
  panelP2?: React.ReactNode;
  panelP3?: React.ReactNode;
  panelP4?: React.ReactNode;
  panelP5?: React.ReactNode;
  panelP6?: React.ReactNode;
};

const TAB_IDS: MicroscopeTab[] = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6'];

export default function MicroscopeOverlay({
  open,
  onClose,
  originRoute = '',
  selectedNodeId = null,
  canvasViewport = null,
  triggerElementRef = null,
  triggerElement = null,
  sourceKind = null,
  sourceId = null,
  onClosed,
  initialTab = 'P1',
  gatewayChecks = [],
  toolContext = {},
  panelP1,
  panelP2,
  panelP3,
  panelP4,
  panelP5,
  panelP6
}: Props) {
  const { t } = useI18n();
  const copy = {
    back: t('microPrimitive.back'),
    title: t('microPrimitive.title'),
    cache: t('microPrimitive.cache'),
    mem: t('microPrimitive.mem'),
    handoff: t('microPrimitive.handoff')
  };
  const tabs = TAB_IDS.map(id => ({
    id,
    label: t(`microPrimitive.${id.toLowerCase()}`)
  }));
  const [tab, setTab] = useState<MicroscopeTab>(initialTab);
  const frozen = useRef<MicroscopeOriginSnapshot | null>(null);
  const wasOpen = useRef(false);
  const overlayRef = useRef<HTMLDivElement | null>(null);

  // 只在 open 由 false → true 时冻结一次来源快照；打开期间的 SSE/重渲染绝不覆写。
  useEffect(() => {
    if (open && !wasOpen.current) {
      frozen.current = {
        originRoute:
          window.location.pathname + window.location.search + window.location.hash || originRoute,
        selectedNodeId,
        canvasViewport,
        sourceKind,
        sourceId,
        triggerElement: triggerElement ?? triggerElementRef?.current ?? null
      };
    }
    if (!open && wasOpen.current) {
      onClosed?.(frozen.current);
      frozen.current = null;
    }
    wasOpen.current = open;
    // 仅响应开关；来源 props 只在打开瞬间读取一次。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const snapshot = frozen.current;

  useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return undefined;
    const trigger = triggerElement ?? triggerElementRef?.current ?? null;
    push('microscope', trigger, overlayRef);
    return () => pop('microscope');
  }, [open, triggerElement, triggerElementRef]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && isTop('microscope')) {
        event.stopPropagation();
        close();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const close = () => {
    onClose();
    // 归还焦点必须发生在卸载之后；优先使用打开瞬间冻结的触发元素。
    const trigger = snapshot?.triggerElement ?? triggerElementRef?.current;
    if (trigger && typeof trigger.focus === 'function') {
      window.setTimeout(() => trigger.focus(), 0);
    }
  };

  if (!open) return null;

  const panels: Record<MicroscopeTab, React.ReactNode> = {
    P1: panelP1 ?? (
      <Box data-testid="microscope-p1-gates">
        {/* GatePipeline 为存量 JSX 组件，默认参数推断为 never[]，此处按真实契约传入投影上下文。 */}
        {/* @ts-expect-error JS 组件的宽泛 props 契约 */}
        <GatePipeline checks={gatewayChecks} context={toolContext} />
      </Box>
    ),
    P2: panelP2,
    P3: panelP3 ?? (
      <Typography variant="body2" color="text.secondary" data-testid="microscope-p3-honest">
        {copy.cache}
      </Typography>
    ),
    P4: panelP4 ?? (
      <Typography variant="body2" color="text.secondary" data-testid="microscope-p4-honest">
        {copy.mem}
      </Typography>
    ),
    P5: panelP5 ?? (
      <Typography variant="body2" color="text.secondary" data-testid="microscope-p5-honest">
        {copy.handoff}
      </Typography>
    ),
    P6: panelP6
  };

  return (
    <Box
      ref={overlayRef}
      data-testid="microscope-overlay"
      data-origin-route={snapshot?.originRoute ?? originRoute}
      data-selected-node={snapshot?.selectedNodeId ?? selectedNodeId ?? ''}
      data-source-kind={snapshot?.sourceKind ?? sourceKind ?? ''}
      data-source-id={snapshot?.sourceId ?? sourceId ?? ''}
      data-initial-tab={initialTab}
      sx={{
        position: 'fixed',
        inset: 0,
        zIndex: 1400,
        display: 'flex',
        bgcolor: 'var(--wb-surface)'
      }}
    >
      <Box
        component="button"
        type="button"
        aria-label={copy.back}
        onClick={close}
        data-testid="microscope-back-rail"
        sx={{
          width: 44,
          flexShrink: 0,
          border: 'none',
          borderRight: '1px solid var(--wb-outline)',
          background: 'var(--wb-surface-subtle)',
          cursor: 'pointer',
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'center',
          pt: 2,
          color: 'var(--wb-text-secondary)'
        }}
      >
        <ArrowBackRounded fontSize="small" />
      </Box>
      <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        <Stack
          direction="row"
          spacing={0.75}
          sx={{
            px: 2,
            py: 1,
            alignItems: 'center',
            borderBottom: '1px solid var(--wb-outline)',
            flexWrap: 'wrap',
            rowGap: 0.5
          }}
        >
          <Typography sx={{ fontSize: 14, fontWeight: 700, mr: 1 }}>{copy.title}</Typography>
          {tabs.map(item => (
            <Button
              key={item.id}
              size="small"
              variant={tab === item.id ? 'contained' : 'text'}
              data-testid={`microscope-tab-${item.id}`}
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </Button>
          ))}
          <Box sx={{ flex: 1 }} />
          <Chip size="small" label={copy.back} onClick={close} />
        </Stack>
        <Box sx={{ flex: 1, overflow: 'auto', p: 2 }} data-testid={`microscope-panel-${tab}`}>
          {panels[tab] ?? (
            <Typography variant="body2" color="text.secondary">
              {copy.cache}
            </Typography>
          )}
        </Box>
      </Box>
    </Box>
  );
}
