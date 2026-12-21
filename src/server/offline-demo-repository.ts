import { foldAccents } from '../domain/text-fold';
import { BULK_PACKS } from '../domain/pricing';

type DemoProduct = {
  id: string;
  facilityId: string;
  name: string;
  description: string | null;
  category: string | null;
  unit: string;
  couponLabel: string | null;
  currency: string;
  stockLoueOmni: number;
  prixOriginal: number;
  prixReduit: number;
  pourcentageReduction: number;
  positionKind: 'fixe' | 'mobile' | 'immaterielle' | null;
  uniquenessKind: 'renouvelable' | 'piece_unique' | null;
  handoverKind: 'retrait' | 'livraison' | 'immateriel' | null;
  priceKind: 'fixe' | 'negociable' | null;
  conditionKind: 'neuf' | 'occasion' | null;
  media: Array<{ url: string; kind: 'image' }>;
  availabilityState: 'en_stock' | 'verifie' | 'a_valider' | 'bientot';
  availabilityExpiresAt: string | null;
  existence: { level: 0 | 1 | 2 | 3 | 4; label: string; hint: string };
  integrity: { state: 'ok' | 'partielle' | 'insuffisante'; passed: number; total: number; failed: string[] };
  reputation: { count: number; score: number | null };
};

type DemoFacility = {
  id: string;
  name: string;
  category: string;
  address: string | null;
  latitude: number;
  longitude: number;
  trust: string;
  plan: string;
  productCount: number;
  minPriceMinor?: number;
  minPriceOriginalMinor?: number;
  priceCurrency?: string;
  maxDiscountPercent?: number;
  entityId: string | null;
  entityName: string | null;
  entityKind: 'individu' | 'organisation' | null;
  sponsored: boolean;
  existenceLevel: number;
  availabilityExpiresAt: string | null;
  availabilityState: string | null;
  facilityType: 'fixe' | 'mobile' | 'digital' | null;
  rayonKm: number | null;
  products: DemoProduct[];
};

const futureIso = (hours = 20) => new Date(Date.now() + hours * 3600_000).toISOString();

