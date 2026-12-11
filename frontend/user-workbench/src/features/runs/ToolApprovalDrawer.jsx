import { useEffect, useMemo, useRef, useState } from 'react';
import { Box, Drawer, Typography } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, m } from 'motion/react';
import { runsApi } from '../../api/runs';
import { baseTransition, fadeSlideMotion } from '../../components/motionPresets';
import useDocumentVisible from '../../hooks/useDocumentVisible';
import { RUN_POLL_INTERVAL_MS } from '../../hooks/useRunExecution';
import { useI18n } from '../../i18n/I18nProvider';
import ApprovalFloatingSheet from './ApprovalFloatingSheet';

/**
 * 服务端复验状态 → 审批片阶段。仅 PASS/DENY 是终态；未知/未回报保持 accepted。
 *
 * <p>POST 200 先到与轮询先到都必须收敛到同一终态，不能卡在「已受理」。
 */
export function phaseForAccepted(row) {
  const status = String(row?.revalidationStatus || '').toUpperCase();
  if (status === 'PASS') return 'revalidated';
  if (status === 'DENY') return 'revalidation_denied';
  return 'accepted';
}

/**
 * Gate 5.5 审批抽屉：M2 两段式契约的宿主。
 *
 * <p>POST 200 只代表「已受理」；组件保留审批片并等待 SSE/轮询确认
 * `EDITED_ARGS_REVALIDATION` 后才切换「复验通过」或「执行期复验拒绝」。
 */
export default function ToolApprovalDrawer({ runId, live = true }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const visible = useDocumentVisible();
  const [phases, setPhases] = useState({});
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(null);
  const timersRef = useRef(new Set());
  // 单调递增运行代次：运行 A 的迟到响应绝不能写入运行 B 的状态、清 B 的 busy 或建 B 的定时器。
  const runEpochRef = useRef(0);
  const query = useQuery({
    queryKey: ['tool-approvals', runId],
    queryFn: ({ signal }) => runsApi.toolApprovals(runId, { signal }),
    enabled: Boolean(runId),
    refetchInterval: live && visible ? RUN_POLL_INTERVAL_MS : false
  });
  const pending = useMemo(
    () =>
      (query.data ?? []).filter(item => {
        const phase = phases[item.id];
        if (phase === 'decided' || phase === 'dismissed') return false;
        return (
          item.status === 'PENDING' ||
          phase === 'accepted' ||
          phase === 'revalidated' ||
          phase === 'revalidation_denied'
        );
      }),
    [query.data, phases]
  );

  // 轮询只推进本次运行中用户本地改参放行（accepted）的单据；历史终态、已关闭单据绝不复活。
  useEffect(() => {
    const rows = query.data ?? [];
    setPhases(previous => {
      const next = { ...previous };
      for (const row of rows) {
        if (next[row.id] !== 'accepted') continue;
        const phase = phaseForAccepted(row);
        if (phase !== 'accepted') next[row.id] = phase;
      }
      return next;
    });
  }, [query.data]);

  // 卸载或切换运行时递增代次并清空全部运行内瞬态与延迟刷新，杜绝跨运行污染。
  useEffect(() => {
    const timers = timersRef.current;
    runEpochRef.current += 1;
    setPhases({});
    setErrors({});
    setBusy(null);
    timers.forEach(timer => window.clearTimeout(timer));
    timers.clear();
    return () => {
      runEpochRef.current += 1;
      timers.forEach(timer => window.clearTimeout(timer));
      timers.clear();
    };
  }, [runId]);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['tool-approvals', runId] });
    queryClient.invalidateQueries({ queryKey: ['execution-view', runId] });
    queryClient.invalidateQueries({ queryKey: ['run-events', runId] });
  };

  const schedule = callback => {
    const epoch = runEpochRef.current;
    const timer = window.setTimeout(() => {
      timersRef.current.delete(timer);
      if (runEpochRef.current !== epoch) return;
      callback();
    }, 800);
    timersRef.current.add(timer);
  };

  const decide = async (approval, action, editedArgsJson, reason) => {
    const epoch = runEpochRef.current;
    setBusy(approval.id);
    setErrors(previous => ({ ...previous, [approval.id]: null }));
    try {
      await runsApi.decideToolApproval(runId, approval.id, {
        action,
        editedArgsJson,
        reason
      });
      if (runEpochRef.current !== epoch) return { stale: true };
      if (action === 'APPROVE_WITH_EDITED_ARGS') {
        // 终态可能先于 POST 200 到达缓存：直接一步收敛，避免卡在「已受理」。
        const cached = queryClient.getQueryData(['tool-approvals', runId]);
        const rows = Array.isArray(cached) ? cached : (query.data ?? []);
        const latest = rows.find(item => item?.id === approval.id);
        const nextPhase = phaseForAccepted(latest);
        setPhases(previous => ({ ...previous, [approval.id]: nextPhase }));
        if (nextPhase === 'accepted') schedule(refresh);
        return { accepted: nextPhase === 'accepted' };
      }
      setPhases(previous => ({ ...previous, [approval.id]: 'decided' }));
      refresh();
      return { accepted: false };
    } catch (failure) {
      if (runEpochRef.current !== epoch) return { stale: true };
      const body = failure?.body ?? failure?.response?.data ?? {};
      const error = {
        message: failure?.message || t('approval.failed'),
        field: body.field || failure?.field
      };
      setErrors(previous => ({ ...previous, [approval.id]: error }));
      throw error;
    } finally {
      if (runEpochRef.current === epoch) setBusy(null);
    }
  };

  if (pending.length === 0) return null;

  return (
    <Drawer
      anchor="right"
      open
      hideBackdrop
      slotProps={{
        paper: {
          sx: {
            width: '100%',
            maxWidth: 440,
            top: 72,
            height: 'calc(100% - 88px)',
            borderRadius: '20px 0 0 20px',
            borderLeft: '1px solid var(--wb-outline)',
            backgroundImage: 'none'
          }
        }
      }}
    >
      <Box sx={{ p: 2 }}>
        <Typography variant="h6" sx={{ fontWeight: 700 }}>
          {t('approval.title')}
        </Typography>
        <Typography variant="caption" color="text.secondary">
          {t('approval.subtitle')}
        </Typography>
        <Box sx={{ mt: 1.5 }}>
          <AnimatePresence initial={false}>
            {pending.map(approval => (
              <m.div key={approval.id} {...fadeSlideMotion} transition={baseTransition}>
                <ApprovalFloatingSheet
                  approval={approval}
                  phase={phases[approval.id] || 'editing'}
                  error={errors[approval.id]}
                  busy={busy === approval.id}
                  onDecide={(action, editedArgsJson, reason) =>
                    decide(approval, action, editedArgsJson, reason)
                  }
                  onDismiss={() =>
                    setPhases(previous => ({ ...previous, [approval.id]: 'dismissed' }))
                  }
                  diff={
                    approval.editedArgsJson && approval.originalArgsJson ? (
                      <Box component="pre" sx={{ m: 0, whiteSpace: 'pre-wrap', fontSize: 11 }}>
                        {`- ${approval.originalArgsJson}\n+ ${approval.editedArgsJson}`}
                      </Box>
                    ) : null
                  }
                />
              </m.div>
            ))}
          </AnimatePresence>
        </Box>
      </Box>
    </Drawer>
  );
}
