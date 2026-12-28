import { useEffect, useRef } from 'react';

declare global {
  interface Window {
    turnstile?: {
      render: (element: HTMLElement, options: Record<string, unknown>) => string;
      reset: (widgetId?: string) => void;
    };
  }
}

type TurnstileProps = {
  siteKey: string;
  onToken: (token: string | null) => void;
};

/**
 * Cloudflare Turnstile：只有配置了 VITE_TURNSTILE_SITE_KEY 时才渲染。
 * 对应 Supabase 后台 Authentication → Attack Protection 里填同一 key 的 secret 后生效。
 */
export default function Turnstile({ siteKey, onToken }: TurnstileProps) {
  const holder = useRef<HTMLDivElement | null>(null);
  const widgetId = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const mount = () => {
      if (cancelled || !holder.current || !window.turnstile || widgetId.current) return;
      widgetId.current = window.turnstile.render(holder.current, {
        sitekey: siteKey,
        callback: (token: string) => onToken(token),
        'expired-callback': () => onToken(null),
        'error-callback': () => onToken(null),
      });
    };

    if (window.turnstile) {
      mount();
    } else {
      const existing = document.querySelector('script[data-turnstile]');
      if (existing) {
        existing.addEventListener('load', mount, { once: true });
      } else {
        const script = document.createElement('script');
        script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        script.async = true;
        script.dataset.turnstile = 'true';
        script.addEventListener('load', mount, { once: true });
        document.head.appendChild(script);
      }
    }

    return () => {
      cancelled = true;
      if (widgetId.current && window.turnstile) window.turnstile.reset(widgetId.current);
      widgetId.current = null;
    };
  }, [siteKey, onToken]);

  return <div ref={holder} className="mt-1" />;
}
