/** Map style selection: always use the vector globe basemap without CARTO raster fallback. */
export type MapBasemap = 'local';

export type StyleChoice = {
  url: string;
  basemap: MapBasemap;
};

/**
 * Vector monochrome globe style. OpenFreeMap "positron" — key-less, CORS-open,
 * globe-capable, and the provider the OMNI master interface names for the V1
 * globe.
 */
export const VECTOR_STYLE_URL = 'https://tiles.openfreemap.org/styles/positron';
export const LOCAL_GLOBE_STYLE_URL = '/omni-local-style.json';

function vectorStyle(): StyleChoice {
  return { url: LOCAL_GLOBE_STYLE_URL, basemap: 'local' };
}

export function styleChoiceFor(_basemap: MapBasemap = 'local', _retryVector: boolean = false): StyleChoice {
  return vectorStyle();
}

export function shouldFallbackToRaster(
  _basemap: MapBasemap,
  _vectorLoaded: boolean,
  _vectorErrored: boolean,
  _watchdogElapsed: boolean,
): boolean {
  return false;
}