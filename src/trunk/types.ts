import type { ExistenceLevel, OfferExistence, OfferIntegrity, OfferReputation } from './offer-existence';

export type PublicTrust = 'unclaimed' | 'unconfirmed' | 'confirmed';

export type SearchChannel = 'all' | 'physical' | 'digital' | 'service';

export interface SearchOptions {
  category: string;
  /** Unified index channel filter: all, physical places, online/digital sites, or services. */
  channel?: SearchChannel;
  /** Search constraint: maximum reduced price in minor units (budget_max). */
  budgetMaxMinor?: number | null;
  /**
   * ISO code of the currency `budgetMaxMinor` is expressed in (D-LOC-3).
   * The server MUST NOT compare two `price_minor` of different currencies:
   * without this, a 2 500 F budget is silently compared to a dollar price.
   */
  budgetCurrency?: string | null;
  /** Local minor units per USD minor, used to normalise a USD-priced offer (D-LOC-3). */
  budgetRatePerUsdMinor?: number | null;
  /** Search constraint: minimum Omni-rented stock (quantité_min). */
  quantiteMin?: number | null;
  /** Search constraint: search radius in kilometres (rayon_km) from the viewport centre. */
  rayonKm?: number | null;
  /** Search constraint: keep only facilities operationally open (Ouvert; operational_state). */
  operationalState?: 'ouvert' | null;
}

/** X5 — compte public honnête affiché dans la preuve sociale de l'onboarding.
 *  Dérivé de la même porte de visibilité que la carte : jamais un total interne. */
export interface PublicStats {
  facilities: number;
  offers: number;
}

export interface PublicFacility {
  id: string;
  name: string;
  category: string;
  address: string | null;
  latitude: number;
  longitude: number;
  trust: PublicTrust;
  plan: 'free' | 'pro_active' | 'pro_expired';
  productCount: number;
  /** SEARCH-01 — entry price of the cheapest published offer (discount applied), with its own currency. */
  minPriceMinor?: number;
  /** BRANCHES-PRICE-DISPLAY — original (pre-discount) price of that same cheapest offer, so the
   * card can show the struck-through price next to the Omni price. Absent when not aggregated. */
  minPriceOriginalMinor?: number;
  priceCurrency?: string;
  /** SEARCH-01 — best Omni discount (%) across published offers; drives the "Remise Omni" sort. */
  maxDiscountPercent?: number;
  source?: 'database' | 'osm';
  /** NW-13j: true when the facility has an active sponsored ad campaign (boost in buyer search). */
  sponsored?: boolean;
  /** R-E (S-11): the entity behind the place — the offer leads to its offerer. Null on cold-start places (S-05). */
  entityId?: string | null;
  entityName?: string | null;
  entityKind?: 'individu' | 'organisation' | null;
  /** S-06 — max existence level of this place's published offers (a projection, not a second rule). */
  existenceLevel?: ExistenceLevel;
  /** SEARCH-02 (D-03) — soonest expiry among the place's published offers with a window; null = none. */
  availabilityExpiresAt?: string | null;
  /** SEARCH-02 (D-03) — worst availability state among the place's published offers; null = no fact. */
  availabilityState?: ProductAvailabilityState | null;
  /** S4 (Heartwood) — la FORME du lieu : fixe / mobile (ambulant) / digital (immatériel).
   *  Absent sur les chemins de lecture qui ne le sélectionnent pas ; `null` = non déclarée
   *  (fond de carte `public_import`, S-05) — jamais inventée. */
  facilityType?: FacilityType | null;
  /** S4 — rayon d'action d'un lieu `mobile` (km). Nul ailleurs. */
  rayonKm?: number | null;
  /** Lien site web public de l'entité (pour index numérique + physique). */
  websiteUrl?: string | null;
  /** Résumé court d'entité pour pertinence/aperçu recherche. */
  entityBio?: string | null;
}

/** R-E (S-11) — the OFFERER, as seen publicly. Never carries contact (E-2). */
export interface PublicEntityBranch {
  id: string;
  name: string;
  category: string | null;
  address: string | null;
  facilityType: FacilityType | null;
  operationalState: FacilityOperationalState;
  latitude: number | null;
  longitude: number | null;
}

export interface PublicEntity {
  id: string;
  name: string;
  kind: 'individu' | 'organisation';
  trust: PublicTrust;
  category: string | null;
  address: string | null;
  /** null when the entity has no place (digital). */
  latitude: number | null;
  longitude: number | null;
  /** Published offers — a fact, never an availability promise (E-3). */
  offerCount: number;
  minPriceMinor: number | null;
  currency: string | null;
  archetype?: import('../domain/entity-media').EntityArchetype | null;
  bio?: string | null;
  logoUrl?: string | null;
  coverUrl?: string | null;
  socialLinks?: import('../domain/entity-media').SocialLinks;
  facilityType?: FacilityType | null;
}

export interface PublicEntityDetail extends PublicEntity {
  offers: PublicProduct[];
  media?: import('../domain/entity-media').EntityMediaItem[];
  socialLinks?: import('../domain/entity-media').SocialLinks;
  openingHours?: import('../domain/entity-media').OpeningHoursConfig | null;
  parentEntityId?: string | null;
  branches?: PublicEntityBranch[];
}

