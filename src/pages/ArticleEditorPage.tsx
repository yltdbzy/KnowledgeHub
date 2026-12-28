import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/db/supabase';
import {
  clearDraft,
  hasDraftContent,
  readDraft,
  serializeSnapshot,
  writeDraft,
  type EditorDraft,
} from '@/lib/editor-draft';
import { plainSummary, renderMarkdown } from '@/lib/markdown';
import { suggestSummary, suggestTags, suggestTitle } from '@/services/ai';
import {
  createArticle,
  createTag,
  getArticle,
  getArticleTagIds,
  getCategoryStats,
  listAllTags,
  setArticleTags,
  updateArticle,
} from '@/services/api';
import type { CategoryStat, TagStat } from '@/types/types';

type EditorMode = 'write' | 'preview';
type AiTask = 'summary' | 'title' | 'tags' | null;

export default function ArticleEditorPage() {
  const { id } = useParams<{ id: string }>();
  const isEditing = Boolean(id);
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [title, setTitle] = useState(() => (id ? '' : searchParams.get('title') ?? ''));
  const [summary, setSummary] = useState('');
  const [content, setContent] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [coverUrl, setCoverUrl] = useState('');
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [categories, setCategories] = useState<CategoryStat[]>([]);
  const [tags, setTags] = useState<TagStat[]>([]);
  const [newTag, setNewTag] = useState('');
  const [mode, setMode] = useState<EditorMode>('write');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<'draft' | 'published' | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [aiTask, setAiTask] = useState<AiTask>(null);
  const [titleSuggestions, setTitleSuggestions] = useState<string[]>([]);
  const [restoreCandidate, setRestoreCandidate] = useState<EditorDraft | null>(null);
  const [dirty, setDirty] = useState(false);
  const baselineRef = useRef('');

  useEffect(() => {
    if (!authLoading && !user) {
      navigate('/login', { state: { from: location.pathname }, replace: true });
    }
  }, [authLoading, user, navigate, location.pathname]);

  useEffect(() => {
    let active = true;
    setLoading(true);

    Promise.all([getCategoryStats(), listAllTags()])
      .then(async ([categoryStats, tagList]) => {
        if (!active) return;
        setCategories(categoryStats);
        setTags(tagList);

        if (id) {
          const [article, articleTagIds] = await Promise.all([getArticle(id), getArticleTagIds(id)]);
          if (!active) return;
          if (!article) {
            toast.error('文章不存在');
            navigate('/articles', { replace: true });
            return;
          }
          setTitle(article.title);
          setSummary(article.summary);
          setContent(article.content);
          setCategoryId(article.category_id ?? '');
          setCoverUrl(article.cover_url ?? '');
          setTagIds(articleTagIds);

          baselineRef.current = serializeSnapshot({
            title: article.title,
            summary: article.summary,
            content: article.content,
            categoryId: article.category_id ?? '',
            coverUrl: article.cover_url ?? '',
            tagIds: articleTagIds,
          });
          const localDraft = readDraft(id, window.localStorage);
          setRestoreCandidate(hasDraftContent(localDraft) ? localDraft : null);
        } else {
          const initialTitle = searchParams.get('title') ?? '';
          baselineRef.current = serializeSnapshot({
            title: initialTitle,
            summary: '',
            content: '',
            categoryId: '',
            coverUrl: '',
            tagIds: [],
          });
          const localDraft = readDraft(null, window.localStorage);
          setRestoreCandidate(hasDraftContent(localDraft) ? localDraft : null);
        }
      })
      .catch((error) => {
        console.error('加载编辑器数据失败:', error);
        toast.error('编辑器数据加载失败');
        if (active) setLoadError(error instanceof Error ? error.message : '未知错误');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [id, navigate]);

  const previewHtml = useMemo(() => renderMarkdown(content), [content]);

  // 本地自动保存：停笔 800ms 后写一份草稿，崩溃/误关窗口后还能恢复；同时维护「是否有未保存改动」
  useEffect(() => {
    if (loading || loadError) return;
    const snapshot = serializeSnapshot({ title, summary, content, categoryId, coverUrl, tagIds });
    setDirty(snapshot !== baselineRef.current);

    const timer = window.setTimeout(() => {
      if (!title.trim() && !summary.trim() && !content.trim()) return;
      writeDraft(id, { title, summary, content, categoryId, coverUrl, tagIds }, window.localStorage);
    }, 800);
    return () => window.clearTimeout(timer);
  }, [title, summary, content, categoryId, coverUrl, tagIds, loading, loadError, id]);

  // 有未保存改动时，关闭窗口/刷新前让浏览器拦一下
  useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  const toggleTag = (tagId: string) => {
    setTagIds((current) => (current.includes(tagId) ? current.filter((item) => item !== tagId) : [...current, tagId]));
  };

  const handleCreateTag = async () => {
    const name = newTag.trim();
    if (!name) return;
    try {
      const tagId = await createTag(name);
      const refreshed = await listAllTags();
      setTags(refreshed);
      setTagIds((current) => (current.includes(tagId) ? current : [...current, tagId]));
      setNewTag('');
      toast.success(`已添加标签「${name}」`);
    } catch (error) {
      console.error(error);
      toast.error('标签创建失败');
    }
  };

  const uploadCover = async (file: File) => {
    if (!user) return;
    if (!file.type.startsWith('image/')) {
      toast.error('请选择图片文件');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      toast.error('封面图片不能超过 2MB');
      return;
    }
    setUploading(true);
    try {
      const path = `${user.id}/${Date.now()}-${file.name.replace(/[^\w.-]/g, '_')}`;
      const { error } = await supabase.storage.from('covers').upload(path, file, { upsert: true });
      if (error) throw error;
      const { data } = supabase.storage.from('covers').getPublicUrl(path);
      setCoverUrl(data.publicUrl);
      toast.success('封面已上传');
    } catch (error) {
      console.error(error);
      toast.error('上传失败：需要先执行迁移创建 covers 桶，或改用图片外链');
    } finally {
      setUploading(false);
    }
  };

  const runAi = async (task: Exclude<AiTask, null>) => {
    if (!content.trim() && task !== 'summary') {
      toast.error('先写一点正文，再让 AI 提建议');
      return;
    }
    setAiTask(task);
    try {
      if (task === 'summary') {
        const result = await suggestSummary(content);
        setSummary(result.text.slice(0, 200));
        toast.success(result.usedLlm ? 'AI 摘要已填入' : '已按正文生成摘要（未配置大模型）');
      } else if (task === 'title') {
        const result = await suggestTitle(content);
        const list = result.text
          .split('\n')
          .map((line) => line.replace(/^[-\d.、\s]+/, '').trim())
          .filter(Boolean)
          .slice(0, 3);
        setTitleSuggestions(list.length ? list : [result.text]);
        toast.success(result.usedLlm ? '已生成标题候选' : '已按关键词给出标题建议');
      } else {
        const result = await suggestTags(
          content,
          tags.map((tag) => tag.name),
        );
        const names = result.text
          .split(/[、,，\s]+/)
          .map((name) => name.trim())
          .filter((name) => name.length >= 1 && name.length <= 24)
          .slice(0, 5);

        const nextTags = [...tags];
        const resolved: string[] = [];
        for (const name of names) {
          let tag = nextTags.find((item) => item.name === name);
          if (!tag) {
            try {
              const tagId = await createTag(name);
              tag = { id: tagId, name, article_count: 0 };
              nextTags.push(tag);
            } catch {
              continue;
            }
          }
          resolved.push(tag.id);
        }
        if (nextTags.length !== tags.length) setTags(nextTags);
        setTagIds((current) => Array.from(new Set([...current, ...resolved])));
        toast.success(result.usedLlm ? `已推荐 ${resolved.length} 个标签` : `已按关键词补充 ${resolved.length} 个标签`);
      }
    } catch (error) {
      console.error(error);
      toast.error('AI 建议生成失败');
    } finally {
      setAiTask(null);
    }
  };

  const applyRestore = () => {
    if (!restoreCandidate) return;
    setTitle(restoreCandidate.title);
    setSummary(restoreCandidate.summary);
    setContent(restoreCandidate.content);
    setCategoryId(restoreCandidate.categoryId);
    setCoverUrl(restoreCandidate.coverUrl);
    setTagIds(restoreCandidate.tagIds);
    setRestoreCandidate(null);
    toast.success('已恢复本地草稿，记得保存或发布');
  };

  const dismissRestore = () => {
    clearDraft(id, window.localStorage);
    clearDraft(null, window.localStorage);
    setRestoreCandidate(null);
    toast.message('已丢弃本地草稿');
  };

  const save = async (status: 'draft' | 'published') => {
    if (!user) return;
    if (!title.trim()) {
      toast.error('请先填写标题');
      return;
    }
    if (!content.trim()) {
      toast.error('正文不能为空');
      return;
    }

    setSaving(status);
    const payload = {
      title: title.trim(),
      summary: (summary.trim() || plainSummary(content, 140)).slice(0, 200),
      content,
      status,
      category_id: categoryId || null,
      cover_url: coverUrl.trim() || null,
    };

    try {
      let articleId = id;
      if (isEditing && id) {
        await updateArticle(id, payload);
      } else {
        articleId = await createArticle(payload);
      }
      if (articleId) await setArticleTags(articleId, tagIds);

      // 保存成功后清掉本地草稿，避免下次打开时误提示「恢复到旧版本」
      clearDraft(id, window.localStorage);
      clearDraft(null, window.localStorage);
      baselineRef.current = serializeSnapshot({
        title: title.trim(),
        summary,
        content,
        categoryId,
        coverUrl,
        tagIds,
      });
      setDirty(false);
      setRestoreCandidate(null);

      toast.success(status === 'draft' ? '草稿已保存' : '文章已发布');
      navigate(status === 'draft' ? '/profile' : `/articles/${articleId}`, { replace: true });
    } catch (error) {
      console.error(error);
      const message = error instanceof Error ? error.message : '';
      toast.error(/cover_url/.test(message) ? '保存失败：请先执行封面字段迁移' : '保存失败，请重试');
    } finally {
      setSaving(null);
    }
  };

  if (loading) {
    return (
      <div className="px-6 py-16 md:px-14">
        <div className="h-10 w-1/2 animate-pulse bg-muted" />
        <div className="mt-6 h-80 animate-pulse bg-muted" />
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="px-6 py-20 text-center md:px-14">
        <p className="sig-index">LOAD FAILED</p>
        <h1 className="sig-serif mt-3 text-2xl">编辑器数据加载失败</h1>
        <p className="mt-3 text-sm text-muted-foreground">分类、标签或文章内容没取到，先不要输入，避免覆盖原有内容。</p>
        <p className="mt-1 break-all text-xs text-muted-foreground">{loadError}</p>
        <div className="mt-6 flex justify-center gap-3">
          <button type="button" onClick={() => window.location.reload()} className="sig-btn sig-btn-primary">
            重新加载
          </button>
          <Link to="/articles" className="sig-btn sig-btn-ghost">
            返回列表
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="px-6 py-10 md:px-14 md:py-14">
      {restoreCandidate ? (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border border-primary/40 bg-secondary px-4 py-3 text-sm">
          <span>
            发现一份 {Math.max(1, Math.round((Date.now() - restoreCandidate.savedAt) / 60000))} 分钟前的本地草稿（没有保存到云端），要恢复吗？
          </span>
          <div className="flex shrink-0 gap-2">
            <button type="button" onClick={applyRestore} className="sig-btn sig-btn-primary">
              恢复草稿
            </button>
            <button type="button" onClick={dismissRestore} className="sig-btn sig-btn-ghost">
              丢弃
            </button>
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-5">
        <div className="min-w-0">
          <p className="sig-index">{isEditing ? 'EDIT NOTE' : 'NEW NOTE'}</p>
          <h1 className="sig-serif mt-2 text-balance text-[clamp(1.5rem,2.4vw,2rem)] leading-tight">
            {isEditing ? '编辑文章' : '写新文章'}
          </h1>
        </div>
        {/* 小屏上标题与操作按钮并排会挤，按钮改为整行右对齐并允许换行 */}
        <div className="flex w-full shrink-0 flex-wrap items-center justify-end gap-2 md:w-auto md:gap-3">
          <Link
            to={id ? `/articles/${id}` : '/articles'}
            className="sig-btn sig-btn-ghost"
            onClick={(event) => {
              if (dirty && !window.confirm('有未保存的修改，确定离开？')) event.preventDefault();
            }}
          >
            取消
          </Link>
          <button
            type="button"
            onClick={() => save('draft')}
            disabled={saving !== null}
            className="sig-btn sig-btn-ghost disabled:opacity-60"
          >
            {saving === 'draft' ? '保存中…' : '存为草稿'}
          </button>
          <button
            type="button"
            onClick={() => save('published')}
            disabled={saving !== null}
            className="sig-btn sig-btn-primary disabled:opacity-60"
          >
            {saving === 'published' ? '发布中…' : '发布'}
          </button>
        </div>
      </div>

      <div className="mt-6 grid gap-8 md:grid-cols-[minmax(0,1fr)_18rem] md:gap-10">
        <div className="min-w-0">
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={120}
            placeholder="文章标题"
            className="sig-serif w-full border-0 border-b border-border bg-transparent pb-3 text-[clamp(1.4rem,2.4vw,2rem)] leading-tight outline-none focus:border-primary"
            aria-label="文章标题"
          />
          {titleSuggestions.length ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted-foreground">标题候选：</span>
              {titleSuggestions.map((candidate) => (
                <button
                  key={candidate}
                  type="button"
                  onClick={() => {
                    setTitle(candidate.slice(0, 120));
                    setTitleSuggestions([]);
                  }}
                  className="sig-chip"
                >
                  {candidate}
                </button>
              ))}
            </div>
          ) : null}
          <textarea
            value={summary}
            onChange={(event) => setSummary(event.target.value)}
            maxLength={200}
            rows={2}
            placeholder="摘要（可选，留空将自动截取正文开头）"
            className="mt-4 w-full resize-none border border-input bg-card px-3 py-2 text-sm leading-7 outline-none focus:border-primary"
            aria-label="摘要"
          />

          <div className="mt-5 flex items-center gap-4 border-b border-border">
            <button
              type="button"
              onClick={() => setMode('write')}
              className={`-mb-px border-b-2 pb-2.5 text-sm ${
                mode === 'write' ? 'border-accent text-foreground' : 'border-transparent text-muted-foreground'
              }`}
            >
              编辑
            </button>
            <button
              type="button"
              onClick={() => setMode('preview')}
              className={`-mb-px border-b-2 pb-2.5 text-sm ${
                mode === 'preview' ? 'border-accent text-foreground' : 'border-transparent text-muted-foreground'
              }`}
            >
              预览
            </button>
            <span className="ml-auto pb-2.5 text-xs text-muted-foreground">支持 Markdown</span>
          </div>

          {mode === 'write' ? (
            <textarea
              value={content}
              onChange={(event) => setContent(event.target.value)}
              rows={22}
              placeholder={'# 小标题\n\n正文段落，支持 **加粗**、*斜体*、`行内代码`、列表与引用。'}
              className="mt-4 w-full resize-y border border-input bg-card px-4 py-4 font-mono text-[15px] leading-7 outline-none focus:border-primary"
              aria-label="正文"
            />
          ) : (
            <div className="sig-prose mt-6 min-h-64 border border-border bg-card px-5 py-6">
              {content.trim() ? (
                <div dangerouslySetInnerHTML={{ __html: previewHtml }} />
              ) : (
                <p className="text-muted-foreground">还没有正文内容，切回「编辑」写点东西。</p>
              )}
            </div>
          )}
        </div>

        <aside className="min-w-0 space-y-6">
          <div className="border border-border bg-card p-5">
            <label htmlFor="category" className="text-xs text-muted-foreground">
              分类（一篇文章只归一个）
            </label>
            <select
              id="category"
              value={categoryId}
              onChange={(event) => setCategoryId(event.target.value)}
              className="mt-2 h-10 w-full rounded-sm border border-input bg-background px-2 text-sm outline-none focus:border-primary"
            >
              <option value="">未分类</option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
          </div>

          <div className="border border-border bg-card p-5">
            <p className="text-xs text-muted-foreground">封面（可选）</p>
            {coverUrl ? (
              <figure className="sig-plate mt-3 aspect-[16/9]">
                <img src={coverUrl} alt="封面预览" />
              </figure>
            ) : null}
            <input
              value={coverUrl}
              onChange={(event) => setCoverUrl(event.target.value)}
              placeholder="图片地址 https://…"
              className="mt-3 h-10 w-full rounded-sm border border-input bg-background px-2 text-sm outline-none focus:border-primary"
              aria-label="封面图片地址"
            />
            <div className="mt-3 flex items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void uploadCover(file);
                  event.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={uploading}
                className="sig-btn sig-btn-ghost px-3 text-xs disabled:opacity-60"
              >
                {uploading ? '上传中…' : '上传图片'}
              </button>
              {coverUrl ? (
                <button
                  type="button"
                  onClick={() => setCoverUrl('')}
                  className="text-xs text-muted-foreground underline-offset-4 hover:text-destructive hover:underline"
                >
                  移除
                </button>
              ) : null}
            </div>
            <p className="mt-2 text-[11px] leading-5 text-muted-foreground">支持 JPG/PNG/WebP，2MB 以内。</p>
          </div>

          <div className="border border-border bg-card p-5">
            <p className="text-xs text-muted-foreground">标签（可多选）</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {tags.map((tag) => {
                const active = tagIds.includes(tag.id);
                return (
                  <button
                    key={tag.id}
                    type="button"
                    onClick={() => toggleTag(tag.id)}
                    aria-pressed={active}
                    className={`sig-chip ${active ? 'border-primary bg-secondary text-primary' : ''}`}
                  >
                    {tag.name}
                  </button>
                );
              })}
            </div>
            <div className="mt-4 flex gap-2">
              <input
                value={newTag}
                onChange={(event) => setNewTag(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    void handleCreateTag();
                  }
                }}
                maxLength={24}
                placeholder="新标签名"
                className="h-10 min-w-0 flex-1 rounded-sm border border-input bg-background px-2 text-sm outline-none focus:border-primary"
                aria-label="新标签名"
              />
              <button type="button" onClick={handleCreateTag} className="sig-btn sig-btn-ghost px-3 py-0 text-xs">
                添加
              </button>
            </div>
          </div>

          <div className="border border-border bg-card p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">AI 写作助手</p>
              <Link to="/ai" className="text-[11px] text-primary underline-offset-4 hover:underline">
                知识问答
              </Link>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => void runAi('summary')}
                disabled={aiTask !== null}
                className="sig-btn sig-btn-ghost px-2 text-xs disabled:opacity-60"
              >
                {aiTask === 'summary' ? '生成中…' : '生成摘要'}
              </button>
              <button
                type="button"
                onClick={() => void runAi('title')}
                disabled={aiTask !== null}
                className="sig-btn sig-btn-ghost px-2 text-xs disabled:opacity-60"
              >
                {aiTask === 'title' ? '生成中…' : '标题建议'}
              </button>
              <button
                type="button"
                onClick={() => void runAi('tags')}
                disabled={aiTask !== null}
                className="sig-btn sig-btn-ghost col-span-2 px-2 text-xs disabled:opacity-60"
              >
                {aiTask === 'tags' ? '推荐中…' : '推荐标签'}
              </button>
            </div>
            <p className="mt-3 text-[11px] leading-5 text-muted-foreground">
              未配置大模型时，使用关键词与抽取式规则生成建议，结果会直接填入可再修改。
            </p>
          </div>

          <div className="border border-border bg-muted p-5 text-xs leading-6 text-muted-foreground">
            <p className="text-foreground">写作提示</p>
            <p className="mt-2">标题就是这一次的承诺；摘要留空时会自动截取正文开头 140 字。</p>
            <p className="mt-2">保存为草稿后，只有你自己能在个人主页看到它。</p>
          </div>
        </aside>
      </div>
    </div>
  );
}
