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
  const [viewMode, setViewMode] = useState<'edit' | 'diff'>('edit');
  const [pendingFilePath, setPendingFilePath] = useState<string | null>(null);
  const [pendingWorkspaceId, setPendingWorkspaceId] = useState<string | null>(null);

  const [keyword, setKeyword] = useState('');
  const [candidates, setCandidates] = useState<FileCandidates>({ paths: [], truncated: false });
  const [candidatesLoading, setCandidatesLoading] = useState(false);

  const dirty = Boolean(snapshot) && draft !== snapshot?.content;

  const applyWorkspace = useCallback((nextWorkspaceId: string) => {
    // 递增序号让所有在途读取失效，并同步复位 reading，避免旧工作区读取卡死新工作区按钮。
    readSeqRef.current += 1;
    editorWorkspaceRef.current = nextWorkspaceId;
    setEditorWorkspaceId(nextWorkspaceId);
    setReading(false);
    setSnapshot(null);
    setDraft('');
    setPathInput('');
    setError(null);
    setViewMode('edit');
    setKeyword('');
    setCandidates({ paths: [], truncated: false });
    setPendingWorkspaceId(null);
    setPendingFilePath(null);
  }, []);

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
    } catch (failure) {
      if (seq !== readSeqRef.current || editorWorkspaceRef.current !== targetWorkspace) return;
      setError({ kind: 'read', message: messageOf(failure) });
    } finally {
      if (seq === readSeqRef.current) setReading(false);
    }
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

  const save = useCallback(async () => {
    if (!snapshot) return;
    const targetSnapshot = snapshot;
    const submittedDraft = draft;
    const saveSeq = readSeqRef.current;
    setSaving(true);
    setError(null);
    try {
      // 写入目标只认快照：即使父级 workspaceId 已变化，也不会把草稿错写到新工作区。
      const saved = await workspacesApi.writeFile(targetSnapshot.workspaceId, {
        path: targetSnapshot.path,
        expectedHash: targetSnapshot.sha256,
        content: submittedDraft
      });
      // 同工作区切换文件或切换工作区后，迟到的保存响应不得覆写当前正在编辑的新文件。
      if (
        saveSeq === readSeqRef.current &&
        editorWorkspaceRef.current === targetSnapshot.workspaceId
      ) {
        const next: LoadedFileSnapshot = {
          workspaceId: targetSnapshot.workspaceId,
          path: targetSnapshot.path,
          sha256: String(saved?.sha256 ?? ''),
          content: String(saved?.content ?? submittedDraft),
          // 保持原 loadEpoch 与 lineSeparator：保存成功后保留当前文件的撤销历史与换行约定。
          loadEpoch: targetSnapshot.loadEpoch,
          lineSeparator: targetSnapshot.lineSeparator
        };
        setSnapshot(next);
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
      // 冲突或普通报错都完整保留 draft，只高亮告警；若已切离该快照则不污染新视图。
      if (
        saveSeq === readSeqRef.current &&
        editorWorkspaceRef.current === targetSnapshot.workspaceId
      ) {
        setError({ kind: 'save', message: messageOf(failure) });
      }
    } finally {
      setSaving(false);
    }
  }, [draft, queryClient, snapshot, t, toast]);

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
                if (!reading) setDraft(next);
              }}
              minHeight={320}
              maxHeight={560}
              testId="workspace-code-editor"
            />
          ) : (
            <CodeDiffViewer
              mode="side-by-side"
              original={snapshot.content}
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
