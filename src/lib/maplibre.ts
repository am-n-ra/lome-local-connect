import { useEffect, useState } from "react";

type MapLibreGlobal = {
  Map: new (options: Record<string, unknown>) => MapInstance;
  Marker: new (options?: Record<string, unknown>) => MarkerInstance;
};

export type MapMouseEvent = {
  lngLat: { lat: number; lng: number };
  features?: { id?: string | number; properties?: Record<string, unknown> }[];
};

export type StyleLayer = { id: string; type: string };

export type MapInstance = {
  on: (
    event: string,
    layerOrCb: string | ((e: MapMouseEvent) => void),
    cb?: (e: MapMouseEvent) => void,
  ) => void;
  once: (event: string, cb: (e: MapMouseEvent) => void) => void;
  remove: () => void;
  setStyle: (style: string | object) => void;
  flyTo: (opts: Record<string, unknown>) => void;
  easeTo: (opts: Record<string, unknown>) => void;
  jumpTo: (opts: Record<string, unknown>) => void;
  stop: () => void;
  fitBounds: (bounds: [[number, number], [number, number]], opts?: Record<string, unknown>) => void;
  getZoom: () => number;
  getBearing: () => number;
  getCenter: () => { lng: number; lat: number };
  project: (lngLat: [number, number]) => { x: number; y: number };
  queryRenderedFeatures: (
    point: { x: number; y: number },
    opts?: { layers?: string[] },
  ) => { id?: string | number; properties?: Record<string, unknown> }[];
  setFeatureState: (
    source: { source: string; id?: string | number },
    state: Record<string, unknown>,
  ) => void;
  setProjection: (projection: Record<string, unknown>) => void;
  getSource: (id: string) =>
    | {
        setData: (data: unknown) => void;
        getClusterExpansionZoom?: (
          id: number,
          cb: (err: Error | null, zoom: number) => void,
        ) => void;
      }
    | undefined;
  addSource: (id: string, source: Record<string, unknown>) => void;
  addLayer: (layer: Record<string, unknown>) => void;
  getStyle: () => { layers?: StyleLayer[] } | undefined;
  setPaintProperty: (layerId: string, name: string, value: unknown) => void;
  setLayoutProperty: (layerId: string, name: string, value: unknown) => void;
  isStyleLoaded: () => boolean;
  resize: () => void;
  getCanvas: () => HTMLCanvasElement;
};

export type MarkerInstance = {
  setLngLat: (coords: [number, number]) => MarkerInstance;
  addTo: (map: MapInstance) => MarkerInstance;
  remove: () => void;
};

let loader: Promise<MapLibreGlobal> | null = null;

function loadMapLibre(): Promise<MapLibreGlobal> {
  if (typeof window === "undefined") return Promise.reject(new Error("no window"));
  if (loader) return loader;
  const importPromise = (async () => {
    await import("maplibre-gl/dist/maplibre-gl.css");
    const mod = await import("maplibre-gl");
    return ((mod as { default?: unknown }).default ?? mod) as unknown as MapLibreGlobal;
  })();
  loader = Promise.race([
    importPromise,
    new Promise<MapLibreGlobal>((_, reject) =>
      window.setTimeout(() => reject(new Error("Chargement MapLibre expiré")), 12_000),
    ),
  ]);
  return loader;
}

