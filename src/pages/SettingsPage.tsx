import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import PageMeta from '@/components/common/PageMeta';
import { useAuth } from '@/contexts/AuthContext';
import { getAiReviewEnabled, setAiReviewEnabled } from '@/services/api';
import { describeAiError, isAiRequestError } from '@/lib/ai-errors';
import { aiConfig, testAiConnection, testAiEmbedding } from '@/services/ai';

type Provider = 'zhipu' | 'ollama' | 'custom';

const PRESETS: Record<Provider, { label: string; baseUrl: string; model: string; hint: string }> = {
  zhipu: {
    label: '智谱 GLM-4-Flash（免费）',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    model: 'glm-4-flash',
    hint: '注册即可免费调用。注意 glm-4-flashx 名字很像但是要收费的。',
  },
  ollama: {
    label: '本地 Ollama（离线）',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5:3b',
    hint: '先执行 ollama pull qwen2.5:3b。模型跑在本机，只有本机能用，不产生费用。',
  },
  custom: {
    label: '自定义服务',
    baseUrl: '',
    model: '',
    hint: '任何 OpenAI 兼容接口，需支持 POST {BASE_URL}/chat/completions。',
  },
};

function compareVersions(left: string, right: string): number {
  const a = left.split('.').map((part) => Number(part) || 0);
  const b = right.split('.').map((part) => Number(part) || 0);
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i += 1) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

const inputClass =
  'mt-1 w-full border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary';
const labelClass = 'text-xs text-muted-foreground';

