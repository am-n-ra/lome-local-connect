import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, Crosshair, Globe2, Map as MapIcon, Minus, Plus, RotateCcw, Square, Volume2, X } from 'lucide-react';
import { Map, setWorkerUrl, type GeoJSONSource, type MapGeoJSONFeature, type MapLayerMouseEvent, type StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
// Load the self-contained MapLibre web worker bundled from the SAME installed
// maplibre-gl@6.12.0 package into /public/maplibre-gl-worker.js. Vite's
// `?worker&url` import fails in dev mode because maplibre-gl-worker.mjs imports
// ./maplibre-gl-shared.mjs relatively and the dev server serves it without bundling.
import type { PublicFacility, RouteTarget, RoutingAvailable } from './types';
import { getRoadRoute } from './api';
import { routeReasonLabel } from './route-reason-label';
import type { PinDimMode } from './map-pins';
import { createFallbackMapSurface, type FallbackMapSurface, type FallbackSurfaceFacility } from './fallback-map-surface';
import { bottomPaddingFor, cameraIsReadable, globeContextLabelsVisibleForZoom, GLOBE_TO_MERCATOR_ZOOM, isFiniteCameraCenter, isFiniteCameraZoom, projectionForZoom, safeEaseTo, safeFlyTo } from './map-camera';
import { isTransformMatrixError } from './map-transform-error';
import { boundsOfPoints, computeSearchFlight, DEFAULT_ARRIVAL_TARGET, labelForZoom, pointsForResultFraming, type RevealPoint } from './map-reveal';
import { isUsableViewportBounds } from './viewport-bounds';
import { pickFrenchVoice, speakRoute, stopRouteVoice, voiceCapability } from './route-voice';
import type { TileTapPoint } from './tile-place-resolve';
import { pinFeatureCollection, pinFeatureSignature, pinIdSetForMode, pinRadiusPx, pinRingWidthPx, PIN_CORE_COLOR, PIN_DIM_SELECTION_OPACITY, PIN_HALO_COLOR, PIN_RING_MOBILE_COLOR, PIN_RING_OWNED_COLOR, PIN_RING_SELECTED_COLOR, PIN_RING_UNCLAIMED_COLOR } from './map-pins';
import { bearingForGlobeAxisDrag, centerForGlobeAxisDrag } from './globe-axis';
import { loadBoundariesForZoom, highlightBoundaryAtTarget, clearHighlight } from '../lib/boundaries/loader';
import { createGlyphTransformRequest, hideIrrelevantShieldLayers, loadGlobeStyleWithFallback } from '../lib/maplibre';
import { LOCAL_GLOBE_STYLE_URL, styleChoiceFor } from './map-style-fallback';

type LocationState = 'idle' | 'requesting' | 'exact' | 'approximate' | 'denied' | 'unavailable' | 'timeout' | 'cancelled';

type MapEngine = Map | FallbackMapSurface;

function centerOf(map: MapEngine): [number, number] {
  const c = map.getCenter();
  return Array.isArray(c) ? c as [number, number] : [c.lng, c.lat];
}

function toFallbackFacilities(facilities: readonly PublicFacility[]): FallbackSurfaceFacility[] {
  return facilities.map((facility) => ({
    id: facility.id,
    name: facility.name,
    latitude: facility.latitude,
    longitude: facility.longitude,
    // S4 (Heartwood) — un ambulant se marque (`.vdot.mobile`, ambre + pulse). La forme prime :
    // un lieu mobile reste mobile, qu'il soit revendiqué ou non.
    kind: facility.facilityType === 'mobile' ? 'mobile' : facility.trust === 'confirmed' ? 'standard' : 'claimed',
  }));
}

type CameraMode = 'resting_globe' | 'manual_navigation' | 'search_reveal' | 'result_framing' | 'selected_facility';

type Props = {
  facilities: PublicFacility[];
  selectedId: string | null;
  onSelect: (facility: PublicFacility) => void;
  onBoundsChange?: (bounds: [number, number, number, number]) => void;
  // DEC-V2-30 tile-tap claim: a tap on bare map (no pin, no cluster) reports coordinates
  // plus a best-effort tile label hint. Vector-MapLibre only: the fallback surface has no
  // click event, so tile-tap is unavailable there (honest limitation, not a silent gap).
  onTileTap?: (tap: TileTapPoint) => void;
  onRevealStateChange?: (active: boolean) => void;
  revealKey?: string | null;
  contextSurfaceOpen?: boolean;
  routeTarget?: RouteTarget | null;
  onRouteClose?: () => void;
  // RT-D1: sent with the itinerary request when a billed routing provider gates
  // the endpoint. Absent for a signed-out visitor.
  authToken?: string | null;
  // R-03 map-contextual focus: an external surface (admin review, audit hop)
  // asks the map to pan/zoom onto arbitrary coordinates without a pin click.
  focusTarget?: { latitude: number; longitude: number; key: string } | null;
  // Défilement contextuel bidirectionnel (v1.3 §4.4: léger cadrage du marker
  // correspondant à la carte mise en avant dans la grille résultats(sans zoom fixe.

  followTarget?: { latitude: number; longitude: number; key: string } | null;
  // Facilities owned by the signed-in account (rule 7 Evergreen pin ring.

  ownedFacilityIds?: string[] | null;
  // Pins contextuels — dim mode: dès qu'une surface (résultats, sélection,
  // itinéraire) est ouverte, les pins hors-contexte s'estompent (opacité basse.
  dimMode?: { mode: PinDimMode | null; active: boolean } | null;
};

// Primary vector basemap: OpenFreeMap positron rendered directly as a 3D globe.
const RESULT_LOCAL_ZOOM = 12.8;
const RESULT_MAX_ZOOM = 14.5;
// R-03b (founder 2026-09-10):amener une facilite en avant = fin de
// l'animation d'arrivee (14.2 "Votre position") - pas Math.max(zoom, 5.2).
const FACILITY_FOCUS_ZOOM =  14.2;
const SOURCE = 'omni-v2-facilities';
// Evergreen route trace (écran 10 — itinéraire in-app, décision propriétaire #2).
// Straight two-point polyline from the user position to the facility: no external
// routing API, no network call. Trace styling follows the v3 aesthetic: Evergreen
// #234D40, dashed, rendered UNDER the pin layers so facilities stay tappable.
const ROUTE_SOURCE = 'omni-v2-route';
const ROUTE_COLOR = '#143D30';
const EMPTY_ROUTE = { type: 'FeatureCollection' as const, features: [] };
// Rule 7 (v3 spec): a soft shadow under the selected pin (ombre 12 %).
// MapLibre circles have no box-shadow, so this is a blurred black circle
// layer revealed only through the `selected` feature-state.
const PIN_SHADOW_COLOR = '#1A1A1A';
const PIN_SHADOW_OPACITY = 0.12;
// S4 (Heartwood) — un lieu `mobile` (ambulant) porte l'ambre `--warn` `#8a6d1f`, jamais
// l'accent (réservé à la confiance, design.md §30). Miroir de `.vdot.mobile` de la maquette.
const PIN_MOBILE_CORE_COLOR = '#8a6d1f';
const SELECTED_STATE: ['boolean', unknown, ...unknown[]] = ['boolean', ['feature-state', 'selected'], false];
const MAPLIBRE_WORKER_URL = '/maplibre-gl-worker.js';
const GLOBE_SUPPRESSED_LABEL_LAYERS = [
  'label_country_1',
  'label_country_2',
  'label_country_3',
  'water_name_point_label',
  'water_name_line_label',
] as const;

if (typeof window !== 'undefined') setWorkerUrl(MAPLIBRE_WORKER_URL);

// Rule 7 selected-pin emphasis: mirror `selectedId` into the pin source's
// feature-state so the data-driven paint (scale 1.3 + soft shadow) updates in
// place — no layer re-creation, no map remount. Returns the id whose state is
// now set, so callers can track it across style reloads.
function applyPinEmphasis(map: MapEngine, selectedId: string | null, previousId: string | null): string | null {
  if (!map.getSource(SOURCE)) return previousId;
  try {
    if (previousId && previousId !== selectedId) map.setFeatureState({ source: SOURCE, id: previousId }, { selected: false });
    if (selectedId) map.setFeatureState({ source: SOURCE, id: selectedId }, { selected: true });
  } catch {
    return previousId;
  }
  return selectedId;
}

function routeFeatureCollection(target: RouteTarget, origin: RevealPoint) {
  return {
    type: 'FeatureCollection' as const,
    features: [{
      type: 'Feature' as const,
      geometry: { type: 'LineString' as const, coordinates: [[origin.longitude, origin.latitude], [target.longitude, target.latitude]] },
      properties: { name: target.name },
    }],
  };
}

// Great-circle distance (haversine) formatted for the route status chip.
function routeDistanceLabel(origin: RevealPoint, target: RouteTarget) {
  const earthRadiusKm = 6371;
  const startLat = (origin.latitude * Math.PI) / 180;
  const endLat = (target.latitude * Math.PI) / 180;
  const deltaLat = ((target.latitude - origin.latitude) * Math.PI) / 180;
  const deltaLng = ((target.longitude - origin.longitude) * Math.PI) / 180;
  const a = Math.sin(deltaLat / 2) ** 2 + Math.cos(startLat) * Math.cos(endLat) * Math.sin(deltaLng / 2) ** 2;
  const kilometers = 2 * earthRadiusKm * Math.asin(Math.min(1, Math.sqrt(a)));
  return kilometers < 1 ? `${Math.round(kilometers * 1000)} m` : `${kilometers.toFixed(1).replace('.', ',')} km`;
}

function applyCanopyPalette(map: MapEngine) {
  // Original Omni ocean/land contrast (#0b0e0d oceans, crisp white continents, #111614 borders)
  // paired with pure white outer map sky (#ffffff).
  const paints: Array<[string, string, unknown]> = [
    ['background', 'background-color', '#ffffff'],
    ['background', 'background-opacity', 1],
    ['water', 'fill-color', '#0b0e0d'],
    ['waterway', 'line-color', '#141a18'],
    ['water_name_point_label', 'text-color', 'rgba(255,255,255,0.72)'],
    ['water_name_point_label', 'text-halo-color', '#0b0e0d'],
    ['water_name_line_label', 'text-color', 'rgba(255,255,255,0.72)'],
    ['water_name_line_label', 'text-halo-color', '#0b0e0d'],
    ['park', 'fill-color', '#f7f8f6'],
    ['park_outline', 'line-color', '#d6d2c9'],
    ['landuse_residential', 'fill-color', '#ffffff'],
    ['landcover_grass', 'fill-color', '#ffffff'],
    ['landcover_wood', 'fill-color', '#f4f6f3'],
    ['landcover_ice', 'fill-color', '#ffffff'],
    ['landcover_wetland', 'fill-color', '#f5f6f5'],
    ['landcover_sand', 'fill-color', '#faf9f5'],
    ['boundary_2', 'line-color', '#111614'],
    ['boundary_3', 'line-color', '#2f3532'],
    ['boundary_disputed', 'line-color', '#2f3532'],
    ['road_minor', 'line-color', '#d7d4cc'],
    ['road_secondary_tertiary', 'line-color', '#b5b1a8'],
    ['road_trunk_primary', 'line-color', '#7c807c'],
    ['road_motorway', 'line-color', '#434946'],
  ];
  for (const [layerId, property, value] of paints) {
    try {
      if (map.getLayer(layerId)) map.setPaintProperty(layerId, property as never, value as never);
    } catch {
      // A fallback or partially loaded style may not contain every vector layer.
    }
  }
}

function setGlobeContextLabelVisibility(map: MapEngine, visible: boolean) {
  for (const layerId of GLOBE_SUPPRESSED_LABEL_LAYERS) {
    try {
      if (map.getLayer(layerId)) map.setLayoutProperty(layerId, 'visibility', visible ? 'visible' : 'none');
    } catch {
      // Positron revisions may omit a rank layer; keep the other layers usable.
    }
  }
}

function waitForMapMove(map: Map, timeout = 1500) {
  return new Promise<void>((resolve) => {
    let timer: number | null = null;
    const done = () => {
      if (timer !== null) window.clearTimeout(timer);
      map.off('moveend', done);
      resolve();
    };
    map.once('moveend', done);
    timer = window.setTimeout(done, timeout);
  });
}

// The bottom padding the map needs so content above the mobile sheet stays visible.
// Measured from the DOM at call time: switching sheets only flips the stage's `data-sheet`
// attribute, which the padding sync (childList MutationObserver) never observes, so a
// recenter effect must not trust a previously-applied padding. Desktop sheets are a left
// rail (full height) — no bottom padding there. Mirrors `syncCameraPadding`.
function measureDesktopRightPadding(stage: Element | null | undefined): number {
  if (typeof window === 'undefined' || window.innerWidth < 1040) return 0;
  let rightPad = 0;
  const sheets = Array.from(stage?.querySelectorAll<HTMLElement>('.sheet[data-sheet]:not([data-sheet="search"])') ?? []);
  for (const el of sheets) {
    if (el.classList.contains('welcome-fullscreen')) continue;
    const box = el.getBoundingClientRect();
    if (box.width < 40 || box.height < 40) continue;
    const isRightDocked = box.right >= window.innerWidth - 20 && box.left > window.innerWidth * 0.45;
    if (isRightDocked) {
      rightPad = Math.max(rightPad, Math.round(Math.min(window.innerWidth * 0.48, window.innerWidth - box.left)));
    }
  }
  return rightPad;
}

function measureSheetBottomPadding(stage: Element | null | undefined): number {
  if (typeof window === 'undefined' || window.innerWidth >= 1040) return 0;
  const sheet = stage?.querySelector<HTMLElement>('.sheet[data-sheet]:not([data-sheet="search"])') ?? stage?.querySelector<HTMLElement>('.sheet');
  if (!sheet) return 0;
  const sheetHeight = Math.max(0, window.innerHeight - sheet.getBoundingClientRect().top);
  const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
  return bottomPaddingFor(sheetHeight, viewportHeight);
}

function measureViewportPadding(stage: Element | null | undefined): { top: number; right: number; bottom: number; left: number } {
  return {
    top: 0,
    right: measureDesktopRightPadding(stage),
    bottom: measureSheetBottomPadding(stage),
    left: 0,
  };
}

const PinA11yList = memo(function PinA11yList({
  facilities,
  onFocusFacility,
}: {
  facilities: PublicFacility[];
  onFocusFacility: (facility: PublicFacility) => void;
}) {
  return (
    <div className="map-pin-a11y" aria-label="Lieux publics sur la carte">
      {facilities.map((facility) => (
        <button
          key={facility.id}
          type="button"
          aria-label={`Ouvrir ${facility.name}`}
          onClick={() => onFocusFacility(facility)}
        >
          {facility.name}
        </button>
      ))}
    </div>
  );
});

export function TrunkMap({ facilities, selectedId, onSelect, onBoundsChange, onTileTap, onRevealStateChange, revealKey = null, routeTarget = null, onRouteClose, authToken = null, focusTarget = null, followTarget = null, ownedFacilityIds = null, dimMode = null }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapEngine | null>(null);
  // Hold the latest callback identities in refs so the map-creation effect below
  // does NOT re-run when the parent re-renders. (TrunkApp passes handleMapPinSelect
  // and onRevealStateChange as fresh closures each render.) If the effect depended
  // on those, every parent re-render — e.g. the `setBounds` update that follows
  // any map pan/zoom via onBoundsChange — would tear down and recreate the whole
  // MapLibre map at the initial zoom (1.35), which is exactly the reported
  // "zoom does not explore / it snaps back to the world view" regression.
  const onSelectRef = useRef(onSelect);
  const onBoundsChangeRef = useRef(onBoundsChange);
  const onTileTapRef = useRef(onTileTap);
  const onRevealStateChangeRef = useRef(onRevealStateChange);
  onSelectRef.current = onSelect;
  onBoundsChangeRef.current = onBoundsChange;
  onTileTapRef.current = onTileTap;
  onRevealStateChangeRef.current = onRevealStateChange;
  const facilitiesRef = useRef(facilities);
  const facilitiesKeyRef = useRef('');
  const rotating = useRef(true);
  const cameraMode = useRef<CameraMode>('resting_globe');
  const programmaticMoveRef = useRef(false);
  const lastPaddingRef = useRef(-1);
  const rotationFrame = useRef<number | null>(null);
  const rotationResumeTimer = useRef<number | null>(null);
  const revealToken = useRef(0);
  const revealRunningRef = useRef(false);
  const arrivalInProgressRef = useRef(false);
  const finishArrivalRef = useRef<() => void>(() => {});
  const lastRevealKey = useRef<string | null>(null);
  const pointerInside = useRef(false);
  const initialStyleReady = useRef(false);
  const vectorLoadedRef = useRef(false);
  const [mapStatus, setMapStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [mapRetryKey, setMapRetryKey] = useState(0);
  const lastBoundsKey = useRef<string | null>(null);
  const [rotationState, setRotationState] = useState<'idle' | 'rotating' | 'paused' | 'reduced'>('idle');
  const [cameraModeState, setCameraModeState] = useState<CameraMode>('resting_globe');
  const [revealRunning, setRevealRunning] = useState(false);
  const [revealLabel, setRevealLabel] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1.25);
  const [projection, setProjection] = useState<'globe' | 'mercator'>('globe');
  const projectionPreferenceRef = useRef<'auto' | 'globe' | 'mercator'>('auto');
  const [bearing, setBearing] = useState(0);
  const [centerLongitude, setCenterLongitude] = useState(10);
  const [centerLatitude, setCenterLatitude] = useState(8);
  const [padBottom, setPadBottom] = useState(0);
  const [locationState, setLocationState] = useState<LocationState>('idle');
  const [userPosition, setUserPosition] = useState<RevealPoint | null>(null);
  const userPositionRef = useRef<RevealPoint | null>(null);
  const [screenUserPosition, setScreenUserPosition] = useState<{ left: number; top: number } | null>(null);
  const [hoveredPin, setHoveredPin] = useState<{ facility: PublicFacility; left: number; top: number } | null>(null);
  const hoveredPinIdRef = useRef<string | null>(null);
  const hoverCloseTimerRef = useRef<number | null>(null);
  const userPositionFrame = useRef<number | null>(null);
  const locationRequest = useRef<number | null>(null);
  const geolocationResolvedRef = useRef(false);
  facilitiesRef.current = facilities;
  userPositionRef.current = userPosition;
  // Rule 7 (owned-pin Evergreen ring): mirror the owned ids and the selected
  // id into refs so addLayers/configureStyle can restore the correct ring and
  // emphasis after a style fallback without a remount.
  const ownedFacilityIdsRef = useRef(ownedFacilityIds);
  ownedFacilityIdsRef.current = ownedFacilityIds;
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;
  const lastEmphasizedIdRef = useRef<string | null>(null);
  // Route trace (itinéraire in-app): mirror the route target into a ref so
  // addLayers can restore the trace after a style fallback without a remount,
  // and keep one-shot geolocation + camera framing keyed per drawn route.
  const routeTargetRef = useRef<RouteTarget | null>(routeTarget);
  routeTargetRef.current = routeTarget;
  const routeOriginRequestKey = useRef<string | null>(null);
  const lastRouteDrawKey = useRef<string | null>(null);
  const [routeStatus, setRouteStatus] = useState<string | null>(null);
  const [roadRoute, setRoadRoute] = useState<RoutingAvailable | null>(null);
  const [roadRouteReason, setRoadRouteReason] = useState<string | null>(null);
  // RT-4 voice: user-triggered readout only (never autoplay), stopped when the
  // itinerary closes. FR-voice availability on real Android is UNPROVEN (device trial
  // pending): without one we read with the standard voice AND say so.
  const [voiceSpeaking, setVoiceSpeaking] = useState(false);
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  // RT-D1: codes are stable, so the client owns the wording. See
  // `route-reason-label.ts` for why an unlabelled reason is a real defect and
  // not a cosmetic one.
  const updateScreenUserPosition = useCallback(() => {
    const map = mapRef.current;
    const currentUser = userPositionRef.current;
    if (map && currentUser && Number.isFinite(currentUser.longitude) && Number.isFinite(currentUser.latitude)) {
      const { width, height } = map.getContainer().getBoundingClientRect();
      const userPoint = map.project([currentUser.longitude, currentUser.latitude]);
      setScreenUserPosition(Number.isFinite(userPoint.x) && Number.isFinite(userPoint.y) && userPoint.x >= -40 && userPoint.x <= width + 40 && userPoint.y >= -40 && userPoint.y <= height + 40
        ? { left: userPoint.x, top: userPoint.y }
        : null);
    } else if (screenUserPosition !== null) {
      setScreenUserPosition(null);
    }

    if (map && hoveredPinIdRef.current) {
      const hovered = facilitiesRef.current.find((f) => f.id === hoveredPinIdRef.current);
      if (hovered && Number.isFinite(hovered.longitude) && Number.isFinite(hovered.latitude)) {
        const pt = map.project([hovered.longitude, hovered.latitude]);
        const { width, height } = map.getContainer().getBoundingClientRect();
        if (Number.isFinite(pt.x) && Number.isFinite(pt.y) && pt.x >= 16 && pt.x <= width - 16 && pt.y >= 48 && pt.y <= height - 48) {
          setHoveredPin({ facility: hovered, left: pt.x, top: pt.y });
        } else {
          hoveredPinIdRef.current = null;
          setHoveredPin(null);
        }
      } else {
        hoveredPinIdRef.current = null;
        setHoveredPin(null);
      }
    }
  }, [screenUserPosition]);

  const scheduleUserPosition = useCallback(() => {
    if (!userPositionRef.current && !hoveredPinIdRef.current) return;
    if (userPositionFrame.current !== null) window.cancelAnimationFrame(userPositionFrame.current);
    userPositionFrame.current = window.requestAnimationFrame(() => {
      userPositionFrame.current = null;
      updateScreenUserPosition();
    });
  }, [updateScreenUserPosition]);

  useEffect(() => {
    scheduleUserPosition();
  }, [userPosition, scheduleUserPosition]);

  // Pins contextuels: dès qu'une surface est ouverte, les pins hors-contexte
  // s'estompent (dim mode) sans jamais disparaître sur fond blanc; jamais pendant
  // le vol de révélation qui pilote l'opacité.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || revealRunningRef.current || !map.getLayer('omni-pins')) return;
    if (dimMode && dimMode.active) {
      const vivid = pinIdSetForMode(dimMode.mode, facilities.map((f) => f.id));
      const opacityExpr = ['case', ['in', ['get', 'id'], ['literal', Array.from(vivid)]], 1, PIN_DIM_SELECTION_OPACITY] as const;
      map.setPaintProperty('omni-pins', 'circle-opacity', opacityExpr as never);
      if (map.getLayer('omni-pin-halo')) map.setPaintProperty('omni-pin-halo', 'circle-opacity', opacityExpr as never);
      if (map.getLayer('omni-pin-shadow')) map.setPaintProperty('omni-pin-shadow', 'circle-opacity', ['case', ['in', ['get', 'id'], ['literal', Array.from(vivid)]], PIN_SHADOW_OPACITY, 0.04]);
    } else {
      map.setPaintProperty('omni-pins', 'circle-opacity', ['case', ['==', ['get', 'trust'], 'unclaimed'], 0.9, 1]);
      if (map.getLayer('omni-pin-halo')) map.setPaintProperty('omni-pin-halo', 'circle-opacity', 0.96);
      if (map.getLayer('omni-pin-shadow')) map.setPaintProperty('omni-pin-shadow', 'circle-opacity', ['case', SELECTED_STATE, PIN_SHADOW_OPACITY, 0.14]);
    }
    if (map.getLayer('omni-cluster-rings')) map.setPaintProperty('omni-cluster-rings', 'circle-opacity', 0.18);
    if (map.getLayer('omni-clusters')) map.setPaintProperty('omni-clusters', 'circle-opacity', 0.96);
  }, [dimMode, facilities, revealRunning]);

  const restorePinOpacity = (target: MapEngine | null) => {
    if (!target) return;
    if (target.getLayer('omni-pins')) target.setPaintProperty('omni-pins', 'circle-opacity', ['case', ['==', ['get', 'trust'], 'unclaimed'], 0.9, 1]);
    if (target.getLayer('omni-pin-halo')) target.setPaintProperty('omni-pin-halo', 'circle-opacity', 0.96);
    if (target.getLayer('omni-pin-shadow')) target.setPaintProperty('omni-pin-shadow', 'circle-opacity', ['case', SELECTED_STATE, PIN_SHADOW_OPACITY, 0.14]);
    if (target.getLayer('omni-cluster-rings')) target.setPaintProperty('omni-cluster-rings', 'circle-opacity', 0.18);
    if (target.getLayer('omni-clusters')) target.setPaintProperty('omni-clusters', 'circle-opacity', 0.96);
  };

  const cancelActiveReveal = () => {
    if (!revealRunningRef.current && !arrivalInProgressRef.current) return;
    revealToken.current += 1;
    revealRunningRef.current = false;
    arrivalInProgressRef.current = false;
    setRevealRunning(false);
    setRevealLabel(null);
    restorePinOpacity(mapRef.current);
    cameraMode.current = 'manual_navigation';
    setCameraModeState('manual_navigation');
  };

  const pauseMotion = (reason: 'interaction' | 'surface' = 'interaction', stopMap = reason === 'surface') => {
    if (reason === 'interaction') cancelActiveReveal();
    rotating.current = false;
    if (rotationFrame.current !== null) {
      window.cancelAnimationFrame(rotationFrame.current);
      rotationFrame.current = null;
    }
    if (rotationResumeTimer.current !== null) {
      window.clearTimeout(rotationResumeTimer.current);
      rotationResumeTimer.current = null;
    }
    const map = mapRef.current;
    // Do not stop MapLibre during a native drag/rotate/wheel gesture. Stopping the
    // map on mousedown/dragstart makes the globe feel locked and can discard the
    // first part of the user's gesture. We only stop an active reveal or a
    // direct map-owned control action.
    if (map && (stopMap || revealRunningRef.current) && map.isMoving()) map.stop();
    if (reason === 'interaction' && cameraMode.current !== 'search_reveal') {
      cameraMode.current = 'manual_navigation';
      setCameraModeState('manual_navigation');
    }
    setRotationState(window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'reduced' : 'paused');
  };

  const cancelLocation = () => {
    if (locationRequest.current !== null) window.clearTimeout(locationRequest.current);
    locationRequest.current = null;
    rotating.current = false;
    cameraMode.current = 'manual_navigation';
    setCameraModeState('manual_navigation');
    setLocationState('cancelled');
  };

  const requestLocation = (recenter = true) => {
    if (locationState === 'requesting') {
      cancelLocation();
      return;
    }
    if (recenter) pauseMotion();
    if (!navigator.geolocation) {
      setLocationState('unavailable');
      return;
    }
    setLocationState('requesting');
    locationRequest.current = window.setTimeout(() => {
      locationRequest.current = null;
      setLocationState('timeout');
    }, 10_000);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (locationRequest.current !== null) window.clearTimeout(locationRequest.current);
        locationRequest.current = null;
        geolocationResolvedRef.current = true;
        const approximate = position.coords.accuracy > 500;
        const nextPosition = { longitude: position.coords.longitude, latitude: position.coords.latitude };
        // COR-1a: écrire la ref AVANT le setState — beginArrival (poll 100ms)
        // lit userPositionRef de façon synchrone dès que geolocationResolvedRef
        // passe à true; sans ça l'arrival vole vers la position par défaut
        // (Lomé) car React n'a pas encore re-rendu.
        userPositionRef.current = nextPosition;
        setUserPosition(nextPosition);
        setLocationState(approximate ? 'approximate' : 'exact');
        if (recenter) {
          mapRef.current?.stop();
          rotating.current = false;
          cameraMode.current = 'manual_navigation';
          setCameraModeState('manual_navigation');
          const located = mapRef.current;
          if (located) safeEaseTo(located, { center: [position.coords.longitude, position.coords.latitude], zoom: approximate ? 5 : 7, duration: 900, essential: true });
        }
      },
      (error) => {
        if (locationRequest.current !== null) window.clearTimeout(locationRequest.current);
        locationRequest.current = null;
        geolocationResolvedRef.current = true;
        setLocationState(error.code === error.PERMISSION_DENIED ? 'denied' : error.code === error.TIMEOUT ? 'timeout' : 'unavailable');
      },
      { enableHighAccuracy: recenter, maximumAge: recenter ? 60_000 : 300_000, timeout: recenter ? 5_000 : 8_000 },
    );
  };

  const zoomIn = () => {
    const map = mapRef.current;
    if (!map) return;
    pauseMotion();
    const next = map.getZoom() + 1;
    if (!isFiniteCameraZoom(next)) return;
    safeEaseTo(map, { zoom: next, duration: 0, essential: true });
  };

  const zoomOut = () => {
    const map = mapRef.current;
    if (!map) return;
    pauseMotion();
    const next = Math.max(0, map.getZoom() - 1);
    if (!isFiniteCameraZoom(next)) return;
    safeEaseTo(map, { zoom: next, duration: 0, essential: true });
  };

  const toggleProjection = () => {
    const map = mapRef.current;
    if (!map) return;
    pauseMotion();
    const nextProj: 'globe' | 'mercator' = projection === 'globe' ? 'mercator' : 'globe';
    projectionPreferenceRef.current = nextProj;
    setProjection(nextProj);
    if (map instanceof Map) {
      try {
        map.setProjection({ type: nextProj });
      } catch {
        /* fallback engine ignores setProjection */
        return;
      }
      if (nextProj === 'globe' && map.getZoom() > 4.5) {
        safeEaseTo(map, { zoom: 2.2, pitch: 0, bearing: 0, duration: 700, essential: true });
      } else if (nextProj === 'mercator' && map.getZoom() < 4.5) {
        const target = userPositionRef.current
          ? [userPositionRef.current.longitude, userPositionRef.current.latitude] as [number, number]
          : DEFAULT_ARRIVAL_TARGET;
        safeEaseTo(map, { center: target, zoom: 12.2, pitch: 0, bearing: 0, duration: 700, essential: true });
      }
    }
  };

  const resetMapView = () => {
    const map = mapRef.current;
    if (!map) return;
    pauseMotion();
    projectionPreferenceRef.current = 'auto';
    const target = userPositionRef.current
      ? [userPositionRef.current.longitude, userPositionRef.current.latitude] as [number, number]
      : DEFAULT_ARRIVAL_TARGET;
    safeEaseTo(map, { center: target, zoom: 12.2, pitch: 0, bearing: 0, duration: 650, essential: true });
  };

  useEffect(() => {
    let active = true;
    const attemptArrivalLocation = async () => {
      if (!navigator.geolocation) {
        geolocationResolvedRef.current = true;
        setLocationState('unavailable');
        return;
      }
      let permissionState: PermissionState | undefined;
      try {
        if (navigator.permissions) permissionState = (await navigator.permissions.query({ name: 'geolocation' })).state;
      } catch {
        permissionState = undefined;
      }
      if (!active) return;
      if (permissionState === 'denied') {
        geolocationResolvedRef.current = true;
        setLocationState('denied');
        return;
      }
      requestLocation(false);
    };
    void attemptArrivalLocation();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!container.current || mapRef.current) return;
    let unmounted = false;
    let disposeEngine: (() => void) | null = null;
    initialStyleReady.current = false;
    vectorLoadedRef.current = false;
    setMapStatus('loading');

    void (async () => {
      const styleChoice = styleChoiceFor('local');
      const preloadedStyle = await loadGlobeStyleWithFallback(styleChoice.url, LOCAL_GLOBE_STYLE_URL);
      if (unmounted || !container.current) return;

      let engine: MapEngine;
      let isFallback = false;
      try {
        engine = new Map({
          container: container.current,
          style: preloadedStyle as string | StyleSpecification,
          transformRequest: createGlyphTransformRequest(),
          center: [10, 8],
          zoom: 1.25,
          minZoom: 1,
          maxZoom: 18,
          attributionControl: false,
          cooperativeGestures: false,
          dragPan: true,
          dragRotate: true,
          touchZoomRotate: true,
        });
      } catch (err) {
        console.error('MapLibre init failed, switching to fallback map:', err);
        engine = createFallbackMapSurface({
          container: container.current,
          facilities: toFallbackFacilities(facilitiesRef.current),
          userLL: userPositionRef.current ? [userPositionRef.current.longitude, userPositionRef.current.latitude] : null,
          onSelect: (facility) => {
            const full = facilitiesRef.current.find((item) => item.id === facility.id);
            if (full) onSelectRef.current(full);
          },
        });
        isFallback = true;
        vectorLoadedRef.current = true;
        setMapStatus('ready');
      }
      mapRef.current = engine;
      const map = engine;

    // Transform heal. A poisoned (degenerate/NaN) transform makes every later
    // _calcMatrices / unproject / resize throw `null[0]` or `Invalid LngLat (NaN, NaN)`.
    // When the camera becomes unreadable, re-anchor to a known-good centre so MapLibre
    // rebuilds a finite matrix instead of throwing on every frame.
    const healTransform = () => {
      let lng = NaN, lat = NaN, zoom = NaN;
      try { [lng, lat] = centerOf(map); zoom = map.getZoom(); } catch { /* unreadable transform */ }
      if (cameraIsReadable([lng, lat], zoom)) return false;
      const user = userPositionRef.current;
      const center = user && isFiniteCameraCenter([user.longitude, user.latitude]) ? [user.longitude, user.latitude] : DEFAULT_ARRIVAL_TARGET;
      safeEaseTo(map, { center, zoom: 11.5, bearing: 0, pitch: 0, duration: 0, essential: true });
      return true;
    };

    map.on('error', () => {
      // Heal degenerate globe transform matrices without replacing the vector globe.
      healTransform();
    });
    // MapLibre's OWN frames (`_calcMatrices` render, `unprojectScreenPoint` pointer) throw
    // SYNCHRONOUSLY on a degenerate transform — not from our guarded handlers — and rethrow
    // to `window.onerror`, escaping the map's `error` event above. They then repeat EVERY
    // frame: the observed flood. Recognising the transform signature lets us re-anchor the
    // camera (same heal) and `preventDefault()` to stop the default per-frame console log,
    // WITHOUT swallowing any error that is not this exact class.
    const handleWindowError = (event: ErrorEvent) => {
      const text = `${event.message ?? ''}\n${(event.error as Error | undefined)?.stack ?? ''}`;
      if (!isTransformMatrixError(text)) return;
      healTransform();
      event.preventDefault();
    };
    window.addEventListener('error', handleWindowError, true);

    let lastPadSignature = '';
    const syncCameraPadding = () => {
      const padding = measureViewportPadding(container.current?.closest('.omni-v13-stage'));
      const sig = `${padding.top}:${padding.right}:${padding.bottom}:${padding.left}`;
      if (sig === lastPadSignature) return;
      lastPadSignature = sig;
      lastPaddingRef.current = padding.bottom;
      setPadBottom(padding.bottom);
      try {
        map.setPadding(padding);
      } catch { /* transform not ready yet */ }
    };
    syncCameraPadding();

    let globeProjection = !isFallback
      ? ((map as Map).getProjection()?.type === 'globe' || projectionForZoom(map.getZoom()) === 'globe')
      : map.getZoom() < GLOBE_TO_MERCATOR_ZOOM;

    const applyProjection = (wantsGlobe: boolean) => {
      if (isFallback) return;
      const typed = map as Map;
      // `isStyleLoaded()` renvoie un faux négatif sur MapLibre 6.x tant que les tuiles
      // streament, et une fois l'arrival atterri aucun `moveend` ne rejoue la projection :
      // la carte restait alors sur `globe` au zoom rue. Le `setProjection` lui-même lève
      // quand le style n'est pas prêt — c'est le garde fiable ; on ne l'écarte plus par un
      // prédicat qui peut mentir.
      try {
        typed.setProjection({ type: wantsGlobe ? 'globe' : 'mercator' });
      } catch (error) {
        // A degenerate transform can make setProjection throw mid-render. Skip the swap;
        // the next settled event retries once the camera is finite again.
        if (import.meta.env.DEV) console.warn('setProjection skipped:', error);
        return;
      }
      setGlobeContextLabelVisibility(typed, globeContextLabelsVisibleForZoom(typed.getZoom()));
      setProjection(wantsGlobe ? 'globe' : 'mercator');
      globeProjection = wantsGlobe;
    };

    const stopRotation = () => {
      if (rotationFrame.current !== null) {
        window.cancelAnimationFrame(rotationFrame.current);
        rotationFrame.current = null;
      }
    };
    const scheduleRotation = (delay = 260) => {
      stopRotation();
      if (rotationResumeTimer.current !== null) window.clearTimeout(rotationResumeTimer.current);
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || cameraMode.current !== 'resting_globe' || map.getZoom() >= GLOBE_TO_MERCATOR_ZOOM) return;
      rotationResumeTimer.current = window.setTimeout(() => {
        rotationResumeTimer.current = null;
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || cameraMode.current !== 'resting_globe' || map.getZoom() >= GLOBE_TO_MERCATOR_ZOOM) return;
        setRotationState('rotating');
        let previousTime = performance.now();
        const frame = (time: number) => {
          if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !rotating.current || cameraMode.current !== 'resting_globe' || map.isMoving() || map.getZoom() >= GLOBE_TO_MERCATOR_ZOOM) {
            stopRotation();
            return;
          }
          const elapsedSeconds = Math.min(0.1, Math.max(0, time - previousTime) / 1000);
          previousTime = time;
          const [lng0, lat0] = centerOf(map);
          // A sick transform reads back NaN: jumping there every frame would perpetuate
          // the poison forever. Stop the rotation instead; user gestures resume it.
          if (!isFiniteCameraCenter([lng0, lat0])) { stopRotation(); return; }
          map.jumpTo({ center: [lng0 + (2.8 * elapsedSeconds), lat0], bearing: 0, pitch: 0 });
          rotationFrame.current = window.requestAnimationFrame(frame);
        };
        rotationFrame.current = window.requestAnimationFrame(frame);
      }, delay);
    };
    const resume = () => {
      if (cameraMode.current !== 'resting_globe') {
        rotating.current = false;
        stopRotation();
        setRotationState('paused');
        return;
      }
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        rotating.current = false;
        stopRotation();
        setRotationState('reduced');
        return;
      }
      if (map.getZoom() < GLOBE_TO_MERCATOR_ZOOM && !map.isMoving()) {
        rotating.current = true;
        setCameraModeState('resting_globe');
        setRotationState('idle');
        scheduleRotation();
      } else {
        rotating.current = false;
        stopRotation();
        setRotationState('paused');
      }
    };
    const scheduleSettledResume = () => {
      if (rotationResumeTimer.current !== null) window.clearTimeout(rotationResumeTimer.current);
      rotationResumeTimer.current = window.setTimeout(() => {
        rotationResumeTimer.current = null;
        if (map.isMoving() || map.getZoom() >= GLOBE_TO_MERCATOR_ZOOM) return;
        if (cameraMode.current === 'manual_navigation') {
          cameraMode.current = 'resting_globe';
          setCameraModeState('resting_globe');
        }
        resume();
      }, 900);
    };
    const configureStyle = () => {
      if (!map.isStyleLoaded()) return;
      initialStyleReady.current = true;
      vectorLoadedRef.current = true;
      setMapStatus('ready');
      const initialGlobe = projectionForZoom(map.getZoom()) === 'globe';
      if (!map.isMoving() && initialGlobe !== globeProjection) {
        applyProjection(initialGlobe);
      }
      applyCanopyPalette(map);
      hideIrrelevantShieldLayers(map);
      syncCameraPadding();
      addLayers(map);
      const source = map.getSource(SOURCE) as GeoJSONSource | undefined;
      source?.setData(pinFeatureCollection(facilitiesRef.current, ownedFacilityIdsRef.current));
      lastEmphasizedIdRef.current = applyPinEmphasis(map, selectedIdRef.current, lastEmphasizedIdRef.current);
      setZoom(map.getZoom());
      setBearing(map.getBearing());
      scheduleUserPosition();
      emitBounds();
    };
    let styleTimer: ReturnType<typeof setTimeout> | null = null;
    const debouncedConfigureStyle = () => {
      if (!map.isStyleLoaded()) return;
      if (styleTimer !== null) return;
      styleTimer = setTimeout(() => { styleTimer = null; configureStyle(); }, 120);
    };
    // `style.load` n'existe pas sur la surface fallback ( MapLibre-only); en fallback
    // configureStyle est no-op de toute façon ( layers vides(, donc on en a pas besoin.

    if (!isFallback) (map as Map).on('style.load', configureStyle);
    const emitBounds = () => {
      // A sick map transform (NaN matrices) makes getBounds THROW inside the moveend/dragend/
      // zoomend handlers: uncaught on every gesture, and no usable window anyway. Refuse first.
      let raw: { getWest(): number; getSouth(): number; getEast(): number; getNorth(): number };
      try {
        raw = map.getBounds();
      } catch {
        return;
      }
      const next: [number, number, number, number] = [raw.getWest(), raw.getSouth(), raw.getEast(), raw.getNorth()];
      if (!isUsableViewportBounds(next)) return;
      const key = next.map((value) => value.toFixed(4)).join(',');
      if (key === lastBoundsKey.current) return;
      lastBoundsKey.current = key;
      onBoundsChangeRef.current?.(next);
    };

    const canvasContainer = map.getCanvasContainer();
    const handleCanvasEnter = () => {
      pointerInside.current = true;
    };
    const handleCanvasLeave = () => {
      pointerInside.current = false;
      if (cameraMode.current === 'resting_globe') scheduleSettledResume();
    };
    canvasContainer.addEventListener('mouseenter', handleCanvasEnter);
    canvasContainer.addEventListener('mouseleave', handleCanvasLeave);
    const handleWindowMove = (event: Event) => {
      const pointer = event as MouseEvent;
      const bounds = canvasContainer.getBoundingClientRect();
      const eventTarget = event.target instanceof Node ? event.target : null;
      const isOnCanvas = eventTarget
        ? canvasContainer.contains(eventTarget)
        : Number.isFinite(pointer.clientX) && Number.isFinite(pointer.clientY)
          ? pointer.clientX >= bounds.left && pointer.clientX <= bounds.right && pointer.clientY >= bounds.top && pointer.clientY <= bounds.bottom
          : false;
      if (isOnCanvas) {
        if (!pointerInside.current) handleCanvasEnter();
        return;
      }
      if (pointerInside.current) handleCanvasLeave();
    };
    window.addEventListener('pointermove', handleWindowMove, true);
    window.addEventListener('mousemove', handleWindowMove, true);

    type GlobeGesture = { x: number; y: number; center: [number, number]; bearing: number; touchId?: number };
    let globeGesture: GlobeGesture | null = null;
    const beginGlobeGesture = (x: number, y: number, touchId?: number) => {
      if (projectionForZoom(map.getZoom()) !== 'globe') return false;
      const [glng, glat] = centerOf(map);
      globeGesture = { x, y, center: [glng, glat], bearing: map.getBearing(), touchId };
      map.dragPan.disable();
      pauseMotion('interaction', false);
      return true;
    };
    const updateGlobeGesture = (x: number, y: number) => {
      if (!globeGesture) return;
      const deltaX = x - globeGesture.x;
      const deltaY = y - globeGesture.y;
      const [longitude, latitude] = centerForGlobeAxisDrag({ longitude: globeGesture.center[0], latitude: globeGesture.center[1], bearing: globeGesture.bearing }, { x: deltaX, y: deltaY });
      map.jumpTo({
        center: [longitude, latitude],
        bearing: bearingForGlobeAxisDrag({ longitude: globeGesture.center[0], latitude: globeGesture.center[1], bearing: globeGesture.bearing }),
        pitch: 0,
      });
    };
    const endGlobeGesture = () => {
      if (!globeGesture) return;
      globeGesture = null;
      map.dragPan.enable();
      rotating.current = false;
      cameraMode.current = 'manual_navigation';
      setCameraModeState('manual_navigation');
      emitBounds();
      scheduleUserPosition();
    };
    const handleGlobeMouseDown = (event: MouseEvent) => {
      if (event.button !== 0 || !beginGlobeGesture(event.clientX, event.clientY)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    const handleGlobeMouseMove = (event: MouseEvent) => {
      if (!globeGesture || globeGesture.touchId !== undefined) return;
      event.preventDefault();
      event.stopPropagation();
      updateGlobeGesture(event.clientX, event.clientY);
    };
    const handleGlobeMouseUp = () => endGlobeGesture();
    const handleGlobeTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) return;
      const touch = event.touches[0];
      if (!touch || !beginGlobeGesture(touch.clientX, touch.clientY, touch.identifier)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    const handleGlobeTouchMove = (event: TouchEvent) => {
      if (!globeGesture || globeGesture.touchId === undefined) return;
      if (event.touches.length > 1) {
        endGlobeGesture();
        return;
      }
      const touch = [...event.touches].find((item) => item.identifier === globeGesture?.touchId);
      if (!touch) return;
      event.preventDefault();
      event.stopPropagation();
      updateGlobeGesture(touch.clientX, touch.clientY);
    };
    const handleGlobeTouchEnd = (event: TouchEvent) => {
      if (globeGesture?.touchId === undefined) return;
      if (![...event.touches].some((touch) => touch.identifier === globeGesture?.touchId)) endGlobeGesture();
    };
    canvasContainer.addEventListener('mousedown', handleGlobeMouseDown, true);
    canvasContainer.addEventListener('touchstart', handleGlobeTouchStart, { capture: true, passive: false });
    window.addEventListener('mousemove', handleGlobeMouseMove, true);
    window.addEventListener('mouseup', handleGlobeMouseUp, true);
    window.addEventListener('touchmove', handleGlobeTouchMove, { capture: true, passive: false });
    window.addEventListener('touchend', handleGlobeTouchEnd, true);
    window.addEventListener('touchcancel', handleGlobeTouchEnd, true);

    // Pause Omni's idle choreography, but let MapLibre keep ownership of the
    // actual local-map gesture. At globe scale the small adapter above makes
    // the primary left-drag gesture behave like a free globe manipulation.
    map.on('mousedown', () => pauseMotion('interaction', false));
    map.on('touchstart', () => pauseMotion('interaction', false));
    map.on('wheel', () => pauseMotion('interaction', false));
    map.on('dragstart', () => pauseMotion('interaction', false));
    map.on('rotatestart', () => pauseMotion('interaction', false));
    map.on('zoomstart', () => { if (programmaticMoveRef.current) return; if (cameraMode.current !== 'search_reveal' && cameraMode.current !== 'result_framing') pauseMotion('interaction', false); });
    map.on('move', () => { scheduleUserPosition(); });
    map.on('moveend', () => {
      if (healTransform()) return;
      setCenterLongitude(centerOf(map)[0]);
      setCenterLatitude(centerOf(map)[1]);
      setBearing(map.getBearing());
      if (!rotating.current) emitBounds();
      scheduleUserPosition();
      if (cameraMode.current === 'resting_globe') scheduleSettledResume();
    });
    map.on('dragend', () => {
      rotating.current = false;
      if (!programmaticMoveRef.current && cameraMode.current !== 'search_reveal' && cameraMode.current !== 'result_framing') {
        cameraMode.current = 'manual_navigation';
        setCameraModeState('manual_navigation');
      }
      if (healTransform()) return;
      emitBounds();
      scheduleUserPosition();
      if (map.getZoom() < GLOBE_TO_MERCATOR_ZOOM) scheduleSettledResume();
    });
    map.on('zoomend', () => {
      rotating.current = false;
      if (!programmaticMoveRef.current && cameraMode.current !== 'search_reveal' && cameraMode.current !== 'result_framing') {
        cameraMode.current = 'manual_navigation';
        setCameraModeState('manual_navigation');
      }
      if (healTransform()) return;
      setZoom(map.getZoom());
      emitBounds();
      scheduleUserPosition();
      if (map.getZoom() < GLOBE_TO_MERCATOR_ZOOM) scheduleSettledResume();
    });
    const syncProjection = () => {
      if (arrivalInProgressRef.current || map.isMoving()) return;
      if (!cameraIsReadable(centerOf(map), map.getZoom())) return;
      if (projectionPreferenceRef.current !== 'auto') return;
      const wantsGlobe = projectionForZoom(map.getZoom()) === 'globe';
      if (wantsGlobe !== globeProjection) {
        applyProjection(wantsGlobe);
        map.triggerRepaint();
      }
    };
    const finishArrival = () => {
      arrivalInProgressRef.current = false;
      syncProjection();
    };
    finishArrivalRef.current = finishArrival;
    map.on('moveend', syncProjection);
    if (!isFallback) map.on('styledata', debouncedConfigureStyle);
    map.on('load', () => {
      if (isFallback) return;
      setMapStatus('ready');
      configureStyle();
      try {
        (map as Map).setSky({
          'sky-color': '#ffffff',
          'horizon-color': '#f6f5f0',
          'fog-color': '#ffffff',
          'sky-horizon-blend': 0.4,
          'horizon-fog-blend': 0.5,
          'fog-ground-blend': 0.25,
          'atmosphere-blend': 0.28,
        });
      } catch { /* fallback engines or older WebGL contexts skip sky gracefully */ }
      const wantsGlobe = projectionForZoom(map.getZoom()) === 'globe';
      if (wantsGlobe !== globeProjection) applyProjection(wantsGlobe);
      resume();
    });

    if (isFallback) {
      requestAnimationFrame(() => {
        resume();
      });
    }

    let resizeFrame: number | null = null;
    const scheduleResize = () => {
      if (resizeFrame !== null) return;
      resizeFrame = window.requestAnimationFrame(() => {
        resizeFrame = null;
        if (map.isMoving()) return;
        if (!cameraIsReadable(centerOf(map), map.getZoom())) return;
        try { map.resize(); } catch { /* transform mid-rebuild */ }
        syncCameraPadding();
      });
    };
    const observer = new ResizeObserver(() => { scheduleResize(); syncCameraPadding(); });
    observer.observe(container.current);
    const stageRoot = container.current?.closest('.omni-v13-stage');
    const surfaceObserver = new MutationObserver(() => { syncCameraPadding(); scheduleUserPosition(); });
    if (stageRoot) surfaceObserver.observe(stageRoot, { childList: true }); else surfaceObserver.observe(container.current, { childList: true, subtree: false });
    const handleWindowResize = () => { scheduleResize(); syncCameraPadding(); scheduleUserPosition(); };
    window.addEventListener('resize', handleWindowResize);

    disposeEngine = () => {
      if (rotationFrame.current !== null) window.cancelAnimationFrame(rotationFrame.current);
      if (rotationResumeTimer.current !== null) window.clearTimeout(rotationResumeTimer.current);
      if (userPositionFrame.current !== null) window.cancelAnimationFrame(userPositionFrame.current);
      if (hoverCloseTimerRef.current !== null) window.clearTimeout(hoverCloseTimerRef.current);
      if (styleTimer !== null) clearTimeout(styleTimer);
      if (resizeFrame !== null) window.cancelAnimationFrame(resizeFrame);
      observer.disconnect();
      surfaceObserver.disconnect();
      window.removeEventListener('resize', handleWindowResize);
      window.removeEventListener('error', handleWindowError, true);
      canvasContainer.removeEventListener('mouseenter', handleCanvasEnter);
      canvasContainer.removeEventListener('mouseleave', handleCanvasLeave);
      window.removeEventListener('pointermove', handleWindowMove, true);
      window.removeEventListener('mousemove', handleWindowMove, true);
      canvasContainer.removeEventListener('mousedown', handleGlobeMouseDown, true);
      canvasContainer.removeEventListener('touchstart', handleGlobeTouchStart, true);
      window.removeEventListener('mousemove', handleGlobeMouseMove, true);
      window.removeEventListener('mouseup', handleGlobeMouseUp, true);
      window.removeEventListener('touchmove', handleGlobeTouchMove, true);
      window.removeEventListener('touchend', handleGlobeTouchEnd, true);
      window.removeEventListener('touchcancel', handleGlobeTouchEnd, true);
      if (globeGesture) map.dragPan.enable();
      globeGesture = null;
      if (locationRequest.current !== null) window.clearTimeout(locationRequest.current);
      locationRequest.current = null;
      try { map.remove(); } catch (e) { console.error("Error removing map:", e); }
      mapRef.current = null;
    };

    function addLayers(target: MapEngine) {
      if (target.getSource(SOURCE)) return;
      // promoteId lets feature-state target pins by facility id (rule 7
      // selected-pin emphasis) without numeric feature ids.
      target.addSource(SOURCE, { type: 'geojson', data: pinFeatureCollection(facilitiesRef.current, ownedFacilityIdsRef.current), cluster: true, clusterMaxZoom: 8, clusterRadius: 48, promoteId: 'id' });
      // Facilities and clusters are visible MapLibre features, so the basemap and public presence
      // reproject in the same render cycle during drag, rotate and zoom. The accessible HTML list
      // below is only the keyboard fallback; it is not a second visual marker renderer.
      target.addLayer({ id: 'omni-cluster-rings', type: 'circle', source: SOURCE, filter: ['has', 'point_count'], paint: { 'circle-color': '#143d30', 'circle-radius': ['step', ['get', 'point_count'], 27, 10, 35, 30, 44], 'circle-stroke-color': '#b8860b', 'circle-stroke-width': 1.2, 'circle-stroke-opacity': 0.45, 'circle-opacity': 0.14 } });
      target.addLayer({ id: 'omni-clusters', type: 'circle', source: SOURCE, filter: ['has', 'point_count'], paint: { 'circle-color': '#143d30', 'circle-radius': ['step', ['get', 'point_count'], 16, 10, 20, 30, 24], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2.2, 'circle-opacity': 0.96 } });
      target.addLayer({ id: 'omni-cluster-count', type: 'symbol', source: SOURCE, filter: ['has', 'point_count'], layout: { 'text-field': '{point_count_abbreviated}', 'text-size': 11, 'text-font': ['Noto Sans Bold'] }, paint: { 'text-color': '#ffffff', 'text-halo-color': '#143d30', 'text-halo-width': 0.6 } });
      // Rule 7 (v3 spec): pin visual hierarchy without clutter.
      // Selected scales 1.3x with soft shadow. Mobile wears amber.
      // Owned or confirmed places wear the #2e8b6f trust ring; unclaimed stay muted.
      target.addLayer({ id: 'omni-pin-shadow', type: 'circle', source: SOURCE, filter: ['!', ['has', 'point_count']], paint: { 'circle-color': PIN_SHADOW_COLOR, 'circle-radius': ['case', SELECTED_STATE, pinRadiusPx(true) + 5, pinRadiusPx(false) + 4], 'circle-blur': 0.8, 'circle-translate': [0, 2], 'circle-opacity': ['case', SELECTED_STATE, 0.24, 0.14] } });
      target.addLayer({
        id: 'omni-pin-halo',
        type: 'circle',
        source: SOURCE,
        filter: ['!', ['has', 'point_count']],
        paint: {
          'circle-color': PIN_HALO_COLOR,
          'circle-radius': [
            'case',
            SELECTED_STATE, pinRadiusPx(true) + 4.5,
            ['==', ['get', 'trust'], 'unclaimed'], pinRadiusPx(false) + 2,
            pinRadiusPx(false) + 3.2,
          ],
          'circle-stroke-color': [
            'case',
            SELECTED_STATE, '#b8860b',
            ['==', ['get', 'facilityType'], 'mobile'], PIN_RING_MOBILE_COLOR,
            ['any', ['boolean', ['get', 'owned'], false], ['==', ['get', 'trust'], 'confirmed']], 'rgba(20,61,48,0.28)',
            'rgba(17,22,20,0.22)',
          ],
          'circle-stroke-width': ['case', SELECTED_STATE, 1.8, 1],
          'circle-opacity': 0.96,
        },
      } as never);
      target.addLayer({
        id: 'omni-pins',
        type: 'circle',
        source: SOURCE,
        filter: ['!', ['has', 'point_count']],
        paint: {
          'circle-color': [
            'case',
            SELECTED_STATE, PIN_RING_SELECTED_COLOR,
            ['==', ['get', 'facilityType'], 'mobile'], PIN_MOBILE_CORE_COLOR,
            ['==', ['get', 'trust'], 'unclaimed'], '#5b615e',
            PIN_CORE_COLOR,
          ],
          'circle-radius': [
            'case',
            SELECTED_STATE, pinRadiusPx(true),
            ['==', ['get', 'trust'], 'unclaimed'], pinRadiusPx(false) - 0.5,
            pinRadiusPx(false),
          ],
          'circle-stroke-color': [
            'case',
            SELECTED_STATE, PIN_RING_OWNED_COLOR,
            ['==', ['get', 'facilityType'], 'mobile'], PIN_RING_MOBILE_COLOR,
            ['any', ['boolean', ['get', 'owned'], false], ['==', ['get', 'trust'], 'confirmed']], PIN_RING_OWNED_COLOR,
            PIN_RING_UNCLAIMED_COLOR,
          ],
          'circle-stroke-width': ['case', SELECTED_STATE, pinRingWidthPx(true), pinRingWidthPx(false)],
          'circle-opacity': ['case', ['==', ['get', 'trust'], 'unclaimed'], 0.9, 1],
        },
      } as never);
      const handleClusterClick = (event: MapLayerMouseEvent) => {
        // En fallback les couches sont vides: pas de clics synthétiques.
        if (!(target instanceof Map)) return;
        const feature = event.features?.[0] as MapGeoJSONFeature | undefined;
        const clusterId = feature?.properties?.cluster_id;
        if (!feature || clusterId === undefined) return;
        const source = target.getSource(SOURCE) as GeoJSONSource;
        source.getClusterExpansionZoom(Number(clusterId)).then((nextZoom) => {
          const coords = (feature.geometry as { type: 'Point'; coordinates: number[] }).coordinates as [number, number];
          safeEaseTo(target, { center: coords, zoom: Math.max(nextZoom, 11.5) });
        }).catch(() => undefined);
      };
      (target as Map).on('click', 'omni-clusters', handleClusterClick);
      (target as Map).on('click', 'omni-cluster-count', handleClusterClick);
      (target as Map).on('click', 'omni-pins', (event: MapLayerMouseEvent) => {
        if (!(target instanceof Map)) return;
        const id = String(event.features?.[0]?.properties?.id ?? '');
        const facility = facilitiesRef.current.find((item) => item.id === id);
        if (facility) {
          pauseMotion('interaction', false);
          onSelectRef.current(facility);
          safeEaseTo(target, { center: [facility.longitude, facility.latitude], zoom: FACILITY_FOCUS_ZOOM, duration: 700 });
        }
      });
      (target as Map).on('click', (event: MapLayerMouseEvent) => {
        // Bare-map tap: pin/cluster layer handlers own their hits (both fire), so skip
        // anything landing on our data. What remains is tile (or empty ocean): report
        // coordinates plus a best-effort POI label — the OSM reference itself comes from
        // the user-triggered reverse lookup, never from tile properties (CARTO poi has
        // no osm id, verified on a real tile).
        //
        // The WHOLE body is guarded: `queryRenderedFeatures` throws synchronously when
        // the style is still loading, and a sick transform throws inside it too. An
        // uncaught throw here becomes one console error PER TAP (the prod flood class).
        // Deliberately NO `isStyleLoaded()` pre-check: style-loaded reporting itself can
        // lag or stick false (slow sprites/glyphs), which would silently eat every tap —
        // a false negative no probe can distinguish from a dead map. The catch below is
        // sufficient: a query that cannot run is skipped, one that can, runs.
        if (!(target instanceof Map)) return;
        try {
          if (!Number.isFinite(event.lngLat.lng) || !Number.isFinite(event.lngLat.lat)) return;
          const ownHit = target.queryRenderedFeatures(event.point, { layers: ['omni-pins', 'omni-clusters', 'omni-cluster-count'] });
          if (ownHit.length > 0) return;
          let hintName: string | null = null;
          let hintClass: string | null = null;
          try {
            const named = target.queryRenderedFeatures(event.point).find((feature) => typeof feature.properties?.name === 'string' && (feature.properties.name as string).trim().length > 0);
            if (named?.properties) {
              hintName = String(named.properties.name);
              const cls = named.properties.class ?? named.properties.subclass ?? null;
              hintClass = typeof cls === 'string' ? cls : null;
            }
          } catch { /* label hint is best-effort; coordinates always work */ }
          onTileTapRef.current?.({ longitude: event.lngLat.lng, latitude: event.lngLat.lat, hintName, hintClass });
        } catch { /* a tap must never throw uncaught, loaded style or not */ }
      });
      (target as Map).on('mouseenter', 'omni-pins', (event: MapLayerMouseEvent) => {
        target.getCanvas().style.cursor = 'pointer';
        if (hoverCloseTimerRef.current !== null) {
          window.clearTimeout(hoverCloseTimerRef.current);
          hoverCloseTimerRef.current = null;
        }
        const id = String(event.features?.[0]?.properties?.id ?? '');
        const facility = facilitiesRef.current.find((item) => item.id === id);
        if (!facility) return;
        hoveredPinIdRef.current = facility.id;
        const pt = target.project([facility.longitude, facility.latitude]);
        setHoveredPin({ facility, left: pt.x, top: pt.y });
      });
      (target as Map).on('mouseleave', 'omni-pins', () => {
        target.getCanvas().style.cursor = '';
        if (hoverCloseTimerRef.current !== null) window.clearTimeout(hoverCloseTimerRef.current);
        hoverCloseTimerRef.current = window.setTimeout(() => {
          hoverCloseTimerRef.current = null;
          hoveredPinIdRef.current = null;
          setHoveredPin(null);
        }, 160);
      });
      (target as Map).on('mouseenter', 'omni-clusters', () => { target.getCanvas().style.cursor = 'pointer'; });
      (target as Map).on('mouseleave', 'omni-clusters', () => { target.getCanvas().style.cursor = ''; });
      // Evergreen route trace source + dashed line layers (itinéraire in-app).
      // Added through the same guarded pattern as the facility source: once per
      // style load, before the pin layers, never a remount.
      if (!target.getSource(ROUTE_SOURCE)) {
        const currentRoute = routeTargetRef.current;
        const currentOrigin = userPositionRef.current;
        target.addSource(ROUTE_SOURCE, {
          type: 'geojson',
          data: currentRoute && currentOrigin ? routeFeatureCollection(currentRoute, currentOrigin) : EMPTY_ROUTE,
        });
        target.addLayer({ id: 'omni-route-casing', type: 'line', source: ROUTE_SOURCE, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ROUTE_COLOR, 'line-width': 6, 'line-opacity': 0.16 } }, 'omni-cluster-rings');
        target.addLayer({ id: 'omni-route-line', type: 'line', source: ROUTE_SOURCE, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ROUTE_COLOR, 'line-width': 3.5, 'line-dasharray': [1.4, 1], 'line-opacity': 0.92 } }, 'omni-cluster-rings');
      }
    }
    })();

    return () => {
      unmounted = true;
      disposeEngine?.();
    };
    // Recreate ONLY on the explicit retry signal. Parent re-renders (bounds updates,
    // facility load, etc.) must never tear the map down — callbacks are read from refs.
  }, [mapRetryKey]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !revealKey || revealKey === lastRevealKey.current) return;
    // La carte MapLibre peut ne pas encore avoir fini de charger (mapStatus !== 'ready')
    // alors que les facilities sont déjà là. Dans ce cas on ne marque PAS le reveal
    // comme vu : quand mapStatus passe à 'ready', l'effet se rejoue et démarre enfin.
    if (mapStatus !== 'ready') return;
    lastRevealKey.current = revealKey;
    const token = revealToken.current + 1;
    revealToken.current = token;
    revealRunningRef.current = true;
    arrivalInProgressRef.current = true;
    onRevealStateChange?.(true);
    setRevealRunning(true);
    rotating.current = false;
    if (rotationFrame.current !== null) window.cancelAnimationFrame(rotationFrame.current);
    if (rotationResumeTimer.current !== null) window.clearTimeout(rotationResumeTimer.current);
    clearHighlight(map);
    // Le vol de révélation DOIT s'annoncer sous `search_reveal` : sinon ses propres
    // `zoomstart`/`dragstart` (déclenchés par la caméra du vol lui-même) passent le
    // garde `cameraMode.current !== 'search_reveal'`, appellent `pauseMotion` →
    // `cancelActiveReveal`, et le vol meurt au globe — les pins ne s'affichent jamais.
    // Le mode est l'identité de l'animation, pas un ornement : il est posé ici, au
    // seul endroit qui démarre un vol, et rendu par `finish`/`cancelActiveReveal`.
    cameraMode.current = 'search_reveal';
    setCameraModeState('search_reveal');

    const isStale = () => token !== revealToken.current;

    // Cinematic reveal: world → continent → country → region → city → results framing.
    // Mirrors the accepted maquette search experience (globe zooms in progressively).
    const flight = computeSearchFlight(facilities, userPositionRef.current);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const setLabel = (label: string | null) => setRevealLabel(label);

    const finish = () => {
      if (isStale()) return;
      const finalPoints = pointsForResultFraming(facilities, userPositionRef.current);
      const finalBounds = boundsOfPoints(finalPoints);
      cameraMode.current = 'result_framing';
      setCameraModeState('result_framing');

      if (finalBounds) {
        const west = finalBounds[0][0];
        const south = finalBounds[0][1];
        const east = finalBounds[1][0];
        const north = finalBounds[1][1];
        if (Math.abs(east - west) < 0.0001 && Math.abs(north - south) < 0.0001) {
          safeEaseTo(map, { center: [west, south], zoom: RESULT_LOCAL_ZOOM, duration: 600, essential: true });
        } else {
          const isDesktop = window.innerWidth >= 1040;
          const pad = map.getPadding() ?? { top: 0, right:  0, bottom:  0, left:  0 };
          // Le padding dynamique syncCameraPadding(vient de protéger les pins de la
          // sheet active (mobile: hauteur sheet réelle( — le cadrage final doit l'utiliser
          // exactement,pour que les pins restent visibles au-dessus de la grille/sheet.
          const finalBottom = isDesktop ? 90 : Math.max(0,(pad.bottom ?? 180));
          map.fitBounds(finalBounds, { padding: { top: isDesktop ? 20 : (pad.top ?? 20), right: 60, bottom: finalBottom, left: isDesktop ? 420 : 60 }, maxZoom: RESULT_MAX_ZOOM, duration: 700, essential: true });
        }
      }

      revealRunningRef.current = false;
      onRevealStateChange?.(false);
      setRevealRunning(false);
      setRevealLabel(null);
      cameraMode.current = 'manual_navigation';
      setCameraModeState('manual_navigation');
      finishArrivalRef.current();
    };

    const revealPinsStaggered = () => {
      const pins = map.getLayer('omni-pins');
      const halo = map.getLayer('omni-pin-halo');
      const rings = map.getLayer('omni-cluster-rings');
      const clusters = map.getLayer('omni-clusters');
      if (reduced) {
        restorePinOpacity(map);
        finish();
        return;
      }
      // V1.3 pave C — montée échelonnée (stagger-like canvas approximation) : 3 vagues
      // de 60ms, puis cadrage final. (Spec: stagger 50ms pop-in.)
      let wave = 0;
      const tick = () => {
        wave += 1;
        if (pins) map.setPaintProperty('omni-pins', 'circle-opacity', Math.min(wave / 3, 1));
        if (halo) map.setPaintProperty('omni-pin-halo', 'circle-opacity', Math.min(wave / 3, 0.96));
        if (rings) map.setPaintProperty('omni-cluster-rings', 'circle-opacity', Math.min(wave / 3, 0.2));
        if (clusters) map.setPaintProperty('omni-clusters', 'circle-opacity', Math.min(wave / 3, 0.96));
        if (wave < 3) window.setTimeout(tick, 60); else { restorePinOpacity(map); finish(); }
      };
      tick();
    };

    const beginFlight = () => {
      // R-03c (founder 2026-09-10): the search reveal now mirrors the arrival
      // flight step-for-step: same zooms (3/6/9/12/final), same durations(co,
      // same boundary+highlight work, and the per-palier zoom labels - with ONE
      // extra opening step: from whatever state the map is in, first fly back
      // out to the globe,then run the same palier chain as arrival,but aimed at
      // the search context (flight.targetCenter) and labeled via labelForZoom.
      // Reduced-motion keeps a single direct flyTo (accessibility).

      const isReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const PAUSE_DURATION = isReduced ? 150 : 350;
      const FLIGHT_DURATION =isReduced ? 280 : 520;
      const FIRST_FLIGHT_DURATION =isReduced ? 200 : 300;

      const waitFrames = (n =   2): Promise<void> => new Promise((resolve) => {
        let remaining = n;
        const tick = () => { if (--remaining <= 0) { resolve(); return; } requestAnimationFrame(tick); };
        requestAnimationFrame(tick);
      });
      const waitSettle = (mapInstance: any, timeout = 2600): Promise<void> =>
        new Promise((resolve) => {
          let settled = false;
          const done = () => { if (settled) return; settled = true; window.clearTimeout(timeoutId); void waitFrames(2).then(resolve); };
          const timeoutId = window.setTimeout(done, timeout);
          mapInstance.once('moveend', done);
        });
      const waitFor = (ms: number): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, ms));
      const toGlobe = async (): Promise<void> => {
        if (isStale()) return;
        const [clng, clat] = centerOf(map);
        safeFlyTo(map, { center: [clng, clat], zoom:  1.8, bearing:  0, pitch:  0, curve:  1.1, duration: FLIGHT_DURATION, essential: true });
        await waitSettle(map, FLIGHT_DURATION +  400);
      };
      type SearchStop = { center: [number, number]; zoom: number; pause: number; flightDuration?: number };
      const runPalier = async (index: number, stops: SearchStop[], target: { lat: number; lng: number }): Promise<void> => {
        if (isStale()) return;
        const step = stops[index];
        if (!step) return;
        setLabel(labelForZoom(step.zoom) ?? labelForZoom(2));
        const dur = step.flightDuration ?? FLIGHT_DURATION;
        safeFlyTo(map, { center: step.center, zoom: step.zoom, duration: dur, speed:  0.7, curve:  1.1, essential: true });
        await waitSettle(map, dur +  400);
        if (isStale()) return;
        await loadBoundariesForZoom(map, step.zoom);
        await waitFrames(2);
        if (isStale()) return;
        highlightBoundaryAtTarget(map, step.zoom, target);
        if (step.pause) await waitFor(step.pause);
        if (isStale()) return;
        if (index === stops.length -  1) { setLabel(null); revealPinsStaggered(); return; }
        await runPalier(index +  1, stops, target);
      };
      const stops: SearchStop[] = [
        { center: flight.targetCenter, zoom:  3, pause: PAUSE_DURATION, flightDuration: FIRST_FLIGHT_DURATION },
        { center: flight.targetCenter, zoom:  6, pause: PAUSE_DURATION },
        { center: flight.targetCenter, zoom:  9, pause: PAUSE_DURATION },
        { center: flight.targetCenter, zoom:  12, pause: PAUSE_DURATION },
        { center: flight.targetCenter, zoom: flight.targetZoom, pause:  0 },
      ];
      if (isReduced) {
        setLabel(labelForZoom(2));
        safeFlyTo(map, { center: flight.targetCenter, zoom: flight.targetZoom, bearing:  0, pitch:  0, curve:  1.25, duration:  620, essential: true });
        map.once('moveend', () => { if (!isStale()) revealPinsStaggered(); });
        return;
      }
      void (async () => {
        await toGlobe();
        if (isStale()) return;
        const landing = { lat: flight.targetCenter[1], lng: flight.targetCenter[0] };
        await runPalier(0, stops, landing);
      })();
    };

    // Masque les pins pendant le vol — l'éveil arrive à la toute fin. (Spec 1.2:C.)
    if (!reduced) {
      if (map.getLayer('omni-pins')) map.setPaintProperty('omni-pins', 'circle-opacity', 0);
      if (map.getLayer('omni-pin-halo')) map.setPaintProperty('omni-pin-halo', 'circle-opacity', 0);
      if (map.getLayer('omni-cluster-rings')) map.setPaintProperty('omni-cluster-rings', 'circle-opacity', 0);
      if (map.getLayer('omni-clusters')) map.setPaintProperty('omni-clusters', 'circle-opacity', 0);
    }
    beginFlight();
  }, [facilities, mapStatus, onRevealStateChange, revealKey]);

  useEffect(() => {
    const source = mapRef.current?.getSource(SOURCE) as GeoJSONSource | undefined;
    if (!source) return;
    // Skip setData only when the full pin signature is unchanged.
    const key = pinFeatureSignature(facilities, ownedFacilityIds);
    if (key === facilitiesKeyRef.current) return;
    facilitiesKeyRef.current = key;
    source.setData(pinFeatureCollection(facilities, ownedFacilityIds));
    scheduleUserPosition();
  }, [facilities, ownedFacilityIds, scheduleUserPosition]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    // Rule 7: mirror the selection into feature-state for the scale/shadow
    // emphasis (and clear the previous pin). Re-runs on data changes too,
    // because a GeoJSON setData can drop per-feature state.
    lastEmphasizedIdRef.current = applyPinEmphasis(map, selectedId, lastEmphasizedIdRef.current);
    if (!selectedId) return;
    const selected = facilities.find((facility) => facility.id === selectedId);
    if (!selected) return;
    cameraMode.current = 'selected_facility';
    setCameraModeState('selected_facility');
    const apply = () => {
      // R-03a: the selected pin must land in the band ABOVE the sheet. MapLibre centers
      // the camera on the PADDED viewport (`centerPoint.y = (height - bottom)/2`), so we
      // set the bottom padding from the sheet's measured height, then center on the pin —
      // no fragile pixel offset. (`measureSheetBottomPadding` reads the DOM; see its note
      // on why the padding sync can't be trusted at recenter time.)
      const bottom = measureSheetBottomPadding(container.current?.closest('.omni-v13-stage'));
      setPadBottom(bottom);
      lastPaddingRef.current = bottom;
      try { map.setPadding({ top: 0, right: 0, bottom, left: 0 }); } catch { /* transform not ready */ }
      programmaticMoveRef.current = true;
      const clearProgrammatic = () => { programmaticMoveRef.current = false; };
      map.once('moveend', clearProgrammatic);
      window.setTimeout(clearProgrammatic, 900);
      safeEaseTo(map, { center: [selected.longitude, selected.latitude], zoom: FACILITY_FOCUS_ZOOM, duration: 650, essential: true });
    };
    if (map.isMoving()) {
      // A camera flight is in progress (e.g. the search reveal). Re-issue the framing
      // once it settles so the selected pin is never left hidden behind the sheet.
      const once = () => { map.off('moveend', once); apply(); };
      map.on('moveend', once);
      return () => { try { map.off('moveend', once); } catch { /* map torn down */ } };
    }
    apply();
  }, [facilities, selectedId]);

  // R-03 map-contextual focus (admin review selection, audit hop-to-object):
  // pan/zoom onto coordinates supplied by a contextual surface. Keyed on the
  // focus key so identical coordinates can be re-requested for a new object.
  const lastFocusKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusTarget) return;
    if (lastFocusKeyRef.current === focusTarget.key) return;
    lastFocusKeyRef.current = focusTarget.key;
    rotating.current = false;
    cameraMode.current = 'selected_facility';
    setCameraModeState('selected_facility');
    safeEaseTo(map, { center: [focusTarget.longitude, focusTarget.latitude], zoom: Math.max(map.getZoom(), 14), duration: 900, essential: true });
  }, [focusTarget]);

  // Défilement contextuel bidirectionnel (v1.3 §4.4: le scroll de la grille
  // résultats cadré légèrement le marker correspondant — jamais pendant un vol de
  // révélation (qui pilote lui-même la caméra)et jamais à font fixe du cas du focus.

  const lastFollowKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !followTarget) return;
    if (lastFollowKeyRef.current === followTarget.key) return;
    lastFollowKeyRef.current = followTarget.key;


    if (revealRunningRef.current || cameraMode.current === 'search_reveal') return;
    rotating.current = false;
    // Grid-scroll follow: keep the followed pin in the band above the sheet. Re-measure the
    // sheet here too — the padding sync may not have run since the results sheet appeared.
    const stage = container.current?.closest('.omni-v13-stage');
    const bottom = measureSheetBottomPadding(stage);
    const right = measureDesktopRightPadding(stage);
    setPadBottom(bottom);
    try { map.setPadding({ top: 0, right, bottom, left: 0 }); } catch { /* transform not ready */ }
    const followZoom = Math.max(map.getZoom(), 11.5);
    safeEaseTo(map, { center: [followTarget.longitude, followTarget.latitude], zoom: followZoom, duration: 500, essential: true });
  }, [followTarget]);

  // Real road geometry from the server proxy. Independent of the trace effect
  // below so a slow or unavailable provider never blocks the honest fallback.
  useEffect(() => {
    if (!routeTarget) {
      setRoadRoute(null);
      setRoadRouteReason(null);
      return;
    }
    const origin = userPositionRef.current;
    if (!origin || !Number.isFinite(origin.latitude) || !Number.isFinite(origin.longitude)) return;
    let cancelled = false;
    void (async () => {
      const result = await getRoadRoute({ from: origin, to: routeTarget, token: authToken });
      if (cancelled) return;
      const data = result.ok ? result.data : undefined;
      if (data?.available) {
        setRoadRoute(data);
        setRoadRouteReason(null);
        return;
      }
      setRoadRoute(null);
      // A refusal arrives as `error.code` (HTTP 4xx/5xx), a product decision as
      // `data.reason` (HTTP 200, available:false). Passing only the latter threw
      // away the reason on every refusal, so the buyer saw "itinéraire routier
      // indisponible" when the truth was "sign in".
      setRoadRouteReason(
        result.ok
          ? routeReasonLabel(data?.reason, data?.message)
          : routeReasonLabel(result.error?.code, result.error?.message),
      );
    })();
    return () => { cancelled = true; };
  }, [routeTarget, userPosition, authToken]);

  // Evergreen route trace (écran 10): update the GeoJSON source data when the
  // route target or the user position changes; clear it when closed. Camera
  // framing happens once per drawn route, never on unrelated re-renders.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const source = map.getSource(ROUTE_SOURCE) as GeoJSONSource | undefined;
    if (!source) return;
    if (!routeTarget) {
      source.setData(EMPTY_ROUTE);
      routeOriginRequestKey.current = null;
      lastRouteDrawKey.current = null;
      setRouteStatus(null);
      return;
    }
    const origin = userPositionRef.current;
    if (origin && Number.isFinite(origin.latitude) && Number.isFinite(origin.longitude)) {
      const roadKey = roadRoute ? `road:${roadRoute.distanceMeters.toFixed(2)}` : `direct:${roadRouteReason ?? ''}`;
      const drawKey = `${origin.latitude.toFixed(5)},${origin.longitude.toFixed(5)}>${routeTarget.latitude.toFixed(5)},${routeTarget.longitude.toFixed(5)}|${roadKey}`;
      if (lastRouteDrawKey.current !== drawKey) {
        lastRouteDrawKey.current = drawKey;
        if (roadRoute) {
          source.setData({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'LineString', coordinates: roadRoute.coordinates }, properties: { name: routeTarget.name } }] });
          setRouteStatus(`Itinéraire vers ${routeTarget.name} · ${roadRoute.distanceLabel} · ${roadRoute.durationLabel}`);
        } else {
          source.setData(routeFeatureCollection(routeTarget, origin));
          setRouteStatus(`Itinéraire vers ${routeTarget.name} · ${routeDistanceLabel(origin, routeTarget)} (tracé direct · ${roadRouteReason ?? 'itinéraire routier indisponible'})`);
        }
        pauseMotion('interaction', false);
        const isDesktop = window.innerWidth >= 1040;
        const points = roadRoute ? roadRoute.coordinates : [[origin.longitude, origin.latitude], [routeTarget.longitude, routeTarget.latitude]];
        const lngs = points.map((point) => point[0]);
        const lats = points.map((point) => point[1]);
        map.fitBounds(
          [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]],
          { padding: { top: 96, right: 76, bottom: 220, left: isDesktop ? 430 : 76 }, maxZoom: 14, duration: 900, essential: true },
        );
      }
      return;
    }
    // No live position yet: ask once for this route target, then report it
    // gracefully instead of leaving the trace silently empty.
    const requestKey = `${routeTarget.latitude.toFixed(5)},${routeTarget.longitude.toFixed(5)}`;
    if (routeOriginRequestKey.current !== requestKey) {
      routeOriginRequestKey.current = requestKey;
      requestLocation(false);
    }
    setRouteStatus(
      locationState === 'denied' || locationState === 'timeout' || locationState === 'unavailable' || locationState === 'cancelled'
        ? 'Position indisponible. Activez la localisation puis relancez « Voir l’itinéraire ».'
        : 'Recherche de votre position pour tracer l’itinéraire…',
    );
  }, [routeTarget, userPosition, locationState, roadRoute, roadRouteReason]);

  // Voice stops when the itinerary closes or the component unmounts: never speak
  // over a route the user already dismissed.
  useEffect(() => {
    if (!routeTarget && voiceSpeaking) {
      stopRouteVoice(typeof window !== 'undefined' ? window.speechSynthesis ?? null : null);
      setVoiceSpeaking(false);
    }
  }, [routeTarget, voiceSpeaking]);
  useEffect(() => () => {
    stopRouteVoice(typeof window !== 'undefined' ? window.speechSynthesis ?? null : null);
  }, []);

  const toggleRouteVoice = useCallback(() => {
    const synth = typeof window !== 'undefined' ? window.speechSynthesis ?? null : null;
    if (voiceSpeaking) {
      stopRouteVoice(synth);
      setVoiceSpeaking(false);
      return;
    }
    if (!roadRoute || roadRoute.steps.length === 0 || !routeTarget) return;
    const voices = synth ? synth.getVoices() : [];
    const capability = voiceCapability(synth, voices);
    if (capability === 'unsupported') {
      setVoiceNote('Guidage vocal non supporté sur cet appareil. Itinéraire consultable ci-dessus.');
      return;
    }
    const voice = pickFrenchVoice(voices);
    setVoiceNote(voice ? null : 'Voix française indisponible. Lecture standard.');
    const summary = `Itinéraire vers ${routeTarget.name} : ${roadRoute.distanceLabel}, ${roadRoute.durationLabel}.`;
    const handle = speakRoute(synth, {
      summary,
      steps: roadRoute.steps.map((step) => step.instruction),
      voice,
      onEnd: () => setVoiceSpeaking(false),
    });
    setVoiceSpeaking(handle !== null);
    if (!handle) setVoiceNote('Lecture impossible pour le moment.');
  }, [voiceSpeaking, roadRoute, routeTarget]);

  const handleFocusA11yFacility = useCallback((facility: PublicFacility) => {
    const map = mapRef.current;
    if (!map) return;
    pauseMotion('interaction', false);
    onSelectRef.current(facility);
    safeEaseTo(map, { center: [facility.longitude, facility.latitude], zoom: FACILITY_FOCUS_ZOOM, duration: 650, essential: true });
  }, []);

  const prefersReducedMotion = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const locationCopy = locationState === 'requesting'
    ? { title: 'Localisation en cours…', detail: 'La carte reste sur votre vue pendant la demande.' }
    : locationState === 'exact'
      ? { title: 'Position détectée', detail: 'Votre repère est visible; utilisez le contrôle pour recentrer.' }
      : locationState === 'approximate'
        ? { title: 'Position détectée', detail: 'Votre repère approximatif reste distinct sans déplacer la carte.' }
        : locationState === 'denied'
          ? { title: 'Localisation désactivée', detail: 'Autorisez-la dans votre navigateur ou continuez à explorer.' }
          : locationState === 'timeout'
            ? { title: 'Localisation trop lente', detail: 'La carte publique reste disponible pendant la nouvelle tentative.' }
            : locationState === 'cancelled'
              ? { title: 'Localisation annulée', detail: 'Vous pouvez continuer à explorer la carte publique.' }
              : { title: 'Localisation indisponible', detail: 'Vous pouvez continuer à explorer la carte publique.' };

      return (
    <div className="map-stage omni-stage-viewport" data-motion={prefersReducedMotion ? 'reduced' : 'full'} data-map-status={mapStatus} data-basemap="local" data-projection={projection} data-camera-mode={cameraModeState} data-reveal-stage={revealLabel ?? 'idle'} data-zoom-enabled="true" data-zoom={zoom.toFixed(2)} data-bearing={bearing.toFixed(2)} data-center-lng={centerLongitude.toFixed(4)} data-center-lat={centerLatitude.toFixed(4)} data-pad-bottom={String(padBottom)} data-rotation={rotationState} data-location={locationState} data-user-position={userPosition ? 'visible' : 'hidden'} data-route={routeTarget ? 'active' : 'idle'} data-rotation-owner="map-only">
      <div ref={container} className="map-canvas" aria-label="Carte de découverte Omni" />
      {mapStatus === 'ready' && screenUserPosition && <div className="user-position-overlay" style={{ left: screenUserPosition.left, top: screenUserPosition.top }} role="img" aria-label={locationState === 'approximate' ? 'Votre zone approximative sur la carte' : 'Votre position sur la carte'}><span className="user-position-marker omni-user-marker-ring" /></div>}
      {mapStatus === 'ready' && hoveredPin && (
        <button
          type="button"
          className="omni-pin-preview"
          style={{ left: hoveredPin.left, top: hoveredPin.top }}
          onMouseEnter={() => {
            if (hoverCloseTimerRef.current !== null) {
              window.clearTimeout(hoverCloseTimerRef.current);
              hoverCloseTimerRef.current = null;
            }
          }}
          onMouseLeave={() => {
            hoveredPinIdRef.current = null;
            setHoveredPin(null);
          }}
          onClick={() => handleFocusA11yFacility(hoveredPin.facility)}
        >
          <span className="omni-pin-preview-meta">
            <span className={`omni-pin-dot${hoveredPin.facility.trust === 'confirmed' ? ' ok' : hoveredPin.facility.facilityType === 'mobile' ? ' mobile' : ''}`} />
            <span>
              {hoveredPin.facility.facilityType === 'mobile'
                ? 'Ambulant'
                : hoveredPin.facility.entityKind === 'individu'
                  ? 'Particulier'
                  : hoveredPin.facility.trust === 'confirmed'
                    ? 'Vérifié'
                    : 'Non revendiqué'}
            </span>
          </span>
          <strong>{hoveredPin.facility.name}</strong>
          <span className="omni-pin-preview-sub">
            {hoveredPin.facility.productCount} offre{hoveredPin.facility.productCount > 1 ? 's' : ''} · {hoveredPin.facility.availabilityState === 'en_stock' ? 'Confirmé maintenant' : hoveredPin.facility.trust === 'confirmed' ? 'Entité vérifiée' : 'À confirmer'}
          </span>
          <span className="omni-pin-preview-cta">Ouvrir <ArrowRight size={11} /></span>
        </button>
      )}
      {revealRunning && revealLabel && <div className="map-reveal-status" role="status" aria-live="polite"><span className="sr-only">{revealLabel}</span><div className="omni-progress-track" aria-hidden="true"><span /></div></div>}
      {routeTarget && <div className="route-status-chip" role="status" aria-live="polite" data-state={routeStatus?.startsWith('Position indisponible') || routeStatus?.includes('tracé direct') ? 'unavailable' : 'active'}><span>{routeStatus ?? `Itinéraire vers ${routeTarget.name}`}</span>{roadRoute && roadRoute.steps.length > 0 && <button type="button" onClick={toggleRouteVoice} aria-label={voiceSpeaking ? 'Arrêter la lecture' : 'Écouter l’itinéraire'} title={voiceSpeaking ? 'Arrêter la lecture' : 'Écouter l’itinéraire'}>{voiceSpeaking ? <Square size={14} /> : <Volume2 size={14} />}</button>}<button type="button" onClick={() => onRouteClose?.()} aria-label="Fermer l’itinéraire"><X size={14} /></button></div>}
      {voiceNote && routeTarget && <div className="map-legend" role="status"><span>{voiceNote}</span></div>}
      <PinA11yList facilities={facilities} onFocusFacility={handleFocusA11yFacility} />
      <div className="map-texture" aria-hidden="true" />
      <div className="map-attribution">© OpenStreetMap contributors</div>
      <div className="map-status" aria-live="polite">{mapStatus === 'loading' ? 'Chargement de la carte' : mapStatus === 'error' ? 'Carte indisponible' : 'Carte active'}</div>
      {mapStatus === 'error' && <div className="map-provider-error" role="alert"><span>La carte vectorielle est temporairement indisponible.</span><button type="button" onClick={() => { setMapStatus('loading'); setMapRetryKey((key) => key + 1); }}>Réessayer</button></div>}
      {locationState !== 'idle' && <div className="location-status-sr" role="status" aria-live="polite">{locationCopy.title}. {locationCopy.detail}</div>}
      <div className="map-controls" aria-label="Contrôles de carte">
        <button className="map-proj-toggle" type="button" aria-label={projection === 'globe' ? 'Basculer en carte plate 2D' : 'Basculer en globe 3D'} title={projection === 'globe' ? 'Carte 2D' : 'Globe 3D'} onClick={toggleProjection}>
          {projection === 'globe' ? <MapIcon size={15} /> : <Globe2 size={15} />}
        </button>
        <button className="map-reset-control" type="button" aria-label="Recentrer sur la ville" title="Recentrer" onClick={resetMapView}><RotateCcw size={15} /></button>
        <button className="zoom-out-control" type="button" aria-label="Zoom arrière" onClick={zoomOut}><Minus size={16} /></button>
        <button className="zoom-in-control" type="button" aria-label="Zoom avant" onClick={zoomIn}><Plus size={17} /></button>
        <button className="location-control" type="button" aria-label="Utiliser ma localisation" onClick={() => requestLocation()}><Crosshair size={16} /></button>
      </div>
    </div>
  );
}
