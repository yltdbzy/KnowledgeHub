import { describe, expect, it } from 'vitest';
import { sanitizeCitations } from './ai-answer';

describe('sanitizeCitations', () => {
  it('保留范围内的编号', () => {
    const result = sanitizeCitations('结论 [1]，依据 [2]。', 3);
    expect(result.valid).toBe(2);
    expect(result.removed).toBe(0);
    expect(result.text).toContain('[1]');
    expect(result.text).toContain('[2]');
  });

  it('删除越界编号并计数', () => {
    const result = sanitizeCitations('结论 [1]，臆造 [7]。', 2);
    expect(result.valid).toBe(1);
    expect(result.removed).toBe(1);
    expect(result.text).not.toContain('[7]');
  });

  it('没有来源时 [1] 也算越界', () => {
    const result = sanitizeCitations('随便引用 [1]。', 0);
    expect(result.valid).toBe(0);
    expect(result.removed).toBe(1);
    expect(result.text).toBe('随便引用。');
  });

  it('清理多余空行与连续空格', () => {
    const result = sanitizeCitations('第一行 [1]  \n\n\n\n第二行', 1);
    expect(result.text).toBe('第一行 [1]\n\n第二行');
  });
});
