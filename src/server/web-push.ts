export type PushTarget = {
  endpoint: string;
  p256dh: string;
  auth: string;
};

export type PushDeliveryRecord = {
  id: string;
  target: PushTarget;
  payload: Record<string, unknown>;
  attemptCount: number;
  entityType?: string | null;
  entityId?: string | null;
};

export type PushMessage = {
  title: string;
  body: string;
  url: string;
};

export function pushMessageFor(
  payload: { kind?: string; state?: string; title?: string; body?: string },
  entity: { entityType?: string | null; entityId?: string | null } = {},
): PushMessage {
  const { entityType, entityId } = entity;
  let url = '/?notifs=1';
  if (entityType === 'transaction' && entityId) {
    url = `/?notifs=1&txn=${encodeURIComponent(entityId)}`;
  } else if (entityType === 'availability_request' && entityId) {
    url = `/?notifs=1&request=${encodeURIComponent(entityId)}`;
  } else if (entityType === 'saved_search' && entityId) {
    url = `/?notifs=1&saved=${encodeURIComponent(entityId)}`;
  }

  if (payload.state === 'qr_verified') {
    return { title: 'QR vérifié', body: 'Le vendeur a scanné votre QR.', url };
  }
  if (payload.kind === 'transaction_intent_created') {
    return { title: 'Nouvelle intention d’achat', body: 'Un acheteur a choisi une offre.', url };
  }
  if (payload.kind === 'availability_request_created') {
    return { title: 'Nouvelle demande de disponibilité', body: 'Un acheteur vérifie votre stock.', url };
  }
  if (payload.kind === 'availability_response_created') {
    return { title: 'Nouvelle réponse du vendeur', body: 'Une réponse de disponibilité est prête.', url };
  }
  return {
    title: payload.title ?? 'Omni',
    body: payload.body ?? 'Vous avez une nouvelle notification Omni.',
    url,
  };
}

export async function deliverPendingPush(
  deps: {
    listPending: (limit: number) => Promise<PushDeliveryRecord[]>;
    send: (target: PushTarget, payload: PushMessage) => Promise<{ ok: boolean; statusCode?: number; providerReference?: string; gone?: boolean; errorClass?: string }>;
    markDelivered: (deliveryId: string, providerReference: string | null) => Promise<void>;
    markRetry: (deliveryId: string, attemptCount: number, nextAttemptAt: Date, errorClass: string) => Promise<void>;
    markExhausted: (deliveryId: string, errorClass: string) => Promise<void>;
    revokeEndpoints: (endpoints: string[]) => Promise<void>;
  },
  options: { limit?: number } = {},
): Promise<{ attempted: number; delivered: number }> {
  const pending = await deps.listPending(options.limit ?? 25);
  let delivered = 0;
  for (const item of pending) {
    const message = pushMessageFor(
      item.payload as { kind?: string; state?: string; title?: string; body?: string },
      { entityType: item.entityType, entityId: item.entityId },
    );
    const result = await deps.send(item.target, message);
    if (result.ok) {
      await deps.markDelivered(item.id, result.providerReference ?? null);
      delivered += 1;
    } else if (result.gone) {
      await deps.revokeEndpoints([item.target.endpoint]);
      await deps.markExhausted(item.id, 'endpoint_gone');
    } else if (item.attemptCount + 1 >= 5) {
      await deps.markExhausted(item.id, result.errorClass ?? 'send_failed');
    } else {
      const next = new Date(Date.now() + Math.min(3600_000, 60_000 * (item.attemptCount + 1)));
      await deps.markRetry(item.id, item.attemptCount + 1, next, result.errorClass ?? 'send_failed');
    }
  }
  return { attempted: pending.length, delivered };
}
