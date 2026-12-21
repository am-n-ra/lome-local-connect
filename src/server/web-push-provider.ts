import type { PushMessage, PushTarget } from './web-push';

export type VapidConfig = {
  publicKey: string;
  privateKey: string;
  subject: string;
};

export function vapidConfig(): VapidConfig | null {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim() ?? '';
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim() ?? '';
  const subject = process.env.VAPID_SUBJECT?.trim() ?? '';
  if (!publicKey || !privateKey || !subject) return null;
  return { publicKey, privateKey, subject };
}

export function isWebPushConfigured(): boolean {
  return vapidConfig() !== null;
}

export async function sendWebPush(
  config: VapidConfig,
  target: PushTarget,
  payload: PushMessage,
): Promise<{ ok: boolean; statusCode?: number; providerReference?: string; gone?: boolean; errorClass?: string }> {
  try {
    const webpush = await import('web-push');
    webpush.setVapidDetails(config.subject, config.publicKey, config.privateKey);
    const result = await webpush.sendNotification(
      { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
      JSON.stringify(payload),
    );
    return { ok: true, statusCode: result.statusCode, providerReference: String(result.statusCode) };
  } catch (error) {
    const statusCode = (error as { statusCode?: number } | null)?.statusCode;
    return {
      ok: false,
      statusCode,
      gone: statusCode === 404 || statusCode === 410,
      errorClass: error instanceof Error ? error.name : 'unknown_error',
    };
  }
}
