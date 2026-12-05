import React, { useMemo, useRef, useState } from 'react';
import {
  Download,
  FileSpreadsheet,
  FileCode2,
  Map as MapIcon,
  Printer,
  Upload,
  FolderDown,
  AlertTriangle,
  CheckCircle2,
} from 'lucide-react';
import { formatChainage, getMaxAllowableGrade, getStoppingSightDistance } from '../engine/highwayEngine';
import type {
  AlignmentCoordinationFinding,
  CrossSectionTemplate,
  EarthworkSummary,
  EconomicsConfig,
  HorizontalAlignmentResult,
  HorizontalPI,
  ProjectMetadata,
  StationCrossSectionResult,
  StructureZone,
  VerticalCurveScheduleItem,
  VerticalPVI,
} from '../types/highway';
import {
  exportAlignmentGeoJSON,
  exportEarthworkCSV,
  exportLandXML,
  exportProjectJSON,
} from '../utils/exporters';
import { NumericInput } from './NumericInput';

interface ReportWorkspaceProps {
  metadata: ProjectMetadata;
  onUpdateMetadata: (patch: Partial<ProjectMetadata>) => void;
  pis: HorizontalPI[];
  pvis: VerticalPVI[];
  horizontal: HorizontalAlignmentResult;
  verticalCurves: VerticalCurveScheduleItem[];
  verticalWarnings: string[];
  coordinationFindings: AlignmentCoordinationFinding[];
  template: CrossSectionTemplate;
  structures: StructureZone[];
  economics: EconomicsConfig;
  onChangeEconomics: (patch: Partial<EconomicsConfig>) => void;
  onUpdatePavementLayerRate: (layerId: string, unitRatePerM3: number) => void;
  crossSections: StationCrossSectionResult[];
  earthwork: EarthworkSummary;
  demResolutionNote: string | null;
  onImportProject: (data: {
    metadata: ProjectMetadata;
    pis: HorizontalPI[];
    pvis: VerticalPVI[];
    template: CrossSectionTemplate;
    structures?: StructureZone[];
    economics?: EconomicsConfig;
  }) => void;
}

