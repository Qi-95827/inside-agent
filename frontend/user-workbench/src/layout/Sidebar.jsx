import { useState } from 'react';
import {
  Box,
  Button,
  ButtonBase,
  Collapse,
  Divider,
  IconButton,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Stack,
  Tooltip,
  Typography
} from '@mui/material';
import AddRounded from '@mui/icons-material/AddRounded';
import SpaceDashboardOutlined from '@mui/icons-material/SpaceDashboardOutlined';
import TimelineOutlined from '@mui/icons-material/TimelineOutlined';
import AccountTreeOutlined from '@mui/icons-material/AccountTreeOutlined';
import SmartToyOutlined from '@mui/icons-material/SmartToyOutlined';
import FolderOpenOutlined from '@mui/icons-material/FolderOpenOutlined';
import FactCheckOutlined from '@mui/icons-material/FactCheckOutlined';
import SchemaOutlined from '@mui/icons-material/SchemaOutlined';
import SettingsOutlined from '@mui/icons-material/SettingsOutlined';
import MenuBookOutlined from '@mui/icons-material/MenuBookOutlined';
import MonitorHeartOutlined from '@mui/icons-material/MonitorHeartOutlined';
import ChevronLeftRounded from '@mui/icons-material/ChevronLeftRounded';
import ChevronRightRounded from '@mui/icons-material/ChevronRightRounded';
import ExpandMoreRounded from '@mui/icons-material/ExpandMoreRounded';
import { useLocation, useNavigate } from 'react-router-dom';
import AppLogo from '../components/AppLogo';
import { googleTokens } from '../theme/googleTheme';
import { useI18n } from '../i18n/I18nProvider';
import { readNavLabOpen, writeNavLabOpen } from './navPreferences';

/**
 * 导航分组：与 V9 Phase 1 详细设计 §2.2 一一对应。
 *
 * <p>`path` 与 `match` 规则保持 Phase 1 之前完全不变，本次只重组层级与呈现方式；
 * 「内核与实验室」可通过组标题折叠，命中其子路由时强制自动展开。
 */
const NAV_GROUPS = [
  {
    key: 'nav.group.daily',
    collapsible: false,
    items: [
      { key: 'nav.home', path: '/', icon: SpaceDashboardOutlined, match: value => value === '/' },
      { key: 'nav.runs', path: '/runs', icon: TimelineOutlined, match: v => v.startsWith('/runs') },
      {
        key: 'nav.workspaces',
        path: '/workspaces',
        icon: FolderOpenOutlined,
        match: v => v.startsWith('/workspaces')
      }
    ]
  },
  {
    key: 'nav.group.customize',
    collapsible: false,
    items: [
      {
        key: 'nav.agents',
        path: '/agents',
        icon: SmartToyOutlined,
        match: v => v.startsWith('/agents')
      },
      {
        key: 'nav.studio',
        path: '/studio',
        icon: AccountTreeOutlined,
        match: v => v.startsWith('/studio')
      }
    ]
  },
  {
    key: 'nav.group.lab',
    collapsible: true,
    items: [
      {
        key: 'nav.monitoring',
        path: '/monitoring',
        icon: MonitorHeartOutlined,
        match: v => v.startsWith('/monitoring')
      },
      {
        key: 'nav.evaluations',
        path: '/evaluations',
        icon: FactCheckOutlined,
        match: v => v.startsWith('/evaluations')
      },
      {
        key: 'nav.architecture',
        path: '/architecture',
        icon: SchemaOutlined,
        match: v => v.startsWith('/architecture')
      }
    ]
  }
];

const LAB_GROUP = NAV_GROUPS.find(group => group.collapsible);
const BOTTOM_ITEMS = [
  {
    key: 'nav.settings',
    path: '/settings',
    icon: SettingsOutlined,
    match: v => v.startsWith('/settings')
  },
  { key: 'nav.docs', path: '/docs', icon: MenuBookOutlined, match: v => v.startsWith('/docs') }
];

/** 选中态使用柔和圆角矩形 + 左侧细指示条，颜色全部来自 MUI 语义令牌。 */
function navItemSx(active) {
  return {
    minHeight: 40,
    px: 1.25,
    mb: 0.25,
    borderRadius: '8px',
    color: active ? 'primary.main' : 'text.secondary',
    '& .MuiListItemIcon-root': { color: active ? 'primary.main' : 'text.secondary' },
    '&.Mui-selected': { backgroundColor: 'action.selected', color: 'primary.main' },
    '&.Mui-selected:hover': { backgroundColor: 'action.selected' },
    '&:hover': { backgroundColor: 'action.hover' },
    ...(active
      ? {
          '&::before': {
            content: '""',
            position: 'absolute',
            left: 0,
            top: 9,
            bottom: 9,
            width: 3,
            borderRadius: '0 3px 3px 0',
            backgroundColor: 'primary.main'
          }
        }
      : {})
  };
}

