/**
 * CodeMirror 6 编辑器基座：语言扩展、主题令牌与统一扩展集。
 *
 * <p>本文件只会被 `CodeEditorImpl` / `CodeDiffViewerImpl` 静态引用，随 `editor` chunk 一起
 * 按需加载；封装层（`CodeEditor.tsx` / `CodeDiffViewer.tsx`）不得引用这里，避免首屏拉取编辑器。
 * 全部颜色来自 MUI 主题或 `alpha()` 语义色，**不出现任何硬编码十六进制色值**。
 */

import { EditorState, RangeSetBuilder, type Extension } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  crosshairCursor,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  placeholder as placeholderExtension,
  rectangularSelection,
  type DecorationSet,
  type ViewUpdate
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import {
  bracketMatching,
  foldGutter,
  foldKeymap,
  foldService,
  HighlightStyle,
  indentOnInput,
  syntaxHighlighting
} from '@codemirror/language';
import { tags as highlightTags } from '@lezer/highlight';
import { alpha, type Theme } from '@mui/material/styles';
import { javascript } from '@codemirror/lang-javascript';
import { java } from '@codemirror/lang-java';
import { python } from '@codemirror/lang-python';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { sql } from '@codemirror/lang-sql';
import { yaml } from '@codemirror/lang-yaml';
import { xml } from '@codemirror/lang-xml';
import type { CodeLanguageId } from './languages';

/** 只读双保险：既禁止编辑，也禁用输入法/编辑命令。 */
export const readOnlyExtensions: Extension = [
  EditorState.readOnly.of(true),
  EditorView.editable.of(false)
];

/** 本地语言包映射；未知语言返回空扩展（纯文本）。 */
export function languageExtension(language: CodeLanguageId): Extension {
  switch (language) {
    case 'javascript':
      return javascript({ jsx: true });
    case 'typescript':
      return javascript({ jsx: true, typescript: true });
    case 'java':
      return java();
    case 'python':
      return python();
    case 'json':
      return json();
    case 'markdown':
      return markdown();
    case 'html':
      return html();
    case 'css':
      return css();
    case 'sql':
      return sql();
    case 'yaml':
      return yaml();
    case 'xml':
      return xml();
    default:
      return [];
  }
}

/** 代码字体栈：优先等宽系统字体，不引入外部字体或 CDN。 */
const CODE_FONT_STACK =
  'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace';

/** 编辑器基础主题：全部取 MUI 主题令牌，深色模式随主题自动适配。 */
export function codeTheme(theme: Theme): Extension {
  const { palette } = theme;
  return EditorView.theme({
    '&': {
      color: palette.text.primary,
      backgroundColor: 'transparent',
      fontSize: '12.5px'
    },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': { fontFamily: CODE_FONT_STACK, lineHeight: '1.65' },
    '.cm-content': { padding: '8px 0', caretColor: palette.primary.main },
    '.cm-gutters': {
      backgroundColor: 'transparent',
      color: palette.text.disabled,
      border: 'none',
      paddingRight: '4px'
    },
    '.cm-activeLine': { backgroundColor: alpha(palette.primary.main, 0.05) },
    '.cm-activeLineGutter': { backgroundColor: alpha(palette.primary.main, 0.08) },
    '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection': {
      backgroundColor: alpha(palette.primary.main, 0.18)
    },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: palette.primary.main },
    '.cm-foldPlaceholder': {
      backgroundColor: palette.action.hover,
      border: 'none',
      color: palette.text.secondary
    },
    '.cm-matchingBracket': {
      backgroundColor: alpha(palette.success.main, 0.22),
      outline: 'none'
    },
    '.cm-searchMatch': { backgroundColor: alpha(palette.warning.main, 0.3) },
    '.cm-searchMatch.cm-searchMatch-selected': {
      backgroundColor: alpha(palette.warning.main, 0.5)
    },
    '.cm-panels': {
      backgroundColor: palette.background.paper,
      color: palette.text.primary
    },
    '.cm-tooltip': {
      backgroundColor: palette.background.paper,
      border: `1px solid ${palette.divider}`
    }
  });
}

/** 语法高亮：token 到语义色的映射，避免在源码里出现十六进制色值。 */
export function highlightExtension(theme: Theme): Extension {
  const { palette } = theme;
  return syntaxHighlighting(
    HighlightStyle.define([
      { tag: [highlightTags.keyword, highlightTags.modifier], color: palette.primary.main },
      {
        tag: [highlightTags.string, highlightTags.special(highlightTags.string)],
        color: palette.success.dark
      },
      {
        tag: [highlightTags.number, highlightTags.bool, highlightTags.null],
        color: palette.warning.dark
      },
      {
        tag: [highlightTags.comment, highlightTags.lineComment, highlightTags.blockComment],
        color: palette.text.disabled,
        fontStyle: 'italic'
      },
      {
        tag: [
          highlightTags.function(highlightTags.variableName),
          highlightTags.function(highlightTags.propertyName)
        ],
        color: palette.info.dark
      },
      { tag: [highlightTags.typeName, highlightTags.className], color: palette.secondary.dark },
      {
        tag: [highlightTags.propertyName, highlightTags.attributeName],
        color: palette.text.secondary
      },
      { tag: [highlightTags.operator, highlightTags.punctuation], color: palette.text.secondary },
      {
        tag: [highlightTags.heading, highlightTags.strong],
        color: palette.text.primary,
        fontWeight: '600'
      },
      { tag: highlightTags.link, color: palette.primary.main, textDecoration: 'underline' }
    ])
  );
}

