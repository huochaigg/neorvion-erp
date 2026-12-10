import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const rootDir = fileURLToPath(new URL('.', import.meta.url));
const erpOrigin = 'http://localhost:8016';

const publicBase = process.env.VITE_PUBLIC_BASE || '/';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // 开发保持 /。生产同域部署到 https://neorvion.com/erp/ 时设 VITE_PUBLIC_BASE=/erp/
  base: publicBase,
  resolve: {
    alias: {
      '@': path.resolve(rootDir, 'src'),
      '@neorvion/theme/styles.css': path.resolve(rootDir, '../../packages/theme/src/styles/tokens.css'),
      '@neorvion/theme': path.resolve(rootDir, '../../packages/theme/src/index.ts'),
    },
  },
  optimizeDeps: {
    include: ['dayjs', 'dayjs/locale/zh-cn', 'dayjs/plugin/customParseFormat'],
  },
  css: {
    modules: {
      localsConvention: 'camelCaseOnly',
    },
  },
  server: {
    host: '0.0.0.0',
    port: 8016,
    strictPort: true,
    // 子应用 HTML 被主应用跨源拉取时，必须把资源写成绝对地址。
    origin: erpOrigin,
    cors: true,
    headers: {
      'Access-Control-Allow-Origin': '*',
    },
  },
  preview: {
    host: '0.0.0.0',
    port: 4174,
    cors: true,
    headers: {
      'Access-Control-Allow-Origin': '*',
    },
  },
});