export interface PublicProduct {
  id: string;
  facilityId: string;
  name: string;
  description: string | null;
  category: string | null;
  unit: string;
  couponLabel: string | null;
  currency: string;
  /** Omni-rented stock (v3 stock_loué_omni) — drives availability filtering. */
  stockLoueOmni: number;
  /** Original (pre-discount) price in minor units (v3 prix_original). */
  prixOriginal: number;
  /** Discounted price in minor units (v3 prix_réduit) — always below prixOriginal. */
  prixReduit: number;
  /** Mandatory displayed discount percentage (v3 %réduction). */
  pourcentageReduction: number;
  /** S-01 — characteristics shown on the offer sheet. Null = not declared. */
  positionKind: OfferPositionKind | null;
  uniquenessKind: OfferUniquenessKind | null;
  handoverKind: OfferHandoverKind | null;
  priceKind: OfferPriceKind | null;
  conditionKind: OfferConditionKind | null;
  /** S-20 / E-03 — the offer's visual(s). Empty = no visual declared (publication blocked). */
  media: ProductMediaItem[];
  /** SEARCH-02 (D-03) — the seller's declared availability state. Absent on read paths that don't select it. */
  availabilityState?: ProductAvailabilityState;
  /** SEARCH-02 (D-03) — freshness window; freshness is DERIVED from it, never stored. */
  availabilityExpiresAt?: string | null;
  /** S-06 — derived existence level 0→4 (never stored). Absent when the surface has no facts. */
  existence?: OfferExistence;
  /** S-32 — automatic integrity, with the failed checks named. */
  integrity?: OfferIntegrity;
  /** S-32 — reputation of THIS offer (S-26 traced it). `score` null = no rating yet. */
  reputation?: OfferReputation;
}

export interface FacilityDetail extends PublicFacility {
  products: PublicProduct[];
}

export type AvailabilityRequestState = 'submitted' | 'responding' | 'responses' | 'expired' | 'cancelled';

export type AvailabilityResponseStatus = 'available' | 'partial' | 'unavailable' | 'corrected';

export type AvailabilityFreshness = 'fresh' | 'stale' | 'expired';

export interface AvailabilityResult {
  requestId: string;
  productId: string;
  facilityId: string;
  status: AvailabilityRequestState;
  expiresAt: string;
  deliveryMode: 'retrait' | 'livraison';
  note: string | null;
  message: string;
  creditCost: number;
  creditsRemaining: number;
  monthlyQuota: number;
  plan: 'free' | 'pro';
}

export interface BuyerCreditSummary {
  accountId: string;
  plan: 'free' | 'pro';
  monthlyQuota: number;
  creditsUsed: number;
  extraCredits: number;
  creditsRemaining: number;
  periodMonth: string;
}

export interface BulkAvailabilityResult {
  requestId: string;
  productId: string;
  facilityIds: string[];
  facilityCount: number;
  status: AvailabilityRequestState;
  expiresAt: string;
  deliveryMode: 'retrait' | 'livraison';
  note: string | null;
  message: string;
  creditCost: number;
  creditsRemaining: number;
  monthlyQuota: number;
  plan: 'free' | 'pro';
}

export interface BuyerAvailabilityResponse {
  id: string;
  requestId: string;
  facilityId: string;
  facilityName: string;
  facilityCategory: string;
  productId: string;
  productName: string;
  status: AvailabilityResponseStatus;
  quantityAvailable: number | null;
  priceMinor: number | null;
  currency: string;
  sellerMessage: string | null;
  observedAt: string;
  freshness: AvailabilityFreshness;
  /** Root §6.3 — `availability_responses` porte « seller/automation actor ». La surface
   *  LIT cette origine ; elle ne l'invente pas. Aujourd'hui seul le vendeur écrit
   *  (`respondAvailability`), donc `seller` partout — mais le jour où l'auto-réponse
   *  (Species §95) est construite, l'acheteur verra la différence sans migration. */
  responderKind: 'seller' | 'automation';
}

export interface AvailabilityResponsesResult {
  requestId: string;
  productId: string;
  facilityId: string;
  deliveryMode: 'retrait' | 'livraison';
  note: string | null;
  requestStatus: AvailabilityRequestState;
  expiresAt: string;
  responses: BuyerAvailabilityResponse[];
}

export interface BuyerAvailabilityRequestSummary {
  id: string;
  facilityId: string;
  facilityName: string;
  facilityCategory: string;
  productId: string;
  productName: string;
  requestedQuantity: number;
  budgetMode: 'unlimited' | 'maximum';
  budgetMinor: number | null;
  deliveryMode: 'retrait' | 'livraison';
  note: string | null;
  requestStatus: AvailabilityRequestState;
  createdAt: string;
  expiresAt: string;
  responseCount: number;
  latitude: number;
  longitude: number;
}

export interface BuyerAvailabilityRequestList {
  requests: BuyerAvailabilityRequestSummary[];
}

/** FF-4 — annulation acheteur d'une demande de dispo (Phase A uniquement, sans effet
 *  monétaire). Refusée dès qu'une intention d'achat existe (le verrou est engagé). */
export interface CancelAvailabilityRequestResult {
  requestId: string;
  status: 'cancelled';
  cancelled: boolean;
}

// TXN-G3 : le client ne redéfinit plus l'union — il la RÉUTILISE depuis le domaine
// (`src/domain/contracts.ts`), source unique. Deux listes séparées divergeaient :
// le client portait `expired` que le domaine ignorait (GAP-3 du registre).
import type { TransactionState } from '../domain/contracts';
export type { TransactionState } from '../domain/contracts';
export type ExternalPaymentMethod = 'cash' | 'mobile_money';

export interface PurchaseIntentResult {
  intentId: string;
  responseId: string;
  transactionId: string;
  buyerAccountId: string;
  state: string;
  qrToken?: string;
  qrExpiresAt?: string;
}

