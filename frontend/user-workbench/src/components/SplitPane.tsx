import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Box } from '@mui/material';
import { alpha } from '@mui/material/styles';
import { Group, Panel, Separator, useGroupRef } from 'react-resizable-panels';
import { useI18n } from '../i18n/I18nProvider';
import {
  clearStoredSizes,
  LEFT_PANEL_ID,
  layoutToSizes,
  readStoredSizes,
  RIGHT_PANEL_ID,
  sizesToLayout,
  writeStoredSizes,
  type PaneSizes
} from './split/sizes';

export interface SplitPaneProps {
  /** 持久化键：同一 key 在刷新后恢复用户上次拖拽的比例。 */
  storageKey: string;
  /** 默认比例 `[左, 右]`，也是双击分割柄的复位目标。 */
  defaultSizes: PaneSizes;
  /** 两侧最小比例，低于该值的恢复值会被静默丢弃。 */
  minSizes: PaneSizes;
  left: ReactNode;
  right: ReactNode;
  /** 右侧不可见时退回单栏全宽，且绝不把 `[100, 0]` 写回存储。 */
  rightVisible: boolean;
  /**
   * 窄屏上下堆叠模式：保留与水平分屏完全一致的 React 子树位置，
   * 跨断点切换时不销毁重挂载两侧的有状态子树（如 CodeMirror 撤销栈与选区）。
   */
  stacked?: boolean;
  /** 分割柄的无障碍名称，由业务侧按语义传入。 */
  ariaLabel: string;
  testId?: string;
}

type SplitMode = 'single' | 'stacked' | 'split';

const panelSx = { height: '100%', minWidth: 0, minHeight: 0, overflow: 'hidden' } as const;
const stackedPanelSx = { width: '100%', minWidth: 0 } as const;

/**
 * 可拖拽分屏（Step 2C 薄封装）。
 *
 * <p>四条不变量：
 * ① 比例持久化全部交给 `split/sizes.ts` 的纯函数，损坏 / 越界 / 总和异常一律静默回退默认值；
 * ② 始终在稳定 React 树路径下渲染 `<Group>` 与带稳定 key 的 `<Panel>`：`rightVisible` 切换
 *    （如运行页开关检查器）或 `stacked` 跨断点切换（如工作区编辑器跨 900px）均**绝不重挂载
 *    有状态子树**，完整保留画布缩放平移与编辑器撤销历史/选区；
 * ③ 仅在水平双栏激活且由用户交互（拖拽/方向键）触发时写回存储，单栏或堆叠模式**绝不覆盖**
 *    用户此前保存的双栏比例；
 * ④ 双击分割柄通过库的 imperative `setLayout` 把两侧同时复位到默认比例，并同步重置存储。
 *
 * <p>业务页只传语义 props，不接触 `react-resizable-panels` 的布局状态。
 */
export default function SplitPane({
  storageKey,
  defaultSizes,
  minSizes,
  left,
  right,
  rightVisible,
  stacked = false,
  ariaLabel,
  testId
}: SplitPaneProps) {
  return (
    <SplitStage
      key={storageKey}
      storageKey={storageKey}
      defaultSizes={defaultSizes}
      minSizes={minSizes}
      left={left}
      right={right}
      rightVisible={rightVisible}
      stacked={stacked}
      ariaLabel={ariaLabel}
      testId={testId}
    />
  );
}

