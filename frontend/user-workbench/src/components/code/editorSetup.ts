/**
 * CodeMirror 6 编辑器基座：语言扩展、主题令牌与统一扩展集。
 *
 * <p>本文件只会被 `CodeEditorImpl` / `CodeDiffViewerImpl` 静态引用，随 `editor` chunk 一起
 * 按需加载；封装层（`CodeEditor.tsx` / `CodeDiffViewer.tsx`）不得引用这里，避免首屏拉取编辑器。
 *
 * <p>Phase 3A 关键改造：主题不再来自 MUI `palette`（CSS Variables 模式下 `palette.*` 可能是
 * `var(...)`，`alpha()` 无法解析），而是由 `getResolvedTokens(resolvedMode)` 提供**真实色值**；
 * 主题扩展被放进独立 `Compartment`，切换 Light / Dark 时只 `reconfigure`，绝不重建编辑器，
 * 因此未保存草稿、选区、滚动位置与撤销栈全部保留。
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
import {
  getResolvedTokens,
  getSyntaxTokens,
  type ThemeMode,
  type WorkbenchTokens
} from '../../theme/palettes';
import type { CodeLanguageId } from './languages';

/** 只读双保险：既禁止编辑，也禁用输入法/编辑命令。 */
export const readOnlyExtensions: Extension = [
  EditorState.readOnly.of(true),
  EditorView.editable.of(false)
];

/** 把真实色值按百分比与透明混合：等价于 `alpha(color, p)`，但不需要解析十六进制。 */
function tint(color: string, percent: number): string {
  return `color-mix(in srgb, ${color} ${percent}%, transparent)`;
}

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

/**
 * 编辑器基础主题：全部取解析后的真实色值，并按 `dark` 标记告诉 CodeMirror
 * 使用深色基座（默认光标、选区、面板等内置样式会随之翻转）。
 */
export function codeTheme(tokens: WorkbenchTokens, mode: ThemeMode): Extension {
  return EditorView.theme(
    {
      '&': {
        color: tokens.text,
        backgroundColor: 'transparent',
        fontSize: '12.5px'
      },
      '&.cm-focused': { outline: 'none' },
      '.cm-scroller': { fontFamily: CODE_FONT_STACK, lineHeight: '1.65' },
      '.cm-content': { padding: '8px 0', caretColor: tokens.primary },
      '.cm-gutters': {
        backgroundColor: 'transparent',
        color: tokens.textDisabled,
        border: 'none',
        paddingRight: '4px'
      },
      '.cm-activeLine': { backgroundColor: tint(tokens.primary, 5) },
      '.cm-activeLineGutter': { backgroundColor: tint(tokens.primary, 8) },
      '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection': {
        backgroundColor: tint(tokens.primary, 18)
      },
      '.cm-cursor, .cm-dropCursor': { borderLeftColor: tokens.primary },
      '.cm-foldPlaceholder': {
        backgroundColor: tokens.hover,
        border: 'none',
        color: tokens.textSecondary
      },
      '.cm-matchingBracket': {
        backgroundColor: tint(tokens.successFg, 22),
        outline: 'none'
      },
      '.cm-searchMatch': { backgroundColor: tint(tokens.warningFg, 30) },
      '.cm-searchMatch.cm-searchMatch-selected': {
        backgroundColor: tint(tokens.warningFg, 50)
      },
      '.cm-panels': {
        backgroundColor: tokens.surface,
        color: tokens.text
      },
      '.cm-tooltip': {
        backgroundColor: tokens.surface,
        border: `1px solid ${tokens.outline}`
      }
    },
    { dark: mode === 'dark' }
  );
}

/** 语法高亮：token 到语义色的映射，取值来自双主题语法令牌。 */
export function highlightExtension(mode: ThemeMode): Extension {
  const syntax = getSyntaxTokens(mode);
  return syntaxHighlighting(
    HighlightStyle.define([
      { tag: [highlightTags.keyword, highlightTags.modifier], color: syntax.keyword },
      {
        tag: [highlightTags.string, highlightTags.special(highlightTags.string)],
        color: syntax.string
      },
      {
        tag: [highlightTags.number, highlightTags.bool, highlightTags.null],
        color: syntax.number
      },
      {
        tag: [highlightTags.comment, highlightTags.lineComment, highlightTags.blockComment],
        color: syntax.comment,
        fontStyle: 'italic'
      },
      {
        tag: [
          highlightTags.function(highlightTags.variableName),
          highlightTags.function(highlightTags.propertyName)
        ],
        color: syntax.function
      },
      { tag: [highlightTags.typeName, highlightTags.className], color: syntax.class },
      {
        tag: [highlightTags.propertyName, highlightTags.attributeName],
        color: syntax.property
      },
      { tag: [highlightTags.operator, highlightTags.punctuation], color: syntax.punctuation },
      {
        tag: [highlightTags.heading, highlightTags.strong],
        color: syntax.plain,
        fontWeight: '600'
      },
      { tag: highlightTags.link, color: syntax.keyword, textDecoration: 'underline' }
    ])
  );
}

/**
 * 可热替换的主题扩展集：调用方把它装进独立 `Compartment`，
 * 切换主题时只 dispatch `reconfigure`，不重建 `EditorView`。
 */
export function editorThemeExtensions(mode: ThemeMode, plainText = false): Extension[] {
  const tokens = getResolvedTokens(mode);
  return [codeTheme(tokens, mode), ...(plainText ? [] : [highlightExtension(mode)])];
}

export interface EditorBaseOptions {
  readOnly?: boolean;
}

/**
 * 通用编辑器扩展（不含主题）：行号、折叠、括号匹配、搜索、历史与快捷键。
 *
 * <p>主题与语法高亮由调用方通过 `Compartment` 注入，便于热切换；
 * 纯文本降级只影响主题扩展里是否注册 `HighlightStyle`。
 */
export function editorBaseExtensions(options: EditorBaseOptions = {}): Extension[] {
  const { readOnly = false } = options;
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

/** 补丁模式叠加样式：增删行与 hunk 头使用语义底色（真实色值）。 */
export function patchTheme(tokens: WorkbenchTokens, mode: ThemeMode): Extension {
  return EditorView.theme(
    {
      '.wb-patch-add': { backgroundColor: tokens.diffAddBg },
      '.wb-patch-del': { backgroundColor: tokens.diffDelBg },
      '.wb-patch-hunk': {
        backgroundColor: tokens.diffHunkBg,
        color: tokens.textSecondary
      },
      '.wb-patch-file': { color: tokens.textSecondary, fontWeight: '600' }
    },
    { dark: mode === 'dark' }
  );
}

/** 只读补丁视图的可热替换主题（基础主题 + 补丁底色）。 */
export function patchThemeExtensions(mode: ThemeMode): Extension[] {
  const tokens = getResolvedTokens(mode);
  return [codeTheme(tokens, mode), patchTheme(tokens, mode)];
}

/** 只读补丁视图的完整扩展集（不含主题，由调用方经 Compartment 注入）。 */
export function patchExtensions(): Extension[] {
  return [...editorBaseExtensions({ readOnly: true }), patchHighlighting, patchFoldService];
}
