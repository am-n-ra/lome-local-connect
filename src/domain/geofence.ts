/**
 * Geofence Guard V2.5 — détection pure d'éloignement GPS pour entité fixe.
 * Envoie une alerte douce uniquement si une boutique fixe dépasse son rayon normal,
 * sans jamais passer automatiquement en rupture ou fermer sans accord explicite.
 */

export const DEFAULT_SHOP_GEOFENCE_METERS = 350;

export type GeofenceAction = 'stay_open' | 'pause_2h' | 'close';

export interface GeofenceActionMeta {
  action: GeofenceAction;
  label: string;
  operationalState: 'ouvert' | 'pause' | 'ferme';
}

export const GEOFENCE_ACTIONS: readonly GeofenceActionMeta[] = [
  { action: 'stay_open', label: 'Rester ouvert (gérant présent)', operationalState: 'ouvert' },
  { action: 'pause_2h', label: 'Pause 2 h', operationalState: 'pause' },
  { action: 'close', label: 'Fermer', operationalState: 'ferme' },
];

export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  if (![lat1, lng1, lat2, lng2].every((v) => Number.isFinite(v))) return 0;
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(a))));
}

export interface GeofenceEvaluation {
  alert: boolean;
  distanceMeters: number;
  thresholdMeters: number;
  message: string | null;
}

export function evaluateShopGeofence(input: {
  facilityName: string;
  facilityType: string | null | undefined;
  operationalState?: string | null;
  shopLat: number | null | undefined;
  shopLng: number | null | undefined;
  userLat: number | null | undefined;
  userLng: number | null | undefined;
  radiusMeters?: number;
}): GeofenceEvaluation {
  const thresholdMeters = Math.max(100, Math.round(input.radiusMeters ?? DEFAULT_SHOP_GEOFENCE_METERS));
  if (
    input.facilityType !== 'fixe' ||
    input.operationalState === 'ferme' ||
    input.operationalState === 'pause' ||
    typeof input.shopLat !== 'number' ||
    typeof input.shopLng !== 'number' ||
    typeof input.userLat !== 'number' ||
    typeof input.userLng !== 'number'
  ) {
    return { alert: false, distanceMeters: 0, thresholdMeters, message: null };
  }
  const distanceMeters = haversineMeters(input.shopLat, input.shopLng, input.userLat, input.userLng);
  if (distanceMeters <= thresholdMeters) {
    return { alert: false, distanceMeters, thresholdMeters, message: null };
  }
  return {
    alert: true,
    distanceMeters,
    thresholdMeters,
    message: `Vous semblez loin de ${input.facilityName} (${distanceMeters} m). Mettre en pause temporaire ?`,
  };
}
