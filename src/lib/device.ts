const DEVICE_KEY = 'kh-device-id';

/** 稳定访客标识：用于游客阅读量去重，不承载任何身份语义。 */
export function getDeviceId(): string {
  if (typeof window === 'undefined') return '';

  const stored = window.localStorage.getItem(DEVICE_KEY);
  if (stored && stored.length >= 8) return stored;

  const next =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

  window.localStorage.setItem(DEVICE_KEY, next);
  return next;
}
