import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Plus,
  RefreshCw,
  Trash2,
  Wand2,
} from 'lucide-react';
import {
  formatChainage,
  getMaxAllowableGrade,
  getMinVerticalKValues,
} from '../engine/highwayEngine';
import type {
  AlignmentCoordinationFinding,
  DemRepository,
  ProjectMetadata,
  StationTerrainData,
  VerticalCurveScheduleItem,
  VerticalPVI,
  VerticalProfileSample,
} from '../types/highway';
import { NumericInput } from './NumericInput';

interface VerticalWorkspaceProps {
  metadata: ProjectMetadata;
  totalLengthM: number;
  demSource: DemRepository;
  onChangeDemSource: (source: DemRepository) => void;
  demResolutionNote: string | null;
  demLoading: boolean;
  demError: string | null;
  demStale: boolean;
  onFetchDem: () => void;
  terrainData: StationTerrainData[];
  pvis: VerticalPVI[];
  onChangePvis: (next: VerticalPVI[]) => void;
  onAutoBalancePvis: () => void;
  verticalCurves: VerticalCurveScheduleItem[];
  verticalSamples: VerticalProfileSample[];
  verticalWarnings: string[];
  coordinationFindings: AlignmentCoordinationFinding[];
  onProceedToCrossSection: () => void;
}