export default function SettingsPage() {
  const current = aiConfig();
  const desktop = typeof window === 'undefined' ? undefined : window.khDesktop;
  const { user, refreshProfile } = useAuth();
  const [autoReview, setAutoReview] = useState<boolean | null>(null);
  const [savingReview, setSavingReview] = useState(false);
  const [lastBackup, setLastBackup] = useState<string | null>(null);

  useEffect(() => {
    if (!user) {
      setAutoReview(null);
      return;
    }
    let active = true;
    getAiReviewEnabled(user.id)
      .then((enabled) => {
        if (active) setAutoReview(enabled);
      })
      .catch(() => {
        if (active) setAutoReview(true);
      });
    return () => {
      active = false;
    };
  }, [user?.id]);

  useEffect(() => {
    try {
      setLastBackup(window.localStorage.getItem('kh-last-backup'));
    } catch {
      setLastBackup(null);
    }
  }, []);

  const [provider, setProvider] = useState<Provider>('zhipu');
  const [baseUrl, setBaseUrl] = useState(current.baseUrl || PRESETS.zhipu.baseUrl);
  const [apiKey, setApiKey] = useState(current.apiKey || '');
  const [model, setModel] = useState(current.model || PRESETS.zhipu.model);
  const [embeddingModel, setEmbeddingModel] = useState(current.embeddingModel || '');
  const [topK, setTopK] = useState(String(current.topK || 5));
  const [status, setStatus] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [updateState, setUpdateState] = useState<string | null>(null);
  const [latestUrl, setLatestUrl] = useState<string | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  const checkUpdate = async () => {
    setCheckingUpdate(true);
    setUpdateState(null);
    setLatestUrl(null);
    try {
      // 优先用 GitHub API；未认证调用每小时只有 60 次配额，被限流（403）时退回 raw 上的 package.json
      let latest = '';
      let releaseUrl = 'https://github.com/yltdbzy/KnowledgeHub/releases/latest';
      try {
        const response = await fetch('https://api.github.com/repos/yltdbzy/KnowledgeHub/releases/latest', {
          headers: { Accept: 'application/vnd.github+json' },
        });
        if (response.ok) {
          const data = (await response.json()) as { tag_name?: string; html_url?: string };
          latest = (data.tag_name ?? '').replace(/^v/, '');
          if (data.html_url) releaseUrl = data.html_url;
        }
      } catch {
        // 忽略，交给下面的兜底
      }

      if (!latest) {
        const raw = await fetch('https://raw.githubusercontent.com/yltdbzy/KnowledgeHub/main/package.json', {
          cache: 'no-store',
        });
        if (!raw.ok) throw new Error('HTTP ' + raw.status);
        const manifest = (await raw.json()) as { version?: string };
        latest = String(manifest.version ?? '');
      }

      if (!latest) throw new Error('未取到版本号');
      const diff = compareVersions(latest, __APP_VERSION__);
      if (diff > 0) {
        setUpdateState('发现新版本 v' + latest);
        setLatestUrl(releaseUrl);
      } else if (diff === 0) {
        setUpdateState('已是最新版本（v' + __APP_VERSION__ + '）');
      } else {
        setUpdateState('本地 v' + __APP_VERSION__ + ' 比线上发布版 v' + latest + ' 更新（尚未发布）');
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setUpdateState('检查失败：' + message + '，可手动打开 GitHub Releases 页');
    } finally {
      setCheckingUpdate(false);
    }
  };

  const applyPreset = (next: Provider) => {
    setProvider(next);
    setBaseUrl(PRESETS[next].baseUrl);
    setModel(PRESETS[next].model);
    setApiKey(next === 'ollama' ? 'ollama' : '');
    setStatus(null);
  };

  const test = async () => {
    setTesting(true);
    setStatus(null);
    const lines: string[] = [];
    const requestConfig = { baseUrl, apiKey, model, proxyUrl: current.proxyUrl };
    const reason = (error: unknown) => {
      const extra = isAiRequestError(error) && error.requestId ? `，requestId ${error.requestId}` : '';
      return describeAiError(error) + extra;
    };

    try {
      // 两个探针都走同一个 aiFetch：桌面版经主进程转发（避开 CORS），网页版直接 fetch
      try {
        const chat = await testAiConnection(requestConfig);
        lines.push(`Chat 正常（${chat.latencyMs}ms，requestId ${chat.requestId}）：${chat.text.trim().slice(0, 40)}`);
      } catch (error) {
        lines.push('Chat 失败：' + reason(error));
      }

      if (embeddingModel.trim()) {
        try {
          const embedding = await testAiEmbedding({ ...requestConfig, embeddingModel: embeddingModel.trim() });
          lines.push(
            `Embedding 正常：${embedding.count} 条，维度 ${embedding.dimension}（${embedding.latencyMs}ms，requestId ${embedding.requestId}）`,
          );
        } catch (error) {
          lines.push('Embedding 失败：' + reason(error));
        }
      } else {
        lines.push('Embedding 未配置：语义重排不会启用，不影响 Chat。');
      }

      setStatus(lines.join('\n'));
    } finally {
      setTesting(false);
    }
  };

  const toggleAutoReview = async () => {
    if (!user || autoReview === null || savingReview) return;
    setSavingReview(true);
    const next = !autoReview;
    try {
      await setAiReviewEnabled(user.id, next);
      setAutoReview(next);
      await refreshProfile();
      toast.success(next ? '已开启：发布后自动留下 AI 点评' : '已关闭：发布文章不再请求 AI 点评');
    } catch (error) {
      console.error(error);
      toast.error('保存失败，请先执行最新数据库迁移');
    } finally {
      setSavingReview(false);
    }
  };

  const save = async () => {
    if (!desktop) {
      setStatus('网页版没有本地配置文件，请在 .env 里设置 VITE_AI_BASE_URL / VITE_AI_API_KEY / VITE_AI_MODEL 后重启。');
      return;
    }
    const config = {
      ai: {
        baseUrl: baseUrl.trim(),
        apiKey: apiKey.trim(),
        model: model.trim(),
        embeddingModel: embeddingModel.trim(),
        topK: Number(topK) || 5,
      },
    };
    const result = await desktop.saveConfig(config);
    if (result?.ok) {
      setStatus('已保存到 ' + (result.path || desktop.configPath) + '，正在重新加载…');
      setTimeout(() => window.location.reload(), 700);
    } else {
      setStatus('保存失败，检查该目录是否有写入权限。');
    }
  };

  return (
    <div className="px-6 py-10 md:px-14 md:py-16">
      <PageMeta title="AI 配置 · KnowledgeHub" description="为本机启用智能问答的模型配置" />
      <div className="border-b border-border pb-5">
        <p className="sig-index">LOCAL MODEL SETUP</p>
        <h1 className="sig-serif mt-2 text-[clamp(1.6rem,2.6vw,2.2rem)] leading-tight">AI 配置</h1>
        <p className="mt-3 max-w-[44em] text-sm leading-7 text-muted-foreground text-pretty">
          配置只保存在本机，不会进入代码仓库；同一个安装包换模型只改这里，不需要重新打包。
          留空则退化为「检索摘录」模式，不产生任何费用。
        </p>
      </div>

      <div className="mt-8 grid gap-8 md:grid-cols-[minmax(0,32rem)_1fr]">
        <div className="border border-border bg-card p-6">
          <p className={labelClass}>服务类型</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {(Object.keys(PRESETS) as Provider[]).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => applyPreset(key)}
                className={
                  'border px-3 py-1.5 text-xs transition-colors ' +
                  (provider === key ? 'border-primary bg-primary text-primary-foreground' : 'border-border hover:border-primary')
                }
              >
                {PRESETS[key].label}
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs leading-6 text-muted-foreground">{PRESETS[provider].hint}</p>

          <label className="mt-5 block">
            <span className={labelClass}>接口地址（BASE_URL）</span>
            <input className={inputClass} value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} placeholder="https://open.bigmodel.cn/api/paas/v4" />
          </label>

          <label className="mt-4 block">
            <span className={labelClass}>API Key</span>
            <div className="mt-1 flex items-center gap-2">
              <input
                type={showKey ? 'text' : 'password'}
                autoComplete="off"
                className="w-full border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder="填你自己的 key；Ollama 填 ollama 即可"
              />
              <button
                type="button"
                onClick={() => setShowKey((value) => !value)}
                className="shrink-0 border border-border px-3 py-2 text-xs hover:border-primary"
              >
                {showKey ? '隐藏' : '显示'}
              </button>
            </div>
          </label>

          <label className="mt-4 block">
            <span className={labelClass}>模型名</span>
            <input className={inputClass} value={model} onChange={(event) => setModel(event.target.value)} placeholder="glm-4-flash" />
          </label>

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className={labelClass}>向量模型（可选）</span>
              <input className={inputClass} value={embeddingModel} onChange={(event) => setEmbeddingModel(event.target.value)} placeholder="nomic-embed-text" />
            </label>
            <label className="block">
              <span className={labelClass}>携带片段数</span>
              <input className={inputClass} value={topK} onChange={(event) => setTopK(event.target.value)} placeholder="5" />
            </label>
          </div>

          <div className="mt-6 flex flex-wrap gap-3">
            <button type="button" onClick={test} disabled={testing} className="border border-border px-4 py-2 text-sm hover:border-primary disabled:opacity-50">
              {testing ? '测试中…' : '测试 Chat 与 Embedding'}
            </button>
            <button type="button" onClick={save} className="bg-primary px-4 py-2 text-sm text-primary-foreground hover:opacity-90">
              保存并重载
            </button>
          </div>

          {status ? <p className="mt-4 whitespace-pre-wrap text-xs leading-6 text-muted-foreground">{status}</p> : null}
        </div>

        <div className="text-sm leading-7 text-muted-foreground">
          <p className="sig-index text-foreground">说明</p>
          <ul className="mt-3 space-y-3">
            <li>· 配置文件位置：{desktop ? desktop.configPath : '仅桌面版支持，网页版请用 .env 配置'}</li>
            <li>
              · 当前模式：
              {current.proxyUrl ? '服务端代理（浏览器不含 key）' : current.baseUrl ? '直连模型服务' : '未配置（检索模式）'}
            </li>
            <li>· 当前生效模型：{current.proxyUrl || current.baseUrl ? current.model : '未配置'}</li>
            <li>· key 以明文存在本机 JSON 里，不要把这个文件提交到仓库或发给别人。</li>
            <li>· 换模型或换 key 后重载页面即可生效，不需要重新打包 exe。</li>
          </ul>
          <p className="mt-6">
            <Link to="/ai" className="text-primary underline-offset-4 hover:underline">
              返回智能问答
            </Link>
          </p>

          <div className="mt-8 border-t border-border pt-5">
            <p className="sig-index text-foreground">个人偏好</p>
            {user ? (
              <label className="mt-3 flex cursor-pointer items-start gap-3 text-sm">
                <input
                  type="checkbox"
                  checked={Boolean(autoReview)}
                  disabled={autoReview === null || savingReview}
                  onChange={toggleAutoReview}
                  className="mt-1 h-4 w-4 shrink-0 accent-primary"
                />
                <span>
                  发布文章后让 AI 自动留一条点评
                  <span className="mt-1 block text-xs leading-6 text-muted-foreground">
                    关掉后不再消耗模型额度；已经留下的点评可以在文章页点「移除点评」。
                  </span>
                </span>
              </label>
            ) : (
              <p className="mt-2 text-sm">登录后可以关闭自动点评。</p>
            )}
          </div>

          <div className="mt-6 border-t border-border pt-5">
            <p className="sig-index text-foreground">数据备份</p>
            <p className="mt-2 text-sm">{lastBackup ? `上次导出：${lastBackup}` : '还没有导出过备份'}</p>
            <p className="mt-1 text-xs leading-6 text-muted-foreground">
              免费版数据库的自动备份窗口有限，建议每月导出一次 JSON，放在本地或私有仓库。
            </p>
            <Link to="/import" className="mt-2 inline-block text-xs text-primary underline-offset-4 hover:underline">
              去导出 JSON 备份
            </Link>
          </div>

          <div className="mt-8 border-t border-border pt-5">
            <p className="sig-index text-foreground">版本</p>
            <p className="mt-2 text-sm">当前 v{__APP_VERSION__}</p>
            <button
              type="button"
              onClick={checkUpdate}
              disabled={checkingUpdate}
              className="mt-3 border border-border px-3 py-1.5 text-xs hover:border-primary disabled:opacity-50"
            >
              {checkingUpdate ? '检查中…' : '检查更新'}
            </button>
            {updateState ? <p className="mt-2 text-xs leading-6 text-muted-foreground">{updateState}</p> : null}
            {latestUrl ? (
              <a href={latestUrl} target="_blank" rel="noreferrer" className="mt-1 inline-block text-xs text-primary underline-offset-4 hover:underline">
                打开下载页
              </a>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
