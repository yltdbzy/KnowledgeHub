import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import PageMeta from '@/components/common/PageMeta';
import { useAuth } from '@/contexts/AuthContext';
import { articleToMarkdown, bundleToJson, downloadText, safeFileName } from '@/lib/export';
import { parseNote } from '@/lib/importer';
import {
  collectArticlesForExport,
  createArticle,
  createTag,
  getCategoryStats,
  listAllTags,
  setArticleTags,
} from '@/services/api';

type Tab = 'import' | 'export';

interface DraftItem {
  key: string;
  fileName: string;
  title: string;
  summary: string;
  content: string;
  tags: string[];
  category: string | null;
  selected: boolean;
  error: string | null;
}

interface ImportResult {
  key: string;
  title: string;
  articleId: string | null;
  message: string;
}

const ACCEPT = '.md,.markdown,.txt,.mdown';

export default function ImportPage() {
  const { user } = useAuth();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [tab, setTab] = useState<Tab>('import');
  const [items, setItems] = useState<DraftItem[]>([]);
  const [results, setResults] = useState<ImportResult[]>([]);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [dragging, setDragging] = useState(false);

  const selectedCount = useMemo(() => items.filter((item) => item.selected && !item.error).length, [items]);

  const addFiles = async (files: FileList | File[]) => {
    const list = Array.from(files).filter((file) => /\.(md|markdown|txt|mdown)$/i.test(file.name));
    if (!list.length) {
      toast.error('请选择 .md / .markdown / .txt 文件');
      return;
    }

    const parsed: DraftItem[] = [];
    for (const file of list) {
      try {
        const raw = await file.text();
        const note = parseNote(file.name, raw);
        parsed.push({
          key: `${file.name}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          fileName: file.name,
          title: note.title,
          summary: note.summary,
          content: note.content,
          tags: note.tags,
          category: note.category,
          selected: note.content.trim().length > 0,
          error: note.content.trim().length ? null : '正文为空，已跳过',
        });
      } catch (error) {
        console.error('解析文件失败:', error);
        parsed.push({
          key: `${file.name}-${Date.now()}`,
          fileName: file.name,
          title: file.name,
          summary: '',
          content: '',
          tags: [],
          category: null,
          selected: false,
          error: '读取失败，可能不是 UTF-8 文本',
        });
      }
    }

    setItems((current) => [...current, ...parsed]);
    setResults([]);
  };

  const runImport = async () => {
    if (!user || !selectedCount) return;
    setImporting(true);
    const nextResults: ImportResult[] = [];

    try {
      const [allTags, categories] = await Promise.all([listAllTags(), getCategoryStats()]);
      const tagMap = new Map(allTags.map((tag) => [tag.name, tag.id]));
      const categoryMap = new Map(categories.map((category) => [category.name, category.id]));

      for (const item of items) {
        if (!item.selected || item.error) continue;
        try {
          const tagIds: string[] = [];
          for (const name of item.tags) {
            let tagId = tagMap.get(name);
            if (!tagId) {
              try {
                tagId = await createTag(name);
                tagMap.set(name, tagId);
              } catch {
                tagId = (await listAllTags()).find((tag) => tag.name === name)?.id;
              }
            }
            if (tagId) tagIds.push(tagId);
          }

          const categoryId = item.category ? categoryMap.get(item.category) ?? null : null;
          const articleId = await createArticle({
            title: item.title,
            summary: item.summary,
            content: item.content,
            status: 'draft',
            category_id: categoryId,
          });
          if (tagIds.length) await setArticleTags(articleId, tagIds);

          nextResults.push({
            key: item.key,
            title: item.title,
            articleId,
            message: categoryId ? '已存为草稿' : '已存为草稿（分类未匹配）',
          });
          setItems((current) => current.map((row) => (row.key === item.key ? { ...row, selected: false } : row)));
        } catch (error) {
          console.error('导入失败:', item.fileName, error);
          nextResults.push({ key: item.key, title: item.title, articleId: null, message: '导入失败，请重试' });
        }
      }

      setResults(nextResults);
      const ok = nextResults.filter((item) => item.articleId).length;
      toast.success(`已导入 ${ok} 篇草稿`);
    } catch (error) {
      console.error(error);
      toast.error('导入失败：请确认已执行最新数据库迁移');
    } finally {
      setImporting(false);
    }
  };

  const exportJson = async () => {
    if (!user) return;
    setExporting(true);
    try {
      const articles = await collectArticlesForExport(user.id);
      if (!articles.length) {
        toast.error('还没有可导出的文章');
        return;
      }
      downloadText(`${safeFileName('knowledgehub-export')}-${new Date().toISOString().slice(0, 10)}.json`, bundleToJson(articles), 'application/json;charset=utf-8');
      try {
        window.localStorage.setItem('kh-last-backup', new Date().toISOString().slice(0, 16).replace('T', ' '));
      } catch {
        /* 隐私模式下写不了 localStorage，忽略即可 */
      }
      toast.success(`已导出 ${articles.length} 篇文章（JSON）`);
    } catch (error) {
      console.error(error);
      toast.error('导出失败，请稍后重试');
    } finally {
      setExporting(false);
    }
  };

  const exportMarkdown = async () => {
    if (!user) return;
    setExporting(true);
    try {
      const articles = await collectArticlesForExport(user.id);
      if (!articles.length) {
        toast.error('还没有可导出的文章');
        return;
      }
      const merged = articles.map((article) => articleToMarkdown(article)).join('\n\n---\n\n');
      downloadText(
        `${safeFileName('knowledgehub-export')}-${new Date().toISOString().slice(0, 10)}.md`,
        `<!-- KnowledgeHub 导出：${articles.length} 篇 -->\n\n${merged}`,
      );
      toast.success(`已导出 ${articles.length} 篇文章（Markdown）`);
    } catch (error) {
      console.error(error);
      toast.error('导出失败，请稍后重试');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="px-6 py-10 md:px-14 md:py-16">
      <PageMeta title="导入与导出 · KnowledgeHub" description="批量导入 Markdown 笔记，导出自己的知识库备份" />
      <div className="border-b border-border pb-5">
        <p className="sig-index">DATA PORTABILITY</p>
        <h1 className="sig-serif mt-2 text-balance text-[clamp(1.6rem,2.6vw,2.2rem)] leading-tight">导入与导出</h1>
        <p className="mt-3 max-w-[44em] text-sm leading-7 text-muted-foreground text-pretty">
          把本地 Markdown 笔记批量搬进来，或者把自己的知识库完整带走。导入一律先存为草稿，确认后再发布。
        </p>
      </div>

      <div className="mt-6 flex items-center gap-6 border-b border-border">
        {(['import', 'export'] as Tab[]).map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`-mb-px border-b-2 pb-2.5 text-sm ${
              tab === key ? 'border-accent text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            {key === 'import' ? '批量导入' : '导出备份'}
          </button>
        ))}
      </div>

      {tab === 'import' ? (
        <section className="mt-8 grid gap-8 md:grid-cols-[minmax(0,1fr)_16rem] md:gap-12">
          <div className="min-w-0">
            <div
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDragging(false);
                void addFiles(event.dataTransfer.files);
              }}
              className={`border border-dashed px-6 py-10 text-center transition-colors ${
                dragging ? 'border-primary bg-secondary' : 'border-border bg-card'
              }`}
            >
              <p className="sig-serif text-lg">把 Markdown 文件拖到这里</p>
              <p className="mt-2 text-sm text-muted-foreground">
                支持 .md / .markdown / .txt，可一次选多个；解析 front matter 里的 title、tags、category。
              </p>
              <input
                ref={fileRef}
                type="file"
                multiple
                accept={ACCEPT}
                className="hidden"
                onChange={(event) => {
                  if (event.target.files) void addFiles(event.target.files);
                  event.target.value = '';
                }}
              />
              <button type="button" onClick={() => fileRef.current?.click()} className="sig-btn sig-btn-ghost mt-4">
                选择文件
              </button>
            </div>

            {items.length ? (
              <div className="mt-6 border border-border bg-card">
                <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3 text-xs text-muted-foreground">
                  <span>
                    已解析 {items.length} 个文件，选中 {selectedCount} 个
                  </span>
                  <button
                    type="button"
                    onClick={() => setItems([])}
                    className="underline-offset-4 hover:underline"
                  >
                    清空列表
                  </button>
                </div>
                <ul className="divide-y divide-border">
                  {items.map((item) => (
                    <li key={item.key} className="px-4 py-3">
                      <div className="flex items-start gap-3">
                        <input
                          type="checkbox"
                          checked={item.selected}
                          disabled={Boolean(item.error)}
                          onChange={(event) =>
                            setItems((current) =>
                              current.map((row) => (row.key === item.key ? { ...row, selected: event.target.checked } : row)),
                            )
                          }
                          className="mt-1 h-4 w-4 shrink-0"
                          aria-label={`选择 ${item.title}`}
                        />
                        <div className="min-w-0 flex-1">
                          <p className="sig-serif truncate text-base">{item.title}</p>
                          <p className="mt-1 truncate text-xs text-muted-foreground">
                            {item.fileName}
                            {item.category ? ` · 分类 ${item.category}` : ' · 未分类'}
                            {item.tags.length ? ` · 标签 ${item.tags.join('、')}` : ''}
                          </p>
                          {item.error ? <p className="mt-1 text-xs text-destructive">{item.error}</p> : null}
                        </div>
                        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                          {item.content.length} 字
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
                <div className="flex items-center justify-between gap-3 border-t border-border px-4 py-3">
                  <p className="text-xs text-muted-foreground">导入后统一存为草稿，可在个人主页继续编辑。</p>
                  <button
                    type="button"
                    onClick={runImport}
                    disabled={!selectedCount || importing}
                    className="sig-btn sig-btn-primary disabled:opacity-60"
                  >
                    {importing ? '导入中…' : `导入 ${selectedCount} 篇`}
                  </button>
                </div>
              </div>
            ) : null}

            {results.length ? (
              <div className="mt-6 border border-border bg-card px-4 py-4">
                <p className="sig-serif text-base">导入结果</p>
                <ul className="mt-3 space-y-2 text-sm">
                  {results.map((item) => (
                    <li key={item.key} className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="min-w-0 truncate">{item.title}</span>
                      <span className="flex shrink-0 items-center gap-3 text-xs text-muted-foreground">
                        {item.message}
                        {item.articleId ? (
                          <Link to={`/editor/${item.articleId}`} className="text-primary underline-offset-4 hover:underline">
                            去编辑
                          </Link>
                        ) : null}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>

          <aside className="min-w-0 space-y-6">
            <div className="border border-border bg-card p-5 text-xs leading-6 text-muted-foreground">
              <p className="text-foreground">导入规则</p>
              <p className="mt-2">有 front matter 时优先用它；否则用首个 H1 当标题，再从文件名回退。</p>
              <p className="mt-2">摘要取 front matter 的 summary，或正文首段的前 140 字。</p>
              <p className="mt-2">标签不存在会自动创建；分类只匹配已有分类，不会擅自新建。</p>
              <p className="mt-2">正文为空的文件会被标红并跳过。</p>
            </div>
            <div className="border border-border bg-muted p-5 text-xs leading-6 text-muted-foreground">
              <p className="text-foreground">front matter 示例</p>
              <pre className="mt-2 overflow-x-auto whitespace-pre-wrap font-mono text-[11px] leading-6 text-foreground/80">{'---\ntitle: 卡片笔记法\ntags: [笔记, 方法]\ncategory: 方法\n---'}</pre>
            </div>
          </aside>
        </section>
      ) : (
        <section className="mt-8 grid gap-8 md:grid-cols-[minmax(0,1fr)_16rem] md:gap-12">
          <div className="min-w-0 space-y-4">
            <div className="border border-border bg-card p-6">
              <p className="sig-serif text-lg">导出全部文章</p>
              <p className="mt-2 text-sm leading-7 text-muted-foreground text-pretty">
                包含已发布与草稿，附带分类、标签、封面和日期。JSON 适合再导入或程序处理，Markdown 适合放进 Obsidian 等本地工具。
              </p>
              <div className="mt-4 flex flex-wrap gap-3">
                <button type="button" onClick={exportJson} disabled={exporting} className="sig-btn sig-btn-primary disabled:opacity-60">
                  {exporting ? '导出中…' : '导出 JSON'}
                </button>
                <button type="button" onClick={exportMarkdown} disabled={exporting} className="sig-btn sig-btn-ghost disabled:opacity-60">
                  导出 Markdown 合集
                </button>
              </div>
            </div>

            <div className="border border-border bg-card p-6">
              <p className="sig-serif text-lg">单篇导出</p>
              <p className="mt-2 text-sm leading-7 text-muted-foreground">
                在文章详情页底部点「导出 Markdown」，可只导出当前这篇。
              </p>
            </div>
          </div>

          <aside className="min-w-0 space-y-6">
            <div className="border border-border bg-muted p-5 text-xs leading-6 text-muted-foreground">
              <p className="text-foreground">备份建议</p>
              <p className="mt-2">每月导出一次 JSON 存放在本地或私有仓库，避免只依赖线上数据库。</p>
              <p className="mt-2">导出的 Markdown 可以直接再导入回来，标题、标签、分类都会保留。</p>
            </div>
          </aside>
        </section>
      )}
    </div>
  );
}
