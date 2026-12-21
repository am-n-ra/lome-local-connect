import { describe, expect, it } from 'vitest';
import { evaluateShopGeofence, GEOFENCE_ACTIONS, haversineMeters } from './geofence';

describe('Fixed-shop Geofence Guard', () => {
  it('computes accurate Haversine distances and triggers alert only when fixed shop departs threshold', () => {
    const inside = evaluateShopGeofence({
      facilityName: 'Boutique Tokoin',
      facilityType: 'fixe',
      operationalState: 'ouvert',
      shopLat: 6.1319,
      shopLng: 1.2227,
      userLat: 6.1321,
      userLng: 1.2229,
    });
    expect(inside.alert).toBe(false);
    expect(inside.distanceMeters).toBeLessThan(100);

    const outside = evaluateShopGeofence({
      facilityName: 'Boutique Tokoin',
      facilityType: 'fixe',
      operationalState: 'ouvert',
      shopLat: 6.1319,
      shopLng: 1.2227,
      userLat: 6.142,
      userLng: 1.2227,
    });
    expect(outside.alert).toBe(true);
    expect(outside.distanceMeters).toBeGreaterThan(900);
    expect(outside.message).toContain('Boutique Tokoin');
  });

  it('never alerts for mobile or digital entities or already paused shops', () => {
    expect(
      evaluateShopGeofence({
        facilityName: 'Livreur Zongo',
        facilityType: 'mobile',
        operationalState: 'ouvert',
        shopLat: 6.13,
        shopLng: 1.22,
        userLat: 6.2,
        userLng: 1.3,
      }).alert,
    ).toBe(false);

    expect(
      evaluateShopGeofence({
        facilityName: 'Boutique Tokoin',
        facilityType: 'fixe',
        operationalState: 'pause',
        shopLat: 6.13,
        shopLng: 1.22,
        userLat: 6.2,
        userLng: 1.3,
      }).alert,
    ).toBe(false);
    expect(GEOFENCE_ACTIONS).toHaveLength(3);
    expect(haversineMeters(6.13, 1.22, 6.13, 1.22)).toBe(0);
  });
});
