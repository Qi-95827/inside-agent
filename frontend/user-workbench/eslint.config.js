import js from '@eslint/js';
import globals from 'globals';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';

// 公共全局变量：工作台同时运行在浏览器与 Vite/Node 工具链上下文。
const sharedGlobals = { ...globals.browser, ...globals.node };

// 既有 JS/JSX 规则（保持 Phase 0 之前的口径不变）。
const javascriptRules = {
  ...js.configs.recommended.rules,
  ...reactHooks.configs.recommended.rules,
  'react/jsx-uses-vars': 'error',
  'react/jsx-uses-react': 'off',
  'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
  'react-refresh/only-export-components': 'off',
  'no-empty': ['error', { allowEmptyCatch: true }]
};

export default [
  { ignores: ['dist', 'node_modules'] },
  {
    files: ['**/*.{js,jsx}'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: sharedGlobals,
      parserOptions: { ecmaFeatures: { jsx: true } }
    },
    plugins: { react, 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
    settings: { react: { version: 'detect' } },
    rules: javascriptRules
  },
  // TS/TSX 真实覆盖（V9 Phase 0 硬性交付）：
  // - 解析器与 parserOptions 对齐 tsconfig.json 的 `jsx: react-jsx`、`moduleResolution: bundler`，
  //   由项目服务按 tsconfig 的 include 解析模块，避免与 `tsc --noEmit` 出现两套口径；
  // - Phase 0 只启用语法级 recommended 规则集（含 react-hooks 与未用变量检查），
  //   不叠加 type-checked 规则集：类型正确性由 `npm run typecheck` 单独把关，
  //   避免在护栏阶段引入与本次目标无关的大范围行为改动。
  ...tseslint.config({
    files: ['**/*.{ts,tsx}'],
    extends: [...tseslint.configs.recommended],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: sharedGlobals,
      parser: tseslint.parser,
      parserOptions: {
        ecmaFeatures: { jsx: true },
        projectService: true,
        tsconfigRootDir: import.meta.dirname
      }
    },
    plugins: { react, 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
    settings: { react: { version: 'detect' } },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react/jsx-uses-vars': 'error',
      'react/jsx-uses-react': 'off',
      // 与 JS/JSX 口径一致：未用变量保持 warn，忽略下划线前缀的约定占位。
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }
      ],
      'react-refresh/only-export-components': 'off',
      'no-empty': ['error', { allowEmptyCatch: true }]
    }
  })
];
