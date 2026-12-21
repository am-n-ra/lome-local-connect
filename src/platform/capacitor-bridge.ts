/**
 * Capacitor-ready platform adapter.
 * Keeps every UI component independent from Web/PWA vs native Android/iOS plugins.
 * Today it uses browser/PWA APIs; when wrapped with Capacitor, native plugins bind
 * automatically via `window.Capacitor` with zero screen rewrites.
 */

export type RuntimePlatform = 'web' | 'pwa' | 'android-native' | 'ios-native';

interface CapacitorGlobal {
  getPlatform?: () => string;
  isNativePlatform?: () => boolean;
}

function getCapacitor(): CapacitorGlobal | null {
  if (typeof window === 'undefined') return null;
  const candidate = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  return candidate ?? null;
}

export function isNativeApp(): boolean {
  const cap = getCapacitor();
  return Boolean(cap?.isNativePlatform?.());
}

export function detectRuntimePlatform(): RuntimePlatform {
  const cap = getCapacitor();
  const capPlatform = cap?.getPlatform?.();
  if (capPlatform === 'android') return 'android-native';
  if (capPlatform === 'ios') return 'ios-native';
  if (typeof window !== 'undefined') {
    const standalone =
      window.matchMedia?.('(display-mode: standalone)').matches ||
      Boolean((window.navigator as unknown as { standalone?: boolean }).standalone);
    if (standalone) return 'pwa';
  }
  return 'web';
}

export function isSafeHttpUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl, typeof window !== 'undefined' ? window.location.origin : 'https://omni.local');
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function triggerHaptic(style: 'light' | 'medium' = 'light'): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  try {
    navigator.vibrate(style === 'medium' ? 18 : 8);
  } catch {
    // Non-critical feedback.
  }
}

export async function copyTextSafely(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below.
    }
  }
  return false;
}
