import type { PublicFacility } from '../trunk/types';
import type { LocalAdminItem, LocalAvailabilityRequest, LocalSellerOffer, LocalTransaction } from './types';

export function formatMoney(minor: number | undefined, currency = 'XOF'): string {
  if (typeof minor !== 'number' || !Number.isFinite(minor)) return 'Prix à confirmer';
  const amount = Math.round(minor / 100);
  const label = currency === 'XOF' ? 'FCFA' : currency;
  return `${amount.toLocaleString('fr-FR')} ${label}`;
}

export function generateOmniCode(seed?: string): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  const source = seed ? Array.from(seed).reduce((acc, ch) => acc + ch.charCodeAt(0), 0) : Math.floor(Math.random() * 100000);
  for (let i = 0; i < 4; i++) {
    out += chars[(source + i * 7 + Math.floor(Math.random() * chars.length)) % chars.length];
  }
  return `OMN-${out}`;
}

export function facilityThumbnail(facility: PublicFacility): string {
  const cat = (facility.category || '').toLowerCase();
  if (cat.includes('boisson') || cat.includes('jus')) return '/demo/jus-gingembre.png';
  if (cat.includes('restauration') || cat.includes('repas') || cat.includes('traiteur')) return '/demo/box-dejeuner.png';
  if (cat.includes('alim') || cat.includes('marché') || cat.includes('fruit')) return '/demo/panier-fruits.png';
  return '/demo/panier-fruits.png';
}

export function trustLabel(trust: PublicFacility['trust']): { text: string; tone: 'ok' | 'warn' | 'muted' } {
  if (trust === 'confirmed') return { text: 'Confirmée', tone: 'ok' };
  if (trust === 'unconfirmed') return { text: 'Non confirmée', tone: 'warn' };
  return { text: 'Non revendiquée', tone: 'muted' };
}

export function availabilityLabel(state?: string | null): { text: string; tone: 'ok' | 'warn' | 'ruby' | 'muted' } {
  if (state === 'en_stock' || state === 'verifie') return { text: 'En stock', tone: 'ok' };
  if (state === 'a_valider') return { text: 'À confirmer (15 min)', tone: 'warn' };
  if (state === 'bientot') return { text: 'Bientôt disponible', tone: 'muted' };
  return { text: 'Vérifier le stock', tone: 'muted' };
}

export function formatRemainingMinutes(iso: string): string {
  const diff = Date.parse(iso) - Date.now();
  if (!Number.isFinite(diff) || diff <= 0) return 'Expirée';
  const mins = Math.ceil(diff / 60_000);
  return `${mins} min restantes`;
}

export const INITIAL_SELLER_OFFERS: LocalSellerOffer[] = [
  {
    id: 'so-1',
    name: 'Panier de fruits locaux (Noël)',
    category: 'Alimentation',
    unit: 'panier',
    originalPriceMinor: 250000,
    discountPercent: 10,
    stockAllocated: 12,
    uniqueness: 'renouvelable',
    availabilitySource: 'manual_15min',
    active: true,
    lastCheckedAt: new Date(Date.now() - 18 * 60_000).toISOString(),
  },
  {
    id: 'so-2',
    name: 'Jus de gingembre pressé (1L)',
    category: 'Boissons',
    unit: 'bouteille',
    originalPriceMinor: 200000,
    discountPercent: 10,
    stockAllocated: 24,
    uniqueness: 'renouvelable',
    availabilitySource: 'ai_pro_sync',
    active: true,
    lastCheckedAt: new Date(Date.now() - 6 * 60_000).toISOString(),
  },
];

export const INITIAL_ADMIN_ITEMS: LocalAdminItem[] = [
  {
    id: 'adm-1',
    facilityName: 'Boulangerie Étoile Tokoin',
    zone: 'Tokoin · Lomé',
    kind: 'claim',
    trust: 'unconfirmed',
    operationalState: 'ouvert',
    note: 'Justificatif vitrine transmis par le gérant pour activation du QR d’Entité.',
    status: 'pending',
    updatedAt: new Date(Date.now() - 45 * 60_000).toISOString(),
  },
  {
    id: 'adm-2',
    facilityName: 'Atelier Bè-Château',
    zone: 'Bè · Lomé',
    kind: 'verification',
    trust: 'confirmed',
    operationalState: 'ouvert',
    note: 'Visite terrain recommandée pour confirmer les horaires de Noël.',
    status: 'pending',
    updatedAt: new Date(Date.now() - 110 * 60_000).toISOString(),
  },
  {
    id: 'adm-3',
    facilityName: 'Point Frais Agoè',
    zone: 'Agoè · Lomé',
    kind: 'report',
    trust: 'unclaimed',
    operationalState: 'temp_indispo',
    note: 'Signalement acheteur : rupture signalée sur un lot de boissons.',
    status: 'pending',
    updatedAt: new Date(Date.now() - 25 * 60_000).toISOString(),
  },
];

const STORAGE_REQS = 'omni-2027-reqs-v1';
const STORAGE_TXNS = 'omni-2027-txns-v1';
const STORAGE_OFFERS = 'omni-2027-seller-offers-v1';
const STORAGE_ADMIN = 'omni-2027-admin-items-v1';

export function readStored<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeStored<T>(key: string, value: T): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

export const STORE_KEYS = {
  reqs: STORAGE_REQS,
  txns: STORAGE_TXNS,
  offers: STORAGE_OFFERS,
  admin: STORAGE_ADMIN,
};

export function createDemoSeedActivity(facilities: PublicFacility[]): {
  requests: LocalAvailabilityRequest[];
  transactions: LocalTransaction[];
} {
  const first = facilities[0];
  if (!first) return { requests: [], transactions: [] };
  return {
    requests: [
      {
        id: 'req-demo-1',
        facilityId: first.id,
        facilityName: first.name,
        productId: 'prod-demo-1',
        productName: 'Panier de fruits locaux',
        unitPriceMinor: first.minPriceMinor ?? 225000,
        originalPriceMinor: first.minPriceOriginalMinor ?? 250000,
        discountPercent: first.maxDiscountPercent ?? 10,
        currency: first.priceCurrency ?? 'XOF',
        quantity: 2,
        unitLabel: 'panier',
        deliveryMode: 'retrait',
        note: 'Pour le réveillon en famille',
        status: 'available',
        availableQuantity: 2,
        source: 'manual_15min',
        createdAt: new Date(Date.now() - 8 * 60_000).toISOString(),
        expiresAt: new Date(Date.now() + 7 * 60_000).toISOString(),
        respondedAt: new Date(Date.now() - 4 * 60_000).toISOString(),
        omniCode: 'OMN-NOEL',
      },
    ],
    transactions: [
      {
        id: 'txn-demo-1',
        omniCode: 'OMN-NOEL',
        facilityId: first.id,
        facilityName: first.name,
        productName: 'Panier de fruits locaux',
        quantity: 2,
        unitLabel: 'panier',
        totalMinor: 450000,
        savedMinor: 50000,
        currency: 'XOF',
        step: 'qr_ready',
        deliveryMode: 'retrait',
        createdAt: new Date(Date.now() - 12 * 60_000).toISOString(),
        updatedAt: new Date(Date.now() - 4 * 60_000).toISOString(),
        rating: null,
        messages: [
          {
            id: 'm1',
            sender: 'seller',
            text: 'Bonjour ! Les 2 paniers sont réservés au comptoir principal jusqu’à 19h.',
            at: new Date(Date.now() - 3 * 60_000).toISOString(),
          },
        ],
      },
    ],
  };
}
