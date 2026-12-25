import { useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import type { FeatureCollection, Point } from 'geojson';
import 'maplibre-gl/dist/maplibre-gl.css';
import { LocateFixed, Minus, Plus, Globe, Map as MapIcon } from 'lucide-react';
import type { PublicFacility } from '../trunk/types';
import type { FestiveLevel } from './types';

interface Props {
  facilities: PublicFacility[];
  selectedId: string | null;
  festiveLevel: FestiveLevel;
  onSelectFacility: (facility: PublicFacility) => void;
  onBoundsChange?: (bounds: [number, number, number, number]) => void;
}

const LOME_CENTER: [number, number] = [1.2255, 6.1375];

function toGeoJson(facilities: PublicFacility[]): FeatureCollection<Point> {
  return {
    type: 'FeatureCollection',
    features: facilities
      .filter((f) => Number.isFinite(f.latitude) && Number.isFinite(f.longitude))
      .map((f) => ({
        type: 'Feature' as const,
        id: f.id,
        geometry: {
          type: 'Point' as const,
          coordinates: [f.longitude, f.latitude],
        },
        properties: {
          id: f.id,
          name: f.name,
          category: f.category,
          trust: f.trust,
          sponsored: f.sponsored ? 1 : 0,
          availabilityState: f.availabilityState ?? 'unknown',
          productCount: f.productCount ?? 0,
        },
      })),
  };
}

export function OmniMap2027({ facilities, selectedId, festiveLevel, onSelectFacility, onBoundsChange }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [mapFailed, setMapFailed] = useState(false);
  const [projection, setProjection] = useState<'mercator' | 'globe'>('mercator');

  const facilitiesRef = useRef(facilities);
  facilitiesRef.current = facilities;
  const onSelectRef = useRef(onSelectFacility);
  onSelectRef.current = onSelectFacility;
  const onBoundsRef = useRef(onBoundsChange);
  onBoundsRef.current = onBoundsChange;

  const geojson = useMemo(() => toGeoJson(facilities), [facilities]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    // Ensure MapLibre worker URL points to bundled local worker
    try {
      (maplibregl as unknown as { setWorkerUrl?: (url: string) => void }).setWorkerUrl?.('/maplibre-gl-worker.js');
    } catch {
      // safe ignore
    }

    let map: maplibregl.Map | null = null;
    try {
      map = new maplibregl.Map({
        container: el,
        style: '/omni-local-style.json',
        center: LOME_CENTER,
        zoom: 11.4,
        minZoom: 1.5,
        maxZoom: 18,
        attributionControl: false,
      });
    } catch {
      setMapFailed(true);
      return;
    }

    mapRef.current = map;

    const addClusterLayers = (m: maplibregl.Map) => {
      if (m.getSource('omni-places')) return;

      m.addSource('omni-places', {
        type: 'geojson',
        data: toGeoJson(facilitiesRef.current),
        cluster: true,
        clusterMaxZoom: 13,
        clusterRadius: 52,
      });

      // Cluster circles — optimized for 16 000+ pins on mobile GPU
      m.addLayer({
        id: 'omni-clusters',
        type: 'circle',
        source: 'omni-places',
        filter: ['has', 'point_count'],
        paint: {
          'circle-color': [
            'step',
            ['get', 'point_count'],
            '#143d30',
            25,
            '#0b0e0d',
            200,
            festiveLevel === 'off' ? '#0b0e0d' : '#b91c1c',
          ],
          'circle-radius': ['step', ['get', 'point_count'], 18, 25, 24, 200, 30],
          'circle-stroke-width': 2.5,
          'circle-stroke-color': '#ffffff',
        },
      });

      m.addLayer({
        id: 'omni-cluster-count',
        type: 'symbol',
        source: 'omni-places',
        filter: ['has', 'point_count'],
        layout: {
          'text-field': ['get', 'point_count_abbreviated'],
          'text-size': 12,
          'text-font': ['Open Sans Bold', 'Arial Unicode MS Bold'],
        },
        paint: {
          'text-color': '#ffffff',
        },
      });

      // Individual pins (unclustered)
      m.addLayer({
        id: 'omni-pins-halo',
        type: 'circle',
        source: 'omni-places',
        filter: ['!', ['has', 'point_count']],
        paint: {
          'circle-radius': 11,
          'circle-color': '#ffffff',
          'circle-opacity': 0.94,
          'circle-stroke-width': 1.5,
          'circle-stroke-color': '#0b0e0d',
          'circle-stroke-opacity': 0.16,
        },
      });

      m.addLayer({
        id: 'omni-pins',
        type: 'circle',
        source: 'omni-places',
        filter: ['!', ['has', 'point_count']],
        paint: {
          'circle-radius': 7,
          'circle-color': [
            'match',
            ['get', 'availabilityState'],
            'en_stock',
            '#143d30',
            'verifie',
            '#143d30',
            'a_valider',
            '#b8860b',
            ['match', ['get', 'trust'], 'confirmed', '#0b0e0d', '#707880'],
          ],
          'circle-stroke-width': 2,
          'circle-stroke-color': '#ffffff',
        },
      });

      // Selected pin ring
      m.addLayer({
        id: 'omni-pin-selected',
        type: 'circle',
        source: 'omni-places',
        filter: ['==', ['get', 'id'], ''],
        paint: {
          'circle-radius': 14,
          'circle-color': 'transparent',
          'circle-stroke-width': 3,
          'circle-stroke-color': '#b91c1c',
        },
      });

      m.on('click', 'omni-clusters', async (e: maplibregl.MapLayerMouseEvent) => {
        const feature = m.queryRenderedFeatures(e.point, { layers: ['omni-clusters'] })[0];
        if (!feature) return;
        const clusterId = feature.properties?.cluster_id;
        const source = m.getSource('omni-places') as maplibregl.GeoJSONSource | undefined;
        if (!source || clusterId === undefined) return;
        try {
          const zoom = await source.getClusterExpansionZoom(clusterId);
          const coords = (feature.geometry as Point).coordinates as [number, number];
          m.easeTo({ center: coords, zoom, duration: 420 });
        } catch {
          // ignore expansion error
        }
      });

      m.on('click', 'omni-pins', (e: maplibregl.MapLayerMouseEvent) => {
        const feature = e.features?.[0];
        const id = feature?.properties?.id;
        const match = facilitiesRef.current.find((f) => f.id === id);
        if (match) onSelectRef.current(match);
      });

      m.on('mouseenter', 'omni-clusters', () => {
        m.getCanvas().style.cursor = 'pointer';
      });
      m.on('mouseleave', 'omni-clusters', () => {
        m.getCanvas().style.cursor = '';
      });
      m.on('mouseenter', 'omni-pins', () => {
        m.getCanvas().style.cursor = 'pointer';
      });
      m.on('mouseleave', 'omni-pins', () => {
        m.getCanvas().style.cursor = '';
      });
    };

    map.on('load', () => {
      try {
        map?.setProjection({ type: 'mercator' });
      } catch {
        // ignore if unsupported
      }
      if (map) addClusterLayers(map);
      setMapReady(true);
    });

    map.on('error', () => {
      if (!mapRef.current?.isStyleLoaded()) {
        setMapFailed(true);
      }
    });

    let debounceTimer: number | null = null;
    map.on('moveend', () => {
      if (debounceTimer) window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => {
        const b = map?.getBounds();
        if (b && onBoundsRef.current) {
          onBoundsRef.current([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]);
        }
      }, 280);
    });

    return () => {
      if (debounceTimer) window.clearTimeout(debounceTimer);
      map?.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Push fresh clustered GeoJSON whenever facilities change
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const src = map.getSource('omni-places') as maplibregl.GeoJSONSource | undefined;
    src?.setData(geojson);
  }, [geojson, mapReady]);

  // Highlight selected pin & center gently
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (map.getLayer('omni-pin-selected')) {
      map.setFilter('omni-pin-selected', ['==', ['get', 'id'], selectedId ?? '']);
    }
    if (selectedId) {
      const target = facilities.find((f) => f.id === selectedId);
      if (target) {
        map.easeTo({
          center: [target.longitude, target.latitude],
          zoom: Math.max(map.getZoom(), 12.6),
          duration: 380,
        });
      }
    }
  }, [selectedId, facilities, mapReady]);

  // Toggle projection cleanly
  const toggleProjection = () => {
    const next = projection === 'mercator' ? 'globe' : 'mercator';
    setProjection(next);
    try {
      mapRef.current?.setProjection({ type: next });
      if (next === 'globe') {
        mapRef.current?.easeTo({ center: LOME_CENTER, zoom: 2.3, duration: 600 });
      } else {
        mapRef.current?.easeTo({ center: LOME_CENTER, zoom: 11.4, duration: 600 });
      }
    } catch {
      // safe fallback
    }
  };

  if (mapFailed) {
    return (
      <div className="relative w-full h-full bg-[#0b0e0d] text-white flex flex-col items-center justify-center p-6 overflow-hidden">
        <svg viewBox="0 0 800 520" className="w-full h-full max-w-4xl opacity-90" role="img" aria-label="Carte simplifiée de Lomé">
          <rect width="800" height="520" fill="#0b0e0d" />
          <path d="M 0 120 Q 180 80 340 160 T 800 110 L 800 520 L 0 520 Z" fill="#141918" />
          <path d="M 0 385 Q 220 355 460 390 T 800 365 L 800 520 L 0 520 Z" fill="#0b0e0d" stroke="#d4a62a" strokeOpacity="0.4" strokeWidth="1.5" />
          <path d="M 60 120 L 740 120 M 60 240 L 740 240 M 60 340 L 740 340" stroke="#ffffff" strokeOpacity="0.06" strokeWidth="1" />
          {facilities.slice(0, 60).map((f, idx) => {
            const x = 140 + ((f.longitude - 1.15) / 0.16) * 520;
            const y = 340 - ((f.latitude - 6.1) / 0.14) * 210;
            const cx = Number.isFinite(x) ? Math.min(730, Math.max(70, x)) : 180 + (idx * 65) % 460;
            const cy = Number.isFinite(y) ? Math.min(355, Math.max(85, y)) : 200 + (idx * 47) % 140;
            const isSel = f.id === selectedId;
            return (
              <g key={f.id} onClick={() => onSelectFacility(f)} className="cursor-pointer">
                {isSel && <circle cx={cx} cy={cy} r="18" fill="none" stroke="#b91c1c" strokeWidth="2.5" />}
                <circle cx={cx} cy={cy} r="9" fill={f.availabilityState === 'en_stock' || f.availabilityState === 'verifie' ? '#143d30' : '#b8860b'} stroke="#ffffff" strokeWidth="2.5" />
              </g>
            );
          })}
        </svg>
        <p className="absolute bottom-4 left-4 text-xs text-white/70">Vue simplifiée · {facilities.length} lieu{facilities.length > 1 ? 'x' : ''}</p>
      </div>
    );
  }

  return (
    <div className="relative w-full h-full bg-white">
      <div ref={containerRef} className="w-full h-full" />

      {/* Compact map controls — right side, clean touch targets >= 40px */}
      <div className="absolute top-4 right-4 z-10 flex flex-col gap-2">
        <button
          type="button"
          onClick={toggleProjection}
          className="w-10 h-10 rounded-full bg-white border border-[#e4e6e8] shadow-sm flex items-center justify-center text-[#0b0e0d] hover:border-[#0b0e0d]"
          aria-label={projection === 'mercator' ? 'Passer en vue globe 3D' : 'Passer en vue carte'}
          title={projection === 'mercator' ? 'Vue Globe' : 'Vue Carte'}
        >
          {projection === 'mercator' ? <Globe className="w-4 h-4" aria-hidden="true" /> : <MapIcon className="w-4 h-4" aria-hidden="true" />}
        </button>
        <button
          type="button"
          onClick={() => mapRef.current?.zoomIn()}
          className="w-10 h-10 rounded-full bg-white border border-[#e4e6e8] shadow-sm flex items-center justify-center text-[#0b0e0d] hover:border-[#0b0e0d]"
          aria-label="Zoom avant"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => mapRef.current?.zoomOut()}
          className="w-10 h-10 rounded-full bg-white border border-[#e4e6e8] shadow-sm flex items-center justify-center text-[#0b0e0d] hover:border-[#0b0e0d]"
          aria-label="Zoom arrière"
        >
          <Minus className="w-4 h-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => {
            setProjection('mercator');
            try {
              mapRef.current?.setProjection({ type: 'mercator' });
            } catch {
              // ignore
            }
            mapRef.current?.easeTo({ center: LOME_CENTER, zoom: 11.4, duration: 500 });
          }}
          className="w-10 h-10 rounded-full bg-white border border-[#e4e6e8] shadow-sm flex items-center justify-center text-[#0b0e0d] hover:border-[#0b0e0d]"
          aria-label="Recentrer sur Lomé"
          title="Recentrer sur Lomé"
        >
          <LocateFixed className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      {/* Subtle legend bottom-left */}
      <div className="hidden sm:flex absolute bottom-4 left-4 z-10 items-center gap-3 px-3.5 py-2 rounded-full bg-white/95 border border-[#e4e6e8] text-[11px] font-semibold text-[#4e565d] shadow-sm">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-[#143d30]" aria-hidden="true" />
          En stock
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-[#b8860b]" aria-hidden="true" />
          À confirmer
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-[#707880]" aria-hidden="true" />
          Non revendiquée
        </span>
      </div>
    </div>
  );
}