export const ReportWorkspace: React.FC<ReportWorkspaceProps> = ({
  metadata,
  onUpdateMetadata,
  pis,
  pvis,
  horizontal,
  verticalCurves,
  verticalWarnings,
  coordinationFindings,
  template,
  structures,
  economics,
  onChangeEconomics,
  onUpdatePavementLayerRate,
  crossSections,
  earthwork,
  demResolutionNote,
  onImportProject,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [volumeMethod, setVolumeMethod] = useState<'avg-end' | 'prismoidal'>('avg-end');
  const [showAllStations, setShowAllStations] = useState(false);

  const ssd = getStoppingSightDistance(metadata.designSpeedKmh, metadata.designStandard);
  const maxGrade = getMaxAllowableGrade(
    metadata.designSpeedKmh,
    metadata.terrainClass,
    metadata.designStandard
  );
  const nonCompliantHCurves = horizontal.curves.filter((c) => !c.compliant).length;
  const hsoObstructedCount = horizontal.curves.filter((c) => c.sightlineObstructed).length;
  const nonCompliantVCurves = verticalCurves.filter((v) => !v.compliant).length;
  const rowViolations = crossSections.filter((c) => c.rowExceeded).length;

  const displayedSegments = showAllStations
    ? earthwork.segments
    : earthwork.segments.slice(0, 40);

  const mhSvg = useMemo(() => {
    const W = 900;
    const H = 220;
    const PAD = { top: 20, right: 24, bottom: 32, left: 68 };
    const plotW = W - PAD.left - PAD.right;
    const plotH = H - PAD.top - PAD.bottom;
    const segs = earthwork.segments;
    if (segs.length === 0 || horizontal.totalLengthM <= 0) {
      return null;
    }

    const ordinates = [0, ...segs.map((s) => s.massHaulOrdinateM3)];
    const minY = Math.min(...ordinates, -500);
    const maxY = Math.max(...ordinates, 500);
    const padY = Math.max(200, (maxY - minY) * 0.12);
    const yLo = minY - padY;
    const yHi = maxY + padY;

    const xScale = (st: number) => PAD.left + (st / Math.max(1, horizontal.totalLengthM)) * plotW;
    const yScale = (vol: number) => PAD.top + plotH - ((vol - yLo) / Math.max(1, yHi - yLo)) * plotH;

    const points = [{ station: 0, ord: 0 }, ...segs.map((s) => ({ station: s.toStation, ord: s.massHaulOrdinateM3 }))];
    const path = points
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${xScale(p.station).toFixed(1)} ${yScale(p.ord).toFixed(1)}`)
      .join(' ');
    const zeroY = yScale(0);
    const areaPath = `${path} L ${xScale(points[points.length - 1].station).toFixed(1)} ${zeroY.toFixed(1)} L ${xScale(0).toFixed(1)} ${zeroY.toFixed(1)} Z`;

    return { W, H, PAD, plotW, plotH, xScale, yScale, zeroY, path, areaPath, yLo, yHi };
  }, [earthwork.segments, horizontal.totalLengthM]);

  const handleLoadJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    setImportError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!parsed?.metadata || !Array.isArray(parsed?.pis) || !Array.isArray(parsed?.pvis) || !parsed?.template) {
          setImportError('Invalid TerraLine project JSON structure.');
          return;
        }
        onImportProject(parsed);
      } catch {
        setImportError('Unable to parse JSON project file.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const activeCutTotal =
    volumeMethod === 'avg-end' ? earthwork.totalCutAvgEndM3 : earthwork.totalCutPrismoidalM3;
  const activeFillTotal =
    volumeMethod === 'avg-end' ? earthwork.totalFillAvgEndM3 : earthwork.totalFillPrismoidalM3;
  const activeNetTotal =
    volumeMethod === 'avg-end' ? earthwork.netEarthworkM3 : earthwork.netEarthworkPrismoidalM3;

  const cur = economics.currencySymbol || '₹';
  const numLocale = cur === '₹' ? 'en-IN' : 'en-US';
  const formatAmount = (amount: number) => `${cur}${Math.round(amount).toLocaleString(numLocale)}`;
  const formatIndianUnitSummary = (amount: number) => {
    if (cur !== '₹') return '';
    if (amount >= 1e7) return ` (${(amount / 1e7).toFixed(2)} Cr)`;
    if (amount >= 1e5) return ` (${(amount / 1e5).toFixed(2)} Lakh)`;
    return '';
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#f5f6f7]">
      <div className="max-w-6xl mx-auto p-4 sm:p-6 space-y-6">
        {/* Export & Project Action Toolbar */}
        <div className="no-print bg-white border border-[#dadde1] rounded-md p-4 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-base font-semibold text-[#1c1e21]">
              Earthwork Quantities, Haul Economics &amp; Detailed Project Report
            </h1>
            <p className="text-xs text-[#525860] mt-0.5">
              {metadata.projectCode} · {metadata.locationLabel} · {demResolutionNote ?? 'Open DEM'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleLoadJson}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-3 py-1.5 text-xs font-medium rounded-md border border-[#dadde1] bg-white text-[#1c1e21] hover:bg-[#f5f6f7] inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              Load JSON
            </button>
            <button
              type="button"
              onClick={() => exportProjectJSON({ metadata, pis, pvis, template, structures, economics })}
              className="px-3 py-1.5 text-xs font-medium rounded-md border border-[#dadde1] bg-white text-[#1c1e21] hover:bg-[#f5f6f7] inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <FolderDown className="w-3.5 h-3.5" />
              Save JSON
            </button>
            <button
              type="button"
              onClick={() => exportEarthworkCSV(metadata, crossSections, earthwork)}
              className="px-3 py-1.5 text-xs font-medium rounded-md border border-[#dadde1] bg-white text-[#1c1e21] hover:bg-[#f5f6f7] inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              CSV Schedule
            </button>
            <button
              type="button"
              onClick={() => exportLandXML(metadata, horizontal, pvis, verticalCurves)}
              className="px-3 py-1.5 text-xs font-medium rounded-md border border-[#dadde1] bg-white text-[#1c1e21] hover:bg-[#f5f6f7] inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <FileCode2 className="w-3.5 h-3.5" />
              LandXML
            </button>
            <button
              type="button"
              onClick={() => exportAlignmentGeoJSON(metadata, horizontal, pis)}
              className="px-3 py-1.5 text-xs font-medium rounded-md border border-[#dadde1] bg-white text-[#1c1e21] hover:bg-[#f5f6f7] inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <MapIcon className="w-3.5 h-3.5" />
              GeoJSON
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="px-3.5 py-1.5 text-xs font-semibold rounded-md bg-[#2e8555] text-white hover:bg-[#29784c] inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Print / PDF Report
            </button>
          </div>
        </div>

        {importError && (
          <div className="no-print rounded-md border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800">
            {importError}
          </div>
        )}

        {/* Printable DPR Document Sheet */}
        <article className="bg-white border border-[#dadde1] rounded-md p-6 sm:p-8 space-y-8">
          <header className="border-b border-[#dadde1] pb-6 flex flex-col md:flex-row md:items-start justify-between gap-6">
            <div className="space-y-2 flex-1">
              <div className="text-xs font-mono text-[#525860]">
                DETAILED PROJECT REPORT · HIGHWAY GEOMETRIC, EARTHWORK &amp; BOQ DESIGN
              </div>
              <input
                type="text"
                value={metadata.projectName}
                onChange={(e) => onUpdateMetadata({ projectName: e.target.value })}
                className="w-full text-2xl font-bold text-[#1c1e21] bg-transparent border-b border-transparent hover:border-[#dadde1] focus:border-[#2e8555] focus:outline-none pb-0.5"
              />
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#525860]">
                <span>Client: {metadata.clientOrganization}</span>
                <span aria-hidden="true">·</span>
                <span>Location: {metadata.locationLabel}</span>
                <span aria-hidden="true">·</span>
                <span>Date: {new Date().toISOString().slice(0, 10)}</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-xs shrink-0 border border-[#dadde1] rounded-md p-3 bg-[#f5f6f7]">
              <div>
                <div className="text-[#525860]">Project Code</div>
                <div className="font-mono font-semibold text-[#1c1e21]">{metadata.projectCode}</div>
              </div>
              <div>
                <div className="text-[#525860]">Design Standard</div>
                <div className="font-mono font-semibold text-[#1c1e21]">{metadata.designStandard}</div>
              </div>
              <div>
                <div className="text-[#525860]">Design Speed</div>
                <div className="font-mono font-semibold text-[#1c1e21]">{metadata.designSpeedKmh} km/h</div>
              </div>
              <div>
                <div className="text-[#525860]">Est. Project Cost</div>
                <div className="font-mono font-semibold text-[#205d3b]">
                  {formatAmount(earthwork.totalEstimatedCost)}
                  {formatIndianUnitSummary(earthwork.totalEstimatedCost)}
                </div>
              </div>
            </div>
          </header>

          {/* Section 01: Earthwork Volumes, Haul Economics & Mass Haul */}
          <section className="space-y-4 print-avoid-break">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-semibold text-[#1c1e21]">
                01. Earthwork Quantities, Haul Economics &amp; Mass Haul
              </h2>
              <div className="no-print flex items-center gap-1 p-1 bg-[#f5f6f7] border border-[#dadde1] rounded-md">
                <button
                  type="button"
                  onClick={() => setVolumeMethod('avg-end')}
                  className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap ${
                    volumeMethod === 'avg-end' ? 'bg-white text-[#2e8555] shadow-xs' : 'text-[#525860]'
                  }`}
                >
                  Average End Area
                </button>
                <button
                  type="button"
                  onClick={() => setVolumeMethod('prismoidal')}
                  className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap ${
                    volumeMethod === 'prismoidal' ? 'bg-white text-[#2e8555] shadow-xs' : 'text-[#525860]'
                  }`}
                >
                  Prismoidal Formula
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 border border-[#dadde1] rounded-md p-4 bg-[#f5f6f7] tabular-nums">
              <div>
                <div className="text-xs text-slate-500">Total Excavation (Cut)</div>
                <div className="text-xl font-mono font-bold text-rose-700 mt-0.5">
                  {activeCutTotal.toLocaleString()} <span className="text-xs font-normal text-slate-500">m³</span>
                </div>
                <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                  Rock {earthwork.rockCutVolumeM3.toLocaleString()} · Soil {earthwork.commonCutVolumeM3.toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Total Embankment (Fill)</div>
                <div className="text-xl font-mono font-bold text-emerald-700 mt-0.5">
                  {activeFillTotal.toLocaleString()} <span className="text-xs font-normal text-slate-500">m³</span>
                </div>
                <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                  Max Height {earthwork.maxFillHeightM.toFixed(2)} m
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">
                  Net Balance ({template.shrinkageFactor}x Compaction)
                </div>
                <div className="text-xl font-mono font-bold text-slate-900 mt-0.5">
                  {activeNetTotal >= 0 ? '+' : ''}
                  {activeNetTotal.toLocaleString()}{' '}
                  <span className="text-xs font-normal text-slate-500">m³</span>
                </div>
                <div className="text-[11px] font-medium text-slate-600 mt-0.5">
                  {activeNetTotal >= 0 ? `Waste ${earthwork.wasteVolumeM3.toLocaleString()} m³` : `Borrow ${earthwork.borrowVolumeM3.toLocaleString()} m³`}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Haul Economics (Lfree {economics.freeHaulDistanceM}m)</div>
                <div className="text-xl font-mono font-bold text-slate-900 mt-0.5">
                  {earthwork.overhaulVolumeStationM3.toLocaleString()}{' '}
                  <span className="text-xs font-normal text-slate-500">m³·100m</span>
                </div>
                <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                  Avg Haul {earthwork.avgHaulDistanceM} m · Free {earthwork.freeHaulVolumeM3.toLocaleString()} m³
                </div>
              </div>
            </div>

            {mhSvg && (
              <div className="border border-[#dadde1] rounded-md p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-[#1c1e21]">
                    Mass Haul Diagram (Cumulative Adjusted Cut − Fill Ordinate)
                  </span>
                  <span className="font-mono text-[#525860]">
                    Balance Match: {earthwork.freeHaulStationsPct}% · Balance Pts:{' '}
                    {earthwork.balanceStations.length > 0
                      ? earthwork.balanceStations.map((s) => formatChainage(s)).join(', ')
                      : 'None'}
                  </span>
                </div>
                <svg viewBox={`0 0 ${mhSvg.W} ${mhSvg.H}`} className="w-full h-48 select-none">
                  <line x1={mhSvg.PAD.left} y1={mhSvg.zeroY} x2={mhSvg.W - mhSvg.PAD.right} y2={mhSvg.zeroY} stroke="#525860" strokeWidth={1} strokeDasharray="4 4" />
                  <text x={mhSvg.PAD.left - 8} y={mhSvg.zeroY + 3} textAnchor="end" className="fill-[#525860] font-mono text-[10px]">
                    0 m³
                  </text>
                  <text x={mhSvg.PAD.left - 8} y={mhSvg.PAD.top + 8} textAnchor="end" className="fill-[#525860] font-mono text-[10px]">
                    +{Math.round(mhSvg.yHi).toLocaleString()}
                  </text>
                  <text x={mhSvg.PAD.left - 8} y={mhSvg.H - mhSvg.PAD.bottom} textAnchor="end" className="fill-[#525860] font-mono text-[10px]">
                    {Math.round(mhSvg.yLo).toLocaleString()}
                  </text>
                  <path d={mhSvg.areaPath} fill="rgba(46, 133, 85, 0.14)" />
                  <path d={mhSvg.path} fill="none" stroke="#2e8555" strokeWidth={2} />
                  <text x={mhSvg.PAD.left} y={mhSvg.H - 8} className="fill-[#525860] font-mono text-[10px]">
                    {formatChainage(0)}
                  </text>
                  <text x={mhSvg.W - mhSvg.PAD.right} y={mhSvg.H - 8} textAnchor="end" className="fill-[#525860] font-mono text-[10px]">
                    {formatChainage(horizontal.totalLengthM)}
                  </text>
                  <rect x={mhSvg.PAD.left} y={mhSvg.PAD.top} width={mhSvg.plotW} height={mhSvg.plotH} fill="none" stroke="#dadde1" strokeWidth={1} />
                </svg>
              </div>
            )}
          </section>

          {/* Section 02: Geometric, Sightline & 3D Coordination Audit */}
          <section className="space-y-3 print-avoid-break">
            <h2 className="text-base font-semibold text-slate-900">
              02. Geometric Safety, HSO Sightline &amp; 3D Coordination Audit
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              <div className="border border-slate-200 rounded-md p-3 flex items-center justify-between gap-2">
                <div>
                  <div className="font-medium text-slate-900">Horizontal Radii &amp; Spirals</div>
                  <div className="text-slate-500">
                    {metadata.designStandard} @ {metadata.designSpeedKmh} km/h · Max e={metadata.maxSuperelevationPct}%
                  </div>
                </div>
                {nonCompliantHCurves === 0 && horizontal.geometryWarnings.length === 0 ? (
                  <span className="inline-flex items-center gap-1 font-medium text-emerald-700 shrink-0">
                    <CheckCircle2 className="w-4 h-4" /> All {horizontal.curves.length} Pass
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 font-medium text-rose-700 shrink-0">
                    <AlertTriangle className="w-4 h-4" /> {Math.max(nonCompliantHCurves, horizontal.geometryWarnings.length)} Issue
                  </span>
                )}
              </div>

              <div className="border border-slate-200 rounded-md p-3 flex items-center justify-between gap-2">
                <div>
                  <div className="font-medium text-slate-900">Horizontal Sightline (HSO M)</div>
                  <div className="text-slate-500">Inside clearance vs SSD {ssd}m</div>
                </div>
                {hsoObstructedCount === 0 ? (
                  <span className="inline-flex items-center gap-1 font-medium text-emerald-700 shrink-0">
                    <CheckCircle2 className="w-4 h-4" /> Clear
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 font-medium text-amber-800 shrink-0">
                    <AlertTriangle className="w-4 h-4" /> {hsoObstructedCount} Tight
                  </span>
                )}
              </div>

              <div className="border border-slate-200 rounded-md p-3 flex items-center justify-between gap-2">
                <div>
                  <div className="font-medium text-slate-900">Vertical K-Value (SSD {ssd}m)</div>
                  <div className="text-slate-500">Max Grade {maxGrade.toFixed(1)}% ({metadata.terrainClass})</div>
                </div>
                {nonCompliantVCurves === 0 && verticalWarnings.length === 0 ? (
                  <span className="inline-flex items-center gap-1 font-medium text-emerald-700 shrink-0">
                    <CheckCircle2 className="w-4 h-4" /> All {verticalCurves.length} Pass
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 font-medium text-amber-800 shrink-0">
                    <AlertTriangle className="w-4 h-4" /> {nonCompliantVCurves + verticalWarnings.length} Review
                  </span>
                )}
              </div>

              <div className="border border-slate-200 rounded-md p-3 flex items-center justify-between gap-2">
                <div>
                  <div className="font-medium text-slate-900">3D Alignment Coordination</div>
                  <div className="text-slate-500">Crest-curve, broken-back &amp; drainage</div>
                </div>
                {coordinationFindings.length === 0 ? (
                  <span className="inline-flex items-center gap-1 font-medium text-emerald-700 shrink-0">
                    <CheckCircle2 className="w-4 h-4" /> Coordinated
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 font-medium text-amber-800 shrink-0">
                    <AlertTriangle className="w-4 h-4" /> {coordinationFindings.length} Flag(s)
                  </span>
                )}
              </div>

              <div className="border border-slate-200 rounded-md p-3 flex items-center justify-between gap-2">
                <div>
                  <div className="font-medium text-slate-900">Right-of-Way ({metadata.rowWidthM}m)</div>
                  <div className="text-slate-500">Daylight catch slope containment</div>
                </div>
                {rowViolations === 0 ? (
                  <span className="inline-flex items-center gap-1 font-medium text-emerald-700 shrink-0">
                    <CheckCircle2 className="w-4 h-4" /> Contained
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 font-medium text-rose-700 shrink-0">
                    <AlertTriangle className="w-4 h-4" /> {rowViolations} Outside
                  </span>
                )}
              </div>

              <div className="border border-slate-200 rounded-md p-3 flex items-center justify-between gap-2">
                <div>
                  <div className="font-medium text-slate-900">Terrain Elevation Data</div>
                  <div className="text-slate-500">{demResolutionNote ?? 'Open DEM Repository'}</div>
                </div>
                <span className="font-mono font-medium text-slate-700 shrink-0">
                  {crossSections.length} Sta
                </span>
              </div>
            </div>

            {(horizontal.geometryWarnings.length > 0 || verticalWarnings.length > 0 || coordinationFindings.length > 0) && (
              <div className="border border-amber-200 bg-amber-50 rounded-md p-3 space-y-1 text-xs text-amber-950">
                <div className="font-semibold">Engineering Audit &amp; 3D Coordination Findings</div>
                <ul className="list-disc pl-4 space-y-0.5">
                  {horizontal.geometryWarnings.map((w, i) => (
                    <li key={`hw-${i}`}>{w}</li>
                  ))}
                  {verticalWarnings.map((w, i) => (
                    <li key={`vw-${i}`}>{w}</li>
                  ))}
                  {coordinationFindings.map((f) => (
                    <li key={f.id}>
                      <strong>[{f.stationRange}] {f.title}:</strong> {f.detail}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          {/* Section 03: Alignment & Structures Control Schedules */}
          <section className="space-y-4 print-avoid-break">
            <h2 className="text-base font-semibold text-slate-900">
              03. Horizontal, Vertical &amp; Structures Control Schedules
            </h2>

            <div className="border border-slate-200 rounded-md overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                  <tr>
                    <th className="py-2 px-3">PI</th>
                    <th className="py-2 px-3">Turn</th>
                    <th className="py-2 px-3 text-right">Δ (deg)</th>
                    <th className="py-2 px-3 text-right">R (m)</th>
                    <th className="py-2 px-3 text-right">Ls (m)</th>
                    <th className="py-2 px-3 text-right">e (%)</th>
                    <th className="py-2 px-3 text-right">Widening We (m)</th>
                    <th className="py-2 px-3 text-right">HSO M (m)</th>
                    <th className="py-2 px-3 text-right">TS – ST</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                  {horizontal.curves.map((c) => (
                    <tr key={c.piId}>
                      <td className="py-1.5 px-3 font-semibold text-slate-900">{c.piLabel}</td>
                      <td className="py-1.5 px-3 font-sans">{c.turnDirection}</td>
                      <td className="py-1.5 px-3 text-right">{c.deflectionDeg.toFixed(2)}°</td>
                      <td className="py-1.5 px-3 text-right">{c.radiusM.toFixed(1)}</td>
                      <td className="py-1.5 px-3 text-right">{c.spiralLengthM.toFixed(1)}</td>
                      <td className="py-1.5 px-3 text-right">{c.superelevationPct.toFixed(1)}%</td>
                      <td className="py-1.5 px-3 text-right">+{c.extraWideningM.toFixed(2)}</td>
                      <td className="py-1.5 px-3 text-right">{c.requiredSightOffsetM.toFixed(2)}</td>
                      <td className="py-1.5 px-3 text-right">
                        {formatChainage(c.tsStation)} – {formatChainage(c.stStation)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="border border-slate-200 rounded-md overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                  <tr>
                    <th className="py-2 px-3">PVI</th>
                    <th className="py-2 px-3">Type</th>
                    <th className="py-2 px-3 text-right">Station</th>
                    <th className="py-2 px-3 text-right">Elev (m)</th>
                    <th className="py-2 px-3 text-right">g1 (%)</th>
                    <th className="py-2 px-3 text-right">g2 (%)</th>
                    <th className="py-2 px-3 text-right">Curve L (m)</th>
                    <th className="py-2 px-3 text-right">K / Min K</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                  {verticalCurves.map((v) => (
                    <tr key={v.pviId}>
                      <td className="py-1.5 px-3 font-semibold text-slate-900">{v.label}</td>
                      <td className="py-1.5 px-3 font-sans">{v.curveType}</td>
                      <td className="py-1.5 px-3 text-right">{formatChainage(v.pviStation)}</td>
                      <td className="py-1.5 px-3 text-right">{v.pviElevationM.toFixed(2)}</td>
                      <td className="py-1.5 px-3 text-right">{v.gradeInPct.toFixed(2)}%</td>
                      <td className="py-1.5 px-3 text-right">{v.gradeOutPct.toFixed(2)}%</td>
                      <td className="py-1.5 px-3 text-right">{v.curveLengthM.toFixed(0)}</td>
                      <td className="py-1.5 px-3 text-right">
                        {v.kValue.toFixed(1)} / {v.minRequiredK.toFixed(1)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {earthwork.structureQuantities.length > 0 && (
              <div className="border border-slate-200 rounded-md overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                    <tr>
                      <th className="py-2 px-3">Structure Name</th>
                      <th className="py-2 px-3">Type</th>
                      <th className="py-2 px-3 text-right">From Sta</th>
                      <th className="py-2 px-3 text-right">To Sta</th>
                      <th className="py-2 px-3 text-right">Span (m)</th>
                      <th className="py-2 px-3 text-right">Wall Face (m²)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                    {earthwork.structureQuantities.map((sq) => (
                      <tr key={sq.id}>
                        <td className="py-1.5 px-3 font-sans font-semibold text-slate-900">{sq.name}</td>
                        <td className="py-1.5 px-3 font-sans">{sq.type}</td>
                        <td className="py-1.5 px-3 text-right">{formatChainage(sq.fromStation)}</td>
                        <td className="py-1.5 px-3 text-right">{formatChainage(sq.toStation)}</td>
                        <td className="py-1.5 px-3 text-right">{sq.lengthM.toFixed(1)}</td>
                        <td className="py-1.5 px-3 text-right">{sq.wallAreaM2 > 0 ? sq.wallAreaM2.toLocaleString() : '--'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Section 04: Multi-Layer Pavement Quantities & Engineer's BOQ Cost Estimate */}
          <section className="space-y-4 print-avoid-break">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-semibold text-slate-900">
                04. Multi-Layer Pavement BOQ &amp; Preliminary Cost Estimate
              </h2>
              <div className="no-print flex items-center gap-2 text-xs">
                <label className="text-[#525860]">Currency:</label>
                <select
                  value={economics.currencySymbol}
                  onChange={(e) => onChangeEconomics({ currencySymbol: e.target.value })}
                  className="rounded border border-[#dadde1] px-2 py-1 bg-white font-mono"
                >
                  <option value="₹">₹ (INR)</option>
                  <option value="$">$ (USD)</option>
                  <option value="€">€ (EUR)</option>
                  <option value="CHF">CHF</option>
                </select>
                <label className="text-[#525860] ml-2">Free-Haul (m):</label>
                <div className="w-20">
                  <NumericInput
                    min={50}
                    max={1500}
                    step={25}
                    value={economics.freeHaulDistanceM}
                    onCommit={(val) => onChangeEconomics({ freeHaulDistanceM: val })}
                    className="w-full rounded border border-[#dadde1] px-2 py-1 bg-white font-mono text-xs"
                  />
                </div>
              </div>
            </div>

            {/* Editable Unit Rates Strip (No Print) */}
            <div className="no-print grid grid-cols-2 sm:grid-cols-5 gap-2.5 bg-[#f5f6f7] border border-[#dadde1] rounded-md p-3 text-xs">
              <div>
                <label className="block text-[11px] text-[#525860] mb-0.5">Topsoil Strip ({cur}/m³)</label>
                <NumericInput
                  step="any"
                  min={0}
                  value={economics.topsoilStripRate}
                  onCommit={(val) => onChangeEconomics({ topsoilStripRate: val })}
                  className="w-full rounded border border-[#dadde1] bg-white px-2 py-1 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#525860] mb-0.5">Soil Cut ({cur}/m³)</label>
                <NumericInput
                  step="any"
                  min={0}
                  value={economics.commonExcavationRate}
                  onCommit={(val) => onChangeEconomics({ commonExcavationRate: val })}
                  className="w-full rounded border border-[#dadde1] bg-white px-2 py-1 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#525860] mb-0.5">Rock Cut ({cur}/m³)</label>
                <NumericInput
                  step="any"
                  min={0}
                  value={economics.rockExcavationRate}
                  onCommit={(val) => onChangeEconomics({ rockExcavationRate: val })}
                  className="w-full rounded border border-[#dadde1] bg-white px-2 py-1 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#525860] mb-0.5">Embankment ({cur}/m³)</label>
                <NumericInput
                  step="any"
                  min={0}
                  value={economics.embankmentFillRate}
                  onCommit={(val) => onChangeEconomics({ embankmentFillRate: val })}
                  className="w-full rounded border border-[#dadde1] bg-white px-2 py-1 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#525860] mb-0.5">Overhaul ({cur}/m³·100m)</label>
                <NumericInput
                  step="any"
                  min={0}
                  value={economics.overhaulRatePerM3100m}
                  onCommit={(val) => onChangeEconomics({ overhaulRatePerM3100m: val })}
                  className="w-full rounded border border-[#dadde1] bg-white px-2 py-1 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#525860] mb-0.5">Borrow Import ({cur}/m³)</label>
                <NumericInput
                  step="any"
                  min={0}
                  value={economics.borrowImportRate}
                  onCommit={(val) => onChangeEconomics({ borrowImportRate: val })}
                  className="w-full rounded border border-[#dadde1] bg-white px-2 py-1 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#525860] mb-0.5">Spoil Disposal ({cur}/m³)</label>
                <NumericInput
                  step="any"
                  min={0}
                  value={economics.spoilDisposalRate}
                  onCommit={(val) => onChangeEconomics({ spoilDisposalRate: val })}
                  className="w-full rounded border border-[#dadde1] bg-white px-2 py-1 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#525860] mb-0.5">Bridge ({cur}/m)</label>
                <NumericInput
                  step="any"
                  min={0}
                  value={economics.bridgeRatePerM}
                  onCommit={(val) => onChangeEconomics({ bridgeRatePerM: val })}
                  className="w-full rounded border border-[#dadde1] bg-white px-2 py-1 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#525860] mb-0.5">Box Culvert ({cur}/Each)</label>
                <NumericInput
                  step="any"
                  min={0}
                  value={economics.culvertRateEach}
                  onCommit={(val) => onChangeEconomics({ culvertRateEach: val })}
                  className="w-full rounded border border-[#dadde1] bg-white px-2 py-1 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#525860] mb-0.5">Retaining Wall ({cur}/m²)</label>
                <NumericInput
                  step="any"
                  min={0}
                  value={economics.retainingWallRatePerM2}
                  onCommit={(val) => onChangeEconomics({ retainingWallRatePerM2: val })}
                  className="w-full rounded border border-[#dadde1] bg-white px-2 py-1 font-mono text-xs"
                />
              </div>
            </div>

            {/* Multi-Layer Pavement Quantity Breakdown */}
            <div className="border border-slate-200 rounded-md overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                  <tr>
                    <th className="py-2 px-3">Pavement Layer</th>
                    <th className="py-2 px-3 text-right">Thickness (mm)</th>
                    <th className="py-2 px-3 text-right">Paved Area (m²)</th>
                    <th className="py-2 px-3 text-right">Volume (m³)</th>
                    <th className="py-2 px-3 text-right">Rate ({cur}/m³)</th>
                    <th className="py-2 px-3 text-right">Amount ({cur})</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                  {earthwork.pavementLayerQuantities.map((pl) => (
                    <tr key={pl.layerId}>
                      <td className="py-1.5 px-3 font-sans font-medium text-slate-900">{pl.name}</td>
                      <td className="py-1.5 px-3 text-right">{pl.thicknessMm}</td>
                      <td className="py-1.5 px-3 text-right">{pl.areaM2.toLocaleString(numLocale)}</td>
                      <td className="py-1.5 px-3 text-right">{pl.volumeM3.toLocaleString(numLocale)}</td>
                      <td className="py-1.5 px-3 text-right">
                        <span className="print-only hidden">{pl.unitRatePerM3.toLocaleString(numLocale)}</span>
                        <div className="no-print inline-block w-24">
                          <NumericInput
                            step="any"
                            min={0}
                            value={pl.unitRatePerM3}
                            onCommit={(val) => onUpdatePavementLayerRate(pl.layerId, val)}
                            className="w-full rounded border border-slate-200 px-1.5 py-0.5 text-right text-xs font-mono"
                          />
                        </div>
                      </td>
                      <td className="py-1.5 px-3 text-right font-semibold text-slate-900">
                        {formatAmount(pl.cost)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Preliminary Engineer's BOQ Summary */}
            <div className="border border-slate-200 rounded-md overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                  <tr>
                    <th className="py-2 px-3">BOQ Code</th>
                    <th className="py-2 px-3">Work Item Description</th>
                    <th className="py-2 px-3">Unit</th>
                    <th className="py-2 px-3 text-right">Quantity</th>
                    <th className="py-2 px-3 text-right">Unit Rate ({cur})</th>
                    <th className="py-2 px-3 text-right">Estimated Cost ({cur})</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                  {earthwork.boqItems.map((item) => (
                    <tr key={item.code} className="hover:bg-slate-50">
                      <td className="py-1.5 px-3 font-semibold text-[#205d3b]">{item.code}</td>
                      <td className="py-1.5 px-3 font-sans text-slate-900">{item.description}</td>
                      <td className="py-1.5 px-3 font-sans text-slate-600">{item.unit}</td>
                      <td className="py-1.5 px-3 text-right">{item.quantity.toLocaleString(numLocale)}</td>
                      <td className="py-1.5 px-3 text-right">{item.unitRate.toLocaleString(numLocale)}</td>
                      <td className="py-1.5 px-3 text-right font-semibold text-slate-900">
                        {formatAmount(item.amount)}
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-[#f5f6f7] font-bold">
                    <td colSpan={5} className="py-2.5 px-3 font-sans text-right text-[#1c1e21]">
                      Total Preliminary Civil Cost Estimate
                    </td>
                    <td className="py-2.5 px-3 text-right text-[#205d3b] text-sm">
                      {formatAmount(earthwork.totalEstimatedCost)}
                      {formatIndianUnitSummary(earthwork.totalEstimatedCost)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          {/* Section 05: Station-by-Station Earthwork Volume Schedule */}
          <section className="space-y-3 print-break-before">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-[#1c1e21]">
                05. Station-by-Station Earthwork Volume Schedule ({earthwork.segments.length} Segments)
              </h2>
              {earthwork.segments.length > 40 && (
                <button
                  type="button"
                  onClick={() => setShowAllStations((v) => !v)}
                  className="no-print text-xs font-medium text-[#2e8555] hover:underline inline-flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" />
                  {showAllStations ? 'Show First 40 Rows' : `Show All ${earthwork.segments.length} Segments`}
                </button>
              )}
            </div>

            <div className="border border-[#dadde1] rounded-md overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-[#f5f6f7] border-b border-[#dadde1] text-[#525860] font-medium">
                  <tr>
                    <th className="py-2 px-3">Segment</th>
                    <th className="py-2 px-3 text-right">Len (m)</th>
                    <th className="py-2 px-3 text-right">Cut A1/A2 (m²)</th>
                    <th className="py-2 px-3 text-right">Fill A1/A2 (m²)</th>
                    <th className="py-2 px-3 text-right">Cut Vol (m³)</th>
                    <th className="py-2 px-3 text-right">Fill Vol (m³)</th>
                    <th className="py-2 px-3 text-right">Net Balance (m³)</th>
                    <th className="py-2 px-3 text-right">Mass Haul (m³)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ebedf0] font-mono tabular-nums">
                  {displayedSegments.map((seg) => (
                    <tr key={seg.fromStation} className="hover:bg-[#f5f6f7]">
                      <td className="py-1.5 px-3 text-slate-900">
                        {formatChainage(seg.fromStation)} – {formatChainage(seg.toStation)}
                        {seg.structureExcluded ? ' (Bridge)' : ''}
                      </td>
                      <td className="py-1.5 px-3 text-right">{seg.lengthM.toFixed(1)}</td>
                      <td className="py-1.5 px-3 text-right text-slate-600">
                        {seg.cutAreaStartM2.toFixed(1)} / {seg.cutAreaEndM2.toFixed(1)}
                      </td>
                      <td className="py-1.5 px-3 text-right text-slate-600">
                        {seg.fillAreaStartM2.toFixed(1)} / {seg.fillAreaEndM2.toFixed(1)}
                      </td>
                      <td className="py-1.5 px-3 text-right text-rose-700">
                        {(volumeMethod === 'avg-end' ? seg.cutVolumeAvgEndM3 : seg.cutVolumePrismoidalM3).toFixed(1)}
                      </td>
                      <td className="py-1.5 px-3 text-right text-emerald-700">
                        {(volumeMethod === 'avg-end' ? seg.fillVolumeAvgEndM3 : seg.fillVolumePrismoidalM3).toFixed(1)}
                      </td>
                      <td className="py-1.5 px-3 text-right">
                        {seg.netBalanceM3 >= 0 ? '+' : ''}
                        {seg.netBalanceM3.toFixed(1)}
                      </td>
                      <td className="py-1.5 px-3 text-right font-semibold text-slate-900">
                        {seg.massHaulOrdinateM3.toFixed(1)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </article>
      </div>
    </div>
  );
};
