import * as Sentry from "@sentry/react";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { AppWrapper } from "./components/common/PageMeta.tsx";
import { supabaseConfigured } from "./db/supabase.ts";
import "./index.css";

Sentry.init({
  dsn: import.meta.env['VITE_SENTRY_DSN'] as string | undefined,
  environment: import.meta.env.MODE,
});

function ConfigMissingNotice() {
  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'grid',
        placeItems: 'center',
        background: '#f4f1ea',
        color: '#2b2721',
        padding: '2rem',
        fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif',
      }}
    >
      <div style={{ maxWidth: 560, lineHeight: 1.9 }}>
        <p style={{ fontSize: 12, letterSpacing: '.24em', color: '#8a6d3b' }}>CONFIG REQUIRED</p>
        <h1 style={{ fontSize: 24, margin: '12px 0' }}>还没有配置数据库连接</h1>
        <p style={{ fontSize: 14, color: '#5c5850' }}>
          这个安装包是通用构建，不带任何账号信息。请按下面两步让它可以连上你自己的 Supabase：
        </p>
        <ol style={{ fontSize: 14, color: '#5c5850', paddingLeft: 20 }}>
          <li>在项目根目录新建 <code>.env.local</code></li>
          <li>
            写入两行：
            <br />
            <code>VITE_SUPABASE_URL=https://你的项目.supabase.co</code>
            <br />
            <code>VITE_SUPABASE_ANON_KEY=你的 anon / publishable key</code>
          </li>
          <li>重新打包：<code>npm run app:build</code></li>
        </ol>
        <p style={{ fontSize: 12, color: '#8a8378' }}>详细步骤见仓库 docs/deployment.md。</p>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  supabaseConfigured ? (
    <Sentry.ErrorBoundary fallback={<p>应用发生错误，请刷新页面重试</p>}>
      <AppWrapper>
        <App />
      </AppWrapper>
    </Sentry.ErrorBoundary>
  ) : (
    <ConfigMissingNotice />
  )
);