function NavItem({ item, label, active, collapsed, onSelect }) {
  const Icon = item.icon;
  const button = (
    <ListItemButton
      selected={active}
      onClick={onSelect}
      aria-current={active ? 'page' : undefined}
      aria-label={collapsed ? label : undefined}
      sx={{
        ...navItemSx(active),
        ...(collapsed ? { justifyContent: 'center', px: 0 } : {})
      }}
    >
      <ListItemIcon sx={{ minWidth: collapsed ? 0 : 34, justifyContent: 'center' }}>
        <Icon sx={{ fontSize: 20 }} />
      </ListItemIcon>
      {collapsed ? null : (
        <ListItemText
          primary={label}
          slotProps={{ primary: { fontSize: 13.5, fontWeight: active ? 600 : 500 } }}
        />
      )}
    </ListItemButton>
  );

  if (!collapsed) return button;
  return (
    <Tooltip title={label} placement="right">
      {button}
    </Tooltip>
  );
}

/**
 * 左侧导航：3 组 + 底部常驻区，桌面端支持 64px 迷你折叠态。
 *
 * @param {object} props
 * @param {boolean} [props.collapsed] 是否为迷你折叠态（移动抽屉始终传 false）。
 * @param {() => void} [props.onToggleCollapsed] 桌面端折叠切换；抽屉场景不传即不渲染切换按钮。
 * @param {() => void} [props.onNavigate] 任意导航项点击后的回调（用于关闭移动抽屉）。
 */
