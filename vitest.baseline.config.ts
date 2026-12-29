import { defineConfig } from 'vitest/config';
import path from 'node:path';

/** 基线评测：走真实服务（Supabase + 模型），只在手动触发时运行 */
export default defineConfig({
  resolve: { alias: { '@': path.resolve(import.meta.dirname, './src') } },
  test: {
    environment: 'node',
    include: ['eval/*.node.test.ts'],
    testTimeout: 600000,
    hookTimeout: 120000,
    fileParallelism: false,
    reporters: 'default',
  },
});