export interface QrTokenIssueResult {
  transactionId: string;
  token: string;
  expiresAt: string;
}

/** FF-5 — résultat de la révocation d'un QR non encore scanné. */
export interface QrRevocationResult {
  transactionId: string;
  revoked: boolean;
}

export interface QrVerificationResult {
  accepted: boolean;
  transactionId: string;
  verifiedAt?: string;
  nextReplayCount?: number;
  reason?: string;
  facilityId?: string;
  productId?: string;
  productName?: string;
  quantity?: number;
  unitPriceMinor?: number;
  couponCode?: string | null;
  netAmountMinor?: number;
}

export interface TransactionMessage {
  id: string;
  transactionId: string;
  senderRole: 'buyer' | 'seller';
  body: string;
  createdAt: string;
  seenAt: string | null;
}

export interface TransactionMessagesResult {
  transactionId: string;
  messages: TransactionMessage[];
}

export interface TransactionRatingResult {
  ratingId: string;
  transactionId: string;
  score: number;
  note: string | null;
  state: 'rated';
}

export interface TransactionTransitionResult {
  accepted: true;
  transactionId: string;
  from: TransactionState;
  to: TransactionState;
  actorRole: 'buyer' | 'seller';
}

export interface TransactionSnapshotResult {
  transactionId: string;
  state: TransactionState;
  actorRole: 'buyer' | 'seller';
  productId: string;
  facilityId: string;
  /** Nom de l'offre (acheteur ET vendeur doivent savoir quoi remettre, pas seulement un id). */
  productName: string | null;
  quantity: number;
  unitPriceMinor: number;
  /** D-TXN-PRICE : prix affiché de l'offre AVANT remise, figé à l'intention. Null = offre
   *  héritée sans remise déclarée : on n'invente pas d'origine. */
  listPriceMinor: number | null;
  /** Remise Omni appliquée (unités mineures). 0 = aucune. */
  discountMinor: number;
  couponCode: string | null;
  netAmountMinor: number;
  /** Option B (fondateur) : le vendeur a VALIDÉ via Omni (scan retrait ou clic dashboard) —
   *  c'est l'instant qui cimente le prix remisé. Dérivé de l'événement `qr_verified`. */
  cemented: boolean;
  /** Moyens de paiement acceptés au point de remise. Null = non déclaré : les deux sont
   *  alors proposés (repli honnête), jamais un mensonge sur ce qui est accepté. */
  sellerPaymentMethods: string[] | null;
  /** Contact vendeur (RAC-1) — exposé UNIQUEMENT dans le contexte d'une transaction
   *  dont l'appelant est membre (après intention d'achat), jamais publiquement. */
  sellerContactPhone: string | null;
  sellerContactWhatsapp: string | null;
  sellerFacilityName: string | null;
  /** RT-D2 — coordonnées du vendeur, exposées UNIQUEMENT dans le contexte transactionnel
   *  (membre), pour que la Room porte l'itinéraire après intention. Même règle que le
   *  contact : jamais publiquement, seulement après l'intention d'achat. */
  sellerFacilityLatitude: number | null;
  sellerFacilityLongitude: number | null;
  /** TXN-G4 (GAP-4) — état du QR acheteur. Le token EN CLAIR n'est jamais renvoyé
   *  (seul un hash est stocké) : la Room ne peut donc pas rehydrater l'image, mais
   *  elle peut dire la VÉRITÉ — un QR a-t-il déjà été émis et est-il encore valable ?
   *  `null` = aucun QR vivant. */
  qrState: { issued: true; active: boolean; expiresAt: string } | null;
}

/** FF-2 — une transaction non terminale de l'utilisateur connecté, pour l'écran
 *  « En cours » : permet de la REPRENDRE après avoir quitté (jamais annulée). */
export interface OpenTransactionSummary {
  transactionId: string;
  state: TransactionState;
  actorRole: 'buyer' | 'seller';
  productId: string;
  productName: string | null;
  facilityId: string;
  facilityName: string | null;
  quantity: number;
  netAmountMinor: number;
  /** Horodatage du dernier événement — sert d'ETA/âge dans la liste. */
  lastEventAt: string;
  createdAt: string;
}

export interface OpenTransactionsResult {
  transactions: OpenTransactionSummary[];
}

/** S-26 / B18 — une transaction TERMINÉE de l'utilisateur connecté. Deux issues :
 * `closed` (achat gelé : prix + coupon au moment T, sert le reçu) et `expired`
 * (TXN-G1 : une intention morte est terminale — elle apparaît pour ne pas
 * disparaître, sans reçu car aucun argent n'a bougé). */
export interface ClosedTransactionSummary extends OpenTransactionSummary {
  sellerName: string | null;
}

export interface ClosedTransactionsResult {
  transactions: ClosedTransactionSummary[];
}

export interface ExternalPaymentDeclarationResult {
  declarationId: string;
  transactionId: string;
  method: ExternalPaymentMethod;
  buyerAccountId: string;
}

export interface ExternalPaymentConfirmationResult {
  declarationId: string;
  transactionId: string;
  buyerAccountId: string;
  sellerAccountId: string;
  state: 'payment_confirmed';
}

