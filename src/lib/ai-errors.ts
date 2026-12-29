/**
 * AI 调用的统一错误类型与分类：把超时、鉴权、限流、服务端错误、空返回、坏向量
 * 都收敛成可判定的 kind，界面与日志不再只能看到「HTTP 500」这种无信息量的字符串。
 * 纯函数 / 纯类型，便于单元测试。
 */

export type AiErrorKind =
  | 'timeout'
  | 'unauthorized'
  | 'forbidden'
  | 'rate_limited'
  | 'bad_request'
  | 'server'
  | 'network'
  | 'empty'
  | 'invalid_json'
  | 'bad_embedding'
  | 'unknown';

export interface AiErrorDetails {
  status?: number;
  requestId?: string;
  cause?: unknown;
}

export class AiRequestError extends Error {
  readonly kind: AiErrorKind;
  readonly status?: number;
  readonly requestId?: string;
  readonly cause?: unknown;

  constructor(kind: AiErrorKind, message: string, details: AiErrorDetails = {}) {
    super(message);
    this.name = 'AiRequestError';
    this.kind = kind;
    this.status = details.status;
    this.requestId = details.requestId;
    if (details.cause !== undefined) this.cause = details.cause;
  }
}

export function isAiRequestError(error: unknown): error is AiRequestError {
  return error instanceof AiRequestError;
}

/** HTTP 状态码 → 错误类别；408/504 归为超时，其余 4xx 归为请求被拒 */
export function kindFromStatus(status: number): AiErrorKind {
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 429) return 'rate_limited';
  if (status === 408 || status === 504) return 'timeout';
  if (status >= 500) return 'server';
  if (status >= 400) return 'bad_request';
  return 'unknown';
}

const KIND_TEXT: Record<AiErrorKind, string> = {
  timeout: '请求超时，模型响应太慢或网络中断',
  unauthorized: '鉴权失败（401）：key 无效、已过期，或代理模式未登录',
  forbidden: '没有权限（403）：当前账号或来源不被允许',
  rate_limited: '触发限流（429）：额度用完或请求太频繁，请稍后再试',
  bad_request: '请求被拒绝（4xx）：检查模型名、参数或请求体',
  server: '模型服务端错误（5xx）：对方暂时不可用，可稍后重试',
  network: '网络不可达：检查接口地址、代理或本机网络',
  empty: '模型返回为空：可能被内容策略拦截，或 max_tokens 太小',
  invalid_json: '返回内容不是合法 JSON：地址可能指向了非模型接口',
  bad_embedding: '向量返回异常：数量或维度与请求不一致',
  unknown: '未知错误',
};

/** 面向用户的中文说明；不包含 key、token 等敏感信息 */
export function describeAiError(error: unknown): string {
  if (isAiRequestError(error)) return KIND_TEXT[error.kind];
  if (error instanceof Error && /超时/.test(error.message)) return KIND_TEXT.timeout;
  return KIND_TEXT.unknown;
}

/** 供日志/界面展示的短码，例如 `timeout:a1b2c3d4` */
export function aiErrorTag(error: unknown): string {
  if (isAiRequestError(error)) return error.requestId ? error.kind + ':' + error.requestId : error.kind;
  return 'unknown';
}

/**
 * 向量矩阵校验：条数必须等于请求条数，每条非空、长度一致、数值有限。
 * 维度不一致时直接报错，避免余弦相似度按最短长度静默截断。
 */
export function assertEmbeddingMatrix(value: unknown, expected: number): { vectors: number[][]; dimension: number } {
  if (!Array.isArray(value) || value.length !== expected) {
    throw new AiRequestError('bad_embedding', `向量条数不符：期望 ${expected}，实际 ${Array.isArray(value) ? value.length : 0}`);
  }

  const vectors: number[][] = [];
  let dimension = 0;
  for (const [index, item] of value.entries()) {
    if (!Array.isArray(item) || item.length === 0) {
      throw new AiRequestError('bad_embedding', `第 ${index + 1} 条向量为空`);
    }
    if (!item.every((n) => typeof n === 'number' && Number.isFinite(n))) {
      throw new AiRequestError('bad_embedding', `第 ${index + 1} 条向量含非数值`);
    }
    if (dimension === 0) dimension = item.length;
    else if (item.length !== dimension) {
      throw new AiRequestError('bad_embedding', `向量维度不一致：${dimension} 与 ${item.length}`);
    }
    vectors.push(item as number[]);
  }

  return { vectors, dimension };
}
