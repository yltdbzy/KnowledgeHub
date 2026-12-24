export function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const y = date.getFullYear();
  const m = `${date.getMonth() + 1}`.padStart(2, '0');
  const d = `${date.getDate()}`.padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const hh = `${date.getHours()}`.padStart(2, '0');
  const mm = `${date.getMinutes()}`.padStart(2, '0');
  return `${formatDate(value)} ${hh}:${mm}`;
}

export function formatNumber(value: number | null | undefined): string {
  return new Intl.NumberFormat('zh-CN').format(value ?? 0);
}

export function padSerial(value: number): string {
  return value > 999 ? formatNumber(value) : `${value}`.padStart(4, '0');
}

export const USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,20}$/;

export function validateUsername(value: string): string | null {
  if (!value.trim()) return '请输入用户名';
  if (!USERNAME_PATTERN.test(value.trim())) return '用户名只能包含字母、数字和下划线，长度 3-20 位';
  return null;
}

/** 登录邮箱后缀：默认 miaoda.com，可用 VITE_AUTH_DOMAIN 覆盖 */
export function authDomain(): string {
  return import.meta.env.VITE_AUTH_DOMAIN?.trim() || 'miaoda.com';
}

/** 登录标识符：允许直接填完整邮箱（含 @），否则按用户名处理 */
export function isEmailIdentifier(value: string): boolean {
  return value.includes('@');
}

export function validateIdentifier(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return '请输入用户名或邮箱';
  if (isEmailIdentifier(trimmed)) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed) ? null : '邮箱格式不正确';
  }
  return validateUsername(trimmed);
}

export function validatePassword(value: string): string | null {
  if (!value) return '请输入密码';
  if (value.length < 6) return '密码至少 6 位';
  return null;
}
