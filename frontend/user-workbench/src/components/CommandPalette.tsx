import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Box, Modal, Typography } from '@mui/material';
import { Command } from 'cmdk';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../features/auth/AuthGate';
import { useI18n } from '../i18n/I18nProvider';
import { useThemeMode } from '../theme/ThemeModeProvider';
import { tasksApi } from '../api/tasks';
import { workspacesApi } from '../api/workspaces';
import { isTop, pop, push, resolveContainer, top } from './overlayStack';
import {
  NEW_TASK_PATH,
  taskCommandItems,
  visibleNavSpecs,
  workspaceCommandItems
} from './command/commands';

export interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 折叠/展开侧边栏；由 `WorkbenchShell` 的受控状态提供。 */
  onToggleCollapsed?: () => void;
}

type FocusIntent = 'restore' | 'none';

const FOCUSABLE_SELECTOR =
  'input:not([disabled]), button:not([disabled]), [href], select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** 真正可接入焦点的元素：已连接、未禁用、未显式 aria-disabled。 */
function isUsableFocusTarget(node: HTMLElement | null | undefined): node is HTMLElement {
  if (!node || !node.isConnected || typeof node.focus !== 'function') return false;
  if (node.hasAttribute('disabled') || node.getAttribute('aria-disabled') === 'true') return false;
  return node !== document.body && node !== document.documentElement;
}

/** 外观三态命令：标签走 i18n，键与 `ThemeModeOption` 完全一致。 */
const THEME_COMMAND_OPTIONS = [
  { key: 'light', labelKey: 'commandPalette.action.themeLight' },
  { key: 'dark', labelKey: 'commandPalette.action.themeDark' },
  { key: 'system', labelKey: 'commandPalette.action.themeSystem' }
] as const;

const itemSx = {
  display: 'flex',
  alignItems: 'center',
  gap: 1,
  px: 1.25,
  py: 0.9,
  borderRadius: 2,
  cursor: 'pointer',
  color: 'text.primary',
  '&[data-selected="true"]': { bgcolor: 'action.selected' },
  '&[data-disabled="true"]': { opacity: 0.5, cursor: 'default' }
} as const;

/**
 * 全局命令面板（Step 2C 薄封装，基于 `cmdk` + MUI `Modal` 焦点圈定）。
 *
 * <p>注册的命令全部可执行：
 * ① 页面导航按会话能力裁剪，管理员专属页面在非管理员会话里**根本不注册**；
 * ② 快捷动作复用既有路径（`/?new=1`、`toggleLocale`、`handleToggleCollapsed`）；
 * ③ Phase 3A 起正式注册**三条真实可执行的外观命令**（浅色 / 深色 / 跟随系统），
 *    执行后立即改写 `<html data-wb-theme>` 与持久化键，并把焦点精确归还打开前元素；
 * ④ 对象检索复用既有 `['tasks']` / `['workspaces']` 查询缓存，只展示标题、分支/状态与短 ID，
 *    **不向 `localStorage` / `sessionStorage` 写入任何搜索历史、任务正文或工作区路径**。
 *
 * <p>快捷键、模态圈定与焦点：全局只接管 `Ctrl/⌘ + K`；输入法合成中（`isComposing` / `keyCode 229`）
 * 直接放行，因此中文输入、CodeMirror 内的 `Ctrl+F` / `Ctrl+H` / `Esc` 都不受影响。打开期间由 MUI
 * `<Modal>` 与 Tab 循环守卫双向圈定焦点并隔离背景；取消与非导航动作关闭后把焦点还给打开前的元素，
 * 原元素已卸载则回退到可程序化聚焦的 `main#workspace`。
 */