export interface EditorBaseOptions {
  readOnly?: boolean;
  /** 大文件或纯文本模式：关闭语法高亮，保留行号与搜索等轻量能力。 */
  plainText?: boolean;
}

/** 通用编辑器扩展：行号、折叠、括号匹配、搜索、历史与快捷键。 */
export function editorBaseExtensions(theme: Theme, options: EditorBaseOptions = {}): Extension[] {
  const { readOnly = false, plainText = false } = options;
  return [
    lineNumbers(),
    foldGutter(),
    bracketMatching(),
    highlightActiveLine(),
    highlightActiveLineGutter(),
    history(),
    drawSelection(),
    dropCursor(),
    rectangularSelection(),
    crosshairCursor(),
    indentOnInput(),
    highlightSelectionMatches(),
    EditorView.lineWrapping,
    keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, ...foldKeymap, indentWithTab]),
    codeTheme(theme),
    ...(plainText ? [] : [highlightExtension(theme)]),
    ...(readOnly ? [readOnlyExtensions] : [])
  ];
}

/** 占位文案扩展；空值时不注册，避免无意义扩展。 */
export function placeholderFor(text?: string): Extension {
  return text ? placeholderExtension(text) : [];
}

export interface EditorContentAttributes {
  'aria-label': string;
  'data-testid'?: string;
}

/** 统一内容属性：可访问名称与测试锚点。 */
export function contentAttributes(attributes: EditorContentAttributes): Extension {
  return EditorView.contentAttributes.of(
    Object.fromEntries(
      Object.entries(attributes).filter(
        ([, value]) => typeof value === 'string' && value.length > 0
      )
    )
  );
}

/* ───────────────────────── 统一补丁（unified diff）语义高亮 ───────────────────────── */

const addLine = Decoration.line({ class: 'wb-patch-add' });
const deleteLine = Decoration.line({ class: 'wb-patch-del' });
const hunkLine = Decoration.line({ class: 'wb-patch-hunk' });
const fileLine = Decoration.line({ class: 'wb-patch-file' });

function patchLineDecoration(text: string): Decoration | null {
  if (
    text.startsWith('diff --git') ||
    text.startsWith('index ') ||
    text.startsWith('--- ') ||
    text.startsWith('+++ ')
  ) {
    return fileLine;
  }
  if (text.startsWith('@@')) return hunkLine;
  if (text.startsWith('+')) return addLine;
  if (text.startsWith('-')) return deleteLine;
  return null;
}

function buildPatchDecorations(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const { doc } = view.state;
  for (let lineNumber = 1; lineNumber <= doc.lines; lineNumber += 1) {
    const line = doc.line(lineNumber);
    const decoration = patchLineDecoration(line.text);
    if (decoration) builder.add(line.from, line.from, decoration);
  }
  return builder.finish();
}

const patchHighlighting = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = buildPatchDecorations(view);
    }

    update(update: ViewUpdate) {
      if (update.docChanged) this.decorations = buildPatchDecorations(update.view);
    }
  },
  { decorations: plugin => plugin.decorations }
);

/** 补丁文件块折叠：以 `@@` 开头到下一个 `@@` / `diff --git` 之间可折叠。 */
const patchFoldService = foldService.of((state, lineStart) => {
  const line = state.doc.lineAt(lineStart);
  if (!line.text.startsWith('@@')) return null;
  let lastLine = line.number;
  while (lastLine + 1 <= state.doc.lines) {
    const next = state.doc.line(lastLine + 1).text;
    if (next.startsWith('@@') || next.startsWith('diff --git')) break;
    lastLine += 1;
  }
  if (lastLine === line.number) return null;
  return { from: line.to, to: state.doc.line(lastLine).to };
});

/** 补丁模式样式：增删行与 hunk 头使用语义底色。 */
export function patchTheme(theme: Theme): Extension {
  const { palette } = theme;
  return EditorView.theme({
    '.wb-patch-add': { backgroundColor: alpha(palette.success.main, 0.12) },
    '.wb-patch-del': { backgroundColor: alpha(palette.error.main, 0.12) },
    '.wb-patch-hunk': {
      backgroundColor: alpha(palette.info.main, 0.1),
      color: palette.text.secondary
    },
    '.wb-patch-file': { color: palette.text.secondary, fontWeight: '600' }
  });
}

/** 只读补丁视图的完整扩展集。 */
export function patchExtensions(theme: Theme): Extension[] {
  return [
    ...editorBaseExtensions(theme, { readOnly: true, plainText: true }),
    patchTheme(theme),
    patchHighlighting,
    patchFoldService
  ];
}
