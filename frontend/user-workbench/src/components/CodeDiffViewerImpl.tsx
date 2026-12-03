import { useEffect, useRef } from 'react';
import { Box } from '@mui/material';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { MergeView } from '@codemirror/merge';
import { useTheme } from '@mui/material/styles';
import {
  contentAttributes,
  editorBaseExtensions,
  languageExtension,
  patchExtensions
} from './code/editorSetup';
import { isLargeSource, type CodeLanguageId } from './code/languages';

export interface CodeDiffViewerImplProps {
  mode: 'patch' | 'side-by-side';
  patch?: string;
  original?: string;
  modified?: string;
  language?: CodeLanguageId;
  maxHeight?: number | string;
  minHeight?: number | string;
  ariaLabel?: string;
  testId?: string;
  /** 内部可选回调：单测据此验证真实视图已挂载。 */
  onReady?: (view: EditorView | null) => void;
}

/**
 * 差异视图真实实现（懒加载，位于 `editor` chunk）。
 *
 * <p>`patch` 模式使用单个只读 CodeMirror 实例渲染统一补丁并做行级语义高亮；
 * `side-by-side` 模式使用 `@codemirror/merge` 的 `MergeView` 呈现两侧真实文本。
 * 两侧都强制只读，任何一侧缺失的降级由封装层处理，这里只接收成对文本。
 */
export default function CodeDiffViewerImpl({
  mode,
  patch = '',
  original = '',
  modified = '',
  language = 'text',
  maxHeight,
  minHeight,
  ariaLabel,
  testId = 'code-diff-surface',
  onReady
}: CodeDiffViewerImplProps) {
  const theme = useTheme();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;

  useEffect(() => {
    if (mode !== 'patch') return undefined;
    const host = hostRef.current;
    if (!host) return undefined;
    const view = new EditorView({
      state: EditorState.create({
        doc: patch,
        extensions: [
          ...patchExtensions(theme),
          contentAttributes({
            'aria-label': ariaLabel || 'unified diff',
            'data-testid': testId
          })
        ]
      }),
      parent: host
    });
    onReadyRef.current?.(view);
    return () => {
      view.destroy();
      onReadyRef.current?.(null);
    };
  }, [mode, patch, theme, ariaLabel, testId]);

  useEffect(() => {
    if (mode !== 'side-by-side') return undefined;
    const host = hostRef.current;
    if (!host) return undefined;
    const plainText = isLargeSource(original) || isLargeSource(modified);
    const readOnlyConfig = {
      extensions: [
        ...editorBaseExtensions(theme, { readOnly: true, plainText }),
        ...(plainText ? [] : [languageExtension(language)])
      ]
    };
    const merge = new MergeView({
      a: { doc: original, ...readOnlyConfig },
      b: { doc: modified, ...readOnlyConfig },
      parent: host,
      orientation: 'a-b',
      highlightChanges: true,
      gutter: true,
      collapseUnchanged: { margin: 3, minSize: 4 }
    });
    merge.dom.setAttribute('aria-label', ariaLabel || 'side-by-side diff');
    merge.dom.setAttribute('data-testid', testId);
    onReadyRef.current?.(merge.a);
    return () => {
      merge.destroy();
      onReadyRef.current?.(null);
    };
  }, [mode, original, modified, language, theme, ariaLabel, testId]);

  return (
    <Box
      ref={hostRef}
      sx={{
        minHeight,
        maxHeight,
        overflow: 'auto',
        '& .cm-mergeView': { display: 'flex', width: '100%' },
        '& .cm-mergeViewEditors': { display: 'flex', width: '100%', gap: 1 },
        '& .cm-mergeViewEditor': { flex: 1, minWidth: 0 }
      }}
    />
  );
}
