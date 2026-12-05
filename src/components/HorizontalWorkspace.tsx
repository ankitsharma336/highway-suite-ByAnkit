import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  Crosshair,
  Eye,
  Layers,
  MapPin,
  Maximize2,
  Plus,
  Search,
  Trash2,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
} from 'lucide-react';
import { formatChainage, getSideFrictionFactor, getStoppingSightDistance } from '../engine/highwayEngine';
import type {
  AlignmentCoordinationFinding,
  CrossSectionTemplate,
  DesignStandard,
  HorizontalAlignmentResult,
  HorizontalPI,
  ProjectMetadata,
  SuperelevationStationSample,
} from '../types/highway';
import { CORRIDOR_PRESETS, type CorridorPreset } from '../data/presets';
import { NumericInput } from './NumericInput';

interface HorizontalWorkspaceProps {
  metadata: ProjectMetadata;
  onUpdateMetadata: (patch: Partial<ProjectMetadata>) => void;
  pis: HorizontalPI[];
  onChangePis: (next: HorizontalPI[]) => void;
  horizontal: HorizontalAlignmentResult;
  superelevationProfile: SuperelevationStationSample[];
  coordinationFindings: AlignmentCoordinationFinding[];
  template: CrossSectionTemplate;
  onSelectPreset: (preset: CorridorPreset) => void;
  onFetchDem: () => void;
  demLoading: boolean;
  demStale: boolean;
  hasDemData: boolean;
  demError: string | null;
  onProceedToVertical: () => void;
}

type BasemapId = 'osm-standard' | 'opentopomap' | 'osm-hot';
type BottomDrawerTab = 'schedule' | 'superelevation' | 'coordination';

const BASEMAPS: Record<BasemapId, { label: string; url: string; attribution: string; maxZoom: number }> = {
  'osm-standard': {
    label: 'OpenStreetMap',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; OpenStreetMap contributors',
    maxZoom: 19,
  },
  opentopomap: {
    label: 'OpenTopoMap Contours',
    url: 'https://tile.opentopomap.org/{z}/{x}/{y}.png',
    attribution: '&copy; OpenStreetMap contributors, SRTM | &copy; OpenTopoMap',
    maxZoom: 17,
  },
  'osm-hot': {
    label: 'OSM Humanitarian',
    url: 'https://a.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png',
    attribution: '&copy; OpenStreetMap contributors, HOT',
    maxZoom: 19,
  },
};

interface GeocodeHit {
  id: number;
  displayName: string;
  lat: number;
  lng: number;
  type: string;
}

