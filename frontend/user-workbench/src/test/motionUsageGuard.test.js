import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * 动效包体守卫（Step 2C）。
 *
 * <p>`MotionProvider` 用 `LazyMotion(domAnimation, strict)` 把动效特性按需加载；
 * 一旦业务代码直接 `import { motion }` 或写 `<motion.div>`，整包 `framer-motion` 的
 * 全量特性会被重新拉回首屏，strict 模式也会在运行时抛错。这里在源码层面把它挡死：
 * 只允许从 `motion/react` 引入 `m` 与容器能力，且禁止 `<motion.*>` JSX。
 */

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = path.resolve(THIS_DIR, '..');

/** 允许从 motion/react 引入的名字：渲染入口 `m` 与容器/配置能力。 */
const ALLOWED_IMPORTS = new Set([
  'm',
  'LazyMotion',
  'MotionConfig',
  'domAnimation',
  'AnimatePresence',
  'Transition',
  'MotionProps'
]);

const MOTION_IMPORT_PATTERN = /import\s+(?:type\s+)?\{([^}]+)\}\s+from\s+'motion\/react'/g;
const FULL_MOTION_JSX = /<motion\.[a-zA-Z]/;

function listSourceFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) listSourceFiles(full, out);
    else if (/\.(js|jsx|ts|tsx)$/.test(entry.name) && !/\.test\./.test(entry.name)) out.push(full);
  }
  return out;
}

/** 扫描单个文件，返回违规项；纯字符串输入，便于正反自测。 */
export function scanMotionImports(relPath, source) {
  const offenders = [];
  for (const match of source.matchAll(MOTION_IMPORT_PATTERN)) {
    for (const rawName of match[1].split(',')) {
      const name = rawName
        .trim()
        .replace(/^type\s+/, '')
        .split(/\s+as\s+/)[0];
      if (!name) continue;
      if (!ALLOWED_IMPORTS.has(name)) offenders.push(`${relPath} → ${name}`);
    }
  }
  if (FULL_MOTION_JSX.test(source)) offenders.push(`${relPath} → <motion.*> JSX`);
  return offenders;
}

describe('动效包体守卫：全仓只用 m.*', () => {
  it('生产源码只引入 m 与容器能力，不存在全量 motion.*', () => {
    const offenders = listSourceFiles(SRC_ROOT).flatMap(file =>
      scanMotionImports(
        path.relative(THIS_DIR, file).replace(/\\/g, '/'),
        fs.readFileSync(file, 'utf8')
      )
    );
    expect(offenders).toEqual([]);
  });

  it('守卫纯函数正反自测（防止空转）', () => {
    expect(
      scanMotionImports('a.tsx', "import { m, AnimatePresence } from 'motion/react';")
    ).toEqual([]);
    expect(scanMotionImports('b.tsx', "import type { Transition } from 'motion/react';")).toEqual(
      []
    );
    expect(scanMotionImports('c.tsx', "import { motion } from 'motion/react';")).toEqual([
      'c.tsx → motion'
    ]);
    expect(scanMotionImports('d.tsx', 'const x = <motion.div />;')).toEqual([
      'd.tsx → <motion.*> JSX'
    ]);
    // 其它库里的同名导入不应误报。
    expect(scanMotionImports('e.tsx', "import { motion } from 'other-lib';")).toEqual([]);
  });
});
