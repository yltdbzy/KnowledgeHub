// Supabase Edge Function 的纯函数模块：把向量维度解析从 index.ts 拆出来，便于在 Node 里单测。
// 部署时由 Supabase CLI 随函数一起打包，不需要额外构建步骤。

/** 与前端 EMBEDDING_DIMENSIONS、数据库 vector(1024) 保持一致 */
export const EMBEDDING_DIMENSIONS = 1024;

/**
 * 解析客户端请求的向量维度：
 * - 未传（undefined）→ 1024
 * - 显式 1024 → 1024
 * - 其他任何值（256/512/2048/0/负数/小数/字符串/null 等）→ null，调用方返回 400
 * 不做钳制：静默降级会让调用方误判实际维度，也会掩盖客户端契约错误。
 */
export function resolveEmbeddingDimensions(value: unknown): number | null {
  if (value === undefined) return EMBEDDING_DIMENSIONS;
  return value === EMBEDDING_DIMENSIONS ? EMBEDDING_DIMENSIONS : null;
}