export const HorizontalWorkspace: React.FC<HorizontalWorkspaceProps> = ({
  metadata,
  onUpdateMetadata,
  pis,
  onChangePis,
  horizontal,
  superelevationProfile,
  coordinationFindings,
  onSelectPreset,
  onFetchDem,
  demLoading,
  demStale,
  hasDemData,
  demError,
  onProceedToVertical,
}) => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const overlayLayerRef = useRef<L.LayerGroup | null>(null);

  const [basemap, setBasemap] = useState<BasemapId>('osm-standard');
  const [drawMode, setDrawMode] = useState(false);
  const [showSightlines, setShowSightlines] = useState(true);
  const [cursorCoords, setCursorCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchHits, setSearchHits] = useState<GeocodeHit[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [selectedPiId, setSelectedPiId] = useState<string | null>(null);
  const [showSchedule, setShowSchedule] = useState(true);
  const [drawerTab, setDrawerTab] = useState<BottomDrawerTab>('schedule');

  const pisRef = useRef(pis);
  pisRef.current = pis;
  const drawModeRef = useRef(drawMode);
  drawModeRef.current = drawMode;

  const minRadiusAllowed = Math.ceil(
    (metadata.designSpeedKmh * metadata.designSpeedKmh) /
      (127 * (metadata.maxSuperelevationPct / 100 + getSideFrictionFactor(metadata.designSpeedKmh, metadata.designStandard)))
  );
  const ssdM = getStoppingSightDistance(metadata.designSpeedKmh, metadata.designStandard);
  const minRadiusRef = useRef(minRadiusAllowed);
  minRadiusRef.current = minRadiusAllowed;

  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container || mapRef.current) return;

    const initialCenter: [number, number] =
      pisRef.current.length > 0 ? [pisRef.current[0].lat, pisRef.current[0].lng] : [31.965, 77.111];

    const map = L.map(container, {
      center: initialCenter,
      zoom: 15,
      zoomControl: false,
      attributionControl: false,
    });

    L.control.zoom({ position: 'topright' }).addTo(map);
    L.control.scale({ position: 'bottomright', imperial: false }).addTo(map);
    L.control.attribution({ position: 'bottomright', prefix: false }).addTo(map);

    const cfg = BASEMAPS['osm-standard'];
    const tileLayer = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: cfg.maxZoom,
    }).addTo(map);
    tileLayerRef.current = tileLayer;

    const overlayGroup = L.layerGroup().addTo(map);
    overlayLayerRef.current = overlayGroup;

    map.on('mousemove', (e: L.LeafletMouseEvent) => {
      setCursorCoords({ lat: e.latlng.lat, lng: e.latlng.lng });
    });

    map.on('click', (e: L.LeafletMouseEvent) => {
      if (!drawModeRef.current) return;
      const current = pisRef.current;
      const nextIndex = current.length;
      const updated = current.map((p, idx) => {
        if (idx === 0) return { ...p, label: 'BOP (PI-0)' };
        return { ...p, label: `PI-${idx}` };
      });
      const newPi: HorizontalPI = {
        id: `pi-${Date.now()}`,
        label: nextIndex === 0 ? 'BOP (PI-0)' : `EOP (PI-${nextIndex})`,
        lat: Number(e.latlng.lat.toFixed(6)),
        lng: Number(e.latlng.lng.toFixed(6)),
        radiusM: Math.max(minRadiusRef.current + 20, 220),
        spiralLengthM: nextIndex >= 1 ? 45 : 0,
      };
      onChangePis([...updated, newPi]);
    });

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize();
    });
    resizeObserver.observe(container);

    mapRef.current = map;

    return () => {
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      overlayLayerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    const cfg = BASEMAPS[basemap];
    tileLayerRef.current = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: cfg.maxZoom,
    }).addTo(map);
  }, [basemap]);

  useEffect(() => {
    const el = mapContainerRef.current;
    if (!el) return;
    el.style.cursor = drawMode ? 'crosshair' : '';
  }, [drawMode]);

  useEffect(() => {
    const group = overlayLayerRef.current;
    const map = mapRef.current;
    if (!group || !map) return;

    group.clearLayers();

    if (pis.length >= 2) {
      L.polyline(
        pis.map((p) => [p.lat, p.lng] as [number, number]),
        {
          color: '#64748b',
          weight: 1.5,
          dashArray: '5 5',
          opacity: 0.75,
        }
      ).addTo(group);
    }

    if (horizontal.stations.length >= 2) {
      const halfRow = metadata.rowWidthM / 2;
      const leftEdge: [number, number][] = [];
      const rightEdge: [number, number][] = [];
      for (const st of horizontal.stations) {
        leftEdge.push([
          st.lat - st.normalLatOffsetPerM * halfRow,
          st.lng - st.normalLngOffsetPerM * halfRow,
        ]);
        rightEdge.push([
          st.lat + st.normalLatOffsetPerM * halfRow,
          st.lng + st.normalLngOffsetPerM * halfRow,
        ]);
      }
      L.polygon([...leftEdge, ...rightEdge.reverse()], {
        color: '#2e8555',
        weight: 1,
        opacity: 0.35,
        fillColor: '#3cad6e',
        fillOpacity: 0.12,
        interactive: false,
      }).addTo(group);
    }

    // Horizontal Stopping Sight Distance (HSO M) inside curve envelopes
    if (showSightlines && horizontal.sightlineEnvelopes.length > 0) {
      for (const env of horizontal.sightlineEnvelopes) {
        if (env.innerBoundaryLatLngs.length < 3) continue;
        const poly = L.polygon(env.innerBoundaryLatLngs, {
          color: env.obstructed ? '#dc2626' : '#0284c7',
          weight: 1.5,
          dashArray: '4 4',
          opacity: 0.85,
          fillColor: env.obstructed ? '#ef4444' : '#0ea5e9',
          fillOpacity: env.obstructed ? 0.2 : 0.14,
        }).addTo(group);
        poly.bindTooltip(
          `${env.piLabel} Sightline Zone · HSO M=${env.requiredOffsetM.toFixed(1)}m (${env.obstructed ? 'Outside ROW Clearance' : 'Clear'})`,
          { sticky: true }
        );
      }
    }

    if (horizontal.polylinePoints.length >= 2) {
      let currentRun: Array<{ lat: number; lng: number }> = [horizontal.polylinePoints[0]];
      let currentType = horizontal.polylinePoints[0].elementType;

      const colorForType = (t: typeof currentType) => {
        if (t === 'Circular') return '#2e8555';
        if (t === 'Spiral-In' || t === 'Spiral-Out') return '#d97706';
        return '#1c1e21';
      };

      for (let i = 1; i < horizontal.polylinePoints.length; i++) {
        const pt = horizontal.polylinePoints[i];
        currentRun.push(pt);
        if (pt.elementType !== currentType || i === horizontal.polylinePoints.length - 1) {
          L.polyline(
            currentRun.map((p) => [p.lat, p.lng] as [number, number]),
            {
              color: colorForType(currentType),
              weight: 4,
              opacity: 0.95,
            }
          ).addTo(group);
          currentRun = [pt];
          currentType = pt.elementType;
        }
      }
    }

    for (const st of horizontal.stations) {
      if (Math.abs(st.station % 100) < 0.5 || st.station === 0 || Math.abs(st.station - horizontal.totalLengthM) < 0.5) {
        const tickHalf = 7;
        L.polyline(
          [
            [st.lat - st.normalLatOffsetPerM * tickHalf, st.lng - st.normalLngOffsetPerM * tickHalf],
            [st.lat + st.normalLatOffsetPerM * tickHalf, st.lng + st.normalLngOffsetPerM * tickHalf],
          ],
          { color: '#0f172a', weight: 1.5, opacity: 0.7 }
        ).addTo(group);

        const labelIcon = L.divIcon({
          className: 'station-label-icon',
          html: `<div style="font-family:'JetBrains Mono',monospace;font-size:10px;font-weight:600;color:#0f172a;background:rgba(255,255,255,0.88);border:1px solid #cbd5e1;padding:1px 4px;border-radius:3px;white-space:nowrap;transform:translate(8px,-8px);">${formatChainage(st.station)}</div>`,
        });
        L.marker([st.lat, st.lng], { icon: labelIcon, interactive: false }).addTo(group);
      }
    }

    pis.forEach((pi, idx) => {
      const isEndpoint = idx === 0 || idx === pis.length - 1;
      const isSelected = pi.id === selectedPiId;
      const markerColor = isEndpoint ? '#1c1e21' : isSelected ? '#d93025' : '#2e8555';
      const icon = L.divIcon({
        className: 'pi-marker-icon',
        iconSize: [24, 24],
        iconAnchor: [12, 12],
        html: `<div style="width:20px;height:20px;margin:2px;border-radius:4px;background:${markerColor};border:2px solid #ffffff;box-shadow:0 1px 4px rgba(15,23,42,0.4);display:flex;align-items:center;justify-content:center;color:#ffffff;font-family:'JetBrains Mono',monospace;font-size:10px;font-weight:700;cursor:grab;">${idx}</div>`,
      });

      const marker = L.marker([pi.lat, pi.lng], {
        icon,
        draggable: true,
        zIndexOffset: 500,
      }).addTo(group);

      marker.bindTooltip(
        `${pi.label} · ${pi.lat.toFixed(5)}, ${pi.lng.toFixed(5)}${!isEndpoint ? ` · R=${pi.radiusM}m` : ''}`,
        { direction: 'top', offset: [0, -10] }
      );

      marker.on('click', () => {
        setSelectedPiId(pi.id);
      });

      marker.on('dragend', () => {
        const ll = marker.getLatLng();
        onChangePis(
          pisRef.current.map((item) =>
            item.id === pi.id
              ? { ...item, lat: Number(ll.lat.toFixed(6)), lng: Number(ll.lng.toFixed(6)) }
              : item
          )
        );
      });
    });
  }, [pis, horizontal, metadata.rowWidthM, selectedPiId, showSightlines]);

  const handleFitBounds = () => {
    const map = mapRef.current;
    if (!map || pis.length === 0) return;
    if (pis.length === 1) {
      map.setView([pis[0].lat, pis[0].lng], 15);
      return;
    }
    const bounds = L.latLngBounds(pis.map((p) => [p.lat, p.lng] as [number, number]));
    map.fitBounds(bounds, { padding: [50, 50] });
  };

  useEffect(() => {
    const timer = setTimeout(() => handleFitBounds(), 80);
    return () => clearTimeout(timer);
  }, [metadata.projectCode]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    setSearching(true);
    setSearchError(null);
    try {
      const res = await fetch(`/api/geocode?q=${encodeURIComponent(searchQuery.trim())}`);
      const data = await res.json();
      if (!res.ok) {
        setSearchError(data.error || 'Geocoding failed');
        setSearchHits([]);
      } else {
        setSearchHits(data.results || []);
        if ((data.results || []).length === 0) {
          setSearchError('No matching locations found on OpenStreetMap.');
        }
      }
    } catch {
      setSearchError('Network error while contacting OpenStreetMap Nominatim.');
    } finally {
      setSearching(false);
    }
  };

  const handleSelectHit = (hit: GeocodeHit) => {
    setSearchHits([]);
    mapRef.current?.setView([hit.lat, hit.lng], 15);
    onUpdateMetadata({ locationLabel: hit.displayName.split(',').slice(0, 2).join(',').trim() });
  };

  const handleClearAlignment = () => {
    onChangePis([]);
    onUpdateMetadata({
      projectCode: 'IND-CUSTOM-01',
      projectName: 'Custom Highway Alignment Corridor',
      locationLabel: 'Custom Map Corridor, India',
    });
    setDrawMode(true);
  };

  const handleUpdatePi = (id: string, patch: Partial<HorizontalPI>) => {
    onChangePis(pis.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  };

  const handleRemovePi = (id: string) => {
    const filtered = pis.filter((p) => p.id !== id);
    const relabeled = filtered.map((p, idx) => ({
      ...p,
      label: idx === 0 ? 'BOP (PI-0)' : idx === filtered.length - 1 ? `EOP (PI-${idx})` : `PI-${idx}`,
    }));
    if (selectedPiId === id) {
      setSelectedPiId(null);
    }
    if (relabeled.length === 0) {
      setDrawMode(true);
    }
    onChangePis(relabeled);
  };

  const handleInsertMidpoint = (afterIdx: number) => {
    if (afterIdx >= pis.length - 1) return;
    const a = pis[afterIdx];
    const b = pis[afterIdx + 1];
    const mid: HorizontalPI = {
      id: `pi-${Date.now()}`,
      label: `PI-${afterIdx + 1}`,
      lat: Number(((a.lat + b.lat) / 2).toFixed(6)),
      lng: Number(((a.lng + b.lng) / 2).toFixed(6)),
      radiusM: Math.max(minRadiusAllowed + 20, 220),
      spiralLengthM: 45,
    };
    const next = [...pis.slice(0, afterIdx + 1), mid, ...pis.slice(afterIdx + 1)];
    const relabeled = next.map((p, idx) => ({
      ...p,
      label: idx === 0 ? 'BOP (PI-0)' : idx === next.length - 1 ? `EOP (PI-${idx})` : `PI-${idx}`,
    }));
    onChangePis(relabeled);
  };

  // Superelevation Attainment SVG geometry
  const superSvg = useMemo(() => {
    if (superelevationProfile.length < 2 || horizontal.totalLengthM <= 0) return null;
    const W = 960;
    const H = 164;
    const PAD = { top: 18, right: 24, bottom: 26, left: 54 };
    const plotW = W - PAD.left - PAD.right;
    const plotH = H - PAD.top - PAD.bottom;

    const vals = superelevationProfile.flatMap((s) => [s.leftEdgeRelM, s.rightEdgeRelM]);
    const maxAbs = Math.max(0.25, ...vals.map((v) => Math.abs(v))) * 1.18;

    const xScale = (st: number) => PAD.left + (st / Math.max(1, horizontal.totalLengthM)) * plotW;
    const yScale = (relM: number) => PAD.top + plotH / 2 - (relM / maxAbs) * (plotH / 2);

    const leftPath = superelevationProfile
      .map((s, idx) => `${idx === 0 ? 'M' : 'L'} ${xScale(s.station).toFixed(1)} ${yScale(s.leftEdgeRelM).toFixed(1)}`)
      .join(' ');
    const rightPath = superelevationProfile
      .map((s, idx) => `${idx === 0 ? 'M' : 'L'} ${xScale(s.station).toFixed(1)} ${yScale(s.rightEdgeRelM).toFixed(1)}`)
      .join(' ');

    const flatTransitionStations = superelevationProfile.filter(
      (s) => Math.abs(s.crossSlopeLeftPct) < 0.5 || Math.abs(s.crossSlopeRightPct) < 0.5
    );

    return { W, H, PAD, plotW, plotH, maxAbs, xScale, yScale, leftPath, rightPath, flatTransitionStations };
  }, [superelevationProfile, horizontal.totalLengthM]);

  return (
    <div className="flex flex-1 min-h-0 flex-col lg:flex-row">
      {/* Left Engineering Control Sidebar */}
      <aside className="w-full lg:w-[360px] shrink-0 bg-white border-b lg:border-b-0 lg:border-r border-[#dadde1] flex flex-col min-h-0 overflow-y-auto">
        <div className="p-4 border-b border-[#dadde1] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#1c1e21]">Corridor &amp; Location</h2>
            <button
              type="button"
              onClick={handleClearAlignment}
              className="text-xs font-medium text-[#2e8555] hover:text-[#29784c] underline-offset-2 hover:underline whitespace-nowrap shrink-0"
            >
              Clear &amp; Draw New
            </button>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#525860]">Indian Highway Corridors</label>
            <select
              value={CORRIDOR_PRESETS.find((c) => c.metadata.projectCode === metadata.projectCode)?.id ?? 'custom'}
              onChange={(e) => {
                const found = CORRIDOR_PRESETS.find((c) => c.id === e.target.value);
                if (found) onSelectPreset(found);
              }}
              className="w-full rounded-md border border-[#dadde1] bg-white px-2.5 py-1.5 text-xs text-[#1c1e21] focus:border-[#2e8555] focus:outline-none"
            >
              {CORRIDOR_PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.name} ({preset.metadata.designSpeedKmh} km/h)
                </option>
              ))}
              <option value="custom">Custom User Alignment (Map Draw)</option>
            </select>
          </div>

          <form onSubmit={handleSearch} className="relative">
            <div className="flex gap-1.5">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-[#525860] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Jump to city, pass, or highway on OSM..."
                  className="w-full rounded-md border border-[#dadde1] bg-white pl-8 pr-2.5 py-1.5 text-xs text-[#1c1e21] placeholder:text-slate-400 focus:border-[#2e8555] focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={searching}
                className="px-3 py-1.5 text-xs font-medium bg-[#1c1e21] text-white rounded-md hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {searching ? 'Finding...' : 'Go'}
              </button>
            </div>
            {searchError && <p className="mt-1 text-xs text-rose-600">{searchError}</p>}
            {searchHits.length > 0 && (
              <div className="mt-1.5 border border-[#dadde1] rounded-md bg-white divide-y divide-[#ebedf0] max-h-44 overflow-y-auto shadow-sm">
                {searchHits.map((hit) => (
                  <button
                    key={hit.id}
                    type="button"
                    onClick={() => handleSelectHit(hit)}
                    className="w-full text-left px-2.5 py-2 text-xs hover:bg-[#f5f6f7] flex items-start gap-2"
                  >
                    <MapPin className="w-3.5 h-3.5 text-[#2e8555] shrink-0 mt-0.5" />
                    <span className="text-[#1c1e21] line-clamp-2">{hit.displayName}</span>
                  </button>
                ))}
              </div>
            )}
          </form>
        </div>

        {/* Design Criteria */}
        <div className="p-4 border-b border-[#dadde1] space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Design Criteria</h2>
            <span className="text-xs font-mono text-slate-500">
              Rmin {minRadiusAllowed}m · SSD {ssdM}m
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs text-slate-600 mb-1">Standard</label>
              <select
                value={metadata.designStandard}
                onChange={(e) => onUpdateMetadata({ designStandard: e.target.value as DesignStandard })}
                className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
              >
                <option value="AASHTO">AASHTO Green Book</option>
                <option value="IRC">IRC:73 / IRC:SP:84</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Design Speed</label>
              <select
                value={metadata.designSpeedKmh}
                onChange={(e) => onUpdateMetadata({ designSpeedKmh: Number(e.target.value) })}
                className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono text-slate-900"
              >
                {[40, 50, 60, 80, 100, 120].map((v) => (
                  <option key={v} value={v}>
                    {v} km/h
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Max e (%)</label>
              <select
                value={metadata.maxSuperelevationPct}
                onChange={(e) => onUpdateMetadata({ maxSuperelevationPct: Number(e.target.value) })}
                className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono text-slate-900"
              >
                {[4, 6, 7, 8, 10].map((v) => (
                  <option key={v} value={v}>
                    {v}%
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Station Interval</label>
              <select
                value={metadata.stationIntervalM}
                onChange={(e) => onUpdateMetadata({ stationIntervalM: Number(e.target.value) })}
                className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono text-slate-900"
              >
                {[10, 20, 25, 50].map((v) => (
                  <option key={v} value={v}>
                    {v} m
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">ROW Width (m)</label>
              <NumericInput
                min={15}
                max={120}
                step={5}
                value={metadata.rowWidthM}
                onCommit={(val) => onUpdateMetadata({ rowWidthM: val })}
                className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Terrain Class</label>
              <select
                value={metadata.terrainClass}
                onChange={(e) =>
                  onUpdateMetadata({ terrainClass: e.target.value as ProjectMetadata['terrainClass'] })
                }
                className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
              >
                <option value="Flat">Flat</option>
                <option value="Rolling">Rolling</option>
                <option value="Mountainous">Mountainous</option>
                <option value="Escarpment">Escarpment</option>
              </select>
            </div>
          </div>
        </div>

        {/* Points of Intersection (PI) List */}
        <div className="p-4 space-y-3 flex-1">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#1c1e21]">Points of Intersection ({pis.length})</h2>
            <button
              type="button"
              onClick={() => setDrawMode((v) => !v)}
              className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 flex items-center gap-1 ${
                drawMode
                  ? 'bg-[#2e8555] text-white border-[#2e8555]'
                  : 'bg-white text-[#1c1e21] border-[#dadde1] hover:bg-[#f5f6f7]'
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
              {drawMode ? 'Clicking Map...' : 'Add PI on Map'}
            </button>
          </div>

          {pis.length === 0 ? (
            <div className="rounded-md border border-dashed border-[#dadde1] p-4 text-center space-y-2">
              <p className="text-xs text-[#525860]">
                No horizontal PI vertices defined. Click directly on the OpenStreetMap canvas to place your Beginning of Project (BOP) and subsequent PIs.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#ebedf0] border border-[#dadde1] rounded-md">
              {pis.map((pi, idx) => {
                const isEndpoint = idx === 0 || idx === pis.length - 1;
                const curve = horizontal.curves.find((c) => c.piId === pi.id);
                const isInvalidR = !isEndpoint && pi.radiusM < minRadiusAllowed;
                return (
                  <div
                    key={pi.id}
                    onClick={() => setSelectedPiId(pi.id)}
                    className={`p-2.5 space-y-2 transition-colors ${
                      selectedPiId === pi.id ? 'bg-[#e6f6ed]' : 'bg-white hover:bg-[#f5f6f7]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-xs font-mono font-semibold text-[#1c1e21]">{pi.label}</span>
                        {curve && (
                          <span className="text-[11px] font-mono text-[#525860] truncate">
                            {curve.turnDirection} {curve.deflectionDeg}°
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {!isEndpoint && (
                          <span
                            className={`text-[11px] font-medium ${
                              isInvalidR ? 'text-rose-600' : 'text-[#2e8555]'
                            }`}
                          >
                            {isInvalidR ? 'Below Rmin' : 'Compliant'}
                          </span>
                        )}
                        {idx < pis.length - 1 && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleInsertMidpoint(idx);
                            }}
                            title="Insert PI after this vertex"
                            className="p-1 text-slate-400 hover:text-[#2e8555]"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRemovePi(pi.id);
                          }}
                          title="Remove PI"
                          className="p-1 text-slate-400 hover:text-rose-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="text-[11px] font-mono text-[#525860]">
                      {pi.lat.toFixed(6)}, {pi.lng.toFixed(6)}
                    </div>

                    {isEndpoint ? (
                      <p className="text-[11px] text-[#525860]">
                        {pis.length <= 2
                          ? 'Tangent endpoint — add a 3rd PI (via + or map) to set curve R & spiral Ls.'
                          : 'Alignment endpoint — curve radius R and spiral Ls apply at interior PIs.'}
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[11px] text-[#525860]">Radius R (m)</label>
                            <NumericInput
                              min={20}
                              max={5000}
                              step={1}
                              value={pi.radiusM}
                              onCommit={(val) => handleUpdatePi(pi.id, { radiusM: val })}
                              className={`w-full rounded border px-2 py-1 text-xs font-mono ${
                                isInvalidR ? 'border-rose-300 bg-rose-50/50 text-rose-900' : 'border-[#dadde1] bg-white text-[#1c1e21]'
                              }`}
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-[#525860]">Spiral Ls (m)</label>
                            <NumericInput
                              min={0}
                              max={1000}
                              step={1}
                              value={pi.spiralLengthM}
                              onCommit={(val) => handleUpdatePi(pi.id, { spiralLengthM: val })}
                              className="w-full rounded border border-[#dadde1] bg-white px-2 py-1 text-xs font-mono text-[#1c1e21]"
                            />
                          </div>
                        </div>
                        {curve && (
                          <div className="text-[11px] font-mono text-[#525860] flex items-center justify-between">
                            <span>We: +{curve.extraWideningM.toFixed(2)}m</span>
                            <span className={curve.sightlineObstructed ? 'text-rose-700 font-semibold' : ''}>
                              HSO M: {curve.requiredSightOffsetM.toFixed(1)}m
                            </span>
                          </div>
                        )}
                        {curve && Math.abs(curve.spiralLengthM - pi.spiralLengthM) >= 0.5 && (
                          <p className="text-[11px] text-amber-700">
                            Effective Ls: {curve.spiralLengthM.toFixed(1)} m (clamped by deflection angle or tangent spacing)
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {horizontal.geometryWarnings.length > 0 && (
            <div className="rounded-md border border-amber-200 bg-amber-50 p-2.5 space-y-1">
              {horizontal.geometryWarnings.map((w, idx) => (
                <div key={idx} className="flex items-start gap-1.5 text-xs text-amber-900">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Bottom Action Bar */}
        <div className="p-4 border-t border-[#dadde1] bg-[#f5f6f7] space-y-2">
          {demError && (
            <div className="rounded border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-800 flex items-center justify-between gap-2">
              <span className="truncate">{demError}</span>
              <button
                type="button"
                onClick={onFetchDem}
                className="font-semibold underline shrink-0"
              >
                Retry
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={() => {
              if ((demStale || !hasDemData) && !demLoading) {
                onFetchDem();
              }
              onProceedToVertical();
            }}
            disabled={pis.length < 2}
            className="w-full py-2 px-4 rounded-md bg-[#2e8555] text-white text-xs font-semibold hover:bg-[#29784c] disabled:opacity-50 flex items-center justify-center gap-2 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${demLoading ? 'animate-spin' : ''}`} />
            {demLoading
              ? 'Sampling Open DEM (Click to View)...'
              : demStale || !hasDemData
                ? 'Extract DEM & Design Vertical'
                : 'Open Vertical DEM Design'}
          </button>
        </div>
      </aside>

      {/* Main Map + Horizontal Curve Schedule / Superelevation / 3D Coordination */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        <div className="bg-white border-b border-[#dadde1] px-4 py-2.5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-5 text-xs">
            <div>
              <span className="text-[#525860]">Total Length</span>
              <span className="ml-2 font-mono font-semibold text-[#1c1e21]">
                {(horizontal.totalLengthM / 1000).toFixed(3)} km ({formatChainage(horizontal.totalLengthM)})
              </span>
            </div>
            <span className="text-[#dadde1]" aria-hidden="true">|</span>
            <div>
              <span className="text-[#525860]">Curves</span>
              <span className="ml-2 font-mono font-semibold text-[#1c1e21]">{horizontal.curves.length}</span>
            </div>
            <span className="text-[#dadde1]" aria-hidden="true">|</span>
            <div>
              <span className="text-[#525860]">Stations (@ {metadata.stationIntervalM}m)</span>
              <span className="ml-2 font-mono font-semibold text-[#1c1e21]">{horizontal.stations.length}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 text-xs">
            <span className="flex items-center gap-1.5 text-[#525860]">
              <span className="w-3 h-1 bg-[#1c1e21] inline-block" /> Tangent
            </span>
            <span className="flex items-center gap-1.5 text-[#525860]">
              <span className="w-3 h-1 bg-amber-600 inline-block" /> Spiral
            </span>
            <span className="flex items-center gap-1.5 text-[#525860]">
              <span className="w-3 h-1 bg-[#2e8555] inline-block" /> Circular
            </span>
            <button
              type="button"
              onClick={() => setShowSchedule((s) => !s)}
              className="ml-2 px-2.5 py-1 rounded border border-[#dadde1] bg-white text-[#1c1e21] hover:bg-[#f5f6f7] font-medium whitespace-nowrap"
            >
              {showSchedule ? 'Hide Analytics' : 'Show Analytics'}
            </button>
          </div>
        </div>

        {/* OpenStreetMap Viewport */}
        <div className="relative flex-1 min-h-[340px] overflow-hidden">
          <div ref={mapContainerRef} className="absolute inset-0 z-0" />

          <div className="absolute top-3 left-3 z-[400] flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 bg-white/95 backdrop-blur-sm border border-[#dadde1] rounded-md p-1 shadow-sm">
              <Layers className="w-3.5 h-3.5 text-[#525860] ml-1.5" />
              {(Object.keys(BASEMAPS) as BasemapId[]).map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setBasemap(id)}
                  className={`px-2 py-1 text-xs rounded font-medium transition-colors whitespace-nowrap ${
                    basemap === id
                      ? 'bg-[#2e8555] text-white'
                      : 'text-[#1c1e21] hover:bg-[#f5f6f7]'
                  }`}
                >
                  {BASEMAPS[id].label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleFitBounds}
              className="px-2.5 py-1.5 bg-white/95 backdrop-blur-sm border border-[#dadde1] rounded-md shadow-sm text-xs font-medium text-[#1c1e21] hover:bg-[#f5f6f7] flex items-center gap-1.5 whitespace-nowrap"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              Fit Corridor
            </button>

            <button
              type="button"
              onClick={() => setShowSightlines((v) => !v)}
              className={`px-2.5 py-1.5 backdrop-blur-sm border rounded-md shadow-sm text-xs font-medium flex items-center gap-1.5 whitespace-nowrap ${
                showSightlines
                  ? 'bg-sky-50/95 border-sky-300 text-sky-900'
                  : 'bg-white/95 border-[#dadde1] text-[#1c1e21]'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              Sightline HSO
            </button>
          </div>

          <div className="absolute bottom-3 left-3 z-[400] bg-white/95 backdrop-blur-sm border border-[#dadde1] rounded-md px-2.5 py-1.5 shadow-sm flex items-center gap-2 text-xs font-mono text-[#1c1e21]">
            <Crosshair className="w-3.5 h-3.5 text-[#525860]" />
            {cursorCoords ? (
              <span>
                {cursorCoords.lat.toFixed(6)}, {cursorCoords.lng.toFixed(6)}
              </span>
            ) : (
              <span>Drag PI squares to reshape alignment</span>
            )}
            {drawMode && (
              <span className="text-[#2e8555] font-sans font-medium ml-2">
                Click map to place PI
              </span>
            )}
          </div>
        </div>

        {/* Bottom Engineering Analytics Drawer */}
        {showSchedule && (
          <div className="h-56 border-t border-[#dadde1] bg-white flex flex-col shrink-0">
            <div className="px-4 py-1.5 bg-[#f5f6f7] border-b border-[#dadde1] flex items-center justify-between gap-4 shrink-0">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setDrawerTab('schedule')}
                  className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap ${
                    drawerTab === 'schedule' ? 'bg-white text-[#2e8555] shadow-xs' : 'text-[#525860] hover:text-[#1c1e21]'
                  }`}
                >
                  Curve Schedule ({horizontal.curves.length})
                </button>
                <button
                  type="button"
                  onClick={() => setDrawerTab('superelevation')}
                  className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap ${
                    drawerTab === 'superelevation' ? 'bg-white text-[#2e8555] shadow-xs' : 'text-[#525860] hover:text-[#1c1e21]'
                  }`}
                >
                  Superelevation Attainment
                </button>
                <button
                  type="button"
                  onClick={() => setDrawerTab('coordination')}
                  className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap ${
                    drawerTab === 'coordination'
                      ? 'bg-white text-[#2e8555] shadow-xs'
                      : coordinationFindings.length > 0
                        ? 'text-amber-800 hover:text-amber-950'
                        : 'text-[#525860] hover:text-[#1c1e21]'
                  }`}
                >
                  3D Coordination ({coordinationFindings.length})
                </button>
              </div>
              <span className="text-[11px] font-mono text-[#525860] hidden md:inline">
                SSD {ssdM}m · {metadata.designStandard} {metadata.designSpeedKmh} km/h
              </span>
            </div>

            {drawerTab === 'schedule' && (
              <div className="flex-1 overflow-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-[#f5f6f7] border-b border-[#dadde1] sticky top-0 text-[#525860] font-medium">
                    <tr>
                      <th className="py-2 px-3">PI</th>
                      <th className="py-2 px-3">Turn</th>
                      <th className="py-2 px-3 text-right">Δ (°)</th>
                      <th className="py-2 px-3 text-right">R (m)</th>
                      <th className="py-2 px-3 text-right">Ls (m)</th>
                      <th className="py-2 px-3 text-right">e (%)</th>
                      <th className="py-2 px-3 text-right">Widening We (m)</th>
                      <th className="py-2 px-3 text-right">HSO M (m)</th>
                      <th className="py-2 px-3 text-right">TS – ST</th>
                      <th className="py-2 px-3">Geometric Check</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                    {horizontal.curves.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="py-6 text-center font-sans text-slate-500">
                          Add at least 3 PI vertices with deflection angles to compute horizontal curve schedules.
                        </td>
                      </tr>
                    ) : (
                      horizontal.curves.map((c) => (
                        <tr key={c.piId} className="hover:bg-slate-50">
                          <td className="py-2 px-3 font-semibold text-slate-900">{c.piLabel}</td>
                          <td className="py-2 px-3 font-sans text-slate-700">{c.turnDirection}</td>
                          <td className="py-2 px-3 text-right">{c.deflectionDeg.toFixed(2)}°</td>
                          <td className="py-2 px-3 text-right">{c.radiusM.toFixed(1)}</td>
                          <td className="py-2 px-3 text-right">{c.spiralLengthM.toFixed(1)}</td>
                          <td className="py-2 px-3 text-right">{c.superelevationPct.toFixed(1)}%</td>
                          <td className="py-2 px-3 text-right text-[#205d3b]">+{c.extraWideningM.toFixed(2)}</td>
                          <td className={`py-2 px-3 text-right ${c.sightlineObstructed ? 'text-rose-700 font-semibold' : ''}`}>
                            {c.requiredSightOffsetM.toFixed(2)}
                          </td>
                          <td className="py-2 px-3 text-right text-slate-600">
                            {formatChainage(c.tsStation)} – {formatChainage(c.stStation)}
                          </td>
                          <td className="py-2 px-3 font-sans">
                            {!c.compliant ? (
                              <span className="inline-flex items-center gap-1 text-rose-700 font-medium">
                                <AlertTriangle className="w-3.5 h-3.5" />
                                Below {c.minAllowedRadiusM}m
                              </span>
                            ) : c.sightlineObstructed ? (
                              <span className="inline-flex items-center gap-1 text-amber-800 font-medium">
                                <AlertTriangle className="w-3.5 h-3.5" />
                                HSO &gt; {c.insideClearanceM.toFixed(1)}m ROW
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Pass (R ≥ {c.minAllowedRadiusM}m)
                              </span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}

            {drawerTab === 'superelevation' && (
              <div className="flex-1 flex flex-col p-3 gap-2 min-h-0">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-4">
                    <span className="flex items-center gap-1.5 text-[#1c1e21]">
                      <span className="w-4 h-0.5 bg-[#0284c7] inline-block" /> Left Edge vs CL
                    </span>
                    <span className="flex items-center gap-1.5 text-[#1c1e21]">
                      <span className="w-4 h-0.5 bg-[#d97706] inline-block" /> Right Edge vs CL
                    </span>
                    <span className="flex items-center gap-1.5 text-[#525860]">
                      <span className="w-4 h-0.5 bg-[#1c1e21] border-b border-dashed inline-block" /> Centerline (0.00m)
                    </span>
                  </div>
                  <span className="font-mono text-[11px] text-[#525860]">
                    {superSvg && superSvg.flatTransitionStations.length > 0
                      ? `${superSvg.flatTransitionStations.length} zero-crossfall transition stations`
                      : 'Tangent Runout & Spiral Runoff Attainment'}
                  </span>
                </div>
                {superSvg ? (
                  <svg viewBox={`0 0 ${superSvg.W} ${superSvg.H}`} className="w-full flex-1 border border-[#ebedf0] rounded bg-slate-50/40 select-none">
                    <line
                      x1={superSvg.PAD.left}
                      y1={superSvg.yScale(0)}
                      x2={superSvg.W - superSvg.PAD.right}
                      y2={superSvg.yScale(0)}
                      stroke="#64748b"
                      strokeWidth={1}
                      strokeDasharray="4 4"
                    />
                    <text x={superSvg.PAD.left - 6} y={superSvg.yScale(0) + 3} textAnchor="end" className="fill-slate-500 font-mono text-[10px]">
                      0.00m
                    </text>
                    <text x={superSvg.PAD.left - 6} y={superSvg.PAD.top + 8} textAnchor="end" className="fill-slate-500 font-mono text-[10px]">
                      +{superSvg.maxAbs.toFixed(2)}m
                    </text>
                    <text x={superSvg.PAD.left - 6} y={superSvg.H - superSvg.PAD.bottom} textAnchor="end" className="fill-slate-500 font-mono text-[10px]">
                      -{superSvg.maxAbs.toFixed(2)}m
                    </text>
                    {superSvg.flatTransitionStations.map((fs) => (
                      <line
                        key={`ft-${fs.station}`}
                        x1={superSvg.xScale(fs.station)}
                        y1={superSvg.PAD.top}
                        x2={superSvg.xScale(fs.station)}
                        y2={superSvg.H - superSvg.PAD.bottom}
                        stroke="rgba(217, 119, 6, 0.35)"
                        strokeWidth={2}
                      />
                    ))}
                    <path d={superSvg.leftPath} fill="none" stroke="#0284c7" strokeWidth={2} />
                    <path d={superSvg.rightPath} fill="none" stroke="#d97706" strokeWidth={2} />
                    <text x={superSvg.PAD.left} y={superSvg.H - 6} className="fill-slate-500 font-mono text-[10px]">
                      {formatChainage(0)}
                    </text>
                    <text x={superSvg.W - superSvg.PAD.right} y={superSvg.H - 6} textAnchor="end" className="fill-slate-500 font-mono text-[10px]">
                      {formatChainage(horizontal.totalLengthM)}
                    </text>
                  </svg>
                ) : (
                  <div className="flex-1 flex items-center justify-center text-xs text-[#525860]">
                    Add at least 2 PIs to render the Superelevation Attainment Diagram.
                  </div>
                )}
              </div>
            )}

            {drawerTab === 'coordination' && (
              <div className="flex-1 overflow-auto p-3 space-y-2">
                {coordinationFindings.length === 0 ? (
                  <div className="h-full flex items-center justify-center gap-2 text-xs text-[#205d3b] font-medium">
                    <CheckCircle2 className="w-4 h-4 text-[#2e8555]" />
                    No 3D alignment coordination, broken-back, steep grade, or flat drainage conflicts detected.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {coordinationFindings.map((f) => (
                      <div
                        key={f.id}
                        className={`rounded border p-2.5 text-xs space-y-1 ${
                          f.severity === 'critical'
                            ? 'border-rose-200 bg-rose-50/70 text-rose-950'
                            : 'border-amber-200 bg-amber-50/70 text-amber-950'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 font-semibold">
                          <span className="flex items-center gap-1.5">
                            <AlertTriangle className={`w-3.5 h-3.5 shrink-0 ${f.severity === 'critical' ? 'text-rose-600' : 'text-amber-600'}`} />
                            {f.title}
                          </span>
                          <span className="font-mono text-[11px] shrink-0">{f.stationRange}</span>
                        </div>
                        <p className="text-[11px] opacity-90">{f.detail}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
