import {
  createContext,
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState
} from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  CircularProgress,
  FormControlLabel,
  Stack,
  TextField,
  Typography
} from '@mui/material';
import { useSession } from '../../hooks/useTasks';
import { authApi } from '../../api/auth';
import { setUnauthorizedHandler, get } from '../../api/client';
import AppLogo from '../../components/AppLogo';
import { googleTokens } from '../../theme/googleTheme';
import { useI18n } from '../../i18n/I18nProvider';

const AuthContext = createContext(null);

/** 提取稳定的账号身份指纹；用于识别任何途径（登录、失效、跨标签刷新）导致的换号。 */
function identityKey(account) {
  if (!account) return null;
  const id = account.id != null ? String(account.id) : '';
  const name = account.username != null ? String(account.username) : '';
  if (!id && !name) return null;
  return `${id}:${name}`;
}

export function useAuth() {
  return useContext(AuthContext);
}

function Splash({ message }) {
  return (
    <Stack
      spacing={2}
      sx={{
        minHeight: '100vh',
        bgcolor: 'background.default',
        alignItems: 'center',
        justifyContent: 'center'
      }}
    >
      <AppLogo size={40} />
      <CircularProgress size={22} />
      <Typography variant="body2" color="text.secondary">
        {message}
      </Typography>
    </Stack>
  );
}

/**
 * 本地账号入口：登录态只来自服务端会话。
 *
 * <p>初始化完成前保留旧单机模式；初始化后 401 会清空本地登录态并回到登录页。
 */
