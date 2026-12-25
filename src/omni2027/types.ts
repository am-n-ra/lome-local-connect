import type { PublicFacility, PublicProduct } from '../trunk/types';

export type AppRoute = 'landing' | 'app' | 'download' | 'seller' | 'admin' | 'legal';

export type WorkspaceTab = 'explore' | 'search' | 'scan' | 'activity' | 'space';

export type RoleMode = 'buyer' | 'seller' | 'admin';

export type FestiveLevel = 'off' | 'subtle' | 'full';

export type ChristmasScenePreset = 'globe' | 'christmas_hub' | 'dual_qr';

export type AvailabilitySourceKind = 'manual_15min' | 'ai_pro_sync';

export interface LocalAvailabilityRequest {
  id: string;
  facilityId: string;
  facilityName: string;
  productId: string;
  productName: string;
  unitPriceMinor: number;
  originalPriceMinor: number;
  discountPercent: number;
  currency: string;
  quantity: number;
  unitLabel: string;
  deliveryMode: 'retrait' | 'livraison';
  note: string;
  status: 'pending' | 'available' | 'partial' | 'unavailable' | 'expired';
  availableQuantity: number | null;
  source: AvailabilitySourceKind;
  createdAt: string;
  expiresAt: string;
  respondedAt: string | null;
  omniCode: string | null;
}

export interface LocalTransaction {
  id: string;
  omniCode: string;
  facilityId: string;
  facilityName: string;
  productName: string;
  quantity: number;
  unitLabel: string;
  totalMinor: number;
  savedMinor: number;
  currency: string;
  step: 'intent' | 'qr_ready' | 'confirmed' | 'completed';
  deliveryMode: 'retrait' | 'livraison';
  createdAt: string;
  updatedAt: string;
  rating: number | null;
  messages: Array<{ id: string; sender: 'buyer' | 'seller'; text: string; at: string }>;
}

export interface LocalSellerOffer {
  id: string;
  name: string;
  category: string;
  unit: string;
  originalPriceMinor: number;
  discountPercent: number;
  stockAllocated: number;
  uniqueness: 'renouvelable' | 'piece_unique';
  availabilitySource: AvailabilitySourceKind;
  active: boolean;
  lastCheckedAt: string;
}

export interface LocalAdminItem {
  id: string;
  facilityName: string;
  zone: string;
  kind: 'claim' | 'report' | 'verification';
  trust: 'unclaimed' | 'unconfirmed' | 'confirmed';
  operationalState: 'ouvert' | 'ferme' | 'temp_indispo';
  note: string;
  status: 'pending' | 'approved' | 'rejected';
  updatedAt: string;
}

export interface EnrichedFacility extends PublicFacility {
  products?: PublicProduct[];
}

export interface BrandProps {
  festiveLevel: FestiveLevel;
  onChangeFestive: (level: FestiveLevel) => void;
}
