import { describe, expect, it } from 'vitest';
import {
  AiRequestError,
  aiErrorTag,
  assertEmbeddingMatrix,
  describeAiError,
  isAiRequestError,
  kindFromStatus,
} from './ai-errors';

describe('kindFromStatus', () => {
  it('把常见状态码映射为可判定的类别', () => {
    expect(kindFromStatus(401)).toBe('unauthorized');
    expect(kindFromStatus(403)).toBe('forbidden');
    expect(kindFromStatus(408)).toBe('timeout');
    expect(kindFromStatus(429)).toBe('rate_limited');
    expect(kindFromStatus(500)).toBe('server');
    expect(kindFromStatus(503)).toBe('server');
    expect(kindFromStatus(400)).toBe('bad_request');
    expect(kindFromStatus(302)).toBe('unknown');
  });
});

describe('describeAiError', () => {
  it('给出中文说明且区分错误类别', () => {
    expect(describeAiError(new AiRequestError('timeout', 'x'))).toContain('超时');
    expect(describeAiError(new AiRequestError('unauthorized', 'x'))).toContain('401');
    expect(describeAiError(new AiRequestError('rate_limited', 'x'))).toContain('429');
    expect(describeAiError(new AiRequestError('server', 'x'))).toContain('5xx');
    expect(describeAiError(new Error('其他'))).toBe('未知错误');
  });

  it('错误标签带 requestId，便于对照日志', () => {
    expect(aiErrorTag(new AiRequestError('empty', 'x', { requestId: 'abc12345' }))).toBe('empty:abc12345');
    expect(aiErrorTag(new Error('x'))).toBe('unknown');
  });

  it('isAiRequestError 只认自己的类型', () => {
    expect(isAiRequestError(new AiRequestError('network', 'x'))).toBe(true);
    expect(isAiRequestError(new Error('x'))).toBe(false);
    expect(isAiRequestError(null)).toBe(false);
  });
});

describe('assertEmbeddingMatrix', () => {
  it('接受规整矩阵并返回维度', () => {
    const result = assertEmbeddingMatrix([[0.1, 0.2], [0.3, 0.4]], 2);
    expect(result.dimension).toBe(2);
    expect(result.vectors).toHaveLength(2);
  });

  it('条数不符时报 bad_embedding', () => {
    expect(() => assertEmbeddingMatrix([[0.1]], 2)).toThrowError(/向量条数不符/);
  });

  it('维度不一致时报错，而不是按最短长度静默截断', () => {
    expect(() => assertEmbeddingMatrix([[0.1, 0.2], [0.3]], 2)).toThrowError(/维度不一致/);
  });

  it('空向量与非数值都被拒绝', () => {
    expect(() => assertEmbeddingMatrix([[]], 1)).toThrowError(/为空/);
    expect(() => assertEmbeddingMatrix([[0.1, Number.NaN]], 1)).toThrowError(/非数值/);
  });

  it('抛出的错误可被上层识别为 bad_embedding', () => {
    try {
      assertEmbeddingMatrix([[1, 2], [3]], 2);
    } catch (error) {
      expect(isAiRequestError(error)).toBe(true);
      if (isAiRequestError(error)) expect(error.kind).toBe('bad_embedding');
    }
  });
});