export interface SellerAvailabilityRequest {
  id: string;
  facilityId: string;
  facilityName: string;
  facilityCategory: string;
  facilityTrust: PublicFacility['trust'];
  facilityPlan: PublicFacility['plan'];
  productId: string;
  productName: string;
  /** NOTIF-REPLY-2 — stock réellement offertable (alloué − réservé). */
  availableStock: number;
  /** Prix affiché de l'offre, pour pré-remplir la réponse. */
  listedPriceMinor: number | null;
  requestedQuantity: number;
  budgetMode: 'unlimited' | 'maximum';
  budgetMinor: number | null;
  proposedPriceMinor: number | null;
  likelierPriceKind: string | null;
  deliveryMode: 'retrait' | 'livraison';
  requestNote: string | null;
  requestStatus: AvailabilityRequestState;
  createdAt: string;
  expiresAt: string;
  responseStatus: AvailabilityResponseStatus | null;
  responseObservedAt: string | null;
  freshness: AvailabilityFreshness;
}

export interface SellerAvailabilityQueue {
  authorized: boolean;
  requests: SellerAvailabilityRequest[];
}

export type SellerCataloguePublicationState = 'draft' | 'pending_validation' | 'published' | 'sold_out' | 'archived';

export type FacilityType = 'fixe' | 'mobile' | 'digital';

export interface SellerCatalogueFacility {
  id: string;
  name: string;
  category: string;
  address: string | null;
  currency: string;
  slotState: 'active' | 'missing';
  operationalState: FacilityOperationalState;
  productCount: number;
  facilityType: FacilityType | null;
  rayonKm: number | null;
  trustState: string;
  /** Contact vendeur — visible uniquement dans le contexte transactionnel (RAC-1). */
  contactPhone: string | null;
  contactWhatsapp: string | null;
  /** POINT 6 — moyens de paiement DÉCLARÉS au point de remise. Null = non déclaré. */
  paymentMethods: string[] | null;
  /** BRANCHES-MOBILE-POSITION — date du dernier « je suis ici » déclaré (S-31). Null = jamais déclarée. */
  positionDeclaredAt: string | null;
  /** Entity linkage (optional on legacy rows) so seller surfaces know the owning entity. */
  entityId?: string | null;
  entityKind?: OfferOwnerKind;
  qualifyingSales?: number;
  availabilityProEligible?: boolean;
}

export interface SellerEntityProfile {
  id: string;
  displayName: string;
  kind: OfferOwnerKind;
  archetype: import('../domain/entity-media').EntityArchetype | null;
  category: string | null;
  bio: string | null;
  logoUrl: string | null;
  coverUrl: string | null;
  media: import('../domain/entity-media').EntityMediaItem[];
  socialLinks: import('../domain/entity-media').SocialLinks;
  openingHours: import('../domain/entity-media').OpeningHoursConfig | null;
  parentEntityId: string | null;
  trustState: string;
  qualifyingSales: number;
  isPro: boolean;
}

export interface CreateSellerFacilityResult {
  facilityId: string;
  slotId: string;
  trustState: 'unconfirmed';
  facilityType: FacilityType;
  created: boolean;
}

// BRANCHES-SLOT (D-J) — solde d'emplacements d'un compte vendeur + achat d'un emplacement payant.
export interface SlotStanding {
  freeTotal: number;
  freeUsed: number;
  freeAvailable: number;
  paidTotal: number;
  paidUsed: number;
  paidAvailable: number;
  canCreate: boolean;
  needsPaidSlot: boolean;
}

export interface SellerSlotStandingResult {
  standing: SlotStanding;
  slotPriceMinor: number;
  billingCurrency: string;
}

export interface FacilitySlotPurchaseResult {
  slotId: string | null;
  walletId: string;
  amountMinor: number;
  billingCurrency: string;
  purchased: boolean;
}

export type ProductAvailabilityState = 'en_stock' | 'verifie' | 'a_valider' | 'bientot';

// TRUNK-X2 : disponibilité automatique (Pro).
export interface AutoAvailabilityResult {
  productId: string;
  autoAvailability: boolean;
  availabilityState: ProductAvailabilityState | null;
}

export interface AutoAvailabilityRefreshResult {
  productId: string;
  availabilityState: ProductAvailabilityState | null;
  changed: boolean;
}


export interface SavedSearch {
  id: string;
  query: string;
  constraints: Record<string, unknown>;
  active: boolean;
  createdAt: string;
}

export interface SavedSearchListResult {
  searches: SavedSearch[];
}

export interface SellerCatalogueProduct {
  id: string;
  /** S-25: the OFFER belongs to the entity. The place is optional (mobile/digital/individual). */
  entityId: string;
  entityName: string;
  facilityId: string | null;
  facilityName: string | null;
  name: string;
  description: string | null;
  unit: string;
  currency: string;
  stockLoueOmni: number;
  prixOriginal: number;
  prixReduit: number;
  pourcentageReduction: number;
  publicationState: SellerCataloguePublicationState;
  availabilityState: ProductAvailabilityState;
  availabilityExpiresAt: string | null;
  availabilityProEligible: boolean;
  /** TRUNK-X2 : l'offre participe à la disponibilité automatique (Pro). */
  autoAvailability: boolean;
  /** S-01 — the offer's characteristics. Day-1 model: seven characteristics, no separate "types". */
  positionKind: OfferPositionKind | null;
  uniquenessKind: OfferUniquenessKind | null;
  handoverKind: OfferHandoverKind | null;
  priceKind: OfferPriceKind | null;
  conditionKind: OfferConditionKind | null;
  /** S-20 / E-03 — the offer's visual(s). Empty = no visual declared (publication blocked). */
  media: ProductMediaItem[];
}

/** S-20 / E-03 — a public visual attached to an offer. Stored as a Blob reference, never bytes. */
export type ProductMediaItem = { url: string; kind: 'image' };
/** S-01 car.3 — position: fixe / mobile / immatérielle (replaces facility_type on the offer). */
export type OfferPositionKind = 'fixe' | 'mobile' | 'immaterielle';
/** S-13 / D-C6 — the nature of the offer owner: a private individual or an organisation.
 * Same object (S-13), but the trust threshold depends on it: 1 sale for an individual, 3 for a business. */
