/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL: string;
  readonly VITE_SUPABASE_ANON_KEY: string;
  readonly VITE_APP_ID?: string;
  readonly VITE_SENTRY_DSN?: string;
  readonly VITE_SENTRY_ENV?: string;
  /** OpenAI 兼容的对话补全地址，例如 https://api.openai.com/v1 */
  readonly VITE_AI_BASE_URL?: string;
  readonly VITE_AI_API_KEY?: string;
  readonly VITE_AI_MODEL?: string;
  /** 兼容 /embeddings 的向量模型，配置后语义检索走向量召回 */
  readonly VITE_AI_EMBEDDING_MODEL?: string;
  /** 单个问题携带的知识片段数量上限 */
  readonly VITE_AI_TOP_K?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
