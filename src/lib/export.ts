/**
 * 导出：把文章转回带 front matter 的 Markdown，或打包成 JSON 备份。
 * 除 downloadText 外均为纯函数。
 */

export interface ExportableArticle {
  title: string;
  summary: string;
  content: string;
  status: string;
  created_at: string;
  published_at: string | null;
  cover_url?: string | null;
  category_name?: string | null;
  tag_names?: string[];
  author_name?: string;
}

function quoteIfNeeded(value: string): string {
  return /[:#\n]/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value;
}

export function buildFrontMatter(article: ExportableArticle): string {
  const lines = ['---', `title: ${quoteIfNeeded(article.title)}`];
  if (article.summary) lines.push(`summary: ${quoteIfNeeded(article.summary)}`);
  if (article.category_name) lines.push(`category: ${quoteIfNeeded(article.category_name)}`);
  if (article.tag_names?.length) lines.push(`tags: [${article.tag_names.join(', ')}]`);
  if (article.cover_url) lines.push(`cover: ${article.cover_url}`);
  lines.push(`status: ${article.status}`);
  lines.push(`date: ${article.published_at ?? article.created_at}`);
  lines.push('---', '');
  return lines.join('\n');
}

export function articleToMarkdown(article: ExportableArticle): string {
  return `${buildFrontMatter(article)}\n# ${article.title}\n\n${article.content}\n`;
}

/** 文件名安全化：去掉路径分隔符与 Windows 保留字符 */
export function safeFileName(text: string, fallback = 'knowledgehub'): string {
  const cleaned = (text ?? '')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  return cleaned || fallback;
}

export interface ExportBundle {
  exportedAt: string;
  app: string;
  version: number;
  articles: ExportableArticle[];
}

export function buildExportBundle(articles: ExportableArticle[]): ExportBundle {
  return { exportedAt: new Date().toISOString(), app: 'KnowledgeHub', version: 1, articles };
}

export function bundleToJson(articles: ExportableArticle[]): string {
  return JSON.stringify(buildExportBundle(articles), null, 2);
}

/** 浏览器端触发下载；SSR / 测试环境直接返回 false */
export function downloadText(filename: string, text: string, mime = 'text/markdown;charset=utf-8'): boolean {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) return false;
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  return true;
}