export const VerticalWorkspace: React.FC<VerticalWorkspaceProps> = ({
  metadata,
  totalLengthM,
  demSource,
  onChangeDemSource,
  demResolutionNote,
  demLoading,
  demError,
  demStale,
  onFetchDem,
  terrainData,
  pvis,
  onChangePvis,
  onAutoBalancePvis,
  verticalCurves,
  verticalSamples,
  verticalWarnings,
  coordinationFindings,
  onProceedToCrossSection,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [draggingPviId, setDraggingPviId] = useState<string | null>(null);
  const [hoverStation, setHoverStation] = useState<number | null>(null);
  const [showSchedule, setShowSchedule] = useState(true);

  const { ssd, crestMinK, sagMinK, minAbsoluteLengthM } = getMinVerticalKValues(
    metadata.designSpeedKmh,
    metadata.designStandard
  );
  const maxAllowedGrade = getMaxAllowableGrade(
    metadata.designSpeedKmh,
    metadata.terrainClass,
    metadata.designStandard
  );

  const sortedPvis = useMemo(() => [...pvis].sort((a, b) => a.station - b.station), [pvis]);
  const failingCurves = useMemo(
    () => verticalCurves.filter((vc) => !vc.compliant),
    [verticalCurves]
  );

  const handleFixCurveLengthsForK = () => {
    if (failingCurves.length === 0) return;
    const reqMap = new Map<string, number>();
    for (const vc of failingCurves) {
      reqMap.set(vc.pviId, Math.ceil(vc.minRequiredLengthM / 5) * 5);
    }
    onChangePvis(
      pvis.map((p) => {
        const targetL = reqMap.get(p.id);
        return targetL !== undefined ? { ...p, curveLengthM: Math.max(p.curveLengthM, targetL) } : p;
      })
    );
  };

  // Compute chart bounds from both terrain and design elevations
  const bounds = useMemo(() => {
    const elevs: number[] = [];
    for (const s of verticalSamples) {
      elevs.push(s.designElevationM);
      if (s.terrainElevationM !== null) elevs.push(s.terrainElevationM);
    }
    for (const t of terrainData) {
      elevs.push(t.centerlineElevationM);
    }
    for (const p of sortedPvis) {
      elevs.push(p.elevationM);
    }
    if (elevs.length === 0) {
      return { minElev: 90, maxElev: 120, minTerr: 0, maxTerr: 0 };
    }
    const rawMin = Math.min(...elevs);
    const rawMax = Math.max(...elevs);
    const pad = Math.max(4, (rawMax - rawMin) * 0.16);
    const terrElevs = terrainData.map((t) => t.centerlineElevationM);
    return {
      minElev: Math.floor(rawMin - pad),
      maxElev: Math.ceil(rawMax + pad),
      minTerr: terrElevs.length ? Math.min(...terrElevs) : 0,
      maxTerr: terrElevs.length ? Math.max(...terrElevs) : 0,
    };
  }, [verticalSamples, terrainData, sortedPvis]);

  const W = 960;
  const H = 390;
  const PAD = { top: 24, right: 28, bottom: 42, left: 62 };
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;

  const xScale = (station: number) =>
    PAD.left + (Math.max(0, Math.min(totalLengthM || 1, station)) / Math.max(1, totalLengthM)) * plotW;

  const yScale = (elev: number) => {
    const span = Math.max(1, bounds.maxElev - bounds.minElev);
    return PAD.top + plotH - ((elev - bounds.minElev) / span) * plotH;
  };

  const invYScale = (svgY: number) => {
    const span = Math.max(1, bounds.maxElev - bounds.minElev);
    const norm = 1 - (svgY - PAD.top) / plotH;
    return bounds.minElev + norm * span;
  };

  const invXScale = (svgX: number) => {
    const norm = Math.max(0, Math.min(1, (svgX - PAD.left) / plotW));
    return norm * totalLengthM;
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const scaleX = W / rect.width;
    const scaleY = H / rect.height;
    const sx = (e.clientX - rect.left) * scaleX;
    const sy = (e.clientY - rect.top) * scaleY;

    const st = invXScale(sx);
    setHoverStation(st);

    if (draggingPviId) {
      const idx = sortedPvis.findIndex((p) => p.id === draggingPviId);
      if (idx === -1) return;
      const isStart = idx === 0;
      const isEnd = idx === sortedPvis.length - 1;
      const nextElev = Number(invYScale(sy).toFixed(2));
      let nextStation = sortedPvis[idx].station;
      if (!isStart && !isEnd) {
        const minSt = sortedPvis[idx - 1].station + 25;
        const maxSt = sortedPvis[idx + 1].station - 25;
        nextStation = Number(Math.max(minSt, Math.min(maxSt, st)).toFixed(1));
      }
      onChangePvis(
        pvis.map((p) =>
          p.id === draggingPviId ? { ...p, station: nextStation, elevationM: nextElev } : p
        )
      );
    }
  };

  const handleSvgPointerUp = () => {
    setDraggingPviId(null);
  };

  const hoveredSample = useMemo(() => {
    if (hoverStation === null || verticalSamples.length === 0) return null;
    let best = verticalSamples[0];
    let bestDiff = Math.abs(best.station - hoverStation);
    for (const s of verticalSamples) {
      const d = Math.abs(s.station - hoverStation);
      if (d < bestDiff) {
        best = s;
        bestDiff = d;
      }
    }
    return best;
  }, [hoverStation, verticalSamples]);

  const handleAddPvi = () => {
    if (sortedPvis.length < 2) return;
    // Split the longest segment
    let longestIdx = 0;
    let longestSpan = 0;
    for (let i = 0; i < sortedPvis.length - 1; i++) {
      const span = sortedPvis[i + 1].station - sortedPvis[i].station;
      if (span > longestSpan) {
        longestSpan = span;
        longestIdx = i;
      }
    }
    const a = sortedPvis[longestIdx];
    const b = sortedPvis[longestIdx + 1];
    const midStation = Number(((a.station + b.station) / 2).toFixed(1));
    const midElev = Number(((a.elevationM + b.elevationM) / 2).toFixed(2));

    const inserted: VerticalPVI = {
      id: `pvi-${Date.now()}`,
      label: `PVI-${sortedPvis.length - 1}`,
      station: midStation,
      elevationM: midElev,
      curveLengthM: Math.min(Math.round(longestSpan * 0.4), Math.max(80, metadata.designSpeedKmh * 1.4)),
    };

    const next = [...sortedPvis.slice(0, longestIdx + 1), inserted, ...sortedPvis.slice(longestIdx + 1)].map(
      (p, idx, arr) => ({
        ...p,
        label: idx === 0 ? 'PVI-0 (BOP)' : idx === arr.length - 1 ? `PVI-${idx} (EOP)` : `PVI-${idx}`,
      })
    );
    onChangePvis(next);
  };

  const handleRemovePvi = (id: string) => {
    if (sortedPvis.length <= 2) return;
    const filtered = sortedPvis
      .filter((p) => p.id !== id)
      .map((p, idx, arr) => ({
        ...p,
        label: idx === 0 ? 'PVI-0 (BOP)' : idx === arr.length - 1 ? `PVI-${idx} (EOP)` : `PVI-${idx}`,
      }));
    onChangePvis(filtered);
  };

  // Build SVG paths for terrain, FGL, and cut/fill fill polygons
  const terrainPath = useMemo(() => {
    const pts = verticalSamples.filter((s) => s.terrainElevationM !== null);
    if (pts.length < 2) return '';
    return pts
      .map((s, idx) => `${idx === 0 ? 'M' : 'L'} ${xScale(s.station).toFixed(1)} ${yScale(s.terrainElevationM!).toFixed(1)}`)
      .join(' ');
  }, [verticalSamples, bounds, totalLengthM]);

  const designPath = useMemo(() => {
    if (verticalSamples.length < 2) return '';
    return verticalSamples
      .map((s, idx) => `${idx === 0 ? 'M' : 'L'} ${xScale(s.station).toFixed(1)} ${yScale(s.designElevationM).toFixed(1)}`)
      .join(' ');
  }, [verticalSamples, bounds, totalLengthM]);

  const tangentPath = useMemo(() => {
    if (sortedPvis.length < 2) return '';
    return sortedPvis
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${xScale(p.station).toFixed(1)} ${yScale(p.elevationM).toFixed(1)}`)
      .join(' ');
  }, [sortedPvis, bounds, totalLengthM]);

  // Cut and Fill shaded polygons between terrain and FGL
  const cutFillPolygons = useMemo(() => {
    const cutPolys: string[] = [];
    const fillPolys: string[] = [];
    const pts = verticalSamples.filter((s) => s.terrainElevationM !== null);
    if (pts.length < 2) return { cutPolys, fillPolys };

    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const x1 = xScale(a.station).toFixed(1);
      const x2 = xScale(b.station).toFixed(1);
      const yaD = yScale(a.designElevationM).toFixed(1);
      const ybD = yScale(b.designElevationM).toFixed(1);
      const yaT = yScale(a.terrainElevationM!).toFixed(1);
      const ybT = yScale(b.terrainElevationM!).toFixed(1);

      const dA = a.designElevationM - a.terrainElevationM!;
      const dB = b.designElevationM - b.terrainElevationM!;

      if (dA <= 0 && dB <= 0) {
        cutPolys.push(`M ${x1} ${yaT} L ${x2} ${ybT} L ${x2} ${ybD} L ${x1} ${yaD} Z`);
      } else if (dA >= 0 && dB >= 0) {
        fillPolys.push(`M ${x1} ${yaD} L ${x2} ${ybD} L ${x2} ${ybT} L ${x1} ${yaT} Z`);
      } else {
        // Crossing point
        const t = Math.abs(dA) / Math.max(1e-6, Math.abs(dA) + Math.abs(dB));
        const stCross = a.station + t * (b.station - a.station);
        const elCross = a.designElevationM + t * (b.designElevationM - a.designElevationM);
        const xc = xScale(stCross).toFixed(1);
        const yc = yScale(elCross).toFixed(1);
        if (dA < 0) {
          cutPolys.push(`M ${x1} ${yaT} L ${xc} ${yc} L ${x1} ${yaD} Z`);
          fillPolys.push(`M ${xc} ${yc} L ${x2} ${ybD} L ${x2} ${ybT} Z`);
        } else {
          fillPolys.push(`M ${x1} ${yaD} L ${xc} ${yc} L ${x1} ${yaT} Z`);
          cutPolys.push(`M ${xc} ${yc} L ${x2} ${ybT} L ${x2} ${ybD} Z`);
        }
      }
    }
    return { cutPolys, fillPolys };
  }, [verticalSamples, bounds, totalLengthM]);

  const yTicks = useMemo(() => {
    const span = bounds.maxElev - bounds.minElev;
    const step = span > 200 ? 50 : span > 80 ? 20 : span > 35 ? 10 : 5;
    const ticks: number[] = [];
    const start = Math.ceil(bounds.minElev / step) * step;
    for (let e = start; e <= bounds.maxElev; e += step) {
      ticks.push(e);
    }
    return ticks;
  }, [bounds]);

  const xTicks = useMemo(() => {
    if (totalLengthM <= 0) return [];
    const step = totalLengthM > 3000 ? 500 : totalLengthM > 1200 ? 200 : 100;
    const ticks: number[] = [];
    for (let s = 0; s <= totalLengthM; s += step) {
      ticks.push(s);
    }
    return ticks;
  }, [totalLengthM]);

  return (
    <div className="flex flex-1 min-h-0 flex-col lg:flex-row">
      {/* Left Vertical Control Sidebar */}
      <aside className="w-full lg:w-[360px] shrink-0 bg-white border-b lg:border-b-0 lg:border-r border-[#dadde1] flex flex-col min-h-0 overflow-y-auto">
        {/* Open DEM Repository Selector */}
        <div className="p-4 border-b border-[#dadde1] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#1c1e21]">Open DEM Repository</h2>
            {demStale && (
              <span className="text-xs font-medium text-amber-700">Needs Refresh</span>
            )}
          </div>

          <div className="space-y-2">
            <select
              value={demSource}
              onChange={(e) => onChangeDemSource(e.target.value as DemRepository)}
              className="w-full rounded-md border border-[#dadde1] bg-white px-2.5 py-1.5 text-xs text-[#1c1e21] focus:border-[#2e8555] focus:outline-none"
            >
              <option value="aws-terrarium">AWS Terrain Tiles (SRTM / NED ~19m Z13)</option>
              <option value="open-meteo">Open-Meteo Copernicus DEM (90m)</option>
              <option value="opentopodata">OpenTopoData SRTM (30m)</option>
            </select>

            <button
              type="button"
              onClick={onFetchDem}
              disabled={demLoading || totalLengthM <= 0}
              className="w-full py-2 px-3 rounded-md bg-[#1c1e21] text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50 flex items-center justify-center gap-2 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${demLoading ? 'animate-spin' : ''}`} />
              {demLoading ? 'Extracting DEM Elevations...' : 'Sample DEM Terrain & Cross-Offsets'}
            </button>
          </div>

          {demError && (
            <div className="rounded-md border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-800">
              {demError}
            </div>
          )}

          {demResolutionNote && terrainData.length > 0 && (
            <div className="text-xs text-[#525860] space-y-1">
              <div className="font-medium text-[#1c1e21]">{demResolutionNote}</div>
              <div className="font-mono text-[11px] text-[#525860]">
                {terrainData.length} stations × 9 cross-offsets · Range {bounds.minTerr.toFixed(1)}m – {bounds.maxTerr.toFixed(1)}m
              </div>
            </div>
          )}
        </div>

        {/* Grade Line Optimization & PVI Editor */}
        <div className="p-4 space-y-3 flex-1">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#1c1e21]">Vertical PVIs ({sortedPvis.length})</h2>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onAutoBalancePvis}
                disabled={terrainData.length < 2}
                title="Generate balanced grade line along DEM terrain"
                className="px-2 py-1 text-xs font-medium rounded border border-[#dadde1] bg-white text-[#1c1e21] hover:bg-[#f5f6f7] disabled:opacity-50 flex items-center gap-1 whitespace-nowrap"
              >
                <Wand2 className="w-3.5 h-3.5 text-[#2e8555]" />
                Auto-Fit
              </button>
              <button
                type="button"
                onClick={handleAddPvi}
                disabled={sortedPvis.length < 2}
                className="px-2 py-1 text-xs font-medium rounded border border-[#dadde1] bg-white text-[#1c1e21] hover:bg-[#f5f6f7] disabled:opacity-50 flex items-center gap-1 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Add PVI
              </button>
            </div>
          </div>

          <div className="text-xs text-[#525860] space-y-0.5">
            <div className="flex items-center justify-between">
              <span>Max Grade ({metadata.terrainClass}): {maxAllowedGrade.toFixed(1)}%</span>
              <span className="font-mono">SSD {ssd}m ({metadata.designSpeedKmh} km/h)</span>
            </div>
            <div className="text-[11px] font-mono text-[#525860] flex items-center justify-between">
              <span>Min K: Crest {crestMinK} / Sag {sagMinK}</span>
              <span>Min L {minAbsoluteLengthM}m</span>
            </div>
          </div>

          <div className="divide-y divide-[#ebedf0] border border-[#dadde1] rounded-md">
            {sortedPvis.map((pvi, idx) => {
              const isEndpoint = idx === 0 || idx === sortedPvis.length - 1;
              const vc = verticalCurves.find((c) => c.pviId === pvi.id);
              const isKFail = Boolean(vc && !vc.compliant);
              return (
                <div
                  key={pvi.id}
                  className={`p-2.5 space-y-2 ${
                    isKFail ? 'bg-rose-50/70' : 'bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-xs font-mono font-semibold text-[#1c1e21]">{pvi.label}</span>
                      {vc && (
                        <span
                          className={`text-[11px] font-medium truncate ${
                            isKFail ? 'text-rose-700 font-semibold' : 'text-[#2e8555]'
                          }`}
                        >
                          {vc.curveType} · K={vc.kValue}
                          {vc.minRequiredK > 0 ? ` / ${vc.minRequiredK}` : ''}
                        </span>
                      )}
                    </div>
                    {!isEndpoint && sortedPvis.length > 2 && (
                      <button
                        type="button"
                        onClick={() => handleRemovePvi(pvi.id)}
                        className="p-1 text-slate-400 hover:text-rose-600 shrink-0"
                        title="Delete PVI"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[11px] text-[#525860]">Station (m)</label>
                      <NumericInput
                        disabled={isEndpoint}
                        step={1}
                        min={idx > 0 ? Math.round(sortedPvis[idx - 1].station + 20) : 0}
                        max={idx < sortedPvis.length - 1 ? Math.round(sortedPvis[idx + 1].station - 20) : totalLengthM}
                        value={Math.round(pvi.station)}
                        onCommit={(val) => {
                          onChangePvis(pvis.map((p) => (p.id === pvi.id ? { ...p, station: val } : p)));
                        }}
                        className="w-full rounded border border-[#dadde1] bg-white disabled:bg-[#f5f6f7] px-1.5 py-1 text-xs font-mono text-[#1c1e21]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#525860]">Elev (m)</label>
                      <NumericInput
                        step="any"
                        value={pvi.elevationM}
                        onCommit={(val) => {
                          onChangePvis(pvis.map((p) => (p.id === pvi.id ? { ...p, elevationM: val } : p)));
                        }}
                        className="w-full rounded border border-[#dadde1] bg-white px-1.5 py-1 text-xs font-mono text-[#1c1e21]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#525860]">Curve L (m)</label>
                      <NumericInput
                        disabled={isEndpoint}
                        step={1}
                        min={0}
                        max={1200}
                        value={pvi.curveLengthM}
                        onCommit={(val) => {
                          onChangePvis(pvis.map((p) => (p.id === pvi.id ? { ...p, curveLengthM: val } : p)));
                        }}
                        className={`w-full rounded border bg-white disabled:bg-[#f5f6f7] px-1.5 py-1 text-xs font-mono text-[#1c1e21] ${
                          isKFail ? 'border-rose-400 bg-rose-50/40' : 'border-[#dadde1]'
                        }`}
                      />
                    </div>
                  </div>

                  {vc && !vc.compliant && (
                    <p className="text-[11px] text-rose-700 font-medium flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3 shrink-0" />
                      <span>
                        Need L ≥ {vc.minRequiredLengthM} m for {metadata.designSpeedKmh} km/h (K ≥ {vc.minRequiredK})
                      </span>
                    </p>
                  )}
                </div>
              );
            })}
          </div>

          {verticalWarnings.length > 0 && (
            <div className="rounded-md border border-amber-200 bg-amber-50 p-2.5 space-y-1">
              {verticalWarnings.map((w, idx) => (
                <div key={idx} className="flex items-start gap-1.5 text-xs text-amber-900">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="p-4 border-t border-[#dadde1] bg-[#f5f6f7]">
          <button
            type="button"
            onClick={onProceedToCrossSection}
            className="w-full py-2 px-4 rounded-md bg-[#2e8555] text-white text-xs font-semibold hover:bg-[#29784c] transition-colors"
          >
            Review Cross-Sections & Earthwork
          </button>
        </div>
      </aside>

      {/* Main Profile Canvas + Schedule */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Legend & Live Crosshair Readout Bar */}
        <div className="bg-white border-b border-[#dadde1] px-4 py-2.5 flex flex-wrap items-center justify-between gap-4 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <span className="flex items-center gap-1.5 text-[#1c1e21]">
              <span className="w-4 h-0.5 bg-amber-800 border-b border-dashed border-amber-800 inline-block" />
              DEM Ground
            </span>
            <span className="flex items-center gap-1.5 text-[#1c1e21]">
              <span className="w-4 h-0.5 bg-[#2e8555] inline-block" />
              Design FGL
            </span>
            <span className="flex items-center gap-1.5 text-slate-700">
              <span className="w-3 h-3 bg-rose-500/25 border border-rose-400 inline-block rounded-xs" />
              Cut
            </span>
            <span className="flex items-center gap-1.5 text-slate-700">
              <span className="w-3 h-3 bg-emerald-500/25 border border-emerald-400 inline-block rounded-xs" />
              Fill
            </span>
          </div>

          <div className="flex items-center gap-4 font-mono text-slate-700">
            {hoveredSample ? (
              <>
                <span>STA {formatChainage(hoveredSample.station)}</span>
                <span>DEM {hoveredSample.terrainElevationM !== null ? `${hoveredSample.terrainElevationM.toFixed(2)}m` : '--'}</span>
                <span>FGL {hoveredSample.designElevationM.toFixed(2)}m</span>
                <span>Grade {hoveredSample.gradePct.toFixed(2)}%</span>
                {hoveredSample.terrainElevationM !== null && (
                  <span
                    className={
                      hoveredSample.designElevationM - hoveredSample.terrainElevationM < 0
                        ? 'text-rose-700 font-semibold'
                        : 'text-emerald-700 font-semibold'
                    }
                  >
                    {hoveredSample.designElevationM - hoveredSample.terrainElevationM < 0
                      ? `CUT ${Math.abs(hoveredSample.designElevationM - hoveredSample.terrainElevationM).toFixed(2)}m`
                      : `FILL ${(hoveredSample.designElevationM - hoveredSample.terrainElevationM).toFixed(2)}m`}
                  </span>
                )}
              </>
            ) : (
              <span className="font-sans text-slate-500">Drag PVI triangles vertically/horizontally to adjust grade line</span>
            )}
            <button
              type="button"
              onClick={() => setShowSchedule((s) => !s)}
              className="font-sans px-2.5 py-1 rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 font-medium whitespace-nowrap"
            >
              {showSchedule ? 'Hide Schedule' : 'Show Schedule'}
            </button>
          </div>
        </div>

        {/* K-Value Sight Distance Warning / Status Bar */}
        {verticalCurves.length > 0 && (
          failingCurves.length > 0 ? (
            <div className="bg-rose-50 border-b border-rose-200 px-4 py-2 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-start sm:items-center gap-2 text-rose-900 min-w-0">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5 sm:mt-0" />
                <div>
                  <span className="font-semibold">
                    K-Value Warning ({metadata.designSpeedKmh} km/h · SSD {ssd}m):
                  </span>{' '}
                  <span className="font-mono">
                    {failingCurves
                      .map((vc) => `${vc.label} K=${vc.kValue} < ${vc.minRequiredK} (need L ≥ ${vc.minRequiredLengthM}m)`)
                      .join(' · ')}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={handleFixCurveLengthsForK}
                className="px-3 py-1 rounded bg-rose-700 text-white font-semibold hover:bg-rose-800 transition-colors whitespace-nowrap shrink-0"
              >
                Increase L to Meet Min K
              </button>
            </div>
          ) : (
            <div className="bg-[#e6f6ed]/60 border-b border-[#dadde1] px-4 py-1.5 flex items-center justify-between gap-3 text-xs text-[#205d3b]">
              <span className="flex items-center gap-1.5 font-medium">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#2e8555]" />
                All {verticalCurves.length} vertical curves satisfy minimum K-values for {metadata.designSpeedKmh} km/h (Crest K ≥ {crestMinK}, Sag K ≥ {sagMinK})
              </span>
              <span className="font-mono text-[11px] text-[#525860]">SSD {ssd}m</span>
            </div>
          )
        )}

        {/* 3D Alignment Coordination Banner (Crest-Curve, Max-Grade, Flat-Drainage) */}
        {coordinationFindings.length > 0 && (
          <div className="bg-amber-50/80 border-b border-amber-200 px-4 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              <span className="font-semibold shrink-0">3D Coordination ({coordinationFindings.length}):</span>
              <span className="truncate">
                {coordinationFindings.map((f) => `${f.title} [${f.stationRange}]`).join(' · ')}
              </span>
            </div>
          </div>
        )}

        {/* SVG Profile Viewport */}
        <div className="flex-1 min-h-[320px] bg-white p-4 flex items-center justify-center overflow-hidden">
          {totalLengthM <= 0 ? (
            <div className="text-center text-sm text-slate-500">
              Define a valid horizontal alignment first to view the longitudinal terrain profile.
            </div>
          ) : (
            <svg
              ref={svgRef}
              viewBox={`0 0 ${W} ${H}`}
              onPointerMove={handleSvgPointerMove}
              onPointerUp={handleSvgPointerUp}
              onPointerLeave={() => {
                setDraggingPviId(null);
                setHoverStation(null);
              }}
              className="w-full h-full max-h-full select-none cursor-crosshair border border-slate-200 rounded-md bg-slate-50/40"
            >
              {/* Horizontal Elevation Grid Lines */}
              {yTicks.map((elev) => {
                const y = yScale(elev);
                return (
                  <g key={`y-${elev}`}>
                    <line x1={PAD.left} y1={y} x2={W - PAD.right} y2={y} stroke="#e2e8f0" strokeWidth={1} />
                    <text
                      x={PAD.left - 8}
                      y={y + 3}
                      textAnchor="end"
                      className="fill-slate-500 font-mono text-[10px]"
                    >
                      {elev}m
                    </text>
                  </g>
                );
              })}

              {/* Vertical Chainage Grid Lines */}
              {xTicks.map((st) => {
                const x = xScale(st);
                return (
                  <g key={`x-${st}`}>
                    <line x1={x} y1={PAD.top} x2={x} y2={H - PAD.bottom} stroke="#e2e8f0" strokeWidth={1} />
                    <text
                      x={x}
                      y={H - PAD.bottom + 16}
                      textAnchor="middle"
                      className="fill-slate-500 font-mono text-[10px]"
                    >
                      {formatChainage(st)}
                    </text>
                  </g>
                );
              })}

              {/* Cut & Fill Polygons */}
              {cutFillPolygons.cutPolys.map((d, i) => (
                <path key={`cut-${i}`} d={d} fill="rgba(220, 38, 38, 0.16)" />
              ))}
              {cutFillPolygons.fillPolys.map((d, i) => (
                <path key={`fill-${i}`} d={d} fill="rgba(22, 163, 74, 0.16)" />
              ))}

              {/* PVI Tangent Grade Lines (faint dashed) */}
              {tangentPath && (
                <path d={tangentPath} fill="none" stroke="#94a3b8" strokeWidth={1} strokeDasharray="4 4" />
              )}

              {/* DEM Terrain Ground Line */}
              {terrainPath && (
                <path d={terrainPath} fill="none" stroke="#92400e" strokeWidth={2} strokeDasharray="6 3" />
              )}

              {/* Design FGL Curve */}
              {designPath && <path d={designPath} fill="none" stroke="#2e8555" strokeWidth={2.5} />}

              {/* Vertical Curve BVC / EVC markers */}
              {verticalCurves.map((vc) => (
                <g key={vc.pviId}>
                  <line
                    x1={xScale(vc.bvcStation)}
                    y1={yScale(vc.bvcElevationM) - 8}
                    x2={xScale(vc.bvcStation)}
                    y2={yScale(vc.bvcElevationM) + 8}
                    stroke="#205d3b"
                    strokeWidth={1.5}
                  />
                  <line
                    x1={xScale(vc.evcStation)}
                    y1={yScale(vc.evcElevationM) - 8}
                    x2={xScale(vc.evcStation)}
                    y2={yScale(vc.evcElevationM) + 8}
                    stroke="#205d3b"
                    strokeWidth={1.5}
                  />
                </g>
              ))}

              {/* Interactive PVI Handles */}
              {sortedPvis.map((pvi) => {
                const cx = xScale(pvi.station);
                const cy = yScale(pvi.elevationM);
                const vc = verticalCurves.find((c) => c.pviId === pvi.id);
                const isNonCompliant = Boolean(vc && !vc.compliant);
                return (
                  <g
                    key={pvi.id}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      setDraggingPviId(pvi.id);
                    }}
                    className="cursor-ns-resize"
                  >
                    <polygon
                      points={`${cx},${cy - 7} ${cx + 7},${cy + 5} ${cx - 7},${cy + 5}`}
                      fill={draggingPviId === pvi.id || isNonCompliant ? '#d93025' : '#205d3b'}
                      stroke="#ffffff"
                      strokeWidth={1.5}
                    />
                    <text
                      x={cx}
                      y={cy - 11}
                      textAnchor="middle"
                      className={`font-mono text-[10px] font-semibold ${
                        isNonCompliant ? 'fill-rose-700' : 'fill-[#1c1e21]'
                      }`}
                    >
                      {pvi.label} ({pvi.elevationM.toFixed(1)}m{isNonCompliant ? ` · K<${vc!.minRequiredK}` : ''})
                    </text>
                  </g>
                );
              })}

              {/* Hover Crosshair */}
              {hoveredSample && (
                <g pointerEvents="none">
                  <line
                    x1={xScale(hoveredSample.station)}
                    y1={PAD.top}
                    x2={xScale(hoveredSample.station)}
                    y2={H - PAD.bottom}
                    stroke="#525860"
                    strokeWidth={1}
                    strokeDasharray="2 2"
                  />
                  <circle
                    cx={xScale(hoveredSample.station)}
                    cy={yScale(hoveredSample.designElevationM)}
                    r={4}
                    fill="#2e8555"
                    stroke="#ffffff"
                    strokeWidth={1.5}
                  />
                  {hoveredSample.terrainElevationM !== null && (
                    <circle
                      cx={xScale(hoveredSample.station)}
                      cy={yScale(hoveredSample.terrainElevationM)}
                      r={4}
                      fill="#92400e"
                      stroke="#ffffff"
                      strokeWidth={1.5}
                    />
                  )}
                </g>
              )}

              {/* Axes border */}
              <rect
                x={PAD.left}
                y={PAD.top}
                width={plotW}
                height={plotH}
                fill="none"
                stroke="#dadde1"
                strokeWidth={1}
              />
            </svg>
          )}
        </div>

        {/* Vertical Curve Schedule Table */}
        {showSchedule && (
          <div className="h-48 border-t border-[#dadde1] bg-white overflow-auto shrink-0">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-[#f5f6f7] border-b border-[#dadde1] sticky top-0 text-[#525860] font-medium">
                <tr>
                  <th className="py-2 px-3">PVI</th>
                  <th className="py-2 px-3">Type</th>
                  <th className="py-2 px-3 text-right">PVI Station</th>
                  <th className="py-2 px-3 text-right">PVI Elev (m)</th>
                  <th className="py-2 px-3 text-right">Grade In</th>
                  <th className="py-2 px-3 text-right">Grade Out</th>
                  <th className="py-2 px-3 text-right">|A| (%)</th>
                  <th className="py-2 px-3 text-right">Curve L (m)</th>
                  <th className="py-2 px-3 text-right">K (m/%)</th>
                  <th className="py-2 px-3 text-right">Min K</th>
                  <th className="py-2 px-3">SSD Check</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono">
                {verticalCurves.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="py-6 text-center font-sans text-slate-500">
                      Add an intermediate PVI to design parabolic crest or sag vertical curves.
                    </td>
                  </tr>
                ) : (
                  verticalCurves.map((vc) => (
                    <tr key={vc.pviId} className="hover:bg-slate-50">
                      <td className="py-2 px-3 font-semibold text-slate-900">{vc.label}</td>
                      <td className="py-2 px-3 font-sans text-slate-700">{vc.curveType}</td>
                      <td className="py-2 px-3 text-right">{formatChainage(vc.pviStation)}</td>
                      <td className="py-2 px-3 text-right">{vc.pviElevationM.toFixed(2)}</td>
                      <td className="py-2 px-3 text-right">{vc.gradeInPct.toFixed(2)}%</td>
                      <td className="py-2 px-3 text-right">{vc.gradeOutPct.toFixed(2)}%</td>
                      <td className="py-2 px-3 text-right">{vc.gradeChangePct.toFixed(2)}%</td>
                      <td className="py-2 px-3 text-right">{vc.curveLengthM.toFixed(0)}</td>
                      <td className="py-2 px-3 text-right">{vc.kValue.toFixed(1)}</td>
                      <td className="py-2 px-3 text-right">{vc.minRequiredK.toFixed(1)}</td>
                      <td className="py-2 px-3 font-sans">
                        {vc.compliant ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Pass (SSD {vc.sightDistanceM}m)
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-rose-700 font-medium">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            Need L ≥ {vc.minRequiredLengthM}m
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
      </div>
    </div>
  );
};