const DEMO_FACILITIES: DemoFacility[] = [
  {
    id: '11111111-1111-4111-8111-111111111101',
    name: 'Marché Frais Adidogomé',
    category: 'Alimentation',
    address: 'Route de Kpalimé, Adidogomé, Lomé',
    latitude: 6.1784,
    longitude: 1.1812,
    trust: 'confirmed',
    plan: 'pro_active',
    productCount: 2,
    minPriceMinor: 180000,
    minPriceOriginalMinor: 200000,
    priceCurrency: 'XOF',
    maxDiscountPercent: 10,
    entityId: '22222222-2222-4222-8222-222222222201',
    entityName: 'Coopérative Adidogomé Frais',
    entityKind: 'organisation',
    sponsored: true,
    existenceLevel: 4,
    availabilityExpiresAt: futureIso(18),
    availabilityState: 'en_stock',
    facilityType: 'fixe',
    rayonKm: null,
    products: [
      {
        id: '33333333-3333-4333-8333-333333333301',
        facilityId: '11111111-1111-4111-8111-111111111101',
        name: 'Panier de fruits locaux',
        description: 'Mangues, ananas Pain de Sucre et papayes récoltés le matin à Lomé.',
        category: 'Alimentation',
        unit: 'panier',
        couponLabel: '-10%',
        currency: 'XOF',
        stockLoueOmni: 12,
        prixOriginal: 250000,
        prixReduit: 225000,
        pourcentageReduction: 10,
        positionKind: 'fixe',
        uniquenessKind: 'renouvelable',
        handoverKind: 'retrait',
        priceKind: 'fixe',
        conditionKind: 'neuf',
        media: [{ url: '/demo/panier-fruits.png', kind: 'image' }],
        availabilityState: 'en_stock',
        availabilityExpiresAt: futureIso(18),
        existence: { level: 4, label: 'Transactable', hint: 'transaction Omni possible maintenant' },
        integrity: { state: 'ok', passed: 4, total: 4, failed: [] },
        reputation: { count: 14, score: 4.8 },
      },
      {
        id: '33333333-3333-4333-8333-333333333302',
        facilityId: '11111111-1111-4111-8111-111111111101',
        name: 'Jus de gingembre pressé (1L)',
        description: 'Bouteille fraîche sans conservateurs, gingembre bio et ananas.',
        category: 'Boissons',
        unit: 'bouteille',
        couponLabel: '-10%',
        currency: 'XOF',
        stockLoueOmni: 24,
        prixOriginal: 200000,
        prixReduit: 180000,
        pourcentageReduction: 10,
        positionKind: 'fixe',
        uniquenessKind: 'renouvelable',
        handoverKind: 'livraison',
        priceKind: 'fixe',
        conditionKind: 'neuf',
        media: [{ url: '/demo/jus-gingembre.png', kind: 'image' }],
        availabilityState: 'verifie',
        availabilityExpiresAt: futureIso(18),
        existence: { level: 4, label: 'Transactable', hint: 'transaction Omni possible maintenant' },
        integrity: { state: 'ok', passed: 4, total: 4, failed: [] },
        reputation: { count: 9, score: 4.9 },
      },
    ],
  },
  {
    id: '11111111-1111-4111-8111-111111111102',
    name: 'Atelier Bè-Château',
    category: 'Électronique & Réparation',
    address: 'Boulevard Houphouët-Boigny, Bè, Lomé',
    latitude: 6.1356,
    longitude: 1.2368,
    trust: 'confirmed',
    plan: 'free',
    productCount: 1,
    minPriceMinor: 350000,
    minPriceOriginalMinor: 350000,
    priceCurrency: 'XOF',
    maxDiscountPercent: 0,
    entityId: '22222222-2222-4222-8222-222222222202',
    entityName: 'Koffi Tech Lomé',
    entityKind: 'individu',
    sponsored: false,
    existenceLevel: 4,
    availabilityExpiresAt: futureIso(12),
    availabilityState: 'en_stock',
    facilityType: 'fixe',
    rayonKm: null,
    products: [
      {
        id: '33333333-3333-4333-8333-333333333303',
        facilityId: '11111111-1111-4111-8111-111111111102',
        name: 'Chargeur USB-C 65W GaN (pièce unique)',
        description: 'Adaptateur rapide testé en atelier, câble tressé inclus.',
        category: 'Électronique',
        unit: 'pièce',
        couponLabel: null,
        currency: 'XOF',
        stockLoueOmni: 1,
        prixOriginal: 350000,
        prixReduit: 350000,
        pourcentageReduction: 0,
        positionKind: 'fixe',
        uniquenessKind: 'piece_unique',
        handoverKind: 'retrait',
        priceKind: 'negociable',
        conditionKind: 'occasion',
        media: [],
        availabilityState: 'en_stock',
        availabilityExpiresAt: futureIso(12),
        existence: { level: 4, label: 'Transactable', hint: 'transaction Omni possible maintenant' },
        integrity: { state: 'partielle', passed: 3, total: 4, failed: ['visuel'] },
        reputation: { count: 4, score: 4.5 },
      },
    ],
  },
  {
    id: '11111111-1111-4111-8111-111111111103',
    name: 'Cuisine Tokoin Ramco',
    category: 'Restauration',
    address: 'Carrefour Ramco, Tokoin, Lomé',
    latitude: 6.1538,
    longitude: 1.2175,
    trust: 'unconfirmed',
    plan: 'pro_active',
    productCount: 1,
    minPriceMinor: 300000,
    minPriceOriginalMinor: 300000,
    priceCurrency: 'XOF',
    maxDiscountPercent: 0,
    entityId: '22222222-2222-4222-8222-222222222203',
    entityName: 'Maison Tokoin',
    entityKind: 'organisation',
    sponsored: false,
    existenceLevel: 3,
    availabilityExpiresAt: futureIso(6),
    availabilityState: 'en_stock',
    facilityType: 'mobile',
    rayonKm: 8,
    products: [
      {
        id: '33333333-3333-4333-8333-333333333304',
        facilityId: '11111111-1111-4111-8111-111111111103',
        name: 'Box Déjeuner Grillades & Alloco',
        description: 'Portion complète préparée sur commande, livraison dans un rayon de 8 km.',
        category: 'Restauration',
        unit: 'box',
        couponLabel: null,
        currency: 'XOF',
        stockLoueOmni: 8,
        prixOriginal: 300000,
        prixReduit: 300000,
        pourcentageReduction: 0,
        positionKind: 'mobile',
        uniquenessKind: 'renouvelable',
        handoverKind: 'livraison',
        priceKind: 'fixe',
        conditionKind: 'neuf',
        media: [{ url: '/demo/box-dejeuner.png', kind: 'image' }],
        availabilityState: 'en_stock',
        availabilityExpiresAt: futureIso(6),
        existence: { level: 3, label: 'Disponibilité vivante', hint: 'confirmée récemment' },
        integrity: { state: 'ok', passed: 4, total: 4, failed: [] },
        reputation: { count: 7, score: 4.7 },
      },
    ],
  },
  {
    id: '11111111-1111-4111-8111-111111111104',
    name: 'Pharmacie Grand Marché',
    category: 'Santé',
    address: 'Rue du Commerce, Assigamé, Lomé',
    latitude: 6.1282,
    longitude: 1.2255,
    trust: 'unclaimed',
    plan: 'free',
    productCount: 0,
    entityId: null,
    entityName: null,
    entityKind: null,
    sponsored: false,
    existenceLevel: 0,
    availabilityExpiresAt: null,
    availabilityState: null,
    facilityType: null,
    rayonKm: null,
    products: [],
  },
  {
    id: '11111111-1111-4111-8111-111111111105',
    name: 'Librairie Agoè-Nyivé',
    category: 'Livres & Papeterie',
    address: 'Carrefour 2 Lions, Agoè, Lomé',
    latitude: 6.2121,
    longitude: 1.1995,
    trust: 'unclaimed',
    plan: 'free',
    productCount: 0,
    entityId: null,
    entityName: null,
    entityKind: null,
    sponsored: false,
    existenceLevel: 0,
    availabilityExpiresAt: null,
    availabilityState: null,
    facilityType: 'fixe',
    rayonKm: null,
    products: [],
  },
];

