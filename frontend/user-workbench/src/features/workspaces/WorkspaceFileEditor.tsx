import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  List,
  ListItemButton,
  ListItemText,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
  useMediaQuery
} from '@mui/material';
import SaveOutlined from '@mui/icons-material/SaveOutlined';
import SearchRounded from '@mui/icons-material/SearchRounded';
import DescriptionOutlined from '@mui/icons-material/DescriptionOutlined';
import { useQueryClient } from '@tanstack/react-query';
import { workspacesApi } from '../../api/workspaces';
import { useToastMessage } from '../../components/useToastMessage';
import SplitPane from '../../components/SplitPane';
import CodeEditor from '../../components/CodeEditor';
import CodeDiffViewer from '../../components/CodeDiffViewer';
import { detectLineSeparator, type LineSeparator } from '../../components/code/languages';
import { useI18n } from '../../i18n/I18nProvider';
import { googleTokens } from '../../theme/googleTheme';

/**
 * 已加载文件的不可变快照。
 *
 * <p>后端 `GET /api/workspaces/{id}/file?path=` 的真实 DTO 只有 `content` 与 `sha256`，**不含 path**。
 * 因此快照必须用「本次请求的 workspaceId + trimmedPath」搭配「本次响应的 sha256 + content」组装；
 * 保存、语言识别与并排 Diff 一律只认这份快照，绝不从实时路径输入框或切换后的新 workspaceId 取值。
 * `loadEpoch` 只在重新载入文件时递增、保存时不变，用于隔离同语言切换文件时的撤销历史同时保留单文件内保存后的历史。
 */
interface LoadedFileSnapshot {
  workspaceId: string;
  path: string;
  sha256: string;
  content: string;
  loadEpoch: number;
  lineSeparator: LineSeparator;
}

interface FileCandidates {
  paths: string[];
  truncated: boolean;
}

interface EditorError {
  kind: 'read' | 'save';
  message: string;
}

interface CachedEditorState {
  snapshot: LoadedFileSnapshot;
  draft: string;
  error: EditorError | null;
  conflict: ConflictState | null;
}

interface ConflictState {
  loading: boolean;
  diskContent: string | null;
  diskSha256: string | null;
  error: string | null;
}

export interface WorkspaceFileEditorProps {
  workspaceId: string;
}

function messageOf(failure: unknown): string {
  if (failure instanceof Error && failure.message) return failure.message;
  return String(failure ?? '');
}

/**
 * 工作区文件编辑器（Step 2A）。
 *
 * <p>三条安全边界：
 * ① 读、存、Diff 全部绑定 `snapshot`，跨工作区不会把 A 的草稿写进 B；
 * ② 递增 `readSeqRef` + 活跃工作区比对，迟到的旧读取响应一律丢弃；
 * ③ 未保存修改在切换文件/工作区前必须显式确认，取消后原快照与草稿保持不变。
 */
