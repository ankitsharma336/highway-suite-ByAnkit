import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  Grid,
  Maximize,
  Plus,
  Trash2,
} from 'lucide-react';
import { createPavementStackPreset, type PavementStackPresetId } from '../data/presets';
import {
  formatChainage,
  getEffectivePavementThicknessM,
  interpolateTerrainElevation,
} from '../engine/highwayEngine';
import type {
  CrossSectionTemplate,
  PavementLayer,
  ProjectMetadata,
  StationCrossSectionResult,
  StructureZone,
} from '../types/highway';
import { NumericInput } from './NumericInput';

interface CrossSectionWorkspaceProps {
  metadata: ProjectMetadata;
  totalLengthM: number;
  template: CrossSectionTemplate;
  onChangeTemplate: (patch: Partial<CrossSectionTemplate>) => void;
  structures: StructureZone[];
  onChangeStructures: (next: StructureZone[]) => void;
  crossSections: StationCrossSectionResult[];
  onProceedToReport: () => void;
}

export const CrossSectionWorkspace: React.FC<CrossSectionWorkspaceProps> = ({
  metadata,
  totalLengthM,
  template,
  onChangeTemplate,
  structures,
  onChangeStructures,
  crossSections,
  onProceedToReport,
}) => {
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [viewMode, setViewMode] = useState<'single' | 'sheet'>('single');

  const safeIdx = Math.max(0, Math.min(crossSections.length - 1, selectedIdx));
  const activeCs = crossSections[safeIdx] ?? null;

  const layers: PavementLayer[] = template.pavementLayers ?? [];
  const effectivePavM = getEffectivePavementThicknessM(template);

  const specialStations = useMemo(() => {
    if (crossSections.length === 0) return { maxCutIdx: 0, maxFillIdx: 0, maxSuperIdx: 0 };
    let maxCutIdx = 0;
    let maxFillIdx = 0;
    let maxSuperIdx = 0;
    crossSections.forEach((cs, idx) => {
      if (cs.cutAreaM2 > crossSections[maxCutIdx].cutAreaM2) maxCutIdx = idx;
      if (cs.fillAreaM2 > crossSections[maxFillIdx].fillAreaM2) maxFillIdx = idx;
      if (cs.superelevationPct > crossSections[maxSuperIdx].superelevationPct) maxSuperIdx = idx;
    });
    return { maxCutIdx, maxFillIdx, maxSuperIdx };
  }, [crossSections]);

  const rowExceedCount = useMemo(
    () => crossSections.filter((c) => c.rowExceeded).length,
    [crossSections]
  );

  const handleUpdateLayer = (id: string, patch: Partial<PavementLayer>) => {
    const nextLayers = layers.map((l) => (l.id === id ? { ...l, ...patch } : l));
    const sumMm = nextLayers.reduce((acc, l) => acc + Math.max(0, l.thicknessMm), 0);
    onChangeTemplate({
      pavementLayers: nextLayers,
      pavementThicknessM: Number((sumMm / 1000).toFixed(3)),
    });
  };

  const handleAddLayer = () => {
    const nextLayers: PavementLayer[] = [
      ...layers,
      {
        id: `layer-${Date.now()}`,
        name: 'Capping / Stabilized Subgrade',
        thicknessMm: 150,
        color: '#cbd5e1',
        unitRatePerM3: metadata.designStandard === 'IRC' ? 1200 : 28,
      },
    ];
    const sumMm = nextLayers.reduce((acc, l) => acc + Math.max(0, l.thicknessMm), 0);
    onChangeTemplate({
      pavementLayers: nextLayers,
      pavementThicknessM: Number((sumMm / 1000).toFixed(3)),
    });
  };

  const handleRemoveLayer = (id: string) => {
    if (layers.length <= 1) return;
    const nextLayers = layers.filter((l) => l.id !== id);
    const sumMm = nextLayers.reduce((acc, l) => acc + Math.max(0, l.thicknessMm), 0);
    onChangeTemplate({
      pavementLayers: nextLayers,
      pavementThicknessM: Number((sumMm / 1000).toFixed(3)),
    });
  };

  const handleApplyPavementStack = (presetId: PavementStackPresetId) => {
    const nextLayers = createPavementStackPreset(presetId, metadata.designStandard);
    const sumMm = nextLayers.reduce((acc, l) => acc + Math.max(0, l.thicknessMm), 0);
    onChangeTemplate({
      pavementLayers: nextLayers,
      pavementThicknessM: Number((sumMm / 1000).toFixed(3)),
    });
  };

  const handleAddStructure = (type: StructureZone['type']) => {
    const mid = Math.round((totalLengthM || 800) / 2);
    const halfSpan = type === 'Bridge' ? 50 : type === 'Retaining Wall' ? 60 : 12;
    const fromStation = Math.max(0, mid - halfSpan);
    const toStation = Math.min(Math.round(totalLengthM || 800), mid + halfSpan);
    const newZone: StructureZone = {
      id: `str-${Date.now()}`,
      name: `${type} #${structures.length + 1}`,
      type,
      fromStation,
      toStation,
      ...(type === 'Retaining Wall'
        ? { wallSide: 'Right' as const, wallOffsetM: 7.0 }
        : type === 'Box Culvert'
          ? { culvertOpeningAreaM2: 6 }
          : {}),
    };
    onChangeStructures([...structures, newZone]);
  };

  const handleUpdateStructure = (id: string, patch: Partial<StructureZone>) => {
    onChangeStructures(structures.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  };

  const handleRemoveStructure = (id: string) => {
    onChangeStructures(structures.filter((s) => s.id !== id));
  };

  const renderCrossSectionSvg = (cs: StationCrossSectionResult, compact = false) => {
    const W = compact ? 380 : 940;
    const H = compact ? 210 : 440;
    const PAD = compact
      ? { top: 18, right: 16, bottom: 26, left: 40 }
      : { top: 28, right: 36, bottom: 44, left: 62 };
    const plotW = W - PAD.left - PAD.right;
    const plotH = H - PAD.top - PAD.bottom;

    const halfViewX = Math.max(
      24,
      Math.ceil(Math.max(Math.abs(cs.leftCatchOffsetM), Math.abs(cs.rightCatchOffsetM), metadata.rowWidthM / 2) + 4)
    );
    const allElevs = [
      ...cs.terrainProfile.map((p) => p.elevationM),
      ...cs.designProfile.map((p) => p.elevationM),
      cs.subgradeElevM,
    ];
    const minE = Math.min(...allElevs) - 2.5;
    const maxE = Math.max(...allElevs) + 2.5;

    const xScale = (off: number) => PAD.left + ((off + halfViewX) / (2 * halfViewX)) * plotW;
    const yScale = (elev: number) => PAD.top + plotH - ((elev - minE) / Math.max(1, maxE - minE)) * plotH;

    const terrainPts = cs.terrainProfile.filter((p) => p.offsetM >= -halfViewX && p.offsetM <= halfViewX);
    const terrainPath = terrainPts
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${xScale(p.offsetM).toFixed(1)} ${yScale(p.elevationM).toFixed(1)}`)
      .join(' ');

    const terrainAreaPath =
      terrainPts.length >= 2
        ? `${terrainPath} L ${xScale(terrainPts[terrainPts.length - 1].offsetM).toFixed(1)} ${(H - PAD.bottom).toFixed(1)} L ${xScale(terrainPts[0].offsetM).toFixed(1)} ${(H - PAD.bottom).toFixed(1)} Z`
        : '';

    const designPath = cs.designProfile
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${xScale(p.offsetM).toFixed(1)} ${yScale(p.elevationM).toFixed(1)}`)
      .join(' ');

    const minCatch = Math.min(cs.leftCatchOffsetM, cs.rightCatchOffsetM);
    const maxCatch = Math.max(cs.leftCatchOffsetM, cs.rightCatchOffsetM);
    const cutShades: string[] = [];
    const fillShades: string[] = [];

    if (!compact && cs.structureType !== 'Bridge') {
      const sortedDesign = [...cs.designProfile].sort((a, b) => a.offsetM - b.offsetM);
      const interpDesign = (off: number) => interpolateTerrainElevation(sortedDesign, off);
      const step = 0.5;
      for (let x = minCatch; x < maxCatch; x += step) {
        const x2 = Math.min(maxCatch, x + step);
        const t1 = interpolateTerrainElevation(cs.terrainProfile, x);
        const t2 = interpolateTerrainElevation(cs.terrainProfile, x2);
        const d1 = interpDesign(x);
        const d2 = interpDesign(x2);
        const sx1 = xScale(x).toFixed(1);
        const sx2 = xScale(x2).toFixed(1);
        if ((t1 + t2) / 2 > (d1 + d2) / 2) {
          cutShades.push(
            `M ${sx1} ${yScale(t1).toFixed(1)} L ${sx2} ${yScale(t2).toFixed(1)} L ${sx2} ${yScale(d2).toFixed(1)} L ${sx1} ${yScale(d1).toFixed(1)} Z`
          );
        } else {
          fillShades.push(
            `M ${sx1} ${yScale(d1).toFixed(1)} L ${sx2} ${yScale(d2).toFixed(1)} L ${sx2} ${yScale(t2).toFixed(1)} L ${sx1} ${yScale(t1).toFixed(1)} Z`
          );
        }
      }
    }

    // Multi-layer Pavement polygons (split around median on 4/6-lane divided highways)
    const isDivided = template.lanes > 2 && template.medianWidthM > 0;
    const pavRibbons: Array<typeof cs.designProfile> = isDivided
      ? [
          cs.designProfile.filter((v) => (v.part === 'lane' || v.part === 'shoulder' || v.part === 'median') && v.offsetM < 0),
          cs.designProfile.filter((v) => (v.part === 'lane' || v.part === 'shoulder' || v.part === 'median') && v.offsetM > 0),
        ]
      : [cs.designProfile.filter((v) => v.part === 'lane' || v.part === 'shoulder' || v.part === 'median')];

    const pavLayerPolys: Array<{ color: string; path: string }> = [];
    if (cs.structureType !== 'Bridge' && cs.pavementBottomProfile.length >= 2) {
      for (const pavTop of pavRibbons) {
        if (pavTop.length < 2) continue;
        if (layers.length > 0 && effectivePavM > 0) {
          let accumDepth = 0;
          for (const layer of layers) {
            const dTop = accumDepth;
            const dBot = accumDepth + Math.max(0, layer.thicknessMm) / 1000;
            accumDepth = dBot;
            const upper = pavTop.map((v) => ({ offsetM: v.offsetM, elevationM: v.elevationM - dTop }));
            const lower = [...pavTop].reverse().map((v) => ({ offsetM: v.offsetM, elevationM: v.elevationM - dBot }));
            const path = [
              ...upper.map((v, i) => `${i === 0 ? 'M' : 'L'} ${xScale(v.offsetM).toFixed(1)} ${yScale(v.elevationM).toFixed(1)}`),
              ...lower.map((v) => `L ${xScale(v.offsetM).toFixed(1)} ${yScale(v.elevationM).toFixed(1)}`),
              'Z',
            ].join(' ');
            pavLayerPolys.push({ color: layer.color, path });
          }
        } else {
          const upper = pavTop;
          const lower = [...pavTop].reverse().map((v) => ({ offsetM: v.offsetM, elevationM: v.elevationM - effectivePavM }));
          const path = [
            ...upper.map((v, i) => `${i === 0 ? 'M' : 'L'} ${xScale(v.offsetM).toFixed(1)} ${yScale(v.elevationM).toFixed(1)}`),
            ...lower.map((v) => `L ${xScale(v.offsetM).toFixed(1)} ${yScale(v.elevationM).toFixed(1)}`),
            'Z',
          ].join(' ');
          pavLayerPolys.push({ color: '#334155', path });
        }
      }
    }

    const xTicks = compact ? [-20, 0, 20] : [-30, -20, -10, 0, 10, 20, 30].filter((v) => Math.abs(v) <= halfViewX);
    const yStep = maxE - minE > 24 ? 5 : maxE - minE > 10 ? 2 : 1;
    const yTicks: number[] = [];
    for (let e = Math.ceil(minE / yStep) * yStep; e <= maxE; e += yStep) {
      yTicks.push(e);
    }

    const halfRow = metadata.rowWidthM / 2;
    const halfMedian = template.lanes > 2 ? template.medianWidthM / 2 : 0;

    // Horizontal sightline marker inside curve using exact station turnDirection and halfMedian
    const sightOffsetSign = cs.turnDirection === 'Right' ? 1 : cs.turnDirection === 'Left' ? -1 : 0;
    const sightOriginX = sightOffsetSign * (halfMedian + Math.max(0, (template.lanes / 2 - 0.5) * template.laneWidthM));
    const sightX =
      sightOffsetSign !== 0 && cs.requiredSightOffsetM > 0.2
        ? sightOriginX + sightOffsetSign * cs.requiredSightOffsetM
        : null;

    return (
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-full border border-slate-200 rounded-md bg-white select-none"
      >
        {yTicks.map((e) => (
          <g key={`ye-${e}`}>
            <line x1={PAD.left} y1={yScale(e)} x2={W - PAD.right} y2={yScale(e)} stroke="#f1f5f9" strokeWidth={1} />
            <text x={PAD.left - 6} y={yScale(e) + 3} textAnchor="end" className="fill-slate-500 font-mono text-[10px]">
              {e.toFixed(0)}m
            </text>
          </g>
        ))}

        {xTicks.map((off) => (
          <g key={`xo-${off}`}>
            <line
              x1={xScale(off)}
              y1={PAD.top}
              x2={xScale(off)}
              y2={H - PAD.bottom}
              stroke={off === 0 ? '#cbd5e1' : '#f1f5f9'}
              strokeWidth={off === 0 ? 1.5 : 1}
              strokeDasharray={off === 0 ? '4 3' : undefined}
            />
            <text x={xScale(off)} y={H - PAD.bottom + 14} textAnchor="middle" className="fill-slate-500 font-mono text-[10px]">
              {off === 0 ? 'CL' : `${off > 0 ? '+' : ''}${off}m`}
            </text>
          </g>
        ))}

        {!compact && halfRow <= halfViewX && (
          <>
            <line x1={xScale(-halfRow)} y1={PAD.top} x2={xScale(-halfRow)} y2={H - PAD.bottom} stroke="#94a3b8" strokeWidth={1} strokeDasharray="3 3" />
            <line x1={xScale(halfRow)} y1={PAD.top} x2={xScale(halfRow)} y2={H - PAD.bottom} stroke="#94a3b8" strokeWidth={1} strokeDasharray="3 3" />
            <text x={xScale(-halfRow) + 4} y={PAD.top + 12} className="fill-slate-500 font-mono text-[9px]">
              ROW -{halfRow}m
            </text>
            <text x={xScale(halfRow) - 4} y={PAD.top + 12} textAnchor="end" className="fill-slate-500 font-mono text-[9px]">
              ROW +{halfRow}m
            </text>
          </>
        )}

        {terrainAreaPath && <path d={terrainAreaPath} fill="rgba(180, 130, 80, 0.08)" />}
        {cutShades.map((d, i) => (
          <path key={`cs-${i}`} d={d} fill="rgba(220, 38, 38, 0.18)" />
        ))}
        {fillShades.map((d, i) => (
          <path key={`fs-${i}`} d={d} fill="rgba(22, 163, 74, 0.18)" />
        ))}
        {terrainPath && (
          <path d={terrainPath} fill="none" stroke="#92400e" strokeWidth={compact ? 1.5 : 2} strokeDasharray="5 3" />
        )}

        {/* Stacked Pavement Structural Layers */}
        {pavLayerPolys.map((poly, i) => (
          <path key={`pav-${i}`} d={poly.path} fill={poly.color} stroke="#0f172a" strokeWidth={0.6} />
        ))}

        {/* Bridge Deck Girder Box when inside Bridge Zone */}
        {cs.structureType === 'Bridge' && (
          <path d={`${designPath} Z`} fill="#cbd5e1" stroke="#334155" strokeWidth={1.5} />
        )}

        {/* Design Roadway + Slopes / Benches / Retaining Walls */}
        {designPath && (
          <path d={designPath} fill="none" stroke="#2e8555" strokeWidth={compact ? 1.75 : 2.5} />
        )}

        {/* Retaining Wall highlight */}
        {!compact && cs.structureType === 'Retaining Wall' && (
          <>
            {cs.retainingWallLeftM !== null && (
              <line
                x1={xScale(cs.leftCatchOffsetM)}
                y1={yScale(cs.leftCatchElevM)}
                x2={xScale(cs.leftCatchOffsetM)}
                y2={yScale(cs.leftCatchElevM + cs.retainingWallLeftM)}
                stroke="#475569"
                strokeWidth={5}
              />
            )}
            {cs.retainingWallRightM !== null && (
              <line
                x1={xScale(cs.rightCatchOffsetM)}
                y1={yScale(cs.rightCatchElevM)}
                x2={xScale(cs.rightCatchOffsetM)}
                y2={yScale(cs.rightCatchElevM + cs.retainingWallRightM)}
                stroke="#475569"
                strokeWidth={5}
              />
            )}
          </>
        )}

        {/* Horizontal Sightline Eye Envelope */}
        {!compact && sightX !== null && Math.abs(sightX) <= halfViewX && (
          <g>
            <line
              x1={xScale(sightOriginX)}
              y1={yScale(cs.designFglM + (metadata.designStandard === 'IRC' ? 1.2 : 1.08))}
              x2={xScale(sightX)}
              y2={yScale(cs.designFglM + (metadata.designStandard === 'IRC' ? 1.2 : 1.08))}
              stroke={cs.sightlineObstructed ? '#dc2626' : '#0284c7'}
              strokeWidth={1.5}
              strokeDasharray="4 3"
            />
            <circle
              cx={xScale(sightX)}
              cy={yScale(cs.designFglM + (metadata.designStandard === 'IRC' ? 1.2 : 1.08))}
              r={3.5}
              fill={cs.sightlineObstructed ? '#dc2626' : '#0284c7'}
            />
            <text
              x={xScale(sightX)}
              y={yScale(cs.designFglM + (metadata.designStandard === 'IRC' ? 1.2 : 1.08)) - 7}
              textAnchor="middle"
              className={`font-mono text-[10px] font-semibold ${cs.sightlineObstructed ? 'fill-rose-700' : 'fill-sky-700'}`}
            >
              HSO M={cs.requiredSightOffsetM.toFixed(1)}m
            </text>
          </g>
        )}

        {!compact && cs.structureType !== 'Bridge' && (
          <>
            <circle
              cx={xScale(cs.leftCatchOffsetM)}
              cy={yScale(cs.leftCatchElevM)}
              r={4}
              fill={cs.rowExceeded ? '#d93025' : '#1c1e21'}
              stroke="#ffffff"
              strokeWidth={1.5}
            />
            <circle
              cx={xScale(cs.rightCatchOffsetM)}
              cy={yScale(cs.rightCatchElevM)}
              r={4}
              fill={cs.rowExceeded ? '#d93025' : '#1c1e21'}
              stroke="#ffffff"
              strokeWidth={1.5}
            />
            <text
              x={xScale(cs.leftCatchOffsetM)}
              y={yScale(cs.leftCatchElevM) - 8}
              textAnchor="middle"
              className="fill-[#1c1e21] font-mono text-[10px] font-semibold"
            >
              L Catch {cs.leftCatchOffsetM.toFixed(1)}m
            </text>
            <text
              x={xScale(cs.rightCatchOffsetM)}
              y={yScale(cs.rightCatchElevM) - 8}
              textAnchor="middle"
              className="fill-[#1c1e21] font-mono text-[10px] font-semibold"
            >
              R Catch +{cs.rightCatchOffsetM.toFixed(1)}m
            </text>
          </>
        )}

        <rect x={PAD.left} y={PAD.top} width={plotW} height={plotH} fill="none" stroke="#dadde1" strokeWidth={1} />
      </svg>
    );
  };

  return (
    <div className="flex flex-1 min-h-0 flex-col lg:flex-row">
      {/* Left Cross-Section, Benching, Pavement Layers & Structure Zones Sidebar */}
      <aside className="w-full lg:w-[375px] shrink-0 bg-white border-b lg:border-b-0 lg:border-r border-[#dadde1] flex flex-col min-h-0 overflow-y-auto">
        <div className="p-4 border-b border-[#dadde1] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#1c1e21]">Typical Roadway Template</h2>
            <label className="inline-flex items-center gap-1.5 text-xs text-[#525860] cursor-pointer">
              <input
                type="checkbox"
                checked={template.applyCurveWidening ?? true}
                onChange={(e) => onChangeTemplate({ applyCurveWidening: e.target.checked })}
                className="accent-[#2e8555]"
              />
              Curve Widening
            </label>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs text-slate-600 mb-1">Carriageway Lanes</label>
              <select
                value={template.lanes}
                onChange={(e) => {
                  const lanes = Number(e.target.value) as 2 | 4 | 6;
                  onChangeTemplate({
                    lanes,
                    medianWidthM: lanes === 2 ? 0 : Math.max(3.0, template.medianWidthM || 3.6),
                  });
                }}
                className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono text-slate-900"
              >
                <option value={2}>2-Lane Undivided</option>
                <option value={4}>4-Lane Divided</option>
                <option value={6}>6-Lane Divided</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Lane Width (m)</label>
              <NumericInput
                step="any"
                min={3.0}
                max={4.5}
                value={template.laneWidthM}
                onCommit={(val) => onChangeTemplate({ laneWidthM: val })}
                className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Shoulder Width (m)</label>
              <NumericInput
                step="any"
                min={0.5}
                max={4.0}
                value={template.shoulderWidthM}
                onCommit={(val) => onChangeTemplate({ shoulderWidthM: val })}
                className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Median Width (m)</label>
              <NumericInput
                step="any"
                min={0}
                max={12}
                disabled={template.lanes === 2}
                value={template.medianWidthM}
                onCommit={(val) => onChangeTemplate({ medianWidthM: val })}
                className="w-full rounded-md border border-slate-300 bg-white disabled:bg-slate-100 px-2 py-1.5 text-xs font-mono text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Normal Crown (%)</label>
              <NumericInput
                step="any"
                min={1.5}
                max={4.0}
                value={template.normalCrownPct}
                onCommit={(val) => onChangeTemplate({ normalCrownPct: val })}
                className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Verge Width (m)</label>
              <NumericInput
                step="any"
                min={0}
                max={3.0}
                value={template.vergeWidthM}
                onCommit={(val) => onChangeTemplate({ vergeWidthM: val })}
                className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono text-slate-900"
              />
            </div>
          </div>
        </div>

        {/* Slopes, Benching & Compound Rock Slope */}
        <div className="p-4 border-b border-[#dadde1] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#1c1e21]">Slopes, Benching &amp; Rock</h2>
            <label className="inline-flex items-center gap-1.5 text-xs text-[#525860] cursor-pointer">
              <input
                type="checkbox"
                checked={template.enableBenching ?? false}
                onChange={(e) => onChangeTemplate({ enableBenching: e.target.checked })}
                className="accent-[#2e8555]"
              />
              Enable Benches
            </label>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs text-slate-600 mb-1">Soil Cut Slope (H:1V)</label>
              <NumericInput
                step="any"
                min={0.25}
                max={4.0}
                value={template.cutSlopeHV}
                onCommit={(val) => onChangeTemplate({ cutSlopeHV: val })}
                className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Fill Slope (H:1V)</label>
              <NumericInput
                step="any"
                min={1.0}
                max={6.0}
                value={template.fillSlopeHV}
                onCommit={(val) => onChangeTemplate({ fillSlopeHV: val })}
                className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Rock Cut Slope (H:1V)</label>
              <NumericInput
                step="any"
                min={0.2}
                max={2.0}
                value={template.rockCutSlopeHV ?? 0.5}
                onCommit={(val) => onChangeTemplate({ rockCutSlopeHV: val })}
                className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Soil Depth to Rock (m)</label>
              <NumericInput
                step="any"
                min={0.5}
                max={20}
                value={template.soilOverburdenDepthM ?? 3.0}
                onCommit={(val) => onChangeTemplate({ soilOverburdenDepthM: val })}
                className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Ditch Width (m)</label>
              <NumericInput
                step="any"
                min={0}
                max={3.0}
                value={template.ditchWidthM}
                onCommit={(val) => onChangeTemplate({ ditchWidthM: val })}
                className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Ditch Depth (m)</label>
              <NumericInput
                step="any"
                min={0}
                max={1.5}
                value={template.ditchDepthM}
                onCommit={(val) => onChangeTemplate({ ditchDepthM: val })}
                className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono text-slate-900"
              />
            </div>
            {(template.enableBenching ?? false) && (
              <>
                <div>
                  <label className="block text-xs text-slate-600 mb-1">Cut Bench Int / W (m)</label>
                  <div className="flex gap-1">
                    <NumericInput
                      step="any"
                      min={4}
                      max={20}
                      value={template.cutBenchIntervalM ?? 8}
                      onCommit={(val) => onChangeTemplate({ cutBenchIntervalM: val })}
                      className="w-1/2 rounded-md border border-slate-300 bg-white px-1.5 py-1 text-xs font-mono"
                    />
                    <NumericInput
                      step="any"
                      min={1}
                      max={6}
                      value={template.cutBenchWidthM ?? 2.5}
                      onCommit={(val) => onChangeTemplate({ cutBenchWidthM: val })}
                      className="w-1/2 rounded-md border border-slate-300 bg-white px-1.5 py-1 text-xs font-mono"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs text-slate-600 mb-1">Fill Bench Int / W (m)</label>
                  <div className="flex gap-1">
                    <NumericInput
                      step="any"
                      min={4}
                      max={20}
                      value={template.fillBenchIntervalM ?? 8}
                      onCommit={(val) => onChangeTemplate({ fillBenchIntervalM: val })}
                      className="w-1/2 rounded-md border border-slate-300 bg-white px-1.5 py-1 text-xs font-mono"
                    />
                    <NumericInput
                      step="any"
                      min={1}
                      max={6}
                      value={template.fillBenchWidthM ?? 2.0}
                      onCommit={(val) => onChangeTemplate({ fillBenchWidthM: val })}
                      className="w-1/2 rounded-md border border-slate-300 bg-white px-1.5 py-1 text-xs font-mono"
                    />
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Multi-Layer Pavement Structure */}
        <div className="p-4 border-b border-[#dadde1] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[#1c1e21]">Multi-Layer Pavement</h2>
              <span className="text-[11px] font-mono text-[#525860]">
                Total Box: {(effectivePavM * 1000).toFixed(0)} mm ({effectivePavM.toFixed(2)} m)
              </span>
            </div>
            <button
              type="button"
              onClick={handleAddLayer}
              className="px-2 py-1 text-xs font-medium rounded border border-[#dadde1] bg-white hover:bg-[#f5f6f7] flex items-center gap-1"
            >
              <Plus className="w-3 h-3" /> Layer
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => handleApplyPavementStack('irc37-flexible')}
              className="px-2 py-0.5 text-[11px] rounded border border-[#dadde1] bg-[#f5f6f7] hover:bg-[#e6f6ed] text-[#1c1e21]"
            >
              IRC:37 Flexible
            </button>
            <button
              type="button"
              onClick={() => handleApplyPavementStack('irc58-rigid')}
              className="px-2 py-0.5 text-[11px] rounded border border-[#dadde1] bg-[#f5f6f7] hover:bg-[#e6f6ed] text-[#1c1e21]"
            >
              IRC:58 Rigid PQC
            </button>
            <button
              type="button"
              onClick={() => handleApplyPavementStack('ircsp72-rural')}
              className="px-2 py-0.5 text-[11px] rounded border border-[#dadde1] bg-[#f5f6f7] hover:bg-[#e6f6ed] text-[#1c1e21]"
            >
              IRC:SP:72 Hill/Rural
            </button>
          </div>
          <div className="divide-y divide-[#ebedf0] border border-[#dadde1] rounded-md">
            {layers.map((layer) => (
              <div key={layer.id} className="p-2 flex items-center gap-2 text-xs">
                <span className="w-2.5 h-2.5 rounded-xs shrink-0" style={{ backgroundColor: layer.color }} />
                <input
                  type="text"
                  value={layer.name}
                  onChange={(e) => handleUpdateLayer(layer.id, { name: e.target.value })}
                  className="flex-1 min-w-0 bg-transparent text-xs text-[#1c1e21] focus:outline-none border-b border-transparent focus:border-[#2e8555]"
                />
                <div className="w-16 shrink-0">
                  <NumericInput
                    min={10}
                    max={600}
                    step={5}
                    value={layer.thicknessMm}
                    onCommit={(val) => handleUpdateLayer(layer.id, { thicknessMm: val })}
                    className="w-full rounded border border-[#dadde1] px-1.5 py-0.5 text-right text-xs font-mono"
                  />
                </div>
                <span className="text-[11px] font-mono text-[#525860]">mm</span>
                {layers.length > 1 && (
                  <button
                    type="button"
                    onClick={() => handleRemoveLayer(layer.id)}
                    className="p-0.5 text-slate-400 hover:text-rose-600"
                    title="Remove layer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Bridges, Culverts & Retaining Wall Zones */}
        <div className="p-4 border-b border-[#dadde1] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#1c1e21]">Structures ({structures.length})</h2>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => handleAddStructure('Bridge')}
                className="px-2 py-0.5 text-[11px] font-medium rounded border border-[#dadde1] bg-white hover:bg-[#f5f6f7]"
              >
                + Bridge
              </button>
              <button
                type="button"
                onClick={() => handleAddStructure('Box Culvert')}
                className="px-2 py-0.5 text-[11px] font-medium rounded border border-[#dadde1] bg-white hover:bg-[#f5f6f7]"
              >
                + Culvert
              </button>
              <button
                type="button"
                onClick={() => handleAddStructure('Retaining Wall')}
                className="px-2 py-0.5 text-[11px] font-medium rounded border border-[#dadde1] bg-white hover:bg-[#f5f6f7]"
              >
                + Wall
              </button>
            </div>
          </div>

          {structures.length === 0 ? (
            <p className="text-[11px] text-[#525860]">
              No bridge, culvert, or retaining wall exclusions defined along this corridor.
            </p>
          ) : (
            <div className="divide-y divide-[#ebedf0] border border-[#dadde1] rounded-md">
              {structures.map((st) => (
                <div key={st.id} className="p-2 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-semibold text-[#205d3b]">{st.type}</span>
                    <input
                      type="text"
                      value={st.name}
                      onChange={(e) => handleUpdateStructure(st.id, { name: e.target.value })}
                      className="flex-1 min-w-0 text-xs font-medium text-[#1c1e21] bg-transparent border-b border-transparent focus:border-[#2e8555] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => handleRemoveStructure(st.id)}
                      className="p-0.5 text-slate-400 hover:text-rose-600"
                      title="Delete structure"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] text-[#525860]">From Sta (m)</label>
                      <NumericInput
                        min={0}
                        max={Math.round(totalLengthM || 5000)}
                        step={5}
                        value={st.fromStation}
                        onCommit={(val) => handleUpdateStructure(st.id, { fromStation: val })}
                        className="w-full rounded border border-[#dadde1] px-1.5 py-0.5 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-[#525860]">To Sta (m)</label>
                      <NumericInput
                        min={0}
                        max={Math.round(totalLengthM || 5000)}
                        step={5}
                        value={st.toStation}
                        onCommit={(val) => handleUpdateStructure(st.id, { toStation: val })}
                        className="w-full rounded border border-[#dadde1] px-1.5 py-0.5 text-xs font-mono"
                      />
                    </div>
                  </div>
                  {st.type === 'Retaining Wall' && (
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] text-[#525860]">Wall Side</label>
                        <select
                          value={st.wallSide ?? 'Right'}
                          onChange={(e) => handleUpdateStructure(st.id, { wallSide: e.target.value as 'Left' | 'Right' | 'Both' })}
                          className="w-full rounded border border-[#dadde1] px-1.5 py-0.5 text-xs bg-white"
                        >
                          <option value="Left">Left</option>
                          <option value="Right">Right</option>
                          <option value="Both">Both Sides</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] text-[#525860]">Offset (m)</label>
                        <NumericInput
                          step="any"
                          min={4}
                          max={25}
                          value={st.wallOffsetM ?? 6.5}
                          onCommit={(val) => handleUpdateStructure(st.id, { wallOffsetM: val })}
                          className="w-full rounded border border-[#dadde1] px-1.5 py-0.5 text-xs font-mono"
                        />
                      </div>
                    </div>
                  )}
                  {st.type === 'Box Culvert' && (
                    <div>
                      <label className="block text-[10px] text-[#525860]">Barrel Vent Area Deducted (m²)</label>
                      <NumericInput
                        step="any"
                        min={1}
                        max={40}
                        value={st.culvertOpeningAreaM2 ?? 6}
                        onCommit={(val) => handleUpdateStructure(st.id, { culvertOpeningAreaM2: val })}
                        className="w-full rounded border border-[#dadde1] px-1.5 py-0.5 text-xs font-mono"
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Soil Parameters */}
        <div className="p-4 space-y-3">
          <h2 className="text-sm font-semibold text-[#1c1e21]">Earthwork Soil Factors</h2>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">Compaction</label>
              <NumericInput
                step="any"
                min={0.6}
                max={1.2}
                value={template.shrinkageFactor}
                onCommit={(val) => onChangeTemplate({ shrinkageFactor: val })}
                className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">Rock Cut (%)</label>
              <NumericInput
                step={1}
                min={0}
                max={100}
                value={template.rockCutRatioPct}
                onCommit={(val) => onChangeTemplate({ rockCutRatioPct: val })}
                className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">Strip (m)</label>
              <NumericInput
                step="any"
                min={0}
                max={0.5}
                value={template.topsoilStripDepthM}
                onCommit={(val) => onChangeTemplate({ topsoilStripDepthM: val })}
                className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-mono"
              />
            </div>
          </div>

          <div className="pt-2 text-xs text-slate-600 space-y-1 border-t border-slate-100">
            <div className="flex justify-between">
              <span>Base Formation Width</span>
              <span className="font-mono font-semibold text-slate-900">
                {(
                  template.lanes * template.laneWidthM +
                  template.medianWidthM +
                  2 * (template.shoulderWidthM + template.vergeWidthM)
                ).toFixed(2)}{' '}
                m
              </span>
            </div>
            <div className="flex justify-between">
              <span>Stations Exceeding ROW</span>
              <span className={`font-mono font-semibold ${rowExceedCount > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                {rowExceedCount} / {crossSections.length}
              </span>
            </div>
          </div>
        </div>

        <div className="p-4 border-t border-[#dadde1] bg-[#f5f6f7]">
          <button
            type="button"
            onClick={onProceedToReport}
            className="w-full py-2 px-4 rounded-md bg-[#2e8555] text-white text-xs font-semibold hover:bg-[#29784c] transition-colors"
          >
            View Earthwork BOQ &amp; DPR
          </button>
        </div>
      </aside>

      {/* Main Cross-Section Viewport */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-[#f5f6f7]">
        <div className="bg-white border-b border-[#dadde1] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedIdx((i) => Math.max(0, i - 1))}
              disabled={safeIdx === 0 || viewMode === 'sheet'}
              className="p-1.5 rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              title="Previous Station"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <select
              value={safeIdx}
              onChange={(e) => {
                setSelectedIdx(Number(e.target.value));
                setViewMode('single');
              }}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono text-slate-900"
            >
              {crossSections.map((cs, idx) => (
                <option key={cs.station} value={idx}>
                  STA {formatChainage(cs.station)} ·{' '}
                  {cs.structureType === 'Bridge'
                    ? 'BRIDGE'
                    : cs.cutAreaM2 > cs.fillAreaM2
                      ? `CUT ${cs.cutAreaM2}m²`
                      : `FILL ${cs.fillAreaM2}m²`}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setSelectedIdx((i) => Math.min(crossSections.length - 1, i + 1))}
              disabled={safeIdx >= crossSections.length - 1 || viewMode === 'sheet'}
              className="p-1.5 rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              title="Next Station"
            >
              <ChevronRight className="w-4 h-4" />
            </button>

            <div className="hidden xl:flex items-center gap-1.5 ml-2">
              <button
                type="button"
                onClick={() => {
                  setSelectedIdx(specialStations.maxCutIdx);
                  setViewMode('single');
                }}
                className="px-2 py-1 text-xs rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 whitespace-nowrap"
              >
                Max Cut
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedIdx(specialStations.maxFillIdx);
                  setViewMode('single');
                }}
                className="px-2 py-1 text-xs rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 whitespace-nowrap"
              >
                Max Fill
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedIdx(specialStations.maxSuperIdx);
                  setViewMode('single');
                }}
                className="px-2 py-1 text-xs rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 whitespace-nowrap"
              >
                Max Superelevation
              </button>
            </div>
          </div>

          <div className="flex items-center gap-1 p-1 bg-[#f5f6f7] border border-[#dadde1] rounded-md">
            <button
              type="button"
              onClick={() => setViewMode('single')}
              className={`px-2.5 py-1 text-xs font-medium rounded flex items-center gap-1.5 whitespace-nowrap ${
                viewMode === 'single' ? 'bg-white text-[#2e8555] shadow-xs' : 'text-[#525860] hover:text-[#1c1e21]'
              }`}
            >
              <Maximize className="w-3.5 h-3.5" />
              Single Station
            </button>
            <button
              type="button"
              onClick={() => setViewMode('sheet')}
              className={`px-2.5 py-1 text-xs font-medium rounded flex items-center gap-1.5 whitespace-nowrap ${
                viewMode === 'sheet' ? 'bg-white text-[#2e8555] shadow-xs' : 'text-[#525860] hover:text-[#1c1e21]'
              }`}
            >
              <Grid className="w-3.5 h-3.5" />
              Review Sheet
            </button>
          </div>
        </div>

        {crossSections.length === 0 ? (
          <div className="flex-1 flex items-center justify-center p-8 text-sm text-[#525860]">
            No alignment stations available. Configure your Horizontal Alignment first.
          </div>
        ) : viewMode === 'single' && activeCs ? (
          <div className="flex-1 flex flex-col min-h-0 p-4 gap-3 overflow-y-auto">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 bg-white border border-[#dadde1] rounded-md p-3">
              <div>
                <div className="text-[11px] text-slate-500">Chainage</div>
                <div className="text-sm font-mono font-semibold text-slate-900">
                  {formatChainage(activeCs.station)}
                </div>
                {activeCs.structureType && (
                  <div className="text-[11px] font-medium text-[#205d3b] truncate">
                    {activeCs.structureType}: {activeCs.structureName}
                  </div>
                )}
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Design FGL / SGL</div>
                <div className="text-sm font-mono font-semibold text-slate-900">
                  {activeCs.designFglM.toFixed(2)}m / {activeCs.subgradeElevM.toFixed(2)}m
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">DEM Ground CL</div>
                <div className="text-sm font-mono font-semibold text-slate-900">
                  {activeCs.terrainCenterM.toFixed(2)}m
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Cut / Fill Area</div>
                <div className="text-sm font-mono font-semibold text-slate-900">
                  <span className="text-rose-700">{activeCs.cutAreaM2.toFixed(1)}</span> /{' '}
                  <span className="text-emerald-700">{activeCs.fillAreaM2.toFixed(1)}</span> m²
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">e (%) / Widening We</div>
                <div className="text-sm font-mono font-semibold text-slate-900">
                  {activeCs.superelevationPct.toFixed(1)}% · +{activeCs.extraWideningM.toFixed(2)}m
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">ROW &amp; Sightline</div>
                <div className="text-xs font-medium flex flex-col gap-0.5 mt-0.5">
                  {activeCs.rowExceeded ? (
                    <span className="text-rose-700 inline-flex items-center gap-1">
                      <AlertTriangle className="w-3.5 h-3.5" /> Exceeds ROW
                    </span>
                  ) : (
                    <span className="text-emerald-700 inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Within ROW
                    </span>
                  )}
                  {activeCs.requiredSightOffsetM > 0.2 && (
                    <span className={activeCs.sightlineObstructed ? 'text-rose-700 font-semibold' : 'text-sky-700'}>
                      HSO M={activeCs.requiredSightOffsetM.toFixed(1)}m ({activeCs.sightlineObstructed ? 'Obstructed' : 'Clear'})
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex-1 min-h-[320px]">{renderCrossSectionSvg(activeCs, false)}</div>

            <div className="bg-white border border-[#dadde1] rounded-md px-4 py-2.5 flex items-center gap-4">
              <span className="text-xs font-mono text-[#525860] whitespace-nowrap">
                {formatChainage(crossSections[0].station)}
              </span>
              <input
                type="range"
                min={0}
                max={crossSections.length - 1}
                value={safeIdx}
                onChange={(e) => setSelectedIdx(Number(e.target.value))}
                className="flex-1 accent-[#2e8555]"
              />
              <span className="text-xs font-mono text-[#525860] whitespace-nowrap">
                {formatChainage(crossSections[crossSections.length - 1].station)}
              </span>
            </div>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {crossSections.map((cs, idx) => (
              <div
                key={cs.station}
                onClick={() => {
                  setSelectedIdx(idx);
                  setViewMode('single');
                }}
                className="bg-white border border-[#dadde1] rounded-md p-3 space-y-2 hover:border-[#2e8555] cursor-pointer transition-colors"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-mono font-semibold text-slate-900">
                    STA {formatChainage(cs.station)}
                  </span>
                  <span className="font-mono text-slate-500">
                    {cs.structureType === 'Bridge'
                      ? 'Bridge Span'
                      : `Cut ${cs.cutAreaM2.toFixed(1)}m² · Fill ${cs.fillAreaM2.toFixed(1)}m²`}
                  </span>
                </div>
                <div className="h-44">{renderCrossSectionSvg(cs, true)}</div>
                <div className="flex items-center justify-between text-[11px] font-mono text-slate-500">
                  <span>FGL {cs.designFglM.toFixed(2)}m</span>
                  <span>e={cs.superelevationPct.toFixed(1)}%</span>
                  <span>We=+{cs.extraWideningM.toFixed(2)}m</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