export function useMapLibreState() {
  const [gl, setGl] = useState<MapLibreGlobal | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setGl(null);
    setError(null);
    loadMapLibre()
      .then((lib) => {
        if (!cancelled) setGl(lib);
      })
      .catch((reason: unknown) => {
        if (cancelled) return;
        setError(reason instanceof Error ? reason : new Error("MapLibre indisponible"));
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  return {
    gl,
    error,
    retry: () => {
      loader = null;
      setAttempt((value) => value + 1);
    },
  };
}

export function useMapLibre() {
  return useMapLibreState().gl;
}

/**
 * Free, key-less vector basemap (OpenFreeMap "positron"): near-white roads on a
 * desaturated base. `applyPastelPalette` then repaints water, land and
 * buildings with the OmniView landing palette.
 */
export const PASTEL_STYLE_URL = "https://tiles.openfreemap.org/styles/positron";

/** OpenFreeMap serves Noto Sans, while some style revisions still request Open Sans. */
export function rewriteOpenFreeMapGlyphUrl(url: string) {
  return url
    .replace(/Open(?:%20|\s)Sans(?:%20|\s)Bold/g, "Noto%20Sans%20Bold")
    .replace(/Open(?:%20|\s)Sans(?:%20|\s)Regular/g, "Noto%20Sans%20Regular")
    .replace(/Open(?:%20|\s)Sans(?:%20|\s)Italic/g, "Noto%20Sans%20Italic");
}

/**
 * The CARTO Positron style points `glyphs` at tiles.basemaps.cartocdn.com, which
 * serves every family the style asks for *except* `Noto Sans Bold` — that range
 * 404s with no CORS header, so MapLibre logs "Rendering codepoint locally
 * instead" and the Omni cluster counts / bold labels silently degrade to raw
 * digits. fonts.openmaptiles.org serves the same families with
 * `access-control-allow-origin: *`.
 */
export const CARTO_GLYPH_HOST_PATTERN = /^https:\/\/[^/]*cartocdn\.com\/fonts\//;
export const GLYPH_HOST_WITH_BOLD = "https://fonts.openmaptiles.org/";

/**
 * OpenFreeMap's Positron style ships US highway-shield layers whose filter reads
 * `["get", "ref_length"]` on every line feature. MapLibre 6.x validates data-driven
 * comparisons strictly, so the worker logs, once per tile,
 *   `layers[highway-shield-*].filter[1]: Expected value to be of type number, but
 *    found null instead. Falling back to false.`
 * The layers can never match a Lomé feature (they need network us-highway /
 * us-interstate / us-state), so they draw nothing. Hiding them removes the noise
 * without changing what is rendered.
 */
export const SHIELD_LAYER_PATTERN = /shield/i;

/** Minimal surface both the real map and the DOM fallback expose. */
export type ShieldLayerHost = {
  getStyle?: () => { layers?: Array<{ id: string; layout?: { visibility?: unknown } }> } | undefined;
  setLayoutProperty?: unknown;
};

export function shouldHideIrrelevantShieldLayer(id: string): boolean {
  return SHIELD_LAYER_PATTERN.test(id);
}

/**
 * Hides shield layers on a loaded style. Returns the ids it changed. Only layers
 * currently visible are touched, so a re-run after `styledata` is a no-op.
 */
export function hideIrrelevantShieldLayers(map: ShieldLayerHost): string[] {
  if (typeof map.getStyle !== 'function' || typeof map.setLayoutProperty !== 'function') {
    return [];
  }
  const hidden: string[] = [];
  for (const layer of map.getStyle()?.layers ?? []) {
    if (!shouldHideIrrelevantShieldLayer(layer.id)) continue;
    if (layer.layout?.visibility === 'none') continue;
    try {
      (map.setLayoutProperty as (id: string, name: string, value: unknown) => void)(layer.id, 'visibility', 'none');
      hidden.push(layer.id);
    } catch {
      /* A fallback style may not expose layout visibility. */
    }
  }
  return hidden;
}

/**
 * A MapLibre `transformRequest` that reroutes only the glyph requests the broken
 * host would fail, leaving every other resource (tiles, sprites, style JSON) and
 * every healthy glyph host — notably OpenFreeMap, which serves its own fonts —
 * exactly as the style declared them.
 */
export function createGlyphTransformRequest() {
  return (url: string, resourceType?: string) => {
    // MapLibre passes ResourceType.Glyphs === "Glyphs" (capital G).
    if (resourceType?.toLowerCase() !== "glyphs") {
      return undefined;
    }
    const baseUrl = CARTO_GLYPH_HOST_PATTERN.test(url)
      ? url.replace(CARTO_GLYPH_HOST_PATTERN, GLYPH_HOST_WITH_BOLD)
      : url;
    const rewritten = rewriteOpenFreeMapGlyphUrl(baseUrl);
    return rewritten !== url ? { url: rewritten } : undefined;
  };
}

const PASTEL = {
  water: "#0b0e0d",
  green: "#ffffff",
  building: "#faf9f5",
  background: "#ffffff",
};

/** Repaints a loaded vector style into the high-contrast Omni landing palette. */
const GLOBE_LABEL_PATTERN = /label|place|country|state|city|settlement|locality/;

export function setGlobeLabelVisibility(map: MapInstance, visible: boolean) {
  const layers = map.getStyle()?.layers ?? [];
  for (const layer of layers) {
    const id = layer.id.toLowerCase();
    if (layer.type !== "symbol" || id.startsWith("omni-") || !GLOBE_LABEL_PATTERN.test(id))
      continue;
    try {
      map.setLayoutProperty(layer.id, "visibility", visible ? "visible" : "none");
    } catch {
      /* A style layer may not expose layout visibility in a fallback style. */
    }
  }
}

export function applyPastelPalette(map: MapInstance) {
  const layers = map.getStyle()?.layers ?? [];
  for (const layer of layers) {
    const id = layer.id.toLowerCase();
    try {
      if (layer.type === "background") {
        map.setPaintProperty(layer.id, "background-color", PASTEL.background);
      } else if (layer.type === "fill" && /water|ocean|sea|river/.test(id)) {
        map.setPaintProperty(layer.id, "fill-color", PASTEL.water);
      } else if (layer.type === "line" && /water|river|stream/.test(id)) {
        map.setPaintProperty(layer.id, "line-color", PASTEL.water);
      } else if (
        layer.type === "fill" &&
        /park|wood|grass|forest|garden|pitch|golf|landcover|vegetation|cemetery/.test(id)
      ) {
        map.setPaintProperty(layer.id, "fill-color", PASTEL.green);
      } else if (layer.type === "fill" && /building/.test(id)) {
        map.setPaintProperty(layer.id, "fill-color", PASTEL.building);
        map.setPaintProperty(layer.id, "fill-outline-color", PASTEL.building);
      }
    } catch {
      /* a layer without that paint property is simply skipped */
    }
  }
}

type StyleSpecLayer = {
  id: string;
  type: string;
  layout?: Record<string, unknown>;
  paint?: Record<string, unknown>;
};
type StyleSpec = {
  projection?: { type: string };
  sky?: Record<string, unknown>;
  layers?: StyleSpecLayer[];
  glyphs?: string;
  [key: string]: unknown;
};

/**
 * Repaints and configures the raw vector style JSON *before* MapLibre renders it:
 * sets globe projection on frame 1 (preventing any flat Mercator flash),
 * applies the crisp white-backdrop Omni palette, hides irrelevant US highway shields,
 * and suppresses world-scale country/ocean clutter until zoomed in.
 */
export function paintStyleSpec(style: StyleSpec, initialZoom = 1.25): StyleSpec {
  const isGlobe = initialZoom < 2.4;
  style.projection = { type: isGlobe ? "globe" : "mercator" };
  style.sky = {
    "sky-color": "#ffffff",
    "horizon-color": "#f6f5f0",
    "fog-color": "#ffffff",
    "sky-horizon-blend": 0.4,
    "horizon-fog-blend": 0.5,
    "fog-ground-blend": 0.25,
    "atmosphere-blend": 0.28,
  };

  for (const layer of style.layers ?? []) {
    const id = layer.id.toLowerCase();
    const paint = (layer.paint ??= {});

    if (shouldHideIrrelevantShieldLayer(layer.id)) {
      (layer.layout ??= {}).visibility = "none";
      continue;
    }

    if (isGlobe && layer.type === "symbol" && !id.startsWith("omni-") && GLOBE_LABEL_PATTERN.test(id)) {
      (layer.layout ??= {}).visibility = "none";
    }

    if (layer.type === "background") {
      paint["background-color"] = "#ffffff";
      paint["background-opacity"] = 1;
    } else if (layer.type === "fill" && /water|ocean|sea|river/.test(id)) {
      paint["fill-color"] = PASTEL.water;
    } else if (layer.type === "line" && /water|river|stream/.test(id)) {
      paint["line-color"] = "#141a18";
    } else if (layer.type === "symbol" && /water_name|waterway/.test(id)) {
      paint["text-color"] = "rgba(255,255,255,0.72)";
      paint["text-halo-color"] = "#0b0e0d";
    } else if (
      layer.type === "fill" &&
      /park|wood|grass|forest|garden|pitch|golf|landcover|vegetation|cemetery/.test(id)
    ) {
      paint["fill-color"] = id.includes("wood") ? "#f4f5f3" : PASTEL.green;
    } else if (layer.type === "fill" && /building/.test(id)) {
      paint["fill-color"] = PASTEL.building;
      paint["fill-outline-color"] = "#e3dfd7";
    } else if (id === "boundary_2") {
      paint["line-color"] = "#111614";
    } else if (id === "boundary_3" || id === "boundary_disputed") {
      paint["line-color"] = "#2f3532";
    }
  }
  if (typeof style.glyphs === "string") style.glyphs = rewriteOpenFreeMapGlyphUrl(style.glyphs);
  return style;
}

let pastelStylePromise: Promise<StyleSpec> | null = null;

/** Fetches the base vector style once per session and returns it pre-painted as a 3D globe. */
export function loadPastelStyle(styleUrl: string = PASTEL_STYLE_URL): Promise<StyleSpec> {
  pastelStylePromise ??= fetch(styleUrl)
    .then((response) => {
      if (!response.ok) throw new Error(`style ${response.status}`);
      return response.json() as Promise<StyleSpec>;
    })
    .then((style) => paintStyleSpec(style, 1.25))
    .catch((error: unknown) => {
      pastelStylePromise = null;
      throw error;
    });
  return pastelStylePromise;
}

/** Pre-warms the monochrome globe style fetch in the background without blocking startup. */
if (typeof window !== "undefined") {
  void loadPastelStyle().catch(() => undefined);
}

/**
 * Resolves the vector globe style quickly (with timeout guard) and falls back to the
 * self-hosted monochrome GeoJSON globe (`/omni-local-style.json`) if remote fetch stalls.
 */
export async function loadGlobeStyleWithFallback(
  styleUrl: string = PASTEL_STYLE_URL,
  localFallbackUrl: string = "/omni-local-style.json",
  timeoutMs = 2600,
): Promise<StyleSpec | string> {
  try {
    const remote = await Promise.race([
      loadPastelStyle(styleUrl),
      new Promise<never>((_, reject) =>
        window.setTimeout(() => reject(new Error("Vector style timeout")), timeoutMs),
      ),
    ]);
    return remote;
  } catch {
    try {
      const localRes = await fetch(localFallbackUrl);
      if (localRes.ok) {
        const localJson = (await localRes.json()) as StyleSpec;
        localJson.projection = { type: "globe" };
        return localJson;
      }
    } catch {
      /* fallback to URL string below */
    }
    return localFallbackUrl;
  }
}

