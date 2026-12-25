/**
 * Core V2.5 pure domain rules:
 *  - Reversible 5-tier seller verification ladder (0 -> 4)
 *  - Shared Asset (Actif Partagé) deduplication & priority ranking
 *  - Dynamic Bulk credit calibration (1 credit = up to 100 entities)
 *  - Cross-platform Omni Transaction Code formatting, normalization & anti-replay guard
 *  - Honest availability freshness & 2-missed-ping auto-degradation
 *  - Anonymized Data Graph (k-anonymat >= 5)
 */

export type VerificationTier = 0 | 1 | 2 | 3 | 4;

export interface VerificationTierMeta {
  tier: VerificationTier;
  label: string;
  shortLabel: string;
  description: string;
  isPubliclyVerified: boolean;
}

export const VERIFICATION_TIERS: Record<VerificationTier, VerificationTierMeta> = {
  0: {
    tier: 0,
    label: 'Non revendiqué',
    shortLabel: 'Public',
    description: 'Lieu public visible sur la carte, pas encore géré par son propriétaire.',
    isPubliclyVerified: false,
  },
  1: {
    tier: 1,
    label: 'Compte déclaré',
    shortLabel: 'Déclaré',
    description: 'E-mail confirmé et fiche active. Vérification d’identité non complétée.',
    isPubliclyVerified: false,
  },
  2: {
    tier: 2,
    label: 'Identité confirmée',
    shortLabel: 'Identité OK',
    description: 'Identité du responsable vérifiée (pièce officielle et téléphone).',
    isPubliclyVerified: false,
  },
  3: {
    tier: 3,
    label: 'Entité vérifiée',
    shortLabel: 'Vérifié',
    description: 'Présence réelle ou justificatif d’activité vérifiés par l’équipe Omni.',
    isPubliclyVerified: true,
  },
  4: {
    tier: 4,
    label: 'Vendeur fiable',
    shortLabel: 'Fiable',
    description: 'Ventes confirmées par Code Omni, réponses rapides et zéro litige grave.',
    isPubliclyVerified: true,
  },
};

export function resolveSellerVerificationTier(input: {
  claimed: boolean;
  identityVerified: boolean;
  entityVerified: boolean;
  confirmedOmniSales: number;
  responseRate: number;
  hasActiveDisputePenalty?: boolean;
}): VerificationTier {
  if (!input.claimed) return 0;
  if (input.hasActiveDisputePenalty) return input.identityVerified ? 1 : 0;
  if (!input.identityVerified) return 1;
  if (!input.entityVerified) return 2;
  if (input.confirmedOmniSales >= 5 && input.responseRate >= 0.8) return 4;
  return 3;
}

// ---------------------------------------------------------------------------
// 2.1 Shared Asset ("Actif Partagé") Deduplication & Multi-Announcer Ranking
// ---------------------------------------------------------------------------

export type SharedAssetRole = 'owner_verified' | 'mandated_agent' | 'unconfirmed_announcer';

export interface SharedAssetListing {
  id: string;
  assetKey: string;
  title: string;
  role: SharedAssetRole;
  sellerName: string;
  verificationTier: VerificationTier;
  priceMinor: number;
  currency: string;
  mandateInfo?: string | null;
  benefitLabel: string;
  photoHash?: string | null;
  identifierHash?: string | null;
}

const SHARED_ROLE_WEIGHT: Record<SharedAssetRole, number> = {
  owner_verified: 0,
  mandated_agent: 1,
  unconfirmed_announcer: 2,
};

export function sharedRoleLabel(role: SharedAssetRole): string {
  if (role === 'owner_verified') return 'Propriétaire vérifié';
  if (role === 'mandated_agent') return 'Démarcheur mandaté';
  return 'Annonceur non confirmé';
}

export function computeSharedAssetFingerprint(input: {
  category?: string | null;
  lat?: number | null;
  lng?: number | null;
  photoHash?: string | null;
  identifier?: string | null;
}): string {
  const idClean = input.identifier?.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (idClean && idClean.length >= 4) return `id:${idClean.slice(0, 24)}`;
  const pHash = input.photoHash?.trim().toLowerCase().replace(/[^a-f0-9]/g, '');
  if (pHash && pHash.length >= 8) return `ph:${pHash.slice(0, 24)}`;
  const cat = (input.category ?? 'actif').trim().toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 16) || 'actif';
  const rLat = typeof input.lat === 'number' && Number.isFinite(input.lat) ? input.lat.toFixed(4) : '0.0000';
  const rLng = typeof input.lng === 'number' && Number.isFinite(input.lng) ? input.lng.toFixed(4) : '0.0000';
  return `geo:${cat}:${rLat}:${rLng}`;
}

