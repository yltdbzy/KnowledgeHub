/**
 * 标题提取与锚点生成：与 renderMarkdown 使用同一套规则，保证目录跳转与正文标题一致。
 * 纯函数，便于单元测试。
 */

export interface TocItem {
  id: string;
  text: string;
  level: number;
}

/** 去掉标题里的行内 Markdown 记号，保留可读文本 */
export function stripInlineMarkup(text: string): string {
  return (text ?? '')
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_match, target: string, label?: string) => label ?? target)
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/[_~]/g, '')
    .trim();
}

/**
 * 生成标题锚点：中文标题保留汉字，英文转小写，空格转连字符；
 * 重复标题依次追加 -2、-3，与正文中的 id 保持一致。
 */
export function headingId(text: string, index: number, used: Map<string, number>): string {
  const slug = stripInlineMarkup(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-');

  const base = slug ? `h-${slug}` : `h-${index + 1}`;
  const seen = used.get(base) ?? 0;
  used.set(base, seen + 1);
  return seen === 0 ? base : `${base}-${seen + 1}`;
}

/** 按 Markdown 源码顺序提取 1~3 级标题，跳过代码块 */
export function extractHeadings(markdown: string): TocItem[] {
  const lines = (markdown ?? '').replace(/\r\n/g, '\n').split('\n');
  const used = new Map<string, number>();
  const items: TocItem[] = [];
  let inCode = false;
  let index = 0;

  for (const rawLine of lines) {
    if (rawLine.trim().startsWith('```')) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;

    const match = rawLine.match(/^(#{1,3})\s+(.*)$/);
    if (!match) continue;

    const text = stripInlineMarkup(match[2]);
    items.push({ id: headingId(match[2], index, used), text, level: match[1].length });
    index += 1;
  }

  return items;
}

/** 正文中是否含有可用于目录的标题 */
export function hasHeadings(markdown: string): boolean {
  return extractHeadings(markdown).length > 0;
}
