/**
 * 知识检索的纯函数实现：不依赖 Supabase 与浏览器 API，便于单元测试。
 * 中文按二元组（bigram）切分，英文按词切分；打分使用 BM25。
 */

export interface KnowledgeDoc {
  id: string;
  title: string;
  summary: string;
  content: string;
  author_name: string;
  published_at: string | null;
}

export interface RankedDoc {
  doc: KnowledgeDoc;
  score: number;
}

const STOPWORDS = new Set([
  '的', '了', '和', '是', '在', '我', '也', '就', '都', '而', '及', '与', '着', '或', '一个', '我们', '你们',
  '他们', '这个', '那个', '可以', '如果', '因为', '所以', '但是', '然后', '已经', '还是', '没有', '什么',
  '怎么', '如何', '为什么', '哪些', '哪个', '请问', '介绍', '一下', '关于', '这', '那', '有', '不', '很',
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'is', 'are', 'for', 'on', 'with', 'how', 'what', 'why',
]);

/** 中英混排分词：英文按词、数字按串，中文按二元组切分 */
export function tokenize(text: string): string[] {
  const normalized = (text ?? '').toLowerCase();
  const tokens: string[] = [];
  const latin = normalized.match(/[a-z0-9_+#.]+/g) ?? [];

  for (const word of latin) {
    if (word.length > 1 && !STOPWORDS.has(word)) tokens.push(word);
  }

  const cjkRuns = normalized.match(/[\u4e00-\u9fff]+/g) ?? [];
  for (const run of cjkRuns) {
    if (run.length === 1) {
      if (!STOPWORDS.has(run)) tokens.push(run);
      continue;
    }
    for (let i = 0; i < run.length - 1; i += 1) {
      const gram = run.slice(i, i + 2);
      if (!STOPWORDS.has(gram)) tokens.push(gram);
    }
  }

  return tokens;
}

export function stripMarkdown(markdown: string): string {
  return (markdown ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** BM25 检索：标题权重 3、摘要权重 2、正文权重 1 */
export function rankDocuments(question: string, docs: KnowledgeDoc[], limit = 5): RankedDoc[] {
  const queryTerms = Array.from(new Set(tokenize(question)));
  if (!queryTerms.length || !docs.length) return [];

  const termCounts = docs.map((doc) => {
    const title = tokenize(doc.title);
    const summary = tokenize(doc.summary);
    const body = tokenize(doc.content);
    const counts = new Map<string, number>();
    const add = (tokens: string[], weight: number) => {
      for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + weight);
    };
    add(title, 3);
    add(summary, 2);
    add(body, 1);
    return { counts, length: title.length + summary.length + body.length };
  });

  const total = docs.length;
  const avgLength = termCounts.reduce((sum, item) => sum + item.length, 0) / total || 1;
  const k1 = 1.4;
  const b = 0.75;

  const result: RankedDoc[] = docs.map((doc, index) => {
    const { counts, length } = termCounts[index];
    let score = 0;
    for (const term of queryTerms) {
      const tf = counts.get(term) ?? 0;
      if (!tf) continue;
      let df = 0;
      for (const item of termCounts) if (item.counts.has(term)) df += 1;
      const idf = Math.log(1 + (total - df + 0.5) / (df + 0.5));
      score += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * length) / avgLength)));
    }
    return { doc, score };
  });

  return result
    .filter((item) => item.score > 0)
    .sort((left, right) => right.score - left.score)
    .slice(0, limit);
}

/** 从正文里截取与问题最相关的一段，用于来源展示 */
export function extractSnippet(content: string, question: string, maxLength = 160): string {
  const plain = stripMarkdown(content);
  if (plain.length <= maxLength) return plain;

  const terms = Array.from(new Set(tokenize(question)));
  const lower = plain.toLowerCase();
  let hit = -1;
  for (const term of terms) {
    const index = lower.indexOf(term);
    if (index >= 0 && (hit < 0 || index < hit)) hit = index;
  }
  if (hit < 0) return `${plain.slice(0, maxLength)}…`;

  const start = Math.max(hit - Math.floor(maxLength / 3), 0);
  const end = Math.min(start + maxLength, plain.length);
  return `${start > 0 ? '…' : ''}${plain.slice(start, end)}${end < plain.length ? '…' : ''}`;
}

/** 抽取式摘要：按句打分，取与关键词最相关的前几句 */
export function extractiveSummary(content: string, maxLength = 150): string {
  const plain = stripMarkdown(content);
  if (!plain) return '';
  if (plain.length <= maxLength) return plain;

  const sentences = plain
    .split(/(?<=[。！？!?；;])/)
    .map((item) => item.trim())
    .filter(Boolean);
  const freq = new Map<string, number>();
  for (const token of tokenize(plain)) freq.set(token, (freq.get(token) ?? 0) + 1);

  const scored = sentences.map((sentence, index) => {
    const tokens = Array.from(new Set(tokenize(sentence)));
    const score = tokens.reduce((sum, token) => sum + (freq.get(token) ?? 0), 0) / (tokens.length || 1);
    return { sentence, index, score };
  });

  const picked: { sentence: string; index: number }[] = [];
  let length = 0;
  for (const item of [...scored].sort((left, right) => right.score - left.score)) {
    if (length + item.sentence.length > maxLength) continue;
    picked.push(item);
    length += item.sentence.length;
    if (length >= maxLength * 0.8) break;
  }
  if (!picked.length) return `${plain.slice(0, maxLength)}…`;

  return picked
    .sort((left, right) => left.index - right.index)
    .map((item) => item.sentence)
    .join('');
}

/** 关键词提取：用于无大模型时的标签与标题建议 */
export function pickKeywords(content: string, limit = 6): string[] {
  const counts = new Map<string, number>();
  for (const token of tokenize(content)) {
    if (token.length < 2) continue;
    counts.set(token, (counts.get(token) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .filter(([, count]) => count > 1)
    .sort((left, right) => right[1] - left[1])
    .slice(0, limit)
    .map(([token]) => token);
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (!normA || !normB) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}