export function rankSharedAssetListings(listings: readonly SharedAssetListing[]): SharedAssetListing[] {
  return [...listings].sort((a, b) => {
    const roleDiff = SHARED_ROLE_WEIGHT[a.role] - SHARED_ROLE_WEIGHT[b.role];
    if (roleDiff !== 0) return roleDiff;
    const tierDiff = b.verificationTier - a.verificationTier;
    if (tierDiff !== 0) return tierDiff;
    return a.priceMinor - b.priceMinor;
  });
}

// ---------------------------------------------------------------------------
// 2.2 Availability Freshness & Auto-Degradation after 2 unanswered pings
// ---------------------------------------------------------------------------

export function shouldAutoDegradeOnSilence(consecutiveUnansweredPings: number): boolean {
  return Number.isFinite(consecutiveUnansweredPings) && consecutiveUnansweredPings >= 2;
}

export type HonestAvailabilityLevel = 'confirmed_now' | 'to_confirm' | 'recent_activity' | 'paused' | 'closed';

export function resolveHonestAvailabilityBadge(input: {
  operationalState?: string | null;
  availabilityState?: string | null;
  unansweredPings?: number;
  expiresAt?: string | null;
  nowMs?: number;
}): { level: HonestAvailabilityLevel; label: string } {
  if (input.operationalState === 'ferme') return { level: 'closed', label: 'Fermé' };
  if (input.operationalState === 'pause') return { level: 'paused', label: 'En pause' };
  if (shouldAutoDegradeOnSilence(input.unansweredPings ?? 0)) {
    return { level: 'to_confirm', label: 'À confirmer' };
  }
  const now = input.nowMs ?? Date.now();
  const expMs = input.expiresAt ? Date.parse(input.expiresAt) : NaN;
  const isFresh = Number.isFinite(expMs) ? expMs > now : true;
  if (input.availabilityState === 'en_stock' && isFresh) {
    return { level: 'confirmed_now', label: 'Confirmé maintenant' };
  }
  if (input.availabilityState === 'en_stock' && !isFresh) {
    return { level: 'recent_activity', label: 'Activité récente' };
  }
  return { level: 'to_confirm', label: 'À confirmer' };
}

// ---------------------------------------------------------------------------
// 2.3 Dynamic Bulk Credit Calibration (1 credit = up to 100 entities)
// ---------------------------------------------------------------------------

export const ENTITIES_PER_BULK_CREDIT = 100;

export interface BulkCalibrationResult {
  entitiesTargeted: number;
  creditsRequired: number;
  label: string;
}

export function calibrateBulkCredits(availableEntities: number, requestedCap: number): BulkCalibrationResult {
  const safeAvailable = Math.max(0, Math.floor(availableEntities));
  const safeCap = Math.max(1, Math.floor(requestedCap));
  const entitiesTargeted = Math.min(safeAvailable, safeCap);
  if (entitiesTargeted === 0) {
    return { entitiesTargeted: 0, creditsRequired: 0, label: 'Aucune entité disponible dans cette zone.' };
  }
  const creditsRequired = Math.max(0.01, Math.round((entitiesTargeted / ENTITIES_PER_BULK_CREDIT) * 100) / 100);
  const label =
    creditsRequired <= 1
      ? `${entitiesTargeted} vendeur${entitiesTargeted > 1 ? 's' : ''} · ${creditsRequired.toFixed(2).replace('.', ',')} crédit`
      : `${entitiesTargeted} vendeurs · ${creditsRequired.toFixed(2).replace('.', ',')} crédits`;
  return { entitiesTargeted, creditsRequired, label };
}

// ---------------------------------------------------------------------------
// 2.4 Omni Transaction Code & Anti-Replay Guard
// ---------------------------------------------------------------------------

export function formatOmniTransactionCode(rawId: string): string {
  const cleaned = rawId.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  const core = cleaned.slice(0, 8).padEnd(8, '0');
  return `OMN-${core.slice(0, 4)}-${core.slice(4, 8)}`;
}

export function normalizeOmniCode(raw: string): string | null {
  const trimmed = raw.trim().toUpperCase();
  if (!trimmed) return null;
  const direct = trimmed.match(/^OMN[- ]?([A-Z0-9]{4})[- ]?([A-Z0-9]{4})$/);
  if (direct) return `OMN-${direct[1]}-${direct[2]}`;
  if (trimmed.includes(':')) {
    const idPart = trimmed.split(':')[0]?.replace(/[^A-Z0-9]/g, '');
    if (idPart && idPart.length >= 8) return formatOmniTransactionCode(idPart);
  }
  const alnum = trimmed.replace(/[^A-Z0-9]/g, '');
  if (alnum.length === 8) return `OMN-${alnum.slice(0, 4)}-${alnum.slice(4, 8)}`;
  return null;
}