export function createOfflineDemoRepository() {
  const favorites = new Map<string, Set<string>>();
  const savedSearches = new Map<string, Array<{ id: string; query: string; category: string | null; budgetMaxMinor: number | null; createdAt: string }>>();

  const base = {
    async listPublicFacilities(
      bounds?: [number, number, number, number],
      query?: string,
      category?: string,
      constraints?: {
        budgetMaxMinor?: number;
        quantiteMin?: number;
        rayonKm?: number;
        operationalState?: 'ouvert';
      },
    ) {
      const q = foldAccents(query ?? '').trim();
      const cat = foldAccents(category ?? '').trim();
      return DEMO_FACILITIES.filter((f) => {
        if (bounds) {
          const [west, south, east, north] = bounds;
          if (f.longitude < west || f.longitude > east || f.latitude < south || f.latitude > north) return false;
        }
        if (cat && !foldAccents(f.category).includes(cat)) return false;
        if (q) {
          const haystack = foldAccents(
            [f.name, f.category, f.address ?? '', f.entityName ?? '', ...f.products.map((p) => `${p.name} ${p.description ?? ''}`)].join(' '),
          );
          if (!q.split(/\s+/).every((tok) => haystack.includes(tok))) return false;
        }
        if (constraints?.budgetMaxMinor !== undefined && constraints.budgetMaxMinor > 0) {
          if (f.minPriceMinor === undefined || f.minPriceMinor > constraints.budgetMaxMinor) return false;
        }
        if (constraints?.quantiteMin !== undefined && constraints.quantiteMin > 0) {
          if (!f.products.some((p) => p.stockLoueOmni >= constraints.quantiteMin!)) return false;
        }
        return true;
      }).map(({ products: _p, ...summary }) => summary);
    },

    async getPublicStats() {
      const offers = DEMO_FACILITIES.reduce((sum, f) => sum + f.products.length, 0);
      return { facilities: DEMO_FACILITIES.length, offers };
    },

    async getFacilityDetail(id: string) {
      return DEMO_FACILITIES.find((f) => f.id === id) ?? null;
    },

    async searchPublicEntities(query?: string) {
      const q = foldAccents(query ?? '').trim();
      const byEntity = new Map<string, {
        id: string;
        name: string;
        kind: 'individu' | 'organisation';
        trust: string;
        category: string | null;
        address: string | null;
        latitude: number | null;
        longitude: number | null;
        offerCount: number;
        minPriceMinor: number | null;
        currency: string | null;
      }>();
      for (const f of DEMO_FACILITIES) {
        if (!f.entityId || !f.entityName) continue;
        if (q && !foldAccents(f.entityName).includes(q)) continue;
        byEntity.set(f.entityId, {
          id: f.entityId,
          name: f.entityName,
          kind: f.entityKind ?? 'organisation',
          trust: f.trust,
          category: f.category,
          address: f.address,
          latitude: f.latitude,
          longitude: f.longitude,
          offerCount: f.products.length,
          minPriceMinor: f.minPriceMinor ?? null,
          currency: f.priceCurrency ?? 'XOF',
        });
      }
      return Array.from(byEntity.values());
    },

    async getPublicEntity(id: string) {
      const facility = DEMO_FACILITIES.find((f) => f.entityId === id);
      if (!facility || !facility.entityId || !facility.entityName) return null;
      return {
        id: facility.entityId,
        name: facility.entityName,
        kind: facility.entityKind ?? 'organisation',
        trust: facility.trust,
        category: facility.category,
        address: facility.address,
        latitude: facility.latitude,
        longitude: facility.longitude,
        offerCount: facility.products.length,
        minPriceMinor: facility.minPriceMinor ?? null,
        currency: facility.priceCurrency ?? 'XOF',
        offers: facility.products,
      };
    },

    async getAccountContext(input: { authUserId: string }) {
      return {
        accountId: `demo-${input.authUserId}`,
        roles: ['buyer'],
        onboardingState: 'buyer_ready',
        suspended: false,
        facilityCount: 0,
        ownedFacilityIds: [],
        capabilities: {
          sellerWorkspace: false,
          operatorTools: false,
          reviewerWorkspace: false,
          adminTools: false,
        },
        phoneDeclared: null,
      };
    },

    async listFavorites(input: { authUserId: string }) {
      const ids = Array.from(favorites.get(input.authUserId) ?? []);
      return DEMO_FACILITIES.filter((f) => ids.includes(f.id)).map(({ products: _p, ...f }) => f);
    },

    async addFavorite(input: { authUserId: string; facilityId: string }) {
      const set = favorites.get(input.authUserId) ?? new Set<string>();
      set.add(input.facilityId);
      favorites.set(input.authUserId, set);
      return { ok: true, facilityId: input.facilityId };
    },

    async removeFavorite(input: { authUserId: string; facilityId: string }) {
      favorites.get(input.authUserId)?.delete(input.facilityId);
      return { ok: true, facilityId: input.facilityId };
    },

    async listSavedSearches(input: { authUserId: string }) {
      return savedSearches.get(input.authUserId) ?? [];
    },

    async createSavedSearch(input: { authUserId: string; query: string; category?: string | null; budgetMaxMinor?: number | null }) {
      const list = savedSearches.get(input.authUserId) ?? [];
      const item = {
        id: crypto.randomUUID(),
        query: input.query,
        category: input.category ?? null,
        budgetMaxMinor: input.budgetMaxMinor ?? null,
        createdAt: new Date().toISOString(),
      };
      list.unshift(item);
      savedSearches.set(input.authUserId, list);
      return item;
    },

    async deleteSavedSearch(input: { authUserId: string; searchId: string }) {
      const list = (savedSearches.get(input.authUserId) ?? []).filter((s) => s.id !== input.searchId);
      savedSearches.set(input.authUserId, list);
      return { deleted: true };
    },

    async listNotificationInbox() {
      return [];
    },

    async getBuyerCreditSummary(input?: { authUserId?: string }) {
      const month = new Date().toISOString().slice(0, 7);
      return {
        accountId: input?.authUserId ? `demo-${input.authUserId}` : 'demo-buyer',
        plan: 'free' as const,
        monthlyQuota: 3,
        creditsUsed: 0,
        extraCredits: 0,
        creditsRemaining: 3,
        periodMonth: month,
      };
    },

    async getBuyerProStatus(input?: { authUserId?: string }) {
      return {
        accountId: input?.authUserId ? `demo-${input.authUserId}` : 'demo-buyer',
        plan: 'free' as const,
        entitlementId: null,
        startsAt: null,
        endsAt: null,
        renewalOptIn: false,
        daysLeft: 0,
        proPriceMinor: 300000,
        billingCurrency: 'XOF',
        baseProPriceUsdMinor: 500,
        baseBillingCurrency: 'USD',
        walletBalanceMinor: 0,
        sufficientFunds: false,
        compareQuota: 3,
      };
    },

    async getBulkPacks() {
      return BULK_PACKS.map((p) => ({
        id: p.id,
        credits: p.credits,
        priceMinor: p.priceMinor,
        billingCurrency: p.billingCurrency,
      }));
    },

    async listOpenTransactions() {
      return [];
    },

    async listClosedTransactions() {
      return [];
    },

    async getBuyerAvailabilityRequests() {
      return [];
    },

    async getWalletOverview(input?: { authUserId?: string }) {
      return {
        walletId: input?.authUserId ? `demo-wallet-${input.authUserId}` : 'demo-wallet',
        currency: 'XOF',
        balanceMinor: 0,
        bonusBalanceMinor: 0,
        facilities: [],
        entries: [],
      };
    },

    async getSellerCatalogue() {
      return { authorized: true, catalogReady: true, facilities: [], products: [] };
    },

    async getSellerAvailabilityQueue() {
      return { authorized: true, requests: [] };
    },

    async getSellerSlots() {
      return {
        standing: {
          freeTotal: 1,
          freeUsed: 0,
          freeAvailable: 1,
          paidTotal: 0,
          paidUsed: 0,
          paidAvailable: 0,
          canCreate: true,
          needsPaidSlot: false,
        },
        slotPriceMinor: 300000,
        billingCurrency: 'XOF',
      };
    },

    async listPendingPushDeliveries() {
      return [];
    },

    async hasLivePurchaseIntent() {
      return false;
    },

    async getAdminConsole() {
      return { authorized: false, pendingActivations: 0, pendingClaims: 0, pendingReports: 0, auditEventsToday: 0 };
    },
  };

  return new Proxy(base as Record<string, (...args: unknown[]) => Promise<unknown>>, {
    get(target, prop) {
      if (typeof prop === 'string' && prop in target) return target[prop];
      return async () => {
        throw new Error('Base de données non configurée dans cet environnement.');
      };
    },
  });
}
