import { describe, expect, it } from 'vitest';
import {
  VECTOR_STYLE_URL,
  shouldFallbackToRaster,
  styleChoiceFor,
} from './map-style-fallback';

describe('map style policy', () => {
  it('always selects the vector globe style', () => {
    expect(styleChoiceFor('local')).toEqual({ basemap: 'local', url: VECTOR_STYLE_URL });
    expect(styleChoiceFor('local', true)).toEqual({ basemap: 'local', url: VECTOR_STYLE_URL });
  });

  it('never falls back to CARTO raster tiles', () => {
    expect(shouldFallbackToRaster('local', false, false, false)).toBe(false);
    expect(shouldFallbackToRaster('local', false, false, true)).toBe(false);
    expect(shouldFallbackToRaster('local', false, true, false)).toBe(false);
    expect(shouldFallbackToRaster('local', true, false, false)).toBe(false);
  });
});