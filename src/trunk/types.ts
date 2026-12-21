export type EvidenceKind = 'identity' | 'company' | 'facility' | 'product' | 'service' | 'location';

export type ClaimEvidenceItem = {
  evidenceKind: EvidenceKind;
  objectKey: string;
  checksum: string | null;
};

export type FacilityType = 'fixe' | 'mobile' | 'digital';

export type ProductMediaItem = {
  url: string;
  kind: 'image';
};

export type RoutingProvider = 'mapbox' | 'osrm';

export type RoutingUnavailableReason =
  | 'PROVIDER_NOT_CONFIGURED'
  | 'OUT_OF_ZONE'
  | 'NO_ROUTE'
  | 'PROVIDER_ERROR'
  | 'INTENT_REQUIRED'
  | 'QUOTA_HOURLY'
  | 'QUOTA_DAILY';

export type OfferExistenceInfo = {
  level: 0 | 1 | 2 | 3 | 4;
  label: string;
  hint: string;
};

export type OfferIntegrityInfo = {
  state: 'ok' | 'partielle' | 'insuffisante';
  passed: number;
  total: number;
  failed: string[];
};

export type OfferReputationInfo = {
  count: number;
  score: number | null;
};

export type PublicProduct = {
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
  media: ProductMediaItem[];
  availabilityState: 'en_stock' | 'verifie' | 'a_valider' | 'bientot';
  availabilityExpiresAt: string | null;
  existence: OfferExistenceInfo;
  integrity: OfferIntegrityInfo;
  reputation: OfferReputationInfo;
};

export type PublicFacilitySummary = {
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
  facilityType: FacilityType | null;
  rayonKm: number | null;
};

export type PublicFacilityDetail = PublicFacilitySummary & {
  products: PublicProduct[];
};

export type PublicEntitySummary = {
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
};

export type PublicEntityDetail = PublicEntitySummary & {
  offers: PublicProduct[];
};
