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

export type BuyerAdPreference = 'standard' | 'relevant_only' | 'hide_all';

export interface AdTargetingContext {
  category?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  priceMinor?: number | null;
  hourOfDay?: number | null;
  fulfillment?: 'pickup' | 'delivery' | 'online' | 'any' | null;
  recentCategories?: string[];
}

export interface AdTargetingRule {
  category?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  radiusKm?: number | null;
  priceMinMinor?: number | null;
  priceMaxMinor?: number | null;
  timeWindow?: string | null;
  fulfillment?: 'pickup' | 'delivery' | 'online' | 'any' | null;
}

export interface QrTransactionSignalSummary {
  offerCategory: string;
  zoneLabel: string;
  medianPriceMinor: number;
  peakHourBucket: number;
  fulfillmentMode: 'pickup' | 'delivery' | 'online';
  sampleCount: number;
}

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
  isOpenNow?: boolean;
  highlightOffer?: string;
  fulfillmentHint?: string;
  targeting?: AdTargetingRule;
  expiresAt?: string | null;
}

export interface AdPolicyContext {
  surface: AdSurface;
  isProSubscriber: boolean;
  isProPlusSubscriber?: boolean;
  buyerAdPreference?: BuyerAdPreference;
  isOnline: boolean;
}

export const AD_MIN_RESULTS_INTERVAL = 4;

const AD_BLOCKED_SURFACES = new Set<AdSurface>(['room', 'qr', 'auth', 'kyc', 'admin', 'offline']);

export function shouldRenderAdSlot(context: AdPolicyContext): boolean {
  if (!context.isOnline) return false;
  if (AD_BLOCKED_SURFACES.has(context.surface)) return false;
  if (context.buyerAdPreference === 'hide_all') return false;
  if (context.isProPlusSubscriber) return context.buyerAdPreference === 'relevant_only';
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

function haversineKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad;
  const dLng = (bLng - aLng) * rad;
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Scores active ad creatives against geo/category/price/time signals drawn from
 * validated QR transactions. For Buyer Pro+ `relevant_only`, only strictly
 * relevant matches (score >= 45) are eligible.
 */
export function rankContextualAds(
  creatives: readonly AdCreative[],
  context: AdTargetingContext,
  options?: { relevantOnly?: boolean; nowMs?: number },
): AdCreative[] {
  const nowMs = options?.nowMs ?? Date.now();
  const scored: Array<{ creative: AdCreative; score: number }> = [];
  for (const raw of creatives) {
    const creative = sanitizeAdCreative(raw);
    if (!creative) continue;
    if (creative.expiresAt && Date.parse(creative.expiresAt) <= nowMs) continue;
    const rule = creative.targeting;
    let score = 10;
    if (rule?.category && context.category && rule.category.toLowerCase() === context.category.toLowerCase()) {
      score += 40;
    } else if (rule?.category && context.recentCategories?.some((c) => c.toLowerCase() === rule.category!.toLowerCase())) {
      score += 28;
    }
    if (
      typeof rule?.latitude === 'number'
      && typeof rule?.longitude === 'number'
      && typeof context.latitude === 'number'
      && typeof context.longitude === 'number'
    ) {
      const dist = haversineKm(context.latitude, context.longitude, rule.latitude, rule.longitude);
      const maxKm = rule.radiusKm && rule.radiusKm > 0 ? rule.radiusKm : 15;
      if (dist > maxKm) continue;
      score += Math.round(Math.max(0, 1 - dist / maxKm) * 30);
    }
    if (typeof context.priceMinor === 'number' && rule) {
      const minOk = rule.priceMinMinor == null || context.priceMinor >= rule.priceMinMinor;
      const maxOk = rule.priceMaxMinor == null || context.priceMinor <= rule.priceMaxMinor;
      if (minOk && maxOk && (rule.priceMinMinor != null || rule.priceMaxMinor != null)) {
        score += 15;
      }
    }
    if (rule?.fulfillment && rule.fulfillment !== 'any' && context.fulfillment === rule.fulfillment) {
      score += 10;
    }
    if (options?.relevantOnly && score < 45) continue;
    scored.push({ creative, score });
  }
  return scored.sort((a, b) => b.score - a.score).map((item) => item.creative);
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
