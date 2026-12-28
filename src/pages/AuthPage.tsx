import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import Turnstile from '@/components/common/Turnstile';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useAuth } from '@/contexts/AuthContext';
import { isEmailIdentifier, validateIdentifier, validatePassword } from '@/lib/format';
import { usernameTaken } from '@/services/api';

type Mode = 'login' | 'register';

/** 两次提交之间的最小间隔：配合后台的 Auth 频控，挡住脚本连续刷注册 */
const COOLDOWN_MS = 5000;

export default function AuthPage() {
  const { user, loading, signInWithUsername, signUpWithUsername } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '/';

  const [mode, setMode] = useState<Mode>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [agree, setAgree] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [legal, setLegal] = useState<'agreement' | 'privacy' | null>(null);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const turnstileKey = import.meta.env.VITE_TURNSTILE_SITE_KEY ?? '';

  useEffect(() => {
    if (!loading && user) navigate(from, { replace: true });
  }, [loading, user, from, navigate]);

  const switchMode = (next: Mode) => {
    setMode(next);
    setError(null);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);

    const identifierError = validateIdentifier(username);
    if (identifierError) {
      setError(identifierError);
      return;
    }
    const passwordError = validatePassword(password);
    if (passwordError) {
      setError(passwordError);
      return;
    }
    if (mode === 'register' && password !== confirm) {
      setError('两次输入的密码不一致');
      return;
    }
    if (!agree) {
      setError('请先阅读并同意《用户协议》与《隐私政策》');
      return;
    }

    if (Date.now() < cooldownUntil) {
      setError(`操作太频繁，请 ${Math.ceil((cooldownUntil - Date.now()) / 1000)} 秒后再试`);
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'register') {
        if (!isEmailIdentifier(username.trim())) {
          const taken = await usernameTaken(username.trim());
          if (taken) {
            setError('用户名已被占用，换一个试试');
            return;
          }
        }
        const { error: signUpError } = await signUpWithUsername(username.trim(), password, captchaToken ?? undefined);
        if (signUpError) throw signUpError;
      }

      const { error: signInError } = await signInWithUsername(username.trim(), password);
      if (signInError) throw signInError;

      navigate(from, { replace: true });
    } catch (err) {
      const message = (err as Error).message ?? '操作失败，请稍后再试';
      if (/already|exists|duplicate/i.test(message)) {
        setError('用户名已被占用，换一个试试');
      } else if (/Invalid login credentials|invalid_grant/i.test(message)) {
        setError('用户名或密码错误');
      } else {
        setError(message);
      }
    } finally {
      setSubmitting(false);
      setCooldownUntil(Date.now() + COOLDOWN_MS);
    }
  };

  return (
    <div className="px-6 py-12 md:px-14 md:py-20">
      <div className="grid gap-12 md:grid-cols-[0.9fr_1.1fr] md:gap-20">
        <div className="min-w-0">
          <p className="sig-index">READING ROOM</p>
          <h1 className="sig-serif mt-3 text-balance text-[clamp(1.9rem,3.4vw,2.9rem)] leading-tight">
            一间只为
            <br />
            自己的书房
          </h1>
          <p className="mt-5 max-w-[30em] text-[15px] leading-8 text-muted-foreground text-pretty">
            登录后可以创建草稿、发布文章、点赞与收藏。没有账号时，用用户名注册即可——用户名只允许字母、数字与下划线。
          </p>
          <ul className="mt-8 space-y-3 border-t border-border pt-6 text-sm text-muted-foreground">
            <li className="flex items-start gap-2">
              <span className="mt-2 inline-block h-1 w-1 shrink-0 rounded-full bg-accent" />
              草稿仅自己可见，发布后才进入索引
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-2 inline-block h-1 w-1 shrink-0 rounded-full bg-accent" />
              每篇文章可归属一个分类、多个标签
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-2 inline-block h-1 w-1 shrink-0 rounded-full bg-accent" />
              管理员可下架违规文章，普通用户不受影响
            </li>
          </ul>

        </div>

        <div className="min-w-0 border border-border bg-card p-6 md:p-10">
          <div className="flex items-center gap-3">
            <span className="sig-mark" aria-hidden="true" />
            <h2 className="sig-serif text-xl leading-none">{mode === 'login' ? '登录书房' : '登记新读者'}</h2>
          </div>

          <div className="mt-6 flex gap-6 border-b border-border">
            <button
              type="button"
              onClick={() => switchMode('login')}
              className={`-mb-px border-b-2 pb-3 text-sm transition-colors ${
                mode === 'login'
                  ? 'border-accent text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
            >
              登录
            </button>
            <button
              type="button"
              onClick={() => switchMode('register')}
              className={`-mb-px border-b-2 pb-3 text-sm transition-colors ${
                mode === 'register'
                  ? 'border-accent text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
            >
              注册
            </button>
          </div>

          <form onSubmit={handleSubmit} className="mt-6 space-y-5">
            <div>
              <label htmlFor="username" className="text-xs text-muted-foreground">
                用户名
              </label>
              <input
                id="username"
                name="username"
                autoComplete="username"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder="字母、数字或下划线，3-20 位"
                className="mt-2 h-11 w-full rounded-sm border border-input bg-background px-3 text-base text-foreground outline-none transition-colors focus:border-primary focus:ring-1 focus:ring-ring"
              />
            </div>

            <div>
              <label htmlFor="password" className="text-xs text-muted-foreground">
                密码
              </label>
              <input
                id="password"
                name="password"
                type="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="至少 6 位"
                className="mt-2 h-11 w-full rounded-sm border border-input bg-background px-3 text-base text-foreground outline-none transition-colors focus:border-primary focus:ring-1 focus:ring-ring"
              />
            </div>

            {mode === 'register' ? (
              <div>
                <label htmlFor="confirm" className="text-xs text-muted-foreground">
                  确认密码
                </label>
                <input
                  id="confirm"
                  name="confirm"
                  type="password"
                  autoComplete="new-password"
                  value={confirm}
                  onChange={(event) => setConfirm(event.target.value)}
                  placeholder="再输入一次"
                  className="mt-2 h-11 w-full rounded-sm border border-input bg-background px-3 text-base text-foreground outline-none transition-colors focus:border-primary focus:ring-1 focus:ring-ring"
                />
              </div>
            ) : null}

            {mode === 'register' && turnstileKey ? (
              <div>
                <Turnstile siteKey={turnstileKey} onToken={setCaptchaToken} />
                <p className="mt-1 text-xs text-muted-foreground">完成人机验证后才能提交注册</p>
              </div>
            ) : null}

            <label className="flex min-h-12 items-start gap-3 text-xs leading-6 text-muted-foreground">
              <input
                type="checkbox"
                checked={agree}
                onChange={(event) => setAgree(event.target.checked)}
                className="mt-1.5 h-4 w-4 shrink-0 accent-primary"
              />
              <span>
                我已阅读并同意
                <button
                  type="button"
                  onClick={() => setLegal('agreement')}
                  className="mx-1 text-primary underline underline-offset-4"
                >
                  《用户协议》
                </button>
                与
                <button
                  type="button"
                  onClick={() => setLegal('privacy')}
                  className="mx-1 text-primary underline underline-offset-4"
                >
                  《隐私政策》
                </button>
              </span>
            </label>

            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}

            <button
              type="submit"
              disabled={submitting || (mode === 'register' && Boolean(turnstileKey) && !captchaToken)}
              className="sig-btn sig-btn-primary w-full disabled:opacity-60"
            >
              {submitting
                ? '处理中…'
                : mode === 'login'
                  ? '登录'
                  : turnstileKey && !captchaToken
                    ? '请先完成人机验证'
                    : '注册并登录'}
            </button>

            <p className="text-center text-xs text-muted-foreground">
              不想登录？
              <Link to="/articles" className="ml-1 text-primary underline-offset-4 hover:underline">
                先去读文章
              </Link>
            </p>
          </form>
        </div>
      </div>

      <Dialog open={legal !== null} onOpenChange={(open) => !open && setLegal(null)}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="sig-serif">{legal === 'privacy' ? '隐私政策' : '用户协议'}</DialogTitle>
            <DialogDescription>生效日期：2026 年 12 月 23 日 · 适用于 KnowledgeHub 知识管理平台</DialogDescription>
          </DialogHeader>
          <div className="max-h-[62dvh] space-y-4 overflow-y-auto pr-1 text-sm leading-7 text-muted-foreground">
            {legal === 'privacy' ? (
              <>
                <p>
                  <span className="text-foreground">一、我们收集的信息。</span>
                  我们只收集提供服务所必需的信息：你在注册时设置的用户名与密码（密码以加密摘要形式存储，我们无法查看原文）、你主动填写的个人简介，以及你在平台内创建的文章、评论、点赞、收藏和阅读记录。
                </p>
                <p>
                  <span className="text-foreground">二、信息的使用。</span>
                  上述信息用于完成账号登录、展示你的文章与个人主页、统计文章阅读量、维护评论与收藏列表，以及处理违规内容。我们不会将你的信息用于个性化广告投放。
                </p>
                <p>
                  <span className="text-foreground">三、存储与保护。</span>
                  数据存储于平台所使用的云数据库，仅通过受权限控制的接口访问。平台对数据库启用了行级访问控制：草稿仅作者本人可见，点赞与收藏记录仅本人可读，后台数据仅管理员可访问。
                </p>
                <p>
                  <span className="text-foreground">四、信息共享。</span>
                  我们不会出售、出租你的个人信息，也不会向第三方提供你的账号、密码或阅读记录。仅在法律法规要求或有权机关依法要求时，才会在必要范围内提供。
                </p>
                <p>
                  <span className="text-foreground">五、你的权利。</span>
                  你可以随时在「账号设置」中修改个人简介与密码，删除自己的文章与评论，取消点赞与收藏。如需注销账号或导出个人数据，可联系平台管理员处理。
                </p>
                <p>
                  <span className="text-foreground">六、未成年人保护。</span>
                  本平台面向具备相应民事行为能力的用户。若你未满十四周岁，请在监护人陪同下阅读本政策并在监护人同意后使用本服务。
                </p>
                <p>
                  <span className="text-foreground">七、政策更新。</span>
                  本政策发生实质性变更时，我们会在登录页或站内公告中提示。你继续使用本服务即视为接受更新后的政策。
                </p>
              </>
            ) : (
              <>
                <p>
                  <span className="text-foreground">一、协议范围。</span>
                  本协议是你与 KnowledgeHub 知识管理平台之间关于注册与使用服务所订立的约定。你勾选同意并完成注册或登录，即表示已阅读并接受本协议全部条款。
                </p>
                <p>
                  <span className="text-foreground">二、账号与安全。</span>
                  用户名仅允许使用字母、数字与下划线，注册后不可修改。你应妥善保管账号与密码，不得出借、转让账号。因你自身保管不当导致的损失，由账号持有人承担。
                </p>
                <p>
                  <span className="text-foreground">三、内容规范。</span>
                  你对自己发布的一切内容负责，不得发布违反法律法规、侵犯他人知识产权或隐私、含有暴力、色情、欺诈、侮辱诽谤等内容。引用他人作品时应注明来源。
                </p>
                <p>
                  <span className="text-foreground">四、知识产权。</span>
                  你发布的内容著作权归你所有。你授予平台在展示、检索、缓存与备份所必需的范围内使用该内容的非独占许可。平台自身的界面设计、程序代码与文献编排归平台所有。
                </p>
                <p>
                  <span className="text-foreground">五、违规处理。</span>
                  对违反本协议的内容，管理员有权下架文章、删除评论；对情节严重或屡次违规的账号，管理员有权禁用账号并限制登录。你对处理结果有异议，可联系管理员申诉。
                </p>
                <p>
                  <span className="text-foreground">六、服务变更与终止。</span>
                  平台可能因维护、升级或不可抗力调整服务内容。若你希望停止使用，可自行删除已发布内容并联系管理员注销账号。
                </p>
                <p>
                  <span className="text-foreground">七、协议更新。</span>
                  协议条款更新后会在登录页提示。若你不同意变更内容，应停止使用本服务；继续使用视为接受更新后的协议。
                </p>
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
