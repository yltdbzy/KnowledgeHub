/**
 * Markdown / 纯文本导入解析：支持 YAML front matter，标题回退到首个 H1 或文件名。
 * 纯函数，便于单元测试。
 */

export interface ParsedNote {
  fileName: string;
  title: string;
  summary: string;
  content: string;
  tags: string[];
  category: string | null;
}

export interface FrontMatterResult {
  meta: Record<string, string>;
  body: string;
}

const FRONT_MATTER_KEYS = ['title', 'summary', 'tags', 'category', 'date', 'cover'];

function unquote(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function normalize(raw: string): string {
  return (raw ?? '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
}

/** 拆出 front matter：--- 开头，遇到下一个 --- 或 ... 结束 */
export function splitFrontMatter(raw: string): FrontMatterResult {
  const text = normalize(raw);
  const lines = text.split('\n');

  if (lines[0]?.trim() !== '---') return { meta: {}, body: text };

  let end = -1;
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (line === '---' || line === '...') {
      end = i;
      break;
    }
  }
  if (end < 0) return { meta: {}, body: text };

  const meta: Record<string, string> = {};
  for (const line of lines.slice(1, end)) {
    const match = line.match(/^([A-Za-z_\u4e00-\u9fff][\w\u4e00-\u9fff-]*)\s*:\s*(.*)$/);
    if (!match) continue;
    const key = match[1].toLowerCase();
    if (!FRONT_MATTER_KEYS.includes(key) && key !== '分类' && key !== '标签') continue;
    meta[key] = unquote(match[2]);
  }

  return { meta, body: lines.slice(end + 1).join('\n') };
}

function stripMarkup(text: string): string {
  return text
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, target: string, label?: string) => label ?? target)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 把 tags 字段拆成数组：支持 [a, b]、a,b、a、b 三种写法 */
export function splitTags(value: string | undefined): string[] {
  if (!value) return [];
  const cleaned = value.replace(/^\[|\]$/g, '');
  return Array.from(
    new Set(
      cleaned
        .split(/[,，、;；\s]+/)
        .map((item) => unquote(item).trim())
        .filter((item) => item.length > 0 && item.length <= 24),
    ),
  ).slice(0, 8);
}

function baseName(fileName: string): string {
  return fileName.replace(/\.[^./\\]+$/, '').replace(/[_]+/g, ' ').trim();
}

function firstParagraph(body: string): string {
  const blocks = body.split(/\n\s*\n/);
  for (const block of blocks) {
    const line = block.trim();
    if (!line || line.startsWith('#') || line.startsWith('![')) continue;
    return stripMarkup(line).slice(0, 140);
  }
  return '';
}

export function parseNote(fileName: string, raw: string): ParsedNote {
  const { meta, body } = splitFrontMatter(raw);
  const lines = body.split('\n');

  let titleFromHeading = '';
  let headingLine = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(/^#\s+(.+)$/);
    if (match) {
      titleFromHeading = stripMarkup(match[1]);
      headingLine = i;
      break;
    }
  }

  const title = (meta.title || titleFromHeading || baseName(fileName)).trim().slice(0, 120);

  let content = body;
  if (!meta.title && headingLine >= 0 && titleFromHeading === title) {
    content = [...lines.slice(0, headingLine), ...lines.slice(headingLine + 1)].join('\n');
  }
  content = content.replace(/^\s+/, '').replace(/\s+$/, '');

  return {
    fileName,
    title: title || '未命名笔记',
    summary: (meta.summary || firstParagraph(content)).slice(0, 200),
    content,
    tags: splitTags(meta.tags ?? meta['标签']),
    category: (meta.category ?? meta['分类'] ?? '').trim() || null,
  };
}
