import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import PageMeta from '@/components/common/PageMeta';
import { formatDate } from '@/lib/format';
import { CORPUS_LIMIT } from '@/services/ai';
import { aiConfig, aiConfigSource, askKnowledge, isLlmConfigured, type AiAnswer, type AiSource } from '@/services/ai';
import { getPlatformOverview } from '@/services/api';
import type { PlatformOverview } from '@/types/types';

interface ChatEntry {
  id: string;
  question: string;
  answer: AiAnswer | null;
  pending: boolean;
  error: string | null;
}

const suggestions = [
  '这个知识库里关于「标签体系」有哪些做法？',
  '如何建立可检索的笔记结构？',
  '每周回顾应该包含哪些内容？',
  'Markdown 写作有哪些常见问题？',
];

export default function AiAssistantPage() {
  const [entries, setEntries] = useState<ChatEntry[]>([]);
  const [draft, setDraft] = useState('');
  const [overview, setOverview] = useState<PlatformOverview | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const config = aiConfig();
  const llmReady = isLlmConfigured(config);
  const source = aiConfigSource();

  useEffect(() => {
    getPlatformOverview().then(setOverview).catch(() => setOverview(null));
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [entries.length, entries.some((entry) => entry.pending)]);

  const submit = async (question: string) => {
    const trimmed = question.trim();
    if (!trimmed) return;
    const id = `${Date.now()}`;
    setEntries((current) => [...current, { id, question: trimmed, answer: null, pending: true, error: null }]);
    setDraft('');

    try {
      const answer = await askKnowledge(trimmed);
      setEntries((current) =>
        current.map((entry) => (entry.id === id ? { ...entry, answer, pending: false } : entry)),
      );
    } catch (error) {
      console.error('知识问答失败:', error);
      setEntries((current) =>
        current.map((entry) =>
          entry.id === id ? { ...entry, pending: false, error: '检索失败，请检查网络或稍后重试。' } : entry,
        ),
      );
    }
  };

  return (
    <div className="px-6 py-10 md:px-14 md:py-16">
      <PageMeta title="智能问答 · KnowledgeHub" description="基于自己知识库的语义检索与 RAG 问答" />
      <div className="border-b border-border pb-5">
        <p className="sig-index">ASK THE ARCHIVE</p>
        <h1 className="sig-serif mt-2 text-balance text-[clamp(1.6rem,2.6vw,2.2rem)] leading-tight">智能问答</h1>
        <p className="mt-3 max-w-[44em] text-sm leading-7 text-muted-foreground text-pretty">
          用自然语言向自己的知识库提问：系统先在已发布文章里检索相关片段，再基于片段生成回答并标注来源。
          没有检索到内容时会直接说明，不会凭空作答。
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <span className="sig-chip">
            {llmReady ? '大模型：' + config.model + (source === 'local' ? '（本地配置）' : '（环境变量）') : '未配置大模型 · 仅检索摘录'}
          </span>
          {llmReady ? null : (
            <Link to="/settings" className="text-primary underline-offset-4 hover:underline">
              去配置
            </Link>
          )}
          <span className="sig-chip">{config.embeddingModel ? `语义重排：${config.embeddingModel}` : '语义重排未启用'}</span>
          {overview ? <span className="sig-chip">知识库 {overview.published} 篇</span> : null}
          <Link to="/topics" className="text-primary underline-offset-4 hover:underline">
            按分类浏览
          </Link>
        </div>
      </div>

      <div className="mt-8 grid gap-8 md:grid-cols-[minmax(0,1fr)_16rem] md:gap-12">
        <div className="min-w-0">
          <div className="border border-border bg-card">
            <div className="max-h-[60vh] min-h-[18rem] overflow-y-auto px-5 py-6">
              {entries.length ? (
                <ul className="space-y-8">
                  {entries.map((entry) => (
                    <li key={entry.id}>
                      <p className="text-xs tracking-[0.12em] text-muted-foreground">QUESTION</p>
                      <p className="sig-serif mt-1 text-lg leading-snug text-balance">{entry.question}</p>

                      <div className="mt-3 border-l-2 border-accent pl-4">
                        {entry.pending ? (
                          <p className="text-sm text-muted-foreground">检索中…</p>
                        ) : entry.error ? (
                          <p role="alert" className="text-sm text-destructive">
                            {entry.error}
                          </p>
                        ) : entry.answer ? (
                          <>
                            <p className="whitespace-pre-wrap text-sm leading-7">{entry.answer.answer}</p>
                            <p className="mt-3 text-xs leading-6 text-muted-foreground">{entry.answer.notice}</p>
                            {entry.answer.sources.length ? (
                              <div className="mt-4">
                                <p className="text-xs tracking-[0.12em] text-muted-foreground">SOURCES</p>
                                <ol className="mt-2 space-y-2">
                                  {entry.answer.sources.map((source: AiSource, index: number) => (
                                    <li key={source.id} className="border border-border bg-background px-3 py-2">
                                      <div className="flex items-baseline gap-2 text-xs text-muted-foreground">
                                        <span className="sig-index">[{index + 1}]</span>
                                        <Link to={source.url} className="min-w-0 flex-1 truncate text-sm text-foreground hover:text-primary">
                                          {source.title}
                                        </Link>
                                        <span className="shrink-0">{formatDate(source.publishedAt)}</span>
                                      </div>
                                      <p className="mt-1 line-clamp-3 text-xs leading-6 text-muted-foreground">
                                        {source.snippet}
                                      </p>
                                    </li>
                                  ))}
                                </ol>
                              </div>
                            ) : null}
                          </>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="py-8 text-center">
                  <p className="sig-serif text-lg">从这里开始问</p>
                  <p className="mt-2 text-sm text-muted-foreground">
                    先检索，再生成；回答里每个结论都能回到原文。
                  </p>
                </div>
              )}
              <div ref={bottomRef} />
            </div>

            <form
              onSubmit={(event) => {
                event.preventDefault();
                void submit(draft);
              }}
              className="border-t border-border px-5 py-4"
            >
              <textarea
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    void submit(draft);
                  }
                }}
                rows={2}
                maxLength={300}
                placeholder="例如：我的笔记里关于渐进式总结是怎么写的？"
                className="w-full resize-none border border-input bg-background px-3 py-2 text-sm leading-7 outline-none focus:border-primary"
                aria-label="提问"
              />
              <div className="mt-3 flex items-center justify-between gap-3">
                <p className="text-xs text-muted-foreground">Enter 发送，Shift + Enter 换行</p>
                <button
                  type="submit"
                  disabled={entries.some((entry) => entry.pending) || !draft.trim()}
                  className="sig-btn sig-btn-primary disabled:opacity-60"
                >
                  提问
                </button>
              </div>
            </form>
          </div>
        </div>

        <aside className="min-w-0 space-y-6">
          <div className="border border-border bg-card p-5">
            <p className="text-xs text-muted-foreground">可以这样问</p>
            <ul className="mt-3 space-y-2">
              {suggestions.map((item) => (
                <li key={item}>
                  <button
                    type="button"
                    onClick={() => void submit(item)}
                    className="text-left text-sm leading-6 text-foreground underline-offset-4 hover:text-primary hover:underline"
                  >
                    {item}
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <div className="border border-border bg-muted p-5 text-xs leading-6 text-muted-foreground">
            <p className="text-foreground">检索与权限</p>
            <p className="mt-2">
              检索范围是已发布且未下架的文章（最多 {CORPUS_LIMIT} 篇，可用 VITE_AI_CORPUS_LIMIT 调整），草稿不会被任何问答引用。
            </p>
            <p className="mt-2">配置 VITE_AI_BASE_URL、VITE_AI_API_KEY、VITE_AI_MODEL 后启用生成式回答；不配置也能用检索。</p>
            <p className="mt-2">AI 摘要、标题与标签建议在编辑页右侧，同样按配置决定是否调用模型。</p>
          </div>
        </aside>
      </div>
    </div>
  );
}
