import { describe, expect, it } from 'vitest';
import { buildReviewDigest } from './review';

describe('buildReviewDigest', () => {
  it('短文原样返回，不做截断', () => {
    const text = '## 小标题\n\n一段不长的正文。';
    const digest = buildReviewDigest(text);
    expect(digest).toContain('一段不长的正文');
    expect(digest).not.toContain('[全文小标题]');
  });

  it('长文同时保留开头、小标题清单与结尾', () => {
    const body = '开头段落。'.repeat(200); // 约 1000 字
    const tail = '结尾段落。'.repeat(80);
    const text = '## 第一节\n\n' + body + '\n\n## 第二节\n\n' + '中间内容。'.repeat(700) + '\n\n' + tail;
    const digest = buildReviewDigest(text);
    expect(digest).toContain('[全文小标题]');
    expect(digest).toContain('第一节');
    expect(digest).toContain('[结尾段落]');
    expect(digest.length).toBeLessThan(text.length);
  });

  it('没有小标题的长文也能降级处理', () => {
    const text = '正文内容。'.repeat(1200);
    const digest = buildReviewDigest(text);
    expect(digest).not.toContain('[全文小标题]');
    expect(digest).toContain('[结尾段落]');
    expect(digest.length).toBeGreaterThan(1500);
  });
});
