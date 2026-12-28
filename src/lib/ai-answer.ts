/**
 * 模型回答里的引用编号校验：只保留 1..sourceCount 的 [n]，其余删除。
 * 纯函数，便于测试。
 */
export interface CitationCheck {
  text: string;
  removed: number;
  valid: number;
}

export function sanitizeCitations(answer: string, sourceCount: number): CitationCheck {
  let removed = 0;
  let valid = 0;
  const text = answer
    .replace(/\[(\d{1,3})\]/g, (match, raw: string) => {
      const n = Number(raw);
      if (n >= 1 && n <= sourceCount) {
        valid += 1;
        return match;
      }
      removed += 1;
      return '';
    })
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/ +([，。；：！？、）》])/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { text, removed, valid };
}
