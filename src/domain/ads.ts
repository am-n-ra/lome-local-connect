import { isSafeHttpUrl } from '../platform/capacitor-bridge';

/**
 * In-app ads architecture (provider-agnostic, non-intrusive, honest labeling).
 * Supports both:
 *  - Omni First-Party Sponsored Campaigns (local vendors promoted cleanly)
 *  - Future external networks (AdMob / Meta Audience / Web programmatic)
 *
 * Hard product rules:
 *  - Never show ads inside trust/checkout flows (auth, transaction room, QR pass, KYC, offline).
 *  - Every ad slot must display a clear "Sponsorisé" label.
 *  - Paid Pro / Enterprise users get ad-free or reduced discovery placements.
 *  - Zero blocking interstitial popups on core journeys.
 */

export type AdPlacement =
  | 'search_results_native'
  | 'entity_footer_banner'
  | 'map_sponsored_pin'
  | 'bulk_results_native'
  | 'menu_discovery_card';

export type AdSurface =
  | 'results'
  | 'facility'
  | 'map'
  | 'bulk'
  | 'menu'
  | 'room'
  | 'qr'
  | 'auth'
  | 'kyc'
  | 'admin'
  | 'offline';

export type AdNetworkProvider = 'omni_sponsored' | 'admob' | 'web_native';

export interface AdCreative {
  id: string;
  placement: AdPlacement;
  provider: AdNetworkProvider;
  sponsorName: string;
  headline: string;
  subtitle?: string;
  ctaLabel: string;
  targetUrl?: string;
  facilityId?: string;
  imageUrl?: string;
  badgeLabel?: string;
}

export interface AdPolicyContext {
  surface: AdSurface;
  isProSubscriber: boolean;
  isOnline: boolean;
}

export const AD_MIN_RESULTS_INTERVAL = 4;

const AD_BLOCKED_SURFACES = new Set<AdSurface>(['room', 'qr', 'auth', 'kyc', 'admin', 'offline']);

export function shouldRenderAdSlot(context: AdPolicyContext): boolean {
  if (!context.isOnline) return false;
  if (AD_BLOCKED_SURFACES.has(context.surface)) return false;
  if (context.isProSubscriber) return false;
  return true;
}

export function sanitizeAdCreative(raw: AdCreative | null | undefined): AdCreative | null {
  if (!raw || !raw.id.trim() || !raw.sponsorName.trim() || !raw.headline.trim()) return null;
  if (raw.targetUrl && !isSafeHttpUrl(raw.targetUrl)) return null;
  if (raw.imageUrl && !isSafeHttpUrl(raw.imageUrl)) return null;
  return {
    ...raw,
    badgeLabel: 'Sponsorisé',
  };
}

/**
 * Computes native ad insertion indices inside a result feed without ever
 * crowding the first items or placing two ads back-to-back.
 */
export function adInsertIndices(itemCount: number, interval = AD_MIN_RESULTS_INTERVAL): number[] {
  if (itemCount < interval || interval < 3) return [];
  const indices: number[] = [];
  for (let i = interval - 1; i < itemCount; i += interval) {
    indices.push(i);
  }
  return indices;
}