export type OfferOwnerKind = 'individu' | 'organisation';
/** S-01 car.2 — uniqueness: a renewable offer, or a single piece that disappears after the sale. */
export type OfferUniquenessKind = 'renouvelable' | 'piece_unique';
/** S-01 car.5 — handover: retrait / livraison / immatériel. */
export type OfferHandoverKind = 'retrait' | 'livraison' | 'immateriel';
/** S-01 car.7 — price: fixed or negotiable. */
export type OfferPriceKind = 'fixe' | 'negociable';
/** S-01 car.6 — condition: new or second-hand. */
export type OfferConditionKind = 'neuf' | 'occasion';

export interface ProductStockEvent {
  id: string;
  fromState: ProductAvailabilityState | null;
  toState: ProductAvailabilityState;
  source: 'auto' | 'manual';
  reason: string | null;
  createdAt: string;
}

export interface SellerCatalogueResult {
  authorized: boolean;
  catalogReady: boolean;
  facilities: SellerCatalogueFacility[];
  products: SellerCatalogueProduct[];
  entities?: SellerEntityProfile[];
}

export interface OperatorRunSummary {
  id: string;
  operation: string;
  provider: string | null;
  outcome: string;
  resultCount: number;
  errorClass: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface OperatorRunsResult {
  authorized: boolean;
  runs: OperatorRunSummary[];
}

export interface PublicFacilityImportResult {
  runId: string;
  facilityId: string;
  sourceRef: string;
  created: boolean;
  trust: 'unclaimed';
}

/** Result of the server-side routing proxy (`GET /api/v2/public/routing`).
 * `available: false` is a normal, honest outcome: the caller keeps its own
 * labelled fallback instead of pretending a straight line is a road route. */
/** Which engine answered. Only the server chooses, so the client only reports it. */
export type RoutingProvider = 'mapbox' | 'osrm';

export type RoutingUnavailableReason =
  | 'PROVIDER_NOT_CONFIGURED'
  | 'OUT_OF_ZONE'
  | 'PROVIDER_ERROR'
  // RT-D1: a pair with genuinely no road is not an outage. Reporting it as one
  // would be a false statement about the service, the same defect as labelling a
  // refusal "unavailable".
  | 'NO_ROUTE'
  // RT-D1: this buyer has spent their itinerary budget. Kept distinct from
  // PROVIDER_ERROR so the client can wait instead of showing a fault.
  | 'QUOTA_HOURLY'
  | 'QUOTA_DAILY'
  // RT-D1 (opt-in): the buyer holds no live purchase intent for this session.
  | 'INTENT_REQUIRED';

export interface RoutingStep {
  instruction: string;
  distanceMeters: number;
  durationSeconds: number;
}

export interface RoutingAvailable {
  available: true;
  provider: RoutingProvider;
  profile: 'driving' | 'foot';
  distanceMeters: number;
  durationSeconds: number;
  distanceLabel: string;
  durationLabel: string;
  coordinates: [number, number][];
  steps: RoutingStep[];
}

export interface RoutingUnavailable {
  available: false;
  reason: RoutingUnavailableReason;
  message: string;
}

export type RoutingResult = RoutingAvailable | RoutingUnavailable;

export type ClaimRequestState = 'draft' | 'submitted' | 'admin_review' | 'needs_more_evidence';

export type EvidenceKind = 'identity' | 'company' | 'facility' | 'product' | 'service' | 'location';

export interface ClaimDraftResult {
  requestId: string;
  facilityId: string;
  state: ClaimRequestState;
  version: number;
  created: boolean;
}

// DEC-V2-30 claim-by-OSM-reference: the server derives sourceRef, the client only carries
// tile facts. `materialized` tells the UI whether this tap created the place row.
export interface ClaimByOsmRefInput {
  osmType: 'node' | 'way' | 'relation';
  osmId: number;
  name: string;
  category: string | null;
  address: string | null;
  latitude: number;
  longitude: number;
}

export interface ClaimByOsmRefResult extends ClaimDraftResult {
  materialized: boolean;
}

export interface ClaimEvidenceItem {
  evidenceKind: EvidenceKind;
  objectKey: string;
  checksum: string | null;
}

export interface ClaimSubmitResult {
  requestId: string;
  facilityId: string;
  state: 'submitted';
  facilityTrust: 'verification_submitted';
  version: number;
  evidenceCount: number;
  created: boolean;
}

export interface ReviewQueueItem {
  requestId: string;
  facilityId: string;
  facilityName: string;
  facilityTrust: string;
  latitude: number;
  longitude: number;
  state: string;
  version: number;
  createdAt: string;
  submittedAt: string | null;
  evidenceCount: number;
  evidenceKinds: string[];
  zone?: string | null;
  isSellerKyc?: boolean;
  submittedPhone?: string | null;
  submittedNote?: string | null;
  evidenceItems?: Array<{ index: number; evidenceKind: string }>;
}

export type FacilityOperationalState = 'ouvert' | 'ferme' | 'temporairement_indisponible';

export interface AdminConsoleResult {
  authorized: boolean;
  pendingClaims: number;
  pendingActivations: number;
  operatorRuns: number;
  auditEventsToday: number;
  // TF-5 — signalements d'offre en attente (maquette `admin-console`).
  pendingReports: number;
}

export interface AdminAuditEvent {
  id: string;
  eventType: string;
  entityType: string;
  entityId: string;
  actorAccountId: string | null;
  reason: string | null;
  createdAt: string;
  facilityName: string | null;
  latitude: number | null;
  longitude: number | null;
}

export interface AdminAuditListResult {
  authorized: boolean;
  events: AdminAuditEvent[];
}

export interface ReviewQueueResult {
  authorized: boolean;
  requests: ReviewQueueItem[];
}

// MV1 X04 — ce que Lomé cherche sans trouver : une demande = une requête
// normalisée + combien de comptes distincts l'ont sauvegardée après un vide.
export interface DemandSignal {
  query: string;
  seekers: number;
  lastSeenAt: string;
}

export interface DemandSignalsResult {
  authorized: boolean;
  signals: DemandSignal[];
}

// TF-5 — signaler une offre (maquette `signal`) : 3 motifs, texte optionnel.
// D-SIG-2 : aucun effet automatique sur S-32 ; D-SIG-5 : vendeur aveugle.
export type OfferReportMotif = 'prix_trompeur' | 'visuel_non_conforme' | 'indisponible';
export type OfferReportState = 'nouveau' | 'constate_infirme' | 'constate_confirme' | 'traite';

export interface OfferReport {
  id: string;
  productId: string;
  motif: OfferReportMotif;
  detail: string | null;
  state: OfferReportState;
  createdAt: string;
}

export interface OfferReportCreateResult {
  report: OfferReport;
  duplicate: boolean;
}

export interface OfferReportQueueItem extends OfferReport {
  productName: string;
}

export interface OfferReportListResult {
  authorized: boolean;
  reports: OfferReportQueueItem[];
}

export type OfferReportOutcome = 'constate_infirme' | 'constate_confirme' | 'traite';

export interface OfferReportDecisionResult {
  id: string;
  state: OfferReportState;
}

// TF-5 / D-SIG-4 — objectifs d'acquisition : de vrais objets suivis.
export type AcquisitionObjectiveState = 'ouvert' | 'recrute' | 'clos';

export interface AcquisitionObjective {
  id: string;
  query: string;
  zone: string | null;
  seekersSnapshot: number;
  state: AcquisitionObjectiveState;
  createdAt: string;
}

export interface AcquisitionObjectiveCreateResult {
  objective: AcquisitionObjective;
  duplicate: boolean;
}

export interface AcquisitionObjectiveListResult {
  authorized: boolean;
  objectives: AcquisitionObjective[];
}

// TF-6 — ops terrain (maquette `op-queue/visit/report/side`). L'opérateur
// constate et transmet ; la décision badge reste aux files (D-OPS-3).
export type FieldVisitSubjectType = 'verification' | 'claim' | 'offer_report';
export type FieldVisitState = 'a_visiter' | 'en_cours' | 'transmis' | 'reprogramme';

export interface FieldVisit {
  id: string;
  subjectType: FieldVisitSubjectType;
  subjectId: string;
  subjectName: string;
  zone: string | null;
  state: FieldVisitState;
  mine: boolean;
  latitude: number | null;
  longitude: number | null;
  createdAt: string;
}

export interface FieldVisitCreateResult {
  id: string;
  subjectType: FieldVisitSubjectType;
  subjectId: string;
  zone: string | null;
  state: FieldVisitState;
}

export interface FieldVisitListResult {
  authorized: boolean;
  visits: FieldVisit[];
}

// TF-6 — op-side : aperçu lecture seule de ce que voit une entité (maquette `op-side`).
// L'opérateur regarde pour comprendre un dossier ; il ne modifie jamais à sa place.
export interface OperatorEntitySide {
  subjectType: string;
  facilityId: string | null;
  entityId: string | null;
  entityName: string | null;
  entityKind: string | null;
  trustState: string;
  qualifyingSales: number;
  publishedOfferCount: number;
  pendingRequestCount: number;
}

export interface OperatorEntitySideResult {
  authorized: boolean;
  side: OperatorEntitySide | null;
}

export interface FieldVisitClaimResult {
  id: string;
  state: FieldVisitState;
  alreadyMine: boolean;
}

export interface VisitReportSubmitResult {
  visitId: string;
  state: FieldVisitState;
}

export type ReviewOutcome = 'certified' | 'rejected' | 'needs_more_evidence';

export interface ReviewClaimResult {
  requestId: string;
  facilityId: string;
  outcome: ReviewOutcome;
  state: ReviewOutcome;
  facilityTrust: 'unconfirmed' | 'rejected' | 'verification_draft';
  version: number;
}

export type ClaimReviewNotificationOutcome = 'certified' | 'needs_more_evidence' | 'rejected';

export interface NotificationSummary {
  id: string;
  eventType: string;
  entityType: string;
  entityId: string;
  state: string;
  createdAt: string;
  seenAt: string | null;
  reviewOutcome?: ClaimReviewNotificationOutcome;
}

export interface NotificationInboxResult {
  notifications: NotificationSummary[];
}

export interface ApiFailure {
  code: string;
  message: string;
  retryable: boolean;
  /** BRANCHES-IDENTITY : la création recouvrirait un lieu existant → le client route vers la revendication. */
  existingFacilityId?: string;
  existingFacilityName?: string;
}

export interface ApiResult<T> {
  ok: boolean;
  correlationId: string;
  data?: T;
  error?: ApiFailure;
}


export interface RoleManagementAccount {
  accountId: string;
  authUserId: string;
  email: string | null;
  name: string | null;
  roles: Array<'buyer' | 'seller' | 'admin' | 'operator' | 'reviewer'>;
  onboardingState: string;
  suspended: boolean;
  facilityCount: number;
  grantedPermissions?: string[];
  revokedPermissions?: string[];
  effectivePermissions?: string[];
  permissionsStorageReady?: boolean;
}

export interface RoleManagementResult {
  accountId: string;
  role: 'operator' | 'reviewer';
  status: 'active' | 'revoked';
}

export interface AccountPermissionsResult {
  accountId: string;
  grantedPermissions: string[];
  revokedPermissions: string[];
  effectivePermissions: string[];
}

// ---- Team governance (P2-A) ----
export interface Team {
  id: string;
  name: string;
  zone: string | null;
  description: string | null;
  createdByAccountId: string | null;
  createdAt: string;
  memberCount: number;
}

export interface TeamMember {
  id: string;
  teamId: string;
  accountId: string;
  authUserId: string;
  roleInTeam: 'lead' | 'member';
  status: 'active' | 'revoked';
  addedByAccountId: string | null;
  createdAt: string;
  revokedAt: string | null;
}

export interface TeamInvite {
  id: string;
  teamId: string;
  email: string;
  roleInTeam: 'lead' | 'member';
  status: 'pending' | 'accepted' | 'revoked';
  invitedByAccountId: string | null;
  createdAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
}

export interface TeamListResult {
  teams: Team[];
  members: TeamMember[];
  invites: TeamInvite[];
}

export interface CreateTeamResult {
  id: string;
  name: string;
  zone: string | null;
}

export interface TeamMemberResult {
  teamId: string;
  accountId: string;
  roleInTeam: 'lead' | 'member';
  status: 'active' | 'revoked';
}

export interface TeamInviteResult {
  id: string;
  teamId: string;
  email: string;
  roleInTeam: 'lead' | 'member';
  status: 'pending' | 'accepted' | 'revoked';
}

export interface MyTeamInvite {
  id: string;
  teamId: string;
  teamName: string;
  teamZone: string | null;
  roleInTeam: 'lead' | 'member';
  status: 'pending' | 'accepted' | 'revoked';
  invitedByAccountId: string | null;
  createdAt: string;
  acceptedAt: string | null;
}

export interface TeamInviteAcceptResult {
  id: string;
  teamId: string;
  roleInTeam: 'lead' | 'member';
  status: 'accepted';
  memberId: string;
}

export interface FacilityZoneAssignment {
  facilityId: string;
  zone: string | null;
}

export interface AccountCapabilitiesResult {
  accountId: string;
  roles: Array<'buyer' | 'seller' | 'admin' | 'operator' | 'reviewer'>;
  onboardingState: string;
  suspended: boolean;
  facilityCount: number;
  // Facilities owned by the signed-in account (rule 7 Evergreen pin ring).
  // Optional so stale cached responses without the field stay assignable.
  ownedFacilityIds?: string[];
  capabilities: {
    sellerWorkspace: boolean;
    operatorTools: boolean;
    reviewerWorkspace: boolean;
    adminTools: boolean;
  };
  // S3-a : numéro DÉCLARÉ (+228XXXXXXXX) ou null. Jamais « vérifié ». Optional pour les
  // réponses mises en cache avant l'ajout du champ.
  phoneDeclared?: string | null;
}

export type WalletLedgerKind = 'recharge' | 'slot_spend' | 'facility_pro_spend' | 'ad_spend' | 'coupon_credit' | 'bonus_grant' | 'bonus_spend' | 'buyer_pro_spend' | 'reversal';
export interface WalletLedgerSummary {
  id: string;
  kind: WalletLedgerKind;
  amountMinor: number;
  status: 'pending' | 'confirmed' | 'failed' | 'reversed';
  reference: string;
  facilityId: string | null;
  createdAt: string;
  confirmedAt: string | null;
}
export type SellerBonusUnlockState = 'locked' | 'eligible' | 'granted';
export interface FacilityBonusStatus {
  facilityId: string;
  unlockType: 'pro_test_credit_20_usd';
  distinctBuyerCount: number;
  requiredCount: number;
  status: SellerBonusUnlockState;
  amountMinor: number;
  trustState: 'unclaimed' | 'verification_draft' | 'verification_submitted' | 'admin_review' | 'certified' | 'unconfirmed' | 'confirmed' | 'rejected' | 'suspended';
  qualifyingSales: number;
  bonusUnlockedAt: string | null;
}
export interface FacilityBonusPersistenceResult {
  ledgerEntryId: string;
  walletId: string;
  kind: 'bonus_grant';
  amountMinor: number;
  status: 'confirmed';
  facilityId: string;
}
export interface SellerFacilityAnalytics {
  facilityId: string;
  facilityName: string;
  requests: number;
  responsesAvailable: number;
  transactionsStarted: number;
  qrScansVerified: number;
  transactionsClosed: number;
  grossRevenueMinor: number;
  billingCurrency: string;
  scanToVerifyAvgMs: number | null;
}

/** DS-14 `seller-verif` — état de vérification côté vendeur (lecture seule, D-OPS-5). */
export interface SellerVerification {
  facilityId: string;
  facilityName: string;
  subjectType: string;
  trustState: string;
  qualifyingSales: number;
  requiredCount: number;
  requestState: string | null;
  visitState: string | null;
  visitZone: string | null;
  visitDate: string | null;
}
export type AdCampaignStatus = 'planifiee' | 'active' | 'terminee' | 'pausee';
export interface SellerAdCampaign {
  id: string;
  facilityId: string;
  name: string;
  budgetMinor: number;
  spentMinor: number;
  status: AdCampaignStatus;
  startsAt: string;
  endsAt: string;
  createdAt: string;
}
export interface AdCampaignCreateResult {
  campaign: SellerAdCampaign;
  spendLedgerEntryId: string;
  budgetRemainingMinor: number;
  billingCurrency: string;
}
export interface AdCampaignListResult {
  campaigns: SellerAdCampaign[];
  budgetRemainingMinor: number;
  billingCurrency: string;
}
export interface WalletFacilitySummary {
  facilityId: string;
  facilityName: string;
  plan: 'free' | 'pro_active' | 'pro_expired';
  slotState: 'active';
  proPriceMinor: number;
  billingCurrency: string;
  baseProPriceUsdMinor: number;
  baseBillingCurrency: string;
  proEndsAt: string | null;
  renewalOptIn: boolean;
  daysLeft: number;
}
export interface WalletOverviewResult {
  walletId: string;
  currency: string;
  balanceMinor: number;
  facilities: WalletFacilitySummary[];
  entries: WalletLedgerSummary[];
}
export interface WalletRechargeResult {
  rechargeId: string;
  status: 'pending';
  amountMinor: number;
  currency: string;
  checkoutUrl: string;
  providerTransactionId: string;
  purpose: 'wallet' | 'pack';
  packCredits: number | null;
}

export interface BulkPack {
  id: string;
  credits: number;
  priceMinor: number;
  billingCurrency: string;
}
export interface FacilityProActivationResult {
  facilityId: string;
  entitlementId: string;
  plan: 'pro_active';
  endsAt: string;
  spendLedgerEntryId: string;
}
export interface FacilityRenewalStatus {
  facilityId: string;
  facilityName: string;
  plan: 'free' | 'pro_active' | 'pro_expired';
  entitlementId: string | null;
  startsAt: string | null;
  endsAt: string | null;
  renewalOptIn: boolean;
  daysLeft: number;
  proPriceMinor: number;
  billingCurrency: string;
  baseProPriceUsdMinor: number;
  baseBillingCurrency: string;
  walletBalanceMinor: number;
  sufficientFunds: boolean;
}
export interface FacilityRenewalOptInResult {
  facilityId: string;
  renewalOptIn: boolean;
}
export interface FacilityRenewalResult {
  facilityId: string;
  renewed: boolean;
  reason: string;
  newEntitlementId: string | null;
  endsAt: string | null;
  spendLedgerEntryId: string | null;
  status: string;
}

export interface AccountFavorite {
  id: string;
  facilityId: string;
  facilityName: string;
  facilityCategory: string;
  createdAt: string;
}
export interface FavoritesResult {
  favorites: AccountFavorite[];
}

export type BuyerProPlan = 'free' | 'pro_active' | 'pro_expired';
export interface BuyerProStatus {
  accountId: string;
  plan: BuyerProPlan;
  entitlementId: string | null;
  startsAt: string | null;
  endsAt: string | null;
  renewalOptIn: boolean;
  daysLeft: number;
  proPriceMinor: number;
  billingCurrency: string;
  baseProPriceUsdMinor: number;
  baseBillingCurrency: string;
  walletBalanceMinor: number;
  sufficientFunds: boolean;
  compareQuota: number;
}
export interface BuyerProActivationResult {
  accountId: string;
  entitlementId: string;
  plan: 'pro_active';
  endsAt: string;
  spendLedgerEntryId: string;
}
export interface BuyerProOptInResult {
  accountId: string;
  renewalOptIn: boolean;
}
export interface BuyerProRenewalResult {
  accountId: string;
  renewed: boolean;
  reason: string;
  newEntitlementId: string | null;
  endsAt: string | null;
  spendLedgerEntryId: string | null;
  status: string;
}

/** Cible du tracé itinéraire in-app (écran 10 — tracé Evergreen sur la carte). */
export interface RouteTarget {
  longitude: number;
  latitude: number;
  name: string;
}

export type MultimodalMode = 'text' | 'image' | 'video' | 'audio';

export interface MultimodalSearchResult {
  mode: MultimodalMode;
  resolvedQuery: string;
  summary: string;
  calibration: {
    entitiesTargeted: number;
    creditsRequired: number;
    label: string;
  };
  facilities: PublicFacility[];
}

export interface SharedAssetListingSummary {
  id: string;
  assetKey: string;
  title: string;
  role: 'owner_verified' | 'mandated_agent' | 'unconfirmed_announcer';
  roleLabel: string;
  sellerName: string;
  verificationTier: 0 | 1 | 2 | 3 | 4;
  priceMinor: number;
  currency: string;
  mandateInfo: string | null;
  benefitLabel: string;
}

export interface SharedAssetGroupResult {
  facilityId: string;
  assetKey: string;
  dedupMethod: 'geo_hash' | 'photo_hash' | 'identifier_hash';
  listings: SharedAssetListingSummary[];
}

export interface SharedAssetReclaimResult {
  reclaimId: string;
  facilityId: string;
  assetKey: string;
  priority: 'owner_priority';
  status: 'submitted';
  createdAt: string;
}

export interface ExpressRoomLookupResult {
  normalizedCode: string;
  transactionId: string | null;
  productName: string;
  facilityName: string;
  buyerLabel: string;
  benefitLabel: string;
  status: 'active' | 'consumed';
  antiReplayLocked: boolean;
}

export interface AnonymizedLedgerRow {
  cohortOk: boolean;
  qui: string;
  quoi: string;
  quand: string;
  ou: string;
  combien: string;
}

export interface AdminDataLedgerResult {
  authorized: boolean;
  kThreshold: number;
  rows: AnonymizedLedgerRow[];
}