export default function AuthGate({ children }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const session = useSession();
  const [error, setError] = useState('');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [claim, setClaim] = useState(true);

  const status = session.data;
  const incomingUser = status?.currentUser ?? null;
  const incomingKey = identityKey(incomingUser);

  // 已获准向业务子树发布的身份：所有实际身份变化（含跨标签页会话刷新从 A 直接变为 B）
  // 都必须先清空非 auth 业务缓存，再把新身份发布给子树；同用户正常刷新则保留全部缓存。
  const [publishedUser, setPublishedUser] = useState(() => incomingUser);
  const lastNonNullIdentityRef = useRef(incomingKey);
  const publishedKey = identityKey(publishedUser);

  /**
   * 清空全部非 `auth` 业务缓存。
   *
   * <p>顺序不能反：先 `cancelQueries` 掐掉在途请求，再 `removeQueries` 丢弃已落库结果。
   * 少了取消这一步，旧账号的响应仍可能在换号之后回写，把上一位用户的任务/工作区带进新会话。
   * `auth` 键本身保留，由调用方决定何时发布新身份。
   */
  const clearBusinessCache = useCallback(async () => {
    const predicate = query => query.queryKey[0] !== 'auth';
    await queryClient.cancelQueries({ predicate });
    queryClient.removeQueries({ predicate });
  }, [queryClient]);

  /**
   * 同步清空业务缓存（401 同步回调与跨标签登出专用）。
   *
   * <p>`cancelQueries` 会先同步触发所有在途 fetch 的 AbortSignal，紧接着同步 `removeQueries`
   * 保证在置空 `['auth', 'status']` 之前旧业务缓存已彻底清零；待取消 Promise 落定后再兜底
   * 移除一次，防止微任务间隙仍有旧响应回写。
   */
  const clearBusinessCacheSync = useCallback(() => {
    const predicate = query => query.queryKey[0] !== 'auth';
    const pending = queryClient.cancelQueries({ predicate });
    queryClient.removeQueries({ predicate });
    void pending.then(() => {
      queryClient.removeQueries({ predicate });
    });
  }, [queryClient]);

  // 统一身份发布闸门：无论身份来自本页登录、401 失效还是另一标签页切换后的会话刷新，
  // 只要实际账号发生变化，都在发布新身份之前清空非 auth 业务缓存；同账号刷新保留缓存。
  useEffect(() => {
    if (incomingKey === publishedKey) {
      if (incomingUser !== publishedUser) {
        setPublishedUser(incomingUser);
      }
      if (incomingKey) lastNonNullIdentityRef.current = incomingKey;
      return undefined;
    }

    // 变为未登录（含跨标签登出刷新）：同步清空非 auth 缓存并撤销已发布身份。
    if (!incomingKey) {
      clearBusinessCacheSync();
      setPublishedUser(null);
      return undefined;
    }

    const previousIdentity = lastNonNullIdentityRef.current;
    // 首次进入会话（此前无已发布账号）或同账号重新登录：无需额外清缓存，直接发布。
    if (!previousIdentity || previousIdentity === incomingKey) {
      lastNonNullIdentityRef.current = incomingKey;
      setPublishedUser(incomingUser);
      return undefined;
    }

    // 实际换号（例如 A → B 直接经会话刷新到达，绕过了 finish() 与 401）：
    // 先彻底取消并移除上一位用户的全部非 auth 业务缓存，完成后才发布新身份。
    let active = true;
    void clearBusinessCache().then(() => {
      if (!active) return;
      lastNonNullIdentityRef.current = incomingKey;
      setPublishedUser(incomingUser);
    });
    return () => {
      active = false;
    };
  }, [
    clearBusinessCache,
    clearBusinessCacheSync,
    incomingKey,
    incomingUser,
    publishedKey,
    publishedUser
  ]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      // 只有在 client.js 通过 recoverSession() 确认会话确实失效后才会走到这里：
      // 先同步清空全部非 auth 业务缓存，再把登录态置空，避免 401 瞬间旧数据仍可被渲染。
      clearBusinessCacheSync();
      setPublishedUser(null);
      queryClient.setQueryData(['auth', 'status'], previous => ({
        initialized: previous?.initialized ?? true,
        currentUser: null
      }));
    });
    return () => setUnauthorizedHandler(null);
  }, [clearBusinessCacheSync, queryClient]);

  const finish = async () => {
    setPassword('');
    setError('');
    // 登录会更换 Session ID；取消旧状态请求，并先发一个认证 GET 触发服务端完成轮换，
    // 避免首屏多个并发请求带着旧 Session ID 得到 401。
    await queryClient.cancelQueries({ queryKey: ['auth', 'status'] });
    try {
      await get('/tasks');
    } catch {
      // 真正失效时由下面的状态确认与 401 回调处理。
    }
    try {
      const latest = await authApi.status();
      // 发布新身份之前先清掉上一位用户的业务缓存与派生索引：
      // 新用户挂载的首帧只能读到自己的数据，旧在途响应也不会回写到新会话。
      await clearBusinessCache();
      const nextUser = latest?.currentUser ?? null;
      const nextKey = identityKey(nextUser);
      if (nextKey) lastNonNullIdentityRef.current = nextKey;
      setPublishedUser(nextUser);
      queryClient.setQueryData(['auth', 'status'], latest);
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
    } catch (failure) {
      setError(failure.message);
    }
  };

  const signIn = useMutation({
    mutationFn: payload =>
      status?.initialized ? authApi.login(payload) : authApi.initialize(payload),
    onSuccess: finish,
    onError: failure => setError(failure.message)
  });

  const signOut = useMutation({
    mutationFn: authApi.logout,
    onSuccess: async () => {
      // 先取消并移除全部非 auth 业务缓存，再把登录态置空，杜绝旧数据与在途响应残留。
      await clearBusinessCache();
      setPublishedUser(null);
      queryClient.setQueryData(['auth', 'status'], previous => ({
        initialized: previous?.initialized ?? true,
        currentUser: null
      }));
      setError('');
    },
    onError: async failure => {
      try {
        const latest = await authApi.status();
        if (latest.currentUser) {
          setError(t('auth.logoutFailedSession', { message: failure.message }));
          return;
        }
      } catch {
        setError(t('auth.logoutFailedUnknown', { message: failure.message }));
        return;
      }
      await clearBusinessCache();
      setPublishedUser(null);
      queryClient.setQueryData(['auth', 'status'], previous => ({
        initialized: previous?.initialized ?? true,
        currentUser: null
      }));
    }
  });

  if (session.isLoading) return <Splash message={t('auth.loading')} />;
  if (session.isError) {
    return (
      <Box sx={{ p: 4, maxWidth: 640, mx: 'auto' }}>
        <Alert
          severity="error"
          action={<Button onClick={() => session.refetch()}>{t('auth.retry')}</Button>}
        >
          {session.error.message}
        </Alert>
      </Box>
    );
  }

  // 实际身份正在切换（例如跨标签页会话刷新从 A 直接切到 B）：
  // 在旧业务缓存清零前阻断向子树发布新身份，并卸载旧账号子树防止本地状态残留。
  const switchingIdentity = Boolean(incomingKey && incomingKey !== publishedKey);
  if (switchingIdentity) return <Splash message={t('auth.loading')} />;

  const user = incomingKey ? publishedUser : null;

  if (!user) {
    const setup = !status?.initialized;
    const busy = signIn.isPending;
    const submit = event => {
      event.preventDefault();
      if (!username.trim() || password.length < 8) {
        setError(t('auth.invalidCredentials'));
        return;
      }
      signIn.mutate(
        setup
          ? {
              username: username.trim(),
              password,
              displayName: displayName.trim() || username.trim(),
              claimLegacyHistory: claim
            }
          : { username: username.trim(), password }
      );
    };

    return (
      <Box
        sx={{
          minHeight: '100vh',
          display: 'grid',
          placeItems: 'center',
          bgcolor: 'background.default',
          px: 2,
          py: 6,
          backgroundImage:
            'radial-gradient(circle at 20% 20%, rgba(var(--wb-primary-rgb), 0.06), transparent 42%), radial-gradient(circle at 80% 80%, color-mix(in srgb, var(--wb-success-accent) 6%, transparent), transparent 45%)'
        }}
      >
        <Box
          component="form"
          onSubmit={submit}
          sx={{
            width: 440,
            maxWidth: '100%',
            bgcolor: 'background.paper',
            border: `1px solid ${googleTokens.outline}`,
            borderRadius: 6,
            p: { xs: 3, sm: 4.5 }
          }}
        >
          <Stack direction="row" spacing={1.2} sx={{ mb: 3, alignItems: 'center' }}>
            <AppLogo size={30} />
            <Typography sx={{ fontSize: 20, fontWeight: 600, letterSpacing: '-0.01em' }}>
              Agent Studio
            </Typography>
          </Stack>
          <Typography sx={{ fontSize: 24, fontWeight: 500, lineHeight: 1.35 }}>
            {setup ? t('auth.initTitle') : t('auth.loginTitle')}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1, mb: 3 }}>
            {setup ? t('auth.initDescription') : t('auth.loginDescription')}
          </Typography>
          {error && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {error}
            </Alert>
          )}
          <Stack spacing={2}>
            <TextField
              label={t('auth.username')}
              value={username}
              onChange={event => setUsername(event.target.value)}
              placeholder={t('auth.usernamePlaceholder')}
              autoComplete="username"
              autoFocus
              fullWidth
              size="small"
            />

            {setup && (
              <TextField
                label={t('auth.displayName')}
                value={displayName}
                onChange={event => setDisplayName(event.target.value)}
                placeholder={t('auth.displayNamePlaceholder')}
                fullWidth
                size="small"
              />
            )}
            <TextField
              label={t('auth.password')}
              type="password"
              value={password}
              onChange={event => setPassword(event.target.value)}
              placeholder={t('auth.passwordPlaceholder')}
              autoComplete={setup ? 'new-password' : 'current-password'}
              fullWidth
              size="small"
            />

            {setup && (
              <FormControlLabel
                control={
                  <Checkbox
                    size="small"
                    checked={claim}
                    onChange={event => setClaim(event.target.checked)}
                  />
                }
                label={<Typography variant="body2">{t('auth.claimLegacy')}</Typography>}
              />
            )}
            <Button type="submit" variant="contained" fullWidth loading={busy} sx={{ height: 42 }}>
              {setup ? t('auth.initSubmit') : t('auth.loginSubmit')}
            </Button>
          </Stack>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2.5 }}>
            {t('auth.securityNote')}
          </Typography>
        </Box>
      </Box>
    );
  }

  return (
    <AuthContext.Provider value={{ user, logout: signOut.mutate, loggingOut: signOut.isPending }}>
      <Fragment key={publishedKey ?? 'anonymous'}>{children}</Fragment>
      {error && (
        <Alert
          severity="error"
          onClose={() => setError('')}
          action={
            <Button
              color="inherit"
              size="small"
              loading={signOut.isPending}
              onClick={() => signOut.mutate()}
            >
              {t('auth.retryLogout')}
            </Button>
          }
          sx={{ position: 'fixed', top: 68, right: 16, zIndex: 3000, maxWidth: 520 }}
        >
          {error}
        </Alert>
      )}
    </AuthContext.Provider>
  );
}
