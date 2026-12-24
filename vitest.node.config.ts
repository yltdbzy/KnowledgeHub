import { defineConfig } from 'vitest/config';
import path from 'node:path';

/** 纯函数单元测试：不启动浏览器、不连接 Supabase */
export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.node.test.ts'],
    reporters: 'default',
  },
});
