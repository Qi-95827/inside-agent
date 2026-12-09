import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { Box } from '@mui/material';
import { useAuth } from '../../features/auth/AuthGate';

/**
 * 管理员路由守卫。
 *
 * <p>身份尚未发布（`auth === null` 或 `!auth.user`）时渲染静默占位、**不挂载子页面**，避免初始化/换号瞬间
 * 发出被过滤器 403 拦截的管理员请求；非 `ADMIN` 立即 `replace` 到 `/architecture`，不留在无权限页面上，
 * 也不产生任何管理接口请求。
 */
export default function RequireAdmin({ children }: { children: ReactNode }) {
  const auth = useAuth() as { user?: { role?: string } } | null;
  if (!auth || !auth.user) {
    return <Box aria-hidden sx={{ minHeight: 240 }} />;
  }
  if (auth.user.role !== 'ADMIN') {
    return <Navigate to="/architecture" replace />;
  }
  return <>{children}</>;
}
