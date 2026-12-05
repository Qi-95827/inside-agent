import { useEffect, useRef } from 'react';
import { Box } from '@mui/material';
import { Compartment, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { MergeView } from '@codemirror/merge';
import {
  contentAttributes,
  editorBaseExtensions,
  editorThemeExtensions,
  languageExtension,
  patchExtensions,
  patchThemeExtensions
} from './code/editorSetup';
import { useThemeMode } from '../theme/ThemeModeProvider';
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
 *
 * <p>Phase 3A 双主题：两侧各自拥有独立主题 `Compartment`，切换 Light / Dark 时对
 * `merge.a` / `merge.b` 同步 `reconfigure`，不销毁也不重建任何 `EditorView`。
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
  const { resolvedMode } = useThemeMode();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const patchViewRef = useRef<EditorView | null>(null);
  const mergeRef = useRef<MergeView | null>(null);
  const patchThemeCompartmentRef = useRef(new Compartment());
  const mergeThemeRefsRef = useRef({ a: new Compartment(), b: new Compartment() });
  const plainTextRef = useRef(false);
  const appliedModeRef = useRef(resolvedMode);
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
          ...patchExtensions(),
          patchThemeCompartmentRef.current.of(patchThemeExtensions(resolvedMode)),
          contentAttributes({
            'aria-label': ariaLabel || 'unified diff',
            'data-testid': testId
          })
        ]
      }),
      parent: host
    });
    patchViewRef.current = view;
    appliedModeRef.current = resolvedMode;
    onReadyRef.current?.(view);
    return () => {
      patchViewRef.current = null;
      view.destroy();
      onReadyRef.current?.(null);
    };
    // 主题变化不在此重建：由下方 resolvedMode 副作用热替换。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, patch, ariaLabel, testId]);

  useEffect(() => {
    if (mode !== 'side-by-side') return undefined;
    const host = hostRef.current;
    if (!host) return undefined;
    const plainText = isLargeSource(original) || isLargeSource(modified);
    plainTextRef.current = plainText;
    const mergeThemes = mergeThemeRefsRef.current;
    const buildConfig = (doc: string, compartment: Compartment) => ({
      doc,
      extensions: [
        ...editorBaseExtensions({ readOnly: true }),
        compartment.of(editorThemeExtensions(resolvedMode, plainText)),
        ...(plainText ? [] : [languageExtension(language)])
      ]
    });
    const merge = new MergeView({
      a: buildConfig(original, mergeThemes.a),
      b: buildConfig(modified, mergeThemes.b),
      parent: host,
      orientation: 'a-b',
      highlightChanges: true,
      gutter: true,
      collapseUnchanged: { margin: 3, minSize: 4 }
    });
    mergeRef.current = merge;
    appliedModeRef.current = resolvedMode;
    merge.dom.setAttribute('aria-label', ariaLabel || 'side-by-side diff');
    merge.dom.setAttribute('data-testid', testId);
    onReadyRef.current?.(merge.a);
    return () => {
      mergeRef.current = null;
      merge.destroy();
      onReadyRef.current?.(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, original, modified, language, ariaLabel, testId]);

  // 双主题热切换：补丁视图与 MergeView 两侧同步重配主题分室，文档与撤销历史保持不变。
  useEffect(() => {
    if (appliedModeRef.current === resolvedMode) return;
    appliedModeRef.current = resolvedMode;
    if (mode === 'patch') {
      patchViewRef.current?.dispatch({
        effects: patchThemeCompartmentRef.current.reconfigure(patchThemeExtensions(resolvedMode))
      });
      return;
    }
    const merge = mergeRef.current;
    if (!merge) return;
    const mergeThemes = mergeThemeRefsRef.current;
    merge.a.dispatch({
      effects: mergeThemes.a.reconfigure(editorThemeExtensions(resolvedMode, plainTextRef.current))
    });
    merge.b.dispatch({
      effects: mergeThemes.b.reconfigure(editorThemeExtensions(resolvedMode, plainTextRef.current))
    });
  }, [resolvedMode, mode]);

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