export function validateOmniCodeReplay(
  record: { code: string; status: 'active' | 'consumed' | 'expired' | 'revoked'; expiresAt?: string | null },
  nowMs = Date.now(),
): { valid: boolean; reason?: 'INVALID_FORMAT' | 'REPLAY_BLOCKED' | 'EXPIRED' | 'REVOKED' } {
  if (!normalizeOmniCode(record.code)) return { valid: false, reason: 'INVALID_FORMAT' };
  if (record.status === 'consumed') return { valid: false, reason: 'REPLAY_BLOCKED' };
  if (record.status === 'revoked') return { valid: false, reason: 'REVOKED' };
  if (record.status === 'expired') return { valid: false, reason: 'EXPIRED' };
  if (record.expiresAt) {
    const exp = Date.parse(record.expiresAt);
    if (Number.isFinite(exp) && exp <= nowMs) return { valid: false, reason: 'EXPIRED' };
  }
  return { valid: true };
}

// ---------------------------------------------------------------------------
// Data Graph / k-Anonymat (Qui · Quoi · Quand · Où · Combien)
// ---------------------------------------------------------------------------

export interface DataLedgerRawRow {
  actorKind: string;
  category: string;
  windowLabel: string;
  zoneLabel: string;
  quantity: number;
  cohortSize: number;
}

export interface AnonymizedDataLedgerRow {
  cohortOk: boolean;
  qui: string;
  quoi: string;
  quand: string;
  ou: string;
  combien: string;
}

export function anonymizeLedgerRow(row: DataLedgerRawRow, minK = 5): AnonymizedDataLedgerRow {
  const safeCohort = Math.max(0, Math.floor(row.cohortSize));
  const cohortOk = safeCohort >= minK;
  return {
    cohortOk,
    qui: cohortOk ? `Cohorte ${row.actorKind} (${safeCohort})` : `Agrégat protégé (< ${minK})`,
    quoi: row.category,
    quand: row.windowLabel,
    ou: row.zoneLabel,
    combien: cohortOk ? `${Math.max(0, Math.round(row.quantity))} unités` : 'Masqué',
  };
}

// ---------------------------------------------------------------------------
// 3.0 Real-Time Quantity Availability, AI-Ready Pro Hook & Dual QR Roles
// ---------------------------------------------------------------------------

export type AvailabilitySignalOrigin =
  | 'live_stock_ledger'
  | 'pro_ai_assistant'
  | 'manual_reply'
  | 'declared_catalogue';

export type InstantAvailabilityStatus =
  | 'verified_instant'
  | 'live_confirm_required'
  | 'insufficient_qty'
  | 'unavailable';

export interface InstantAvailabilityVerdict {
  status: InstantAvailabilityStatus;
  shortLabel: string;
  detail: string;
  requiresDirectCheck: boolean;
  aiAutomationReady: boolean;
  signalAgeMinutes: number | null;
}

/** Max age (minutes) for a manual seller reply to remain valid without live telemetry. */
export const INSTANT_MANUAL_REPLY_WINDOW_MIN = 15;