export default function WorkspaceFileEditor({ workspaceId }: WorkspaceFileEditorProps) {
  const { t } = useI18n();
  const toast = useToastMessage();
  const queryClient = useQueryClient();
  // 宽屏才启用可拖拽分屏；窄屏保持单列上下堆叠，绝不挤压代码阅读区。
  const wideLayout = useMediaQuery('(min-width:900px)');

  const [editorWorkspaceId, setEditorWorkspaceId] = useState(workspaceId);
  const editorWorkspaceRef = useRef(workspaceId);
  const readSeqRef = useRef(0);
  const loadEpochRef = useRef(0);

  const [pathInput, setPathInput] = useState('');
  const [snapshot, setSnapshot] = useState<LoadedFileSnapshot | null>(null);
  const [draft, setDraft] = useState('');
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<EditorError | null>(null);
  const [conflict, setConflict] = useState<ConflictState | null>(null);
  const [viewMode, setViewMode] = useState<'edit' | 'diff'>('edit');
  const [pendingFilePath, setPendingFilePath] = useState<string | null>(null);
  const [pendingWorkspaceId, setPendingWorkspaceId] = useState<string | null>(null);

  // 按 (workspaceId, path) 缓存快照/草稿/错误：A 的迟到保存只更新 A 的缓存，绝不覆写 B。
  const draftCacheRef = useRef(new Map<string, CachedEditorState>());
  const lastPathByWorkspaceRef = useRef(new Map<string, string>());
  // 每个目标文件已应用的最新保存代际，防止迟到旧保存覆盖新保存。
  const appliedSaveEpochByKeyRef = useRef(new Map<string, number>());
  // 每个目标文件独立的保存代际与在途保存数：A/B 交错保存时，屏上状态只服从各自代际。
  const saveEpochByKeyRef = useRef(new Map<string, number>());
  const inFlightSavesByKeyRef = useRef(new Map<string, number>());
  // 409 磁盘重读代际：同一文件多次冲突只接受最后一次重读。
  const conflictReadEpochByKeyRef = useRef(new Map<string, number>());
  const snapshotRef = useRef<LoadedFileSnapshot | null>(null);
  snapshotRef.current = snapshot;
  const errorRef = useRef<EditorError | null>(null);
  errorRef.current = error;
  const conflictRef = useRef<ConflictState | null>(null);
  conflictRef.current = conflict;

  const cacheKey = (workspace: string, path: string) => `${workspace}\u0000${path}`;
  const rememberCurrent = useCallback(() => {
    const current = snapshotRef.current;
    if (!current) return;
    draftCacheRef.current.set(cacheKey(current.workspaceId, current.path), {
      snapshot: current,
      draft: draftRef.current,
      error: errorRef.current,
      conflict: conflictRef.current
    });
    lastPathByWorkspaceRef.current.set(current.workspaceId, current.path);
  }, []);

  const [keyword, setKeyword] = useState('');
  const [candidates, setCandidates] = useState<FileCandidates>({ paths: [], truncated: false });
  const [candidatesLoading, setCandidatesLoading] = useState(false);

  const dirty = Boolean(snapshot) && draft !== snapshot?.content;

  const applyWorkspace = useCallback(
    (nextWorkspaceId: string) => {
      // 先保存当前工作区的草稿快照，再恢复目标工作区上次打开的文件；两者互不串味。
      rememberCurrent();
      readSeqRef.current += 1;
      editorWorkspaceRef.current = nextWorkspaceId;
      setEditorWorkspaceId(nextWorkspaceId);
      setReading(false);
      setError(null);
      setConflict(null);
      setViewMode('edit');
      setKeyword('');
      setCandidates({ paths: [], truncated: false });
      setPendingWorkspaceId(null);
      setPendingFilePath(null);
      const lastPath = lastPathByWorkspaceRef.current.get(nextWorkspaceId);
      const cached = lastPath
        ? draftCacheRef.current.get(cacheKey(nextWorkspaceId, lastPath))
        : null;
      // 保存态属于具体文件：切入仍在保存的目标时恢复 loading，切入其他文件时立即清除。
      setSaving(
        Boolean(
          lastPath &&
          (inFlightSavesByKeyRef.current.get(cacheKey(nextWorkspaceId, lastPath)) ?? 0) > 0
        )
      );
      if (cached) {
        setSnapshot(cached.snapshot);
        setDraft(cached.draft);
        setPathInput(cached.snapshot.path);
        setError(cached.error);
        setConflict(cached.conflict);
        setViewMode(cached.conflict?.diskContent != null ? 'diff' : 'edit');
      } else {
        setSnapshot(null);
        setDraft('');
        setPathInput('');
      }
    },
    [rememberCurrent]
  );

  // 父级切换工作区：有未保存修改时先确认，确认后才清空旧快照并作废在途读取。
  useEffect(() => {
    if (workspaceId === editorWorkspaceRef.current) return;
    if (snapshot && draft !== snapshot.content) {
      setPendingWorkspaceId(workspaceId);
      return;
    }
    applyWorkspace(workspaceId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId]);

  // 已跟踪文件候选：复用既有 files 接口，只读、可搜索，超过 100 条时明确提示。
  useEffect(() => {
    let active = true;
    setCandidatesLoading(true);
    workspacesApi
      .files(editorWorkspaceId, keyword)
      .then(result => {
        if (!active) return;
        setCandidates({
          paths: Array.isArray(result?.paths) ? result.paths : [],
          truncated: Boolean(result?.truncated)
        });
      })
      .catch(() => {
        if (active) setCandidates({ paths: [], truncated: false });
      })
      .finally(() => {
        if (active) setCandidatesLoading(false);
      });
    return () => {
      active = false;
    };
  }, [editorWorkspaceId, keyword]);

  const readFile = useCallback(async (target: string, targetWorkspace: string) => {
    const trimmed = target.trim();
    if (!trimmed) return;
    const seq = readSeqRef.current + 1;
    readSeqRef.current = seq;
    setReading(true);
    setError(null);
    try {
      const loaded = await workspacesApi.readFile(targetWorkspace, trimmed);
      // 迟到的旧响应（序号过期或工作区已切换）不覆盖新快照与草稿。
      if (seq !== readSeqRef.current || editorWorkspaceRef.current !== targetWorkspace) return;
      const content = String(loaded?.content ?? '');
      const next: LoadedFileSnapshot = {
        workspaceId: targetWorkspace,
        path: trimmed,
        sha256: String(loaded?.sha256 ?? ''),
        content,
        loadEpoch: ++loadEpochRef.current,
        lineSeparator: detectLineSeparator(content)
      };
      setSnapshot(next);
      setDraft(next.content);
      setPathInput(trimmed);
      setViewMode('edit');
      setConflict(null);
      setSaving((inFlightSavesByKeyRef.current.get(cacheKey(targetWorkspace, trimmed)) ?? 0) > 0);
      draftCacheRef.current.set(cacheKey(targetWorkspace, trimmed), {
        snapshot: next,
        draft: next.content,
        error: null,
        conflict: null
      });
      lastPathByWorkspaceRef.current.set(targetWorkspace, trimmed);
    } catch (failure) {
      if (seq !== readSeqRef.current || editorWorkspaceRef.current !== targetWorkspace) return;
      setError({ kind: 'read', message: messageOf(failure) });
    } finally {
      if (seq === readSeqRef.current) setReading(false);
    }
  }, []);

  const editDraft = useCallback((next: string) => {
    setDraft(next);
    const current = snapshotRef.current;
    if (!current) return;
    draftCacheRef.current.set(cacheKey(current.workspaceId, current.path), {
      snapshot: current,
      draft: next,
      error: errorRef.current,
      conflict: conflictRef.current
    });
  }, []);

  const requestOpen = useCallback(
    (target: string) => {
      const trimmed = target.trim();
      if (!trimmed) return;
      if (dirty) {
        setPendingFilePath(trimmed);
        return;
      }
      void readFile(trimmed, editorWorkspaceRef.current);
    },
    [dirty, readFile]
  );

  const isCurrentTarget = useCallback(
    (workspace: string, path: string) =>
      editorWorkspaceRef.current === workspace && snapshotRef.current?.path === path,
    []
  );

  /**
   * 409 后读取磁盘最新版本，只写入冲突目标的缓存。
   *
   * <p>代际同时校验「同一文件后一次重读」与「后一次保存已成功」；任一更新都丢弃本次迟到响应。
   */
  const readConflictDisk = useCallback(
    async (targetSnapshot: LoadedFileSnapshot, targetKey: string, saveEpoch: number) => {
      const seq = (conflictReadEpochByKeyRef.current.get(targetKey) ?? 0) + 1;
      conflictReadEpochByKeyRef.current.set(targetKey, seq);
      try {
        const disk = await workspacesApi.readFile(targetSnapshot.workspaceId, targetSnapshot.path);
        if (
          conflictReadEpochByKeyRef.current.get(targetKey) !== seq ||
          saveEpoch < (appliedSaveEpochByKeyRef.current.get(targetKey) ?? 0)
        ) {
          return;
        }
        const nextConflict: ConflictState = {
          loading: false,
          diskContent: String(disk?.content ?? ''),
          diskSha256: String(disk?.sha256 ?? ''),
          error: null
        };
        const cached = draftCacheRef.current.get(targetKey);
        if (cached) {
          draftCacheRef.current.set(targetKey, { ...cached, error: null, conflict: nextConflict });
        }
        if (isCurrentTarget(targetSnapshot.workspaceId, targetSnapshot.path)) {
          setError(null);
          setConflict(nextConflict);
          setViewMode('diff');
        }
      } catch (failure) {
        if (
          conflictReadEpochByKeyRef.current.get(targetKey) !== seq ||
          saveEpoch < (appliedSaveEpochByKeyRef.current.get(targetKey) ?? 0)
        ) {
          return;
        }
        const nextConflict: ConflictState = {
          loading: false,
          diskContent: null,
          diskSha256: null,
          error: messageOf(failure)
        };
        const cached = draftCacheRef.current.get(targetKey);
        if (cached) {
          draftCacheRef.current.set(targetKey, { ...cached, error: null, conflict: nextConflict });
        }
        if (isCurrentTarget(targetSnapshot.workspaceId, targetSnapshot.path)) {
          setConflict(nextConflict);
        }
      }
    },
    [isCurrentTarget]
  );

  const save = useCallback(async () => {
    if (!snapshot) return;
    const targetSnapshot = snapshot;
    const submittedDraft = draft;
    const targetKey = cacheKey(targetSnapshot.workspaceId, targetSnapshot.path);
    // 代际与在途计数都按具体文件递增；其他文件保存成功/失败绝不改写本文件序号。
    const saveEpoch = (saveEpochByKeyRef.current.get(targetKey) ?? 0) + 1;
    saveEpochByKeyRef.current.set(targetKey, saveEpoch);
    const inFlight = (inFlightSavesByKeyRef.current.get(targetKey) ?? 0) + 1;
    inFlightSavesByKeyRef.current.set(targetKey, inFlight);
    setSaving(true);
    setError(null);
    try {
      // 写入目标只认快照：即使父级 workspaceId 已变化，也不会把草稿错写到新工作区。
      const saved = await workspacesApi.writeFile(targetSnapshot.workspaceId, {
        path: targetSnapshot.path,
        expectedHash: targetSnapshot.sha256,
        content: submittedDraft
      });
      // 同一文件已有更晚保存落盘时，迟到的旧成功响应直接丢弃，绝不反向回写缓存。
      if (saveEpoch < (appliedSaveEpochByKeyRef.current.get(targetKey) ?? 0)) return;
      appliedSaveEpochByKeyRef.current.set(targetKey, saveEpoch);
      const next: LoadedFileSnapshot = {
        workspaceId: targetSnapshot.workspaceId,
        path: targetSnapshot.path,
        sha256: String(saved?.sha256 ?? ''),
        content: String(saved?.content ?? submittedDraft),
        // 保持原 loadEpoch 与 lineSeparator：保存成功后保留当前文件的撤销历史与换行约定。
        loadEpoch: targetSnapshot.loadEpoch,
        lineSeparator: targetSnapshot.lineSeparator
      };
      const viewingTarget = isCurrentTarget(targetSnapshot.workspaceId, targetSnapshot.path);
      const cachedDraft = draftCacheRef.current.get(targetKey)?.draft;
      // 当前视口才可读取 draftRef；已切到 B 时只能读取目标自身的缓存，绝不串入 B 的正文。
      const mergedDraft = viewingTarget
        ? draftRef.current === submittedDraft
          ? next.content
          : draftRef.current
        : cachedDraft == null || cachedDraft === submittedDraft
          ? next.content
          : cachedDraft;
      draftCacheRef.current.set(targetKey, {
        snapshot: next,
        draft: mergedDraft,
        error: null,
        conflict: null
      });
      lastPathByWorkspaceRef.current.set(targetSnapshot.workspaceId, targetSnapshot.path);
      if (viewingTarget) {
        // 切回 A 时，A 的迟到成功已经是该键最新代际；必须同步屏上新 SHA 与干净态。
        setSnapshot(next);
        setConflict(null);
        if (draftRef.current === submittedDraft) {
          setDraft(next.content);
        }
      }
      // 保存只失效本次写入工作区的概览与未跟踪清单：切换到工作区 B 时不会连带刷新 B，
      // 也不会全局清空缓存；概览页据此重新拉取真实状态，不再把旧「干净」当作最新事实。
      queryClient.invalidateQueries({
        queryKey: ['workspace-status', targetSnapshot.workspaceId],
        exact: true
      });
      queryClient.invalidateQueries({
        queryKey: ['workspace-untracked', targetSnapshot.workspaceId],
        exact: true
      });
      toast.success(t('workspaceFile.saved'));
    } catch (failure) {
      if (saveEpoch < (appliedSaveEpochByKeyRef.current.get(targetKey) ?? 0)) return;
      const viewedFailure = failure as { status?: number; errorCode?: string | null } | null;
      const isConflict =
        viewedFailure?.status === 409 ||
        String(viewedFailure?.errorCode ?? '')
          .toUpperCase()
          .includes('CONFLICT');
      const failureState = { kind: 'save' as const, message: messageOf(failure) };
      const cached = draftCacheRef.current.get(targetKey);
      if (isConflict) {
        const pendingConflict: ConflictState = {
          loading: true,
          diskContent: null,
          diskSha256: null,
          error: null
        };
        if (cached) {
          draftCacheRef.current.set(targetKey, {
            ...cached,
            error: null,
            conflict: pendingConflict
          });
        }
        // 冲突或普通报错都完整保留 draft，只高亮告警；若已切离该快照则不污染新视图。
        if (isCurrentTarget(targetSnapshot.workspaceId, targetSnapshot.path)) {
          setError(null);
          setConflict(pendingConflict);
          setViewMode('edit');
        }
        void readConflictDisk(targetSnapshot, targetKey, saveEpoch);
      } else if (cached) {
        draftCacheRef.current.set(targetKey, { ...cached, error: failureState });
        if (isCurrentTarget(targetSnapshot.workspaceId, targetSnapshot.path)) {
          setError(failureState);
        }
      } else if (isCurrentTarget(targetSnapshot.workspaceId, targetSnapshot.path)) {
        setError(failureState);
      }
    } finally {
      // 只扣减本文件在途数；若当前屏仍停在该文件，保存态严格等于该文件剩余在途数。
      const remaining = Math.max(0, (inFlightSavesByKeyRef.current.get(targetKey) ?? 1) - 1);
      if (remaining === 0) inFlightSavesByKeyRef.current.delete(targetKey);
      else inFlightSavesByKeyRef.current.set(targetKey, remaining);
      if (isCurrentTarget(targetSnapshot.workspaceId, targetSnapshot.path)) {
        setSaving(remaining > 0);
      }
    }
  }, [draft, isCurrentTarget, queryClient, readConflictDisk, snapshot, t, toast]);

  /** 冲突恢复 A：把磁盘版本作为新基线，当前本地草稿原样保留，Diff 仍可继续查看。 */
  const adoptConflictBaseline = () => {
    const current = snapshotRef.current;
    if (!current || conflict?.diskContent == null) return;
    const next: LoadedFileSnapshot = {
      ...current,
      content: conflict.diskContent,
      sha256: conflict.diskSha256 ?? ''
    };
    const key = cacheKey(current.workspaceId, current.path);
    setSnapshot(next);
    setConflict(null);
    setViewMode('diff');
    draftCacheRef.current.set(key, {
      snapshot: next,
      draft: draftRef.current,
      error: null,
      conflict: null
    });
  };

  /** 冲突恢复 B：放弃本地草稿，载入磁盘最新正文并把基线推进到该版本。 */
  const discardConflictDraft = () => {
    const current = snapshotRef.current;
    if (!current || conflict?.diskContent == null) return;
    const next: LoadedFileSnapshot = {
      ...current,
      content: conflict.diskContent,
      sha256: conflict.diskSha256 ?? '',
      lineSeparator: detectLineSeparator(conflict.diskContent)
    };
    const key = cacheKey(current.workspaceId, current.path);
    setSnapshot(next);
    setDraft(conflict.diskContent);
    setConflict(null);
    setError(null);
    setViewMode('edit');
    draftCacheRef.current.set(key, {
      snapshot: next,
      draft: conflict.diskContent,
      error: null,
      conflict: null
    });
  };

  const confirmDiscardFile = () => {
    const target = pendingFilePath;
    setPendingFilePath(null);
    if (target) void readFile(target, editorWorkspaceRef.current);
  };

  const confirmDiscardWorkspace = () => {
    const target = pendingWorkspaceId;
    if (target) applyWorkspace(target);
  };

  const workspaceMismatch = editorWorkspaceId !== workspaceId;
  const selectedPath = snapshot?.path ?? '';

  const headerMeta = useMemo(() => {
    if (!snapshot) return null;
    return {
      path: snapshot.path,
      shortHash: snapshot.sha256 ? `${snapshot.sha256.slice(0, 16)}…` : '—'
    };
  }, [snapshot]);

  const candidatesPanel = (
    <Box
      sx={{
        border: '1px solid',
        borderColor: 'divider',
        borderRadius: '10px',
        p: 1,
        minWidth: 0
      }}
    >
      <Typography variant="subtitle2" sx={{ px: 0.5, mb: 0.75 }}>
        {t('workspaceFile.candidatesTitle')}
      </Typography>
      <TextField
        size="small"
        fullWidth
        value={keyword}
        onChange={event => setKeyword(event.target.value)}
        placeholder={t('workspaceFile.candidatesSearch')}
        sx={{ mb: 0.75 }}
      />
      <Box sx={{ maxHeight: 420, overflow: 'auto' }}>
        {candidates.paths.length === 0 && !candidatesLoading ? (
          <Typography variant="caption" color="text.secondary" sx={{ px: 0.5 }}>
            {t('workspaceFile.candidatesEmpty')}
          </Typography>
        ) : (
          <List dense disablePadding>
            {candidates.paths.map(candidate => (
              <ListItemButton
                key={candidate}
                selected={candidate === selectedPath}
                onClick={() => requestOpen(candidate)}
              >
                <DescriptionOutlined sx={{ fontSize: 15, mr: 0.75, color: 'text.secondary' }} />
                <ListItemText
                  primary={candidate}
                  slotProps={{
                    primary: {
                      sx: {
                        fontFamily: googleTokens.mono,
                        fontSize: 11.5,
                        overflowWrap: 'anywhere'
                      }
                    }
                  }}
                />
              </ListItemButton>
            ))}
          </List>
        )}
      </Box>
      {candidates.truncated && (
        <Typography
          variant="caption"
          data-testid="workspace-candidates-truncated"
          sx={{ display: 'block', px: 0.5, mt: 0.5, color: 'warning.main' }}
        >
          {t('workspaceFile.truncated')}
        </Typography>
      )}
    </Box>
  );

  const editorPanel = (
    <Stack spacing={1.25} sx={{ minWidth: 0 }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
        <TextField
          size="small"
          label={t('workspaceFile.pathLabel')}
          value={pathInput}
          onChange={event => setPathInput(event.target.value)}
          placeholder={t('workspaceFile.pathPlaceholder')}
          sx={{ flex: 1 }}
          slotProps={{
            htmlInput: {
              onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => {
                if (event.key === 'Enter') requestOpen(pathInput);
              }
            }
          }}
        />
        <Button
          variant="outlined"
          startIcon={<SearchRounded />}
          loading={reading}
          onClick={() => requestOpen(pathInput)}
          disabled={!pathInput.trim()}
        >
          {t('workspaceFile.read')}
        </Button>
      </Stack>

      {error && (
        <Alert severity="error" data-testid="workspace-file-error">
          {error.kind === 'save' && <strong>{t('workspaceFile.saveFailed')} </strong>}
          {error.message}
        </Alert>
      )}

      {conflict && (
        <Alert
          severity={conflict.error ? 'error' : 'warning'}
          data-testid="workspace-file-conflict"
        >
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            {t('workspaceFile.conflict.title')}
          </Typography>
          <Typography variant="caption" sx={{ display: 'block', mt: 0.35 }}>
            {t('workspaceFile.conflict.draftKept')}
          </Typography>
          {conflict.loading && (
            <Typography variant="caption" sx={{ display: 'block', mt: 0.5 }}>
              {t('workspaceFile.conflict.readingDisk')}
            </Typography>
          )}
          {conflict.error && (
            <Typography variant="caption" sx={{ display: 'block', mt: 0.5 }}>
              {t('workspaceFile.conflict.readFailed', { message: conflict.error })}
            </Typography>
          )}
          {conflict.diskContent != null && (
            <>
              <Typography
                variant="caption"
                data-testid="workspace-conflict-disk-sha"
                sx={{ display: 'block', mt: 0.5, fontFamily: googleTokens.mono }}
              >
                {t('workspaceFile.conflict.diskSha', {
                  hash: conflict.diskSha256 ? `${conflict.diskSha256.slice(0, 16)}…` : '—'
                })}
              </Typography>
              <Stack direction="row" spacing={1} sx={{ mt: 0.75, flexWrap: 'wrap' }}>
                <Button
                  size="small"
                  variant="outlined"
                  data-testid="workspace-conflict-adopt"
                  onClick={adoptConflictBaseline}
                >
                  {t('workspaceFile.conflict.adoptDisk')}
                </Button>
                <Button
                  size="small"
                  color="warning"
                  data-testid="workspace-conflict-discard"
                  onClick={discardConflictDraft}
                >
                  {t('workspaceFile.conflict.discardDraft')}
                </Button>
              </Stack>
            </>
          )}
        </Alert>
      )}

      {snapshot ? (
        <>
          <Stack
            direction="row"
            spacing={0.75}
            sx={{ flexWrap: 'wrap', alignItems: 'center', gap: 0.5 }}
          >
            <Typography
              variant="caption"
              sx={{ fontFamily: googleTokens.mono, overflowWrap: 'anywhere' }}
            >
              {headerMeta?.path}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {t('workspaceFile.sha', { hash: headerMeta?.shortHash })}
            </Typography>
            {dirty && <Chip size="small" color="warning" label={t('workspaceFile.unsavedTitle')} />}
          </Stack>

          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ alignItems: 'center' }}>
            <ToggleButtonGroup
              size="small"
              exclusive
              value={viewMode}
              onChange={(_, next) => {
                if (next) setViewMode(next);
              }}
              aria-label={t('workspaceFile.viewModeAria')}
            >
              <ToggleButton value="edit">{t('workspaceFile.edit')}</ToggleButton>
              <ToggleButton value="diff">{t('workspaceFile.diff')}</ToggleButton>
            </ToggleButtonGroup>
            <Box sx={{ flex: 1 }} />
            <Button
              variant="contained"
              data-testid="workspace-save"
              startIcon={<SaveOutlined />}
              loading={saving}
              onClick={save}
              disabled={!dirty || reading}
            >
              {t('workspaceFile.save')}
            </Button>
          </Stack>

          {viewMode === 'edit' ? (
            <CodeEditor
              path={snapshot.path}
              documentKey={`${snapshot.workspaceId}:${snapshot.path}:${snapshot.loadEpoch}`}
              lineSeparator={snapshot.lineSeparator}
              readOnly={reading}
              value={draft}
              onChange={next => {
                // 切文件读取在途期间锁定编辑，防止新输入在未确认的情况下被新文件正文静默覆盖。
                if (!reading) editDraft(next);
              }}
              minHeight={320}
              maxHeight={560}
              testId="workspace-code-editor"
            />
          ) : (
            <CodeDiffViewer
              mode="side-by-side"
              original={conflict?.diskContent ?? snapshot.content}
              modified={draft}
              path={snapshot.path}
              maxHeight={560}
              testId="workspace-code-diff"
            />
          )}
        </>
      ) : (
        <Alert severity="info">{t('workspaceFile.readFirst')}</Alert>
      )}
    </Stack>
  );

  return (
    <Stack spacing={1.5} data-testid="workspace-file-editor">
      <Typography variant="body2" color="text.secondary">
        {t('workspaceFile.hint')}
      </Typography>
      {workspaceMismatch && (
        <Alert
          severity="info"
          data-testid="workspace-kept-old"
          action={
            <Button
              size="small"
              color="inherit"
              data-testid="workspace-switch-now"
              onClick={() =>
                dirty ? setPendingWorkspaceId(workspaceId) : applyWorkspace(workspaceId)
              }
            >
              {t('workspaceFile.switchToSelected')}
            </Button>
          }
        >
          {t('workspaceFile.keptOldWorkspace')}
        </Alert>
      )}

      {/* 宽屏水平拖拽分屏、窄屏上下堆叠，共享同一 SplitPane 树路径，跨 900px 断点不销毁 EditorView。 */}
      <SplitPane
        storageKey="wb.ui.split.workspaceFiles"
        defaultSizes={[26, 74]}
        minSizes={[18, 50]}
        rightVisible
        stacked={!wideLayout}
        ariaLabel={t('workspaceFile.splitPane')}
        testId="workspace-file-split"
        left={candidatesPanel}
        right={editorPanel}
      />

      <Dialog
        open={Boolean(pendingFilePath)}
        onClose={() => setPendingFilePath(null)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>{t('workspaceFile.unsavedTitle')}</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary">
            {t('workspaceFile.unsavedDescription')}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button
            data-testid="workspace-cancel-file-switch"
            onClick={() => setPendingFilePath(null)}
          >
            {t('workspaceFile.cancelSwitch')}
          </Button>
          <Button
            color="warning"
            data-testid="workspace-confirm-file-switch"
            onClick={confirmDiscardFile}
          >
            {t('workspaceFile.discardAndSwitch')}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={Boolean(pendingWorkspaceId)}
        onClose={() => setPendingWorkspaceId(null)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>{t('workspaceFile.unsavedTitle')}</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary">
            {t('workspaceFile.unsavedDescription')}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button
            data-testid="workspace-cancel-workspace-switch"
            onClick={() => setPendingWorkspaceId(null)}
          >
            {t('workspaceFile.cancelSwitch')}
          </Button>
          <Button
            color="warning"
            data-testid="workspace-confirm-workspace-switch"
            onClick={confirmDiscardWorkspace}
          >
            {t('workspaceFile.discardAndSwitch')}
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
