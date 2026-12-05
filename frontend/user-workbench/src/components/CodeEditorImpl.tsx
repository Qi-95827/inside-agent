import { useEffect, useRef } from 'react';
import { Compartment, EditorState, Transaction } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import {
  contentAttributes,
  editorBaseExtensions,
  editorThemeExtensions,
  languageExtension,
  placeholderFor,
  readOnlyExtensions
} from './code/editorSetup';
import { useThemeMode } from '../theme/ThemeModeProvider';
import type { CodeLanguageId, LineSeparator } from './code/languages';

export interface CodeEditorImplProps {
  value: string;
  language: CodeLanguageId;
  /** 文档身份键：变更时销毁并重建 EditorView，确保每个载入文件拥有独立撤销历史。 */
  documentKey?: string;
  /** 换行符约定：驱动 EditorState.lineSeparator 与 sliceDoc 序列化，保持 CRLF/LF 原样。 */
  lineSeparator?: LineSeparator;
  readOnly?: boolean;
  plainText?: boolean;
  onChange?: (next: string) => void;
  minHeight?: number | string;
  maxHeight?: number | string;
  placeholder?: string;
  ariaLabel?: string;
  testId?: string;
  /** 内部可选回调：单测据此对真实 EditorView 派发事务，验证受控编辑链路。 */
  onReady?: (view: EditorView) => void;
}

/**
 * CodeMirror 6 编辑器的真实实现（懒加载，位于 `editor` chunk）。
 *
 * <p>受控取值与历史隔离：
 * - 切换文档（`documentKey` 变化）会销毁并新建 `EditorView`，从根上隔离撤销历史；
 * - 外部 `value` 同步使用 `Transaction.addToHistory.of(false)` 与 `state.sliceDoc()`，
 *   既不污染撤销栈，又忠实保留原文件 CRLF/LF 行分隔符；
 * - `readOnly` 通过 `Compartment` 动态切换，读取在途临时锁编辑不会丢弃当前文件的撤销历史。
 *
 * <p>Phase 3A 双主题：主题与语法高亮放进独立 `themeCompartment`，`resolvedMode` 变化时
 * 只 `dispatch({ effects: reconfigure(...) })` 热替换样式，**绝不重建 `EditorView`**，
 * 因此未保存草稿、光标选区、滚动位置与撤销栈在 Light ↔ Dark 切换中 100% 保留。
 */
export default function CodeEditorImpl({
  value,
  language,
  documentKey,
  lineSeparator = '\n',
  readOnly = false,
  plainText = false,
  onChange,
  minHeight,
  maxHeight,
  placeholder,
  ariaLabel,
  testId = 'code-editor-surface',
  onReady
}: CodeEditorImplProps) {
  const { resolvedMode } = useThemeMode();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const readOnlyCompartmentRef = useRef(new Compartment());
  const themeCompartmentRef = useRef(new Compartment());
  const appliedModeRef = useRef(resolvedMode);
  const suppressChangeRef = useRef(false);
  const readOnlyRef = useRef(readOnly);
  const plainTextRef = useRef(plainText);
  const onChangeRef = useRef(onChange);
  const onReadyRef = useRef(onReady);
  readOnlyRef.current = readOnly;
  plainTextRef.current = plainText;
  onChangeRef.current = onChange;
  onReadyRef.current = onReady;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    const readOnlyCompartment = readOnlyCompartmentRef.current;
    const extensions = [
      EditorState.lineSeparator.of(lineSeparator),
      ...editorBaseExtensions({ readOnly: false }),
      readOnlyCompartment.of(readOnlyRef.current ? readOnlyExtensions : []),
      themeCompartmentRef.current.of(editorThemeExtensions(resolvedMode, plainText)),
      ...(plainText ? [] : [languageExtension(language)]),
      placeholderFor(placeholder),
      contentAttributes({ 'aria-label': ariaLabel || 'code editor', 'data-testid': testId }),
      EditorView.updateListener.of(update => {
        if (!update.docChanged) return;
        if (suppressChangeRef.current) return;
        // 使用 sliceDoc() 按配置好的 EditorState.lineSeparator 序列化，保留 CRLF 原文件行尾。
        onChangeRef.current?.(update.state.sliceDoc());
      })
    ];
    const view = new EditorView({
      state: EditorState.create({ doc: value, extensions }),
      parent: host
    });
    viewRef.current = view;
    appliedModeRef.current = resolvedMode;
    onReadyRef.current?.(view);
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // documentKey / 语言 / 行分隔符 / 纯文本变化时重建实例以隔离历史；readOnly 与主题由 Compartment 动态重配。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentKey, language, lineSeparator, plainText, placeholder, ariaLabel, testId]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: readOnlyCompartmentRef.current.reconfigure(readOnly ? readOnlyExtensions : [])
    });
  }, [readOnly]);

  // 双主题热切换：只重配主题分室，文档内容、选区与撤销历史完全不动。
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (appliedModeRef.current === resolvedMode) return;
    appliedModeRef.current = resolvedMode;
    view.dispatch({
      effects: themeCompartmentRef.current.reconfigure(
        editorThemeExtensions(resolvedMode, plainTextRef.current)
      )
    });
  }, [resolvedMode]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.sliceDoc();
    if (current === value) return;
    suppressChangeRef.current = true;
    try {
      // 外部同步不记入撤销历史，且范围取内部 doc.length（而非含 \r 的 sliceDoc().length）。
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: value },
        annotations: Transaction.addToHistory.of(false)
      });
    } finally {
      suppressChangeRef.current = false;
    }
  }, [value]);

  return (
    <div
      ref={hostRef}
      data-testid="code-editor-host"
      style={{
        minHeight: typeof minHeight === 'number' ? `${minHeight}px` : minHeight,
        maxHeight: typeof maxHeight === 'number' ? `${maxHeight}px` : maxHeight,
        overflow: 'auto'
      }}
    />
  );
}