export function evaluateInstantAvailabilityVerdict(input: {
  operationalState?: string | null;
  availabilityState?: string | null;
  signalOrigin?: AvailabilitySignalOrigin;
  signalAgeMinutes?: number | null;
  availableStock?: number | null;
  requestedQty?: number;
  unansweredPings?: number;
  expiresAt?: string | null;
  sellerProActive?: boolean;
  nowMs?: number;
}): InstantAvailabilityVerdict {
  const requestedQty = Math.max(1, Math.floor(input.requestedQty ?? 1));
  const aiAutomationReady = Boolean(input.sellerProActive);
  const ageMin = typeof input.signalAgeMinutes === 'number' && Number.isFinite(input.signalAgeMinutes)
    ? Math.max(0, Math.round(input.signalAgeMinutes))
    : null;

  if (input.operationalState === 'ferme') {
    return {
      status: 'unavailable',
      shortLabel: 'Fermé',
      detail: 'L’établissement est actuellement fermé.',
      requiresDirectCheck: false,
      aiAutomationReady,
      signalAgeMinutes: ageMin,
    };
  }
  if (input.operationalState === 'pause') {
    return {
      status: 'unavailable',
      shortLabel: 'En pause',
      detail: 'Le vendeur a mis ses réponses en pause temporaire.',
      requiresDirectCheck: false,
      aiAutomationReady,
      signalAgeMinutes: ageMin,
    };
  }
  if (input.availabilityState === 'bientot') {
    return {
      status: 'unavailable',
      shortLabel: 'Bientôt',
      detail: 'Réapprovisionnement annoncé : indisponible à l’instant.',
      requiresDirectCheck: false,
      aiAutomationReady,
      signalAgeMinutes: ageMin,
    };
  }
  if (shouldAutoDegradeOnSilence(input.unansweredPings ?? 0)) {
    return {
      status: 'live_confirm_required',
      shortLabel: `À vérifier (×${requestedQty})`,
      detail: 'Deux demandes récentes sont restées sans réponse : confirmation directe requise avant déplacement.',
      requiresDirectCheck: true,
      aiAutomationReady,
      signalAgeMinutes: ageMin,
    };
  }

  if (typeof input.availableStock === 'number' && Number.isFinite(input.availableStock) && input.availableStock < requestedQty) {
    return {
      status: 'insufficient_qty',
      shortLabel: `Stock insuffisant (${Math.max(0, input.availableStock)}/${requestedQty})`,
      detail: `Le stock déclaré (${Math.max(0, input.availableStock)}) ne couvre pas votre besoin exact de ×${requestedQty}. Demandez au vendeur s’il peut compléter.`,
      requiresDirectCheck: true,
      aiAutomationReady,
      signalAgeMinutes: ageMin,
    };
  }

  const now = input.nowMs ?? Date.now();
  const expMs = input.expiresAt ? Date.parse(input.expiresAt) : NaN;
  const ttlValid = Number.isFinite(expMs) ? expMs > now : false;
  const origin = input.signalOrigin ?? 'declared_catalogue';
  const isManualFresh = origin === 'manual_reply' && ageMin !== null && ageMin <= INSTANT_MANUAL_REPLY_WINDOW_MIN;
  const isProLive = (origin === 'live_stock_ledger' || origin === 'pro_ai_assistant')
    && input.availabilityState === 'en_stock'
    && ttlValid
    && typeof input.availableStock === 'number'
    && input.availableStock >= requestedQty;

  if (isProLive) {
    return {
      status: 'verified_instant',
      shortLabel: `Dispo à l’instant · ×${requestedQty}`,
      detail: origin === 'pro_ai_assistant'
        ? `Confirmé automatiquement à l’instant pour ×${requestedQty} via suivi Pro.`
        : `Stock suivi en direct (${input.availableStock} dispo) pour votre besoin de ×${requestedQty}.`,
      requiresDirectCheck: false,
      aiAutomationReady,
      signalAgeMinutes: ageMin ?? 0,
    };
  }

  if (isManualFresh && input.availabilityState === 'en_stock') {
    return {
      status: 'verified_instant',
      shortLabel: `Confirmé · il y a ${ageMin} min`,
      detail: `Confirmation récente du vendeur il y a ${ageMin} min pour cette quantité.`,
      requiresDirectCheck: false,
      aiAutomationReady,
      signalAgeMinutes: ageMin,
    };
  }

  const ageText = ageMin !== null
    ? ageMin >= 60
      ? `il y a ${Math.floor(ageMin / 60)} h`
      : `il y a ${ageMin} min`
    : 'non horodaté';

  return {
    status: 'live_confirm_required',
    shortLabel: `Vérifier en direct (×${requestedQty})`,
    detail: ageMin !== null && ageMin > INSTANT_MANUAL_REPLY_WINDOW_MIN
      ? `Dernier signal ${ageText} : insuffisant pour garantir l’article à la seconde près. Lancez une vérification directe pour ×${requestedQty}.`
      : `Aucune preuve temps réel pour ×${requestedQty} : envoyez une demande directe en un geste.`,
    requiresDirectCheck: true,
    aiAutomationReady,
    signalAgeMinutes: ageMin,
  };
}

export const QR_ROLE_DEFINITIONS = {
  entity: {
    title: 'QR d’Entité (Vitrine & Comptoir)',
    badge: 'QR permanent',
    summary: 'Affiché en boutique ou sur le stand : prouve votre passage sur place, ouvre les offres et remises du lieu et lance une intention d’achat.',
  },
  transaction: {
    title: 'QR de Transaction & Code Express',
    badge: 'Usage unique · OMN-XXXX',
    summary: 'Présenté par l’acheteur à la caisse : déduit le stock à l’instant, applique la remise Omni garantie et valide la vente traçable.',
  },
} as const;

export const OMNI_DISCOUNT_MODEL = {
  headline: 'Pourquoi chaque offre porte une remise comptoir Omni',
  summary: 'Proposer un avantage comptoir (-1 % à -30 %) donne à l’acheteur une raison concrète de présenter son QR de Transaction plutôt que de payer sans trace. Chaque scan met à jour votre stock réel et construit vos paliers de confiance 0 à 4.',
} as const;

export const HOLIDAY_SEARCH_PRESETS: readonly { label: string; query: string }[] = [
  { label: 'Coffrets Fêtes', query: 'coffret' },
  { label: 'Épicerie Noël', query: 'riz' },
  { label: 'Boissons & Table', query: 'huile' },
  { label: 'Cadeaux Tech', query: 'telephone' },
];

