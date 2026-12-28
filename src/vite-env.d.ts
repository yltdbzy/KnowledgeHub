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
  /** 检索语料上限（篇），默认 400，夹在 50–1000 */
  readonly VITE_AI_CORPUS_LIMIT?: string;
  /** Edge Function 代理地址；配置后浏览器不再持有模型 key，由服务端校验登录态与日配额 */
  readonly VITE_AI_PROXY_URL?: string;
  /** Cloudflare Turnstile site key；配置后注册需要人机验证 */
  readonly VITE_TURNSTILE_SITE_KEY?: string;
  /** 登录邮箱后缀，默认 miaoda.com；换平台时只改这里 */
  readonly VITE_AUTH_DOMAIN?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** 构建时由 vite.config.ts 注入的版本号 */
declare const __APP_VERSION__: string;

/** 桌面壳（Electron）注入的运行时配置，来自本地 config.json */
interface RuntimeAiConfig {
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  embeddingModel?: string;
  topK?: number;
  proxyUrl?: string;
}

interface KhDesktopAiRequest {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
}

interface KhDesktopAiResult {
  ok: boolean;
  status?: number;
  body?: string;
  error?: string;
}

interface KhDesktopBridge {
  isDesktop: boolean;
  configPath: string;
  saveConfig(config: { ai: RuntimeAiConfig }): Promise<{ ok: boolean; path?: string }>;
  /** 经主进程转发 AI 请求，绕开浏览器跨域限制 */
  aiRequest(payload: KhDesktopAiRequest): Promise<KhDesktopAiResult>;
}

interface Window {
  __KH_CONFIG__?: { ai?: RuntimeAiConfig } | null;
  khDesktop?: KhDesktopBridge;
}
