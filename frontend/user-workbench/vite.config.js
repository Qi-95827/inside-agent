import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // 本地来源守卫（LocalOriginFilter）要求 Origin 的端口与后端看到的 Host 端口一致；
  // 开发代理必须保留浏览器原始 Host（localhost:5173），否则所有状态修改请求都会被 403。
  server: {
    proxy: {
      '/api': { target: 'http://127.0.0.1:8088', changeOrigin: false }
    }
  },
  build: {
    outDir: 'dist',
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
          mui: ['@mui/material', '@mui/icons-material', '@emotion/react', '@emotion/styled'],
          flow: ['@xyflow/react', '@dagrejs/dagre'],
          query: ['@tanstack/react-query'],
          // 3B：专业图表引擎。仅 `WorkbenchChart` 经 React.lazy 动态引入，
          // 入口与首页静态闭包必须零引用；Canvas 渲染器只随该 chunk 下载。
          charts: ['echarts', 'zrender'],
          // 2B：Markdown 渲染与本地语法高亮。仅运行页子组件按需引用，
          // 入口与首页的静态依赖图必须零引用本 chunk。
          markdown: [
            'react-markdown',
            'remark-gfm',
            'refractor/core',
            'refractor/javascript',
            'refractor/jsx',
            'refractor/typescript',
            'refractor/tsx',
            'refractor/java',
            'refractor/python',
            'refractor/json',
            'refractor/bash',
            'refractor/sql',
            'refractor/yaml',
            'refractor/markup',
            'refractor/css',
            'refractor/markdown',
            'refractor/diff',
            'hast-util-to-jsx-runtime',
            'unified',
            'remark-parse',
            'remark-rehype',
            'mdast-util-to-hast',
            'mdast-util-from-markdown',
            'micromark',
            'micromark-extension-gfm',
            'unist-util-visit',
            'property-information',
            'html-url-attributes'
          ],
          // CodeMirror 6 全部本地语言包与差异视图：只在懒加载封装真正挂载时下载，
          // 首屏 `/` 与 `HomePage` 依赖图必须零引用本 chunk（Step 2A 门禁）。
          editor: [
            '@codemirror/view',
            '@codemirror/state',
            '@codemirror/language',
            '@codemirror/merge',
            '@codemirror/commands',
            '@codemirror/search',
            '@codemirror/autocomplete',
            '@codemirror/lint',
            '@lezer/highlight',
            '@lezer/common',
            '@lezer/lr',
            '@codemirror/lang-javascript',
            '@codemirror/lang-java',
            '@codemirror/lang-python',
            '@codemirror/lang-json',
            '@codemirror/lang-markdown',
            '@codemirror/lang-html',
            '@codemirror/lang-css',
            '@codemirror/lang-sql',
            '@codemirror/lang-yaml',
            '@codemirror/lang-xml',
            '@lezer/javascript',
            '@lezer/java',
            '@lezer/python',
            '@lezer/json',
            '@lezer/markdown',
            '@lezer/html',
            '@lezer/css',
            '@lezer/xml',
            '@lezer/yaml',
            'style-mod',
            'w3c-keyname',
            'crelt',
            '@marijn/find-cluster-break'
          ]
        }
      }
    }
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './src/test/setup.js',
    css: false,
    maxWorkers: 4,
    // 并行跑全量用例时，交互较重的表单用例在慢机上会超过 vitest 默认 5s 上限而误报超时；
    // 这里只放宽等待预算，断言、跳过与覆盖范围都保持不变。
    testTimeout: 20000,
    hookTimeout: 20000
  }
});