/** 稳定单树分屏舞台：单栏 / 堆叠 / 水平双栏共享同一 `<Group>` 与 `<Panel>` 实例。 */
function SplitStage({
  storageKey,
  defaultSizes,
  minSizes,
  left,
  right,
  rightVisible,
  stacked = false,
  ariaLabel,
  testId
}: SplitPaneProps) {
  const { t } = useI18n();
  const groupRef = useGroupRef();
  const [defaultLeft, defaultRight] = defaultSizes;
  const [minLeft, minRight] = minSizes;
  const mode: SplitMode = !rightVisible ? 'single' : stacked ? 'stacked' : 'split';
  const isSplit = mode === 'split';
  const isSplitRef = useRef(isSplit);
  isSplitRef.current = isSplit;

  const [initialSizes] = useState<PaneSizes>(() =>
    readStoredSizes(storageKey, [defaultLeft, defaultRight], [minLeft, minRight])
  );
  const lastValid = useRef<PaneSizes>(initialSizes);

  // 每次进入/切回水平双栏时，按最新持久化比例恢复两侧布局，避免从单栏或堆叠切回时落到 50/50。
  useLayoutEffect(() => {
    if (!isSplit) return;
    const restored = readStoredSizes(storageKey, [defaultLeft, defaultRight], [minLeft, minRight]);
    lastValid.current = restored;
    groupRef.current?.setLayout(sizesToLayout(restored));
  }, [defaultLeft, defaultRight, groupRef, isSplit, minLeft, minRight, storageKey]);

  const handleLayoutChanged = useCallback(
    (next: Record<string, number>, meta?: { isUserInteraction?: boolean }) => {
      // 单栏/堆叠态，以及切模式引起的非用户重算，均不得覆写用户保存的双栏比例。
      if (!isSplitRef.current) return;
      if (meta && meta.isUserInteraction === false) return;
      const resolved = layoutToSizes(next, [minLeft, minRight]);
      // 约束冲突时的中间值不持久化，只保留最近一次合法比例。
      if (!resolved) return;
      lastValid.current = resolved;
      writeStoredSizes(storageKey, resolved);
    },
    [minLeft, minRight, storageKey]
  );

  const handleReset = useCallback(() => {
    const defaults: PaneSizes = [defaultLeft, defaultRight];
    const target = sizesToLayout(defaults);
    lastValid.current = defaults;
    // 先清掉旧值再写默认值：任何一步失败都只会退化为「下次按默认比例渲染」。
    clearStoredSizes(storageKey);
    writeStoredSizes(storageKey, defaults);
    groupRef.current?.setLayout(target);
  }, [defaultLeft, defaultRight, groupRef, storageKey]);

  const initialLayout = rightVisible ? sizesToLayout(initialSizes) : { [LEFT_PANEL_ID]: 100 };

  return (
    <Box
      data-testid={testId}
      data-split-mode={mode}
      sx={{
        height: stacked ? 'auto' : '100%',
        width: '100%',
        minWidth: 0,
        minHeight: 0,
        display: 'flex',
        '& [data-group]': stacked
          ? {
              display: 'flex !important',
              flexDirection: 'column !important',
              height: 'auto !important',
              width: '100%',
              gap: 1.5
            }
          : { height: '100%', width: '100%' },
        ...(stacked
          ? {
              '& [data-panel]': {
                flex: '0 0 auto !important',
                width: '100% !important',
                height: 'auto !important',
                overflow: 'visible !important'
              }
            }
          : {}),
        '& .wb-split-separator': {
          width: 7,
          position: 'relative',
          bgcolor: 'transparent',
          outline: 'none',
          transition: 'background-color 120ms ease',
          '&::after': {
            content: '""',
            position: 'absolute',
            top: 0,
            bottom: 0,
            left: '50%',
            width: 1,
            transform: 'translateX(-50%)',
            bgcolor: 'divider',
            transition: 'width 120ms ease, background-color 120ms ease'
          },
          '&:hover::after': { width: 2, bgcolor: 'primary.main' },
          '&:focus-visible::after': { width: 2, bgcolor: 'primary.main' },
          '&:focus-visible': {
            bgcolor: theme => alpha(theme.palette.primary.main, 0.12)
          }
        }
      }}
    >
      <Group
        orientation="horizontal"
        disabled={!isSplit}
        groupRef={groupRef}
        defaultLayout={initialLayout}
        onLayoutChanged={handleLayoutChanged}
      >
        <Panel
          key={LEFT_PANEL_ID}
          id={LEFT_PANEL_ID}
          minSize={isSplit ? `${minLeft}%` : '0%'}
          style={{ overflow: stacked ? 'visible' : 'hidden' }}
        >
          <Box sx={stacked ? stackedPanelSx : panelSx}>{left}</Box>
        </Panel>
        {isSplit && (
          <Separator
            className="wb-split-separator"
            aria-label={ariaLabel}
            title={t('split.doubleClickReset')}
            data-testid={testId ? `${testId}-separator` : undefined}
            // 双击复位由本组件统一处理（两侧同时复位并重置存储），关掉库的单项复位避免双触发。
            disableDoubleClick
            onDoubleClick={handleReset}
          />
        )}
        {rightVisible && (
          <Panel
            key={RIGHT_PANEL_ID}
            id={RIGHT_PANEL_ID}
            minSize={isSplit ? `${minRight}%` : '0%'}
            defaultSize={`${lastValid.current[1]}%`}
            style={{ overflow: stacked ? 'visible' : 'hidden' }}
          >
            <Box sx={stacked ? stackedPanelSx : panelSx}>{right}</Box>
          </Panel>
        )}
      </Group>
    </Box>
  );
}
