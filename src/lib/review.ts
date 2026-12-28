import { stripMarkdown } from './retrieval';

/**
 * 把文章正文整理成给「AI 点评」用的摘要。
 * 短文原样送入；长文用「开头 + 全篇小标题 + 尾段」拼起来，
 * 让点评能看到全文结构，而不是只评价引言。
 */
export function buildReviewDigest(content: string): string {
  const plain = stripMarkdown(content).trim();
  if (plain.length <= 3200) return plain;
  const headings = (content.match(/^#{1,4}[ \t]+.+$/gm) ?? [])
    .map((line) => line.replace(/^#{1,4}[ \t]+/, '').trim())
    .filter(Boolean)
    .slice(0, 10);
  const head = plain.slice(0, 1400);
  const tail = plain.slice(-500);
  const outline = headings.length ? '\n\n[全文小标题] ' + headings.join(' / ') : '';
  return head + outline + '\n\n[结尾段落] ' + tail;
}