export default function Sidebar({ collapsed = false, onToggleCollapsed, onNavigate }) {
  const location = useLocation();
  const navigate = useNavigate();
  const { t } = useI18n();
  const [labOpen, setLabOpen] = useState(() => readNavLabOpen());

  // 命中「内核与实验室」子路由时强制展开，避免用户以为入口消失。
  const labActive = LAB_GROUP.items.some(item => item.match(location.pathname));
  const labExpanded = labOpen || labActive;

  const go = path => {
    onNavigate?.();
    navigate(path);
  };

  const toggleLab = () => {
    const next = !labOpen;
    setLabOpen(next);
    writeNavLabOpen(next);
  };

  const renderGroup = (group, index) => {
    const items = group.items.map(item => (
      <NavItem
        key={item.path}
        item={item}
        label={t(item.key)}
        active={item.match(location.pathname)}
        collapsed={collapsed}
        onSelect={() => go(item.path)}
      />
    ));

    if (collapsed) {
      return (
        <Box key={group.key}>
          {index > 0 && <Divider sx={{ my: 0.75 }} />}
          <List disablePadding>{items}</List>
        </Box>
      );
    }

    return (
      <Box key={group.key} sx={{ mt: index === 0 ? 0.5 : 1.5 }}>
        {group.collapsible ? (
          <ListItemButton
            onClick={toggleLab}
            aria-expanded={labExpanded}
            aria-controls="wb-nav-lab-group"
            sx={{
              minHeight: 32,
              px: 1.75,
              borderRadius: '8px',
              color: 'text.secondary',
              '&:hover': { backgroundColor: 'action.hover' }
            }}
          >
            <ListItemText
              primary={t(group.key)}
              slotProps={{ primary: { fontSize: 11.5, fontWeight: 600, letterSpacing: '0.02em' } }}
            />
            <ExpandMoreRounded
              sx={{
                fontSize: 18,
                transform: labExpanded ? 'rotate(180deg)' : 'none',
                transition: 'transform 150ms ease'
              }}
            />
          </ListItemButton>
        ) : (
          <Typography
            component="div"
            sx={{
              px: 1.75,
              py: 0.75,
              fontSize: 11.5,
              fontWeight: 600,
              letterSpacing: '0.02em',
              color: 'text.secondary'
            }}
          >
            {t(group.key)}
          </Typography>
        )}

        {group.collapsible ? (
          <Collapse in={labExpanded} timeout="auto" unmountOnExit>
            <List id="wb-nav-lab-group" disablePadding>
              {items}
            </List>
          </Collapse>
        ) : (
          <List disablePadding>{items}</List>
        )}
      </Box>
    );
  };

  return (
    <Stack
      sx={{
        height: '100%',
        px: collapsed ? 0.75 : 1.5,
        py: 0,
        bgcolor: googleTokens.sidebar
      }}
    >
      <Stack
        direction="row"
        spacing={1.1}
        sx={{
          height: 56,
          px: collapsed ? 0 : 1.25,
          alignItems: 'center',
          justifyContent: collapsed ? 'center' : 'flex-start'
        }}
      >
        <AppLogo size={26} />
        {collapsed ? null : (
          <Typography sx={{ fontSize: 17, fontWeight: 600, letterSpacing: '-0.015em' }}>
            Agent Studio
          </Typography>
        )}
      </Stack>

      <Box
        sx={{ px: collapsed ? 0 : 1, pt: 1, pb: 1.5, display: 'flex', justifyContent: 'center' }}
      >
        {collapsed ? (
          <Tooltip title={t('nav.newTask')} placement="right">
            <IconButton
              onClick={() => go('/?new=1')}
              aria-label={t('nav.newTask')}
              sx={{
                width: 40,
                height: 40,
                borderRadius: '12px',
                bgcolor: 'background.paper',
                border: 1,
                borderColor: 'divider',
                color: 'text.primary',
                '&:hover': { bgcolor: 'background.paper' }
              }}
            >
              <AddRounded fontSize="small" />
            </IconButton>
          </Tooltip>
        ) : (
          <Button
            fullWidth
            onClick={() => go('/?new=1')}
            startIcon={<AddRounded />}
            sx={{
              height: 44,
              justifyContent: 'flex-start',
              px: 1.75,
              bgcolor: 'background.paper',
              color: 'text.primary',
              border: 1,
              borderColor: 'divider',
              borderRadius: '12px',
              fontWeight: 500,
              '&:hover': { bgcolor: 'background.paper', borderColor: 'text.secondary' }
            }}
          >
            {t('nav.newTask')}
          </Button>
        )}
      </Box>

      <Box
        component="nav"
        aria-label={t('nav.aria')}
        sx={{ flex: 1, minHeight: 0, overflowY: 'auto', overflowX: 'hidden' }}
      >
        {NAV_GROUPS.map(renderGroup)}
      </Box>

      <Box sx={{ pb: 1.5, pt: 1 }}>
        <Divider sx={{ mb: 1 }} />
        <List disablePadding>
          {BOTTOM_ITEMS.map(item => (
            <NavItem
              key={item.path}
              item={item}
              label={t(item.key)}
              active={item.match(location.pathname)}
              collapsed={collapsed}
              onSelect={() => go(item.path)}
            />
          ))}
        </List>

        {collapsed ? (
          <Stack spacing={1} sx={{ alignItems: 'center', pt: 1 }}>
            <Tooltip title={t('nav.localWorkbench')} placement="right">
              <Box
                sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: 'success.main' }}
                aria-hidden="true"
              />
            </Tooltip>
            {onToggleCollapsed ? (
              <Tooltip title={t('nav.expandSidebar')} placement="right">
                <IconButton
                  size="small"
                  onClick={onToggleCollapsed}
                  aria-label={t('nav.expandSidebar')}
                  aria-expanded={false}
                >
                  <ChevronRightRounded fontSize="small" />
                </IconButton>
              </Tooltip>
            ) : null}
          </Stack>
        ) : (
          <>
            <Stack direction="row" spacing={1} sx={{ px: 1.75, pt: 1.5, alignItems: 'center' }}>
              <Box
                sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: 'success.main' }}
                aria-hidden="true"
              />
              <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>
                {t('nav.localWorkbench')}
              </Typography>
            </Stack>
            {onToggleCollapsed ? (
              <ButtonBase
                onClick={onToggleCollapsed}
                aria-label={t('nav.collapseSidebar')}
                aria-expanded
                sx={{
                  mt: 1,
                  mx: 0.75,
                  px: 1.25,
                  py: 0.75,
                  width: 'calc(100% - 12px)',
                  borderRadius: '8px',
                  justifyContent: 'flex-start',
                  color: 'text.secondary',
                  '&:hover': { backgroundColor: 'action.hover' }
                }}
              >
                <ChevronLeftRounded sx={{ fontSize: 18, mr: 1 }} />
                <Typography sx={{ fontSize: 12.5 }}>{t('nav.collapseSidebar')}</Typography>
              </ButtonBase>
            ) : null}
          </>
        )}
      </Box>
    </Stack>
  );
}
