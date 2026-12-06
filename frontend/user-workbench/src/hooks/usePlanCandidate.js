import { useMutation, useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { planningApi } from '../api/planning';

/** 候选计划：生成期间按 1.2 秒轮询，进入就绪/失败后自动停止。 */
export function usePlanCandidate(enabled = true) {
  const [candidateId, setCandidateId] = useState(null);
  const [generateError, setGenerateError] = useState(null);
  const [generatePending, setGeneratePending] = useState(false);
  /** 对话框每次关闭/重开递增会话纪元，阻断上一会话的迟到响应回写当前候选。 */
  const sessionEpochRef = useRef(0);
  /** 同一次会话内的单调生成序号，只采信最后一次发起的候选请求。 */
  const generateSeqRef = useRef(0);
  const candidateIdRef = useRef(null);
  candidateIdRef.current = candidateId;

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
      setGenerateError(null);
      setGeneratePending(false);
    },
    onError: (failure, variables) => {
      if (variables.epoch !== sessionEpochRef.current || variables.seq !== generateSeqRef.current)
        return;
      setGenerateError(failure);
      setGeneratePending(false);
    }
  });

  const cancel = useMutation({
    mutationFn: id => planningApi.cancelCandidate(id)
  });

  const createRun = useMutation({
    mutationFn: ({ id, payload }) => planningApi.createRun(id, payload)
  });

  const revise = useMutation({
    mutationFn: ({ id, payload }) => planningApi.reviseDraft(id, payload)
  });

  return {
    candidateId,
    current: candidateId ? (candidate.data ?? null) : null,
    isLoading: generatePending || (Boolean(candidateId) && candidate.isLoading),
    error: generateError || candidate.error || cancel.error || createRun.error || revise.error,
    generate: payload => {
      const epoch = sessionEpochRef.current;
      const seq = ++generateSeqRef.current;
      setGenerateError(null);
      setGeneratePending(true);
      generateMutation.mutate({ payload, epoch, seq });
    },
    /** 关闭或重开对话框时推进会话纪元并清空旧候选，迟到响应不会回写或劫持确认。 */
    reset: () => {
      sessionEpochRef.current += 1;
      generateSeqRef.current += 1;
      candidateIdRef.current = null;
      setCandidateId(null);
      setGenerateError(null);
      setGeneratePending(false);
      cancel.reset();
      createRun.reset();
      revise.reset();
    },
    cancel: () => {
      const activeId = candidateIdRef.current;
      if (activeId) cancel.mutate(activeId);
    },
    createRun: payload => {
      const activeId = candidateIdRef.current;
      if (!activeId) return Promise.reject(new Error('候选计划尚未就绪，请稍后再试。'));
      return createRun.mutateAsync({ id: activeId, payload });
    },
    /**
     * 应用画布修改：落库成功后立刻回读候选，让「确认并创建运行」拿到新的候选摘要。
     *
     * <p>服务端拒绝（结构校验未通过）时不回读——候选没变，回读只会白刷一次。
     */
    reviseDraft: async payload => {
      const activeId = candidateIdRef.current;
      if (!activeId) throw new Error('候选计划尚未就绪，请稍后再试。');
      const result = await revise.mutateAsync({ id: activeId, payload });
      if (result?.applied && candidateIdRef.current === activeId) await candidate.refetch();
      return result;
    }
  };
}
