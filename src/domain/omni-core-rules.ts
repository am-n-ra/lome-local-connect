/**
 * Core V2.5 pure domain rules:
 *  - Reversible 5-tier seller verification ladder (0 -> 4)
 *  - Dynamic Bulk credit calibration (1 credit = up to 100 entities)
 *  - Cross-platform Omni Transaction Code formatting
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

export const ENTITIES_PER_BULK_CREDIT = 100;

export interface BulkCalibrationResult {
  entitiesTargeted: number;
  creditsRequired: number;
  label: string;
}

/**
 * Calibrates Bulk credit spend cleanly:
 * 1 credit covers up to 100 qualified entities, scaled down proportionally
 * when fewer vendors are actually available or selected in the zone.
 */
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

/**
 * Formats an existing server-generated transaction ID/code into a human-friendly
 * cross-platform Omni code (e.g. OMN-7K4M-9P2X) usable online and in store.
 */
export function formatOmniTransactionCode(rawId: string): string {
  const cleaned = rawId.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  const core = cleaned.slice(0, 8).padEnd(8, '0');
  return `OMN-${core.slice(0, 4)}-${core.slice(4, 8)}`;
}
