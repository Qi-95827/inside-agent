import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { planningApi } from '../api/planning';

/** 候选计划：生成期间按 1.2 秒轮询，进入就绪/失败后自动停止。 */
export function usePlanCandidate(enabled = true) {
  const [candidateId, setCandidateId] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [generatePending, setGeneratePending] = useState(false);
  const [createRunPending, setCreateRunPending] = useState(false);
  /** 对话框每次关闭/重开递增会话纪元，阻断上一会话的迟到响应回写当前候选、错误或跳转。 */
  const sessionEpochRef = useRef(0);
  /** 同一次会话内的单调生成序号，只采信最后一次发起的候选请求。 */
  const generateSeqRef = useRef(0);
  /** 同一次会话内的确认创建运行序号，阻断旧会话或已失效候选的迟到确认回写/跳转。 */
  const createRunSeqRef = useRef(0);
  const candidateIdRef = useRef(null);
  candidateIdRef.current = candidateId;

  const isSessionActive = (epoch, expectedCandidateId) =>
    epoch === sessionEpochRef.current &&
    (expectedCandidateId === undefined || candidateIdRef.current === expectedCandidateId);

  const invalidateSessionRefs = () => {
    sessionEpochRef.current += 1;
    generateSeqRef.current += 1;
    createRunSeqRef.current += 1;
    candidateIdRef.current = null;
  };

  // 条件挂载场景（如 TaskIdeaDialog 关闭直接卸载候选弹窗）不经过 open: true → false，
  // 卸载时同步递增会话纪元与序号，确保该实例仍在途的生成/确认回调全部失效，绝不触发旧 onRun。
  useEffect(() => invalidateSessionRefs, []);

  const candidate = useQuery({
    queryKey: ['plan-candidate', candidateId],
    queryFn: () => planningApi.candidate(candidateId),
    enabled: enabled && Boolean(candidateId),
    refetchInterval: query => (query.state.data?.status === 'GENERATING' ? 1200 : false)
  });

  const generateMutation = useMutation({
    mutationFn: async ({ payload, epoch, seq }) => {
      const created = await planningApi.createCandidate(payload);
      return { created, epoch, seq };
    },
    onSuccess: ({ created, epoch, seq }) => {
      if (epoch !== sessionEpochRef.current || seq !== generateSeqRef.current) return;
      candidateIdRef.current = created.id;
      setCandidateId(created.id);
      setActionError(null);
      setGeneratePending(false);
    },
    onError: (failure, variables) => {
      if (variables.epoch !== sessionEpochRef.current || variables.seq !== generateSeqRef.current)
        return;
      setActionError(failure);
      setGeneratePending(false);
    }
  });

  const cancelMutation = useMutation({
    mutationFn: ({ id }) => planningApi.cancelCandidate(id),
    onError: (failure, variables) => {
      if (!isSessionActive(variables.epoch, variables.id)) return;
      setActionError(failure);
    }
  });

  const createRunMutation = useMutation({
    mutationFn: ({ id, payload }) => planningApi.createRun(id, payload),
    onSuccess: (_created, variables) => {
      if (
        !isSessionActive(variables.epoch, variables.id) ||
        variables.seq !== createRunSeqRef.current
      )
        return;
      setCreateRunPending(false);
    },
    onError: (failure, variables) => {
      if (
        !isSessionActive(variables.epoch, variables.id) ||
        variables.seq !== createRunSeqRef.current
      )
        return;
      setActionError(failure);
      setCreateRunPending(false);
    }
  });

  const reviseMutation = useMutation({
    mutationFn: ({ id, payload }) => planningApi.reviseDraft(id, payload),
    onError: (failure, variables) => {
      if (!isSessionActive(variables.epoch, variables.id)) return;
      setActionError(failure);
    }
  });

  return {
    candidateId,
    current: candidateId ? (candidate.data ?? null) : null,
    isLoading: generatePending || createRunPending || (Boolean(candidateId) && candidate.isLoading),
    // 绝不直接透传未按会话纪元隔离的 mutation.error，避免旧会话迟到失败污染新打开的弹窗。
    error: actionError || (candidateId ? candidate.error : null),
    sessionEpoch: () => sessionEpochRef.current,
    isCurrentSession: (epoch, expectedCandidateId) => isSessionActive(epoch, expectedCandidateId),
    generate: payload => {
      const epoch = sessionEpochRef.current;
      const seq = ++generateSeqRef.current;
      // 发起新一轮生成同时作废同会话内尚未返回的确认创建序号。
      createRunSeqRef.current += 1;
      setActionError(null);
      setGeneratePending(true);
      setCreateRunPending(false);
      generateMutation.mutate({ payload, epoch, seq });
    },
    /** 关闭或重开对话框时推进会话纪元并清空旧候选，迟到响应（生成/确认/取消/改写）均不会回写或劫持当前会话。 */
    reset: () => {
      invalidateSessionRefs();
      setCandidateId(null);
      setActionError(null);
      setGeneratePending(false);
      setCreateRunPending(false);
      cancelMutation.reset();
      createRunMutation.reset();
      reviseMutation.reset();
    },
    cancel: () => {
      const activeId = candidateIdRef.current;
      const epoch = sessionEpochRef.current;
      if (activeId) cancelMutation.mutate({ id: activeId, epoch });
    },
    createRun: payload => {
      const activeId = candidateIdRef.current;
      if (!activeId) return Promise.reject(new Error('候选计划尚未就绪，请稍后再试。'));
      const epoch = sessionEpochRef.current;
      const seq = ++createRunSeqRef.current;
      setActionError(null);
      setCreateRunPending(true);
      return createRunMutation.mutateAsync({ id: activeId, payload, epoch, seq });
    },
    /**
     * 应用画布修改：落库成功后立刻回读候选，让「确认并创建运行」拿到新的候选摘要。
     *
     * <p>服务端拒绝（结构校验未通过）时不回读——候选没变，回读只会白刷一次。
     */
    reviseDraft: async payload => {
      const activeId = candidateIdRef.current;
      if (!activeId) throw new Error('候选计划尚未就绪，请稍后再试。');
      const epoch = sessionEpochRef.current;
      const result = await reviseMutation.mutateAsync({ id: activeId, payload, epoch });
      if (result?.applied && isSessionActive(epoch, activeId)) await candidate.refetch();
      return result;
    }
  };
}