export default function CommandPalette({
  open,
  onOpenChange,
  onToggleCollapsed
}: CommandPaletteProps) {
  const { t, locale, toggleLocale } = useI18n();
  const { mode, setMode } = useThemeMode();
  const navigate = useNavigate();
  const auth = useAuth() as {
    user?: { id?: string; username?: string; role?: string } | null;
  } | null;
  const user = auth?.user ?? null;
  const role = user?.role ?? null;

  const [search, setSearch] = useState('');
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const pendingFocusRef = useRef<FocusIntent>('none');
  const openRef = useRef(open);
  openRef.current = open;
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  /** 记录打开瞬间真正被用户操作的控件；body/documentElement/面板内部元素都不是合法还焦源。 */
  const captureFocusOrigin = useCallback((): HTMLElement | null => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement)) return null;
    if (active === document.body || active === document.documentElement) return null;
    if (dialogRef.current?.contains(active)) return null;
    return active;
  }, []);

  // Portal 异步挂载后立即把焦点移入搜索框，避免父级 useLayoutEffect 时尚未拿到 input DOM。
  const handleInputRef = useCallback((node: HTMLInputElement | null) => {
    inputRef.current = node;
    if (node && openRef.current) {
      node.focus();
    }
  }, []);

  // 仅在面板打开时启用检索；查询键与页面完全一致，直接命中已有缓存。
  const tasksQuery = useQuery({
    queryKey: ['tasks'],
    queryFn: tasksApi.list,
    enabled: open && Boolean(user),
    staleTime: 30_000
  });
  const workspacesQuery = useQuery({
    queryKey: ['workspaces'],
    queryFn: workspacesApi.list,
    enabled: open && Boolean(user),
    staleTime: 30_000
  });

  // 全局快捷键：只接管 Ctrl/⌘+K，其余按键一律不 preventDefault。
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      // 输入法合成期间放行：绝不吞键、绝不误触发。
      if (event.isComposing || event.keyCode === 229) return;
      const toggle =
        (event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k';
      if (!toggle) return;
      event.preventDefault();
      if (openRef.current) {
        pendingFocusRef.current = 'restore';
        onOpenChangeRef.current(false);
        return;
      }
      // 打开之前就记录当前活跃元素，早于 Modal FocusTrap 接管焦点。
      // 绝不优先存下层浮层的开启按钮：它通常位于浮层外部，会覆盖用户真正停留的输入框。
      previousFocusRef.current = captureFocusOrigin();
      onOpenChangeRef.current(true);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [captureFocusOrigin]);

  // 通过顶栏按钮等受控路径打开时，在 DOM 提交阶段立即记录非面板内的来源元素，再把焦点移入搜索框。
  useLayoutEffect(() => {
    if (!open) return;
    if (!previousFocusRef.current) previousFocusRef.current = captureFocusOrigin();
    setSearch('');
    inputRef.current?.focus();
  }, [open, captureFocusOrigin]);

  // 栈生命周期：每次打开压入，关闭/卸载必须弹出，绝不留下幽灵栈顶。
  useEffect(() => {
    if (!open) return undefined;
    push('command-palette', previousFocusRef.current, dialogRef);
    return () => pop('command-palette');
  }, [open]);

  // 关闭后按意图归还焦点；导航类动作不抢新页面的自动聚焦。
  useEffect(() => {
    if (open) return;
    const intent = pendingFocusRef.current;
    if (intent === 'none') {
      previousFocusRef.current = null;
      return;
    }
    pendingFocusRef.current = 'none';
    const previous = previousFocusRef.current;
    previousFocusRef.current = null;
    if (isUsableFocusTarget(previous)) {
      previous.focus();
      return;
    }
    // 原控件已卸载或禁用时，先回到下层浮层内部的有效控件，再退到其触发按钮，最后才是工作区。
    const lower = top();
    const container = resolveContainer(lower);
    const containerTarget = Array.from(
      container?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR) ?? []
    ).find(node => isUsableFocusTarget(node));
    if (isUsableFocusTarget(containerTarget)) {
      containerTarget.focus();
      return;
    }
    if (isUsableFocusTarget(lower?.triggerEl)) {
      lower.triggerEl.focus();
      return;
    }
    document.getElementById('workspace')?.focus();
  }, [open]);

  // 身份变化（登出/换号）立即关闭并清空搜索词与焦点引用，绝不让上一个账号的条目或焦点残留。
  useEffect(() => {
    setSearch('');
    pendingFocusRef.current = 'none';
    previousFocusRef.current = null;
    if (openRef.current) onOpenChangeRef.current(false);
  }, [user?.id, user?.username]);

  const close = (intent: FocusIntent) => {
    pendingFocusRef.current = intent;
    onOpenChange(false);
  };

  const runAction = (action: () => void, intent: FocusIntent = 'none') => {
    pendingFocusRef.current = intent;
    onOpenChange(false);
    action();
  };

  const navSpecs = visibleNavSpecs(role);
  const taskItems = taskCommandItems(tasksQuery.data, t('commandPalette.taskFallback'), locale);
  const workspaceItems = workspaceCommandItems(
    workspacesQuery.data,
    t('commandPalette.workspaceFallback')
  );

  const handleKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.key === 'Tab') {
      // 模态焦点圈定：Tab / Shift+Tab 严格循环在面板内部可聚焦节点间，绝不逃逸到遮罩后的工作台。
      const container = dialogRef.current;
      if (!container) return;
      const focusables = Array.from(
        container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
      ).filter(node => node.offsetParent !== null || node === inputRef.current);
      if (focusables.length === 0) {
        event.preventDefault();
        container.focus();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (event.shiftKey) {
        if (!active || active === first || !container.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (!active || active === last || !container.contains(active)) {
        event.preventDefault();
        first.focus();
      }
      return;
    }
    if (event.key !== 'Escape') return;
    if (!isTop('command-palette')) return;
    event.preventDefault();
    event.stopPropagation();
    close('restore');
  };

  return (
    <Modal
      open={open}
      onClose={(_event, reason) => {
        if (reason === 'escapeKeyDown' && !isTop('command-palette')) return;
        if (reason === 'backdropClick' || reason === 'escapeKeyDown') close('restore');
      }}
      // 焦点进入聚焦输入框、退出按「取消/非导航 vs 导航」差异归还，均由本组件显式托管；
      // Escape 由面板内 handleKeyDown（含 IME 保护）接管；保持 FocusTrap 强制圈定并隔离背景。
      disableAutoFocus
      disableRestoreFocus
      slotProps={{
        backdrop: {
          'data-testid': 'command-palette-overlay',
          sx: { bgcolor: 'var(--wb-scrim)' }
        } as Record<string, unknown>
      }}
      sx={{
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'flex-start',
        pt: { xs: 6, md: '12vh' },
        px: 2
      }}
    >
      <Box
        ref={dialogRef}
        data-testid="command-palette"
        role="dialog"
        aria-modal="true"
        aria-label={t('commandPalette.title')}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        sx={{
          position: 'relative',
          width: '100%',
          maxWidth: 640,
          maxHeight: '70vh',
          display: 'flex',
          flexDirection: 'column',
          bgcolor: 'background.paper',
          borderRadius: 3,
          border: '1px solid',
          borderColor: 'divider',
          boxShadow: 6,
          overflow: 'hidden',
          outline: 'none'
        }}
      >
        <Command label={t('commandPalette.title')} shouldFilter loop>
          <Box sx={{ px: 1.5, py: 1, borderBottom: '1px solid', borderColor: 'divider' }}>
            <Command.Input
              ref={handleInputRef}
              value={search}
              onValueChange={setSearch}
              placeholder={t('commandPalette.searchPlaceholder')}
              data-testid="command-palette-input"
              style={{
                width: '100%',
                border: 'none',
                outline: 'none',
                background: 'transparent',
                fontSize: 14,
                padding: '6px 4px',
                color: 'inherit',
                fontFamily: 'inherit'
              }}
            />
          </Box>
          <Command.List
            data-testid="command-palette-list"
            style={{ overflowY: 'auto', padding: 8, flex: 1, minHeight: 0 }}
          >
            <Command.Empty>
              <Typography
                variant="body2"
                color="text.secondary"
                sx={{ px: 1.25, py: 1.5 }}
                data-testid="command-palette-empty"
              >
                {t('commandPalette.empty')}
              </Typography>
            </Command.Empty>

            <Command.Group heading={t('commandPalette.group.navigation')}>
              {navSpecs.map(spec => {
                const label = t(spec.key);
                return (
                  <Command.Item
                    key={`nav:${spec.path}`}
                    value={`${label} ${spec.path}`}
                    onSelect={() => runAction(() => navigate(spec.path))}
                    asChild
                  >
                    <Box data-testid={`command-nav-${spec.path}`} sx={itemSx}>
                      <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }} noWrap>
                        {label}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {spec.path}
                      </Typography>
                    </Box>
                  </Command.Item>
                );
              })}
            </Command.Group>

            <Command.Group heading={t('commandPalette.group.actions')}>
              <Command.Item
                value={`${t('commandPalette.action.newTask')} ${NEW_TASK_PATH}`}
                onSelect={() => runAction(() => navigate(NEW_TASK_PATH))}
                asChild
              >
                <Box data-testid="command-action-new-task" sx={itemSx}>
                  <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }} noWrap>
                    {t('commandPalette.action.newTask')}
                  </Typography>
                </Box>
              </Command.Item>
              <Command.Item
                value={`${t('commandPalette.action.toggleLanguage')} ${locale}`}
                onSelect={() => runAction(toggleLocale, 'restore')}
                asChild
              >
                <Box data-testid="command-action-toggle-locale" sx={itemSx}>
                  <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }} noWrap>
                    {t('commandPalette.action.toggleLanguage')}
                  </Typography>
                </Box>
              </Command.Item>
              {onToggleCollapsed && (
                <Command.Item
                  value={t('commandPalette.action.toggleSidebar')}
                  onSelect={() => runAction(onToggleCollapsed, 'restore')}
                  asChild
                >
                  <Box data-testid="command-action-toggle-sidebar" sx={itemSx}>
                    <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }} noWrap>
                      {t('commandPalette.action.toggleSidebar')}
                    </Typography>
                  </Box>
                </Command.Item>
              )}
            </Command.Group>

            {/*
              外观命令：三条都真实可执行。切换主题属于非导航动作，执行后关闭面板并
              把焦点精确归还打开前的触发元素，不抢新页面的自动聚焦。
            */}
            <Command.Group heading={t('commandPalette.group.appearance')}>
              {THEME_COMMAND_OPTIONS.map(option => (
                <Command.Item
                  key={`theme:${option.key}`}
                  value={`${t(option.labelKey)} ${option.key} theme`}
                  onSelect={() => runAction(() => setMode(option.key), 'restore')}
                  asChild
                >
                  <Box data-testid={`command-theme-${option.key}`} sx={itemSx}>
                    <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }} noWrap>
                      {t(option.labelKey)}
                    </Typography>
                    {mode === option.key && (
                      <Typography variant="caption" color="text.secondary">
                        {t('commandPalette.action.themeHint', {
                          mode: t(`appearance.${option.key}`)
                        })}
                      </Typography>
                    )}
                  </Box>
                </Command.Item>
              ))}
            </Command.Group>

            {taskItems.length > 0 && (
              <Command.Group heading={t('commandPalette.group.tasks')}>
                {taskItems.map(item => (
                  <Command.Item
                    key={item.id}
                    value={item.search}
                    onSelect={() => runAction(() => navigate(item.route))}
                    asChild
                  >
                    <Box data-testid={`command-task-${item.id}`} sx={itemSx}>
                      <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }} noWrap>
                        {item.title}
                      </Typography>
                      <Typography variant="caption" color="text.secondary" noWrap>
                        {item.meta}
                      </Typography>
                    </Box>
                  </Command.Item>
                ))}
              </Command.Group>
            )}

            {workspaceItems.length > 0 && (
              <Command.Group heading={t('commandPalette.group.workspaces')}>
                {workspaceItems.map(item => (
                  <Command.Item
                    key={item.id}
                    value={item.search}
                    onSelect={() => runAction(() => navigate(item.route))}
                    asChild
                  >
                    <Box data-testid={`command-workspace-${item.id}`} sx={itemSx}>
                      <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }} noWrap>
                        {item.title}
                      </Typography>
                      <Typography variant="caption" color="text.secondary" noWrap>
                        {item.meta}
                      </Typography>
                    </Box>
                  </Command.Item>
                ))}
              </Command.Group>
            )}
          </Command.List>
        </Command>
      </Box>
    </Modal>
  );
}
