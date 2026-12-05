/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HorizontalWorkspace } from './components/HorizontalWorkspace';
import { VerticalWorkspace } from './components/VerticalWorkspace';
import { CrossSectionWorkspace } from './components/CrossSectionWorkspace';
import { ReportWorkspace } from './components/ReportWorkspace';
import { HowToUseWorkspace } from './components/HowToUseWorkspace';
import { CORRIDOR_PRESETS, createDefaultEconomics, type CorridorPreset } from './data/presets';
import {
  TERRAIN_CROSS_OFFSETS,
  auditAlignmentCoordination,
  autoGenerateBalancedPVIs,
  computeCrossSectionsAndEarthwork,
  computeHorizontalAlignment,
  computeSuperelevationProfile,
  computeVerticalAlignment,
} from './engine/highwayEngine';
import type {
  CrossSectionTemplate,
  DemRepository,
  EconomicsConfig,
  HorizontalPI,
  ProjectMetadata,
  StationTerrainData,
  StructureZone,
  VerticalPVI,
  WorkflowTab,
} from './types/highway';

export default function App() {
  const initialPreset = CORRIDOR_PRESETS[0];

  const [activeTab, setActiveTab] = useState<WorkflowTab>('horizontal');
  const [metadata, setMetadata] = useState<ProjectMetadata>(initialPreset.metadata);
  const [pis, setPis] = useState<HorizontalPI[]>(initialPreset.pis);
  const [template, setTemplate] = useState<CrossSectionTemplate>(initialPreset.template);
  const [structures, setStructures] = useState<StructureZone[]>(initialPreset.structures);
  const [economics, setEconomics] = useState<EconomicsConfig>(initialPreset.economics);
  const [pvis, setPvis] = useState<VerticalPVI[]>([]);

  const [demSource, setDemSource] = useState<DemRepository>('aws-terrarium');
  const [terrainData, setTerrainData] = useState<StationTerrainData[]>([]);
  const [demResolutionNote, setDemResolutionNote] = useState<string | null>(null);
  const [demLoading, setDemLoading] = useState(false);
  const [demError, setDemError] = useState<string | null>(null);
  const [demStale, setDemStale] = useState(false);

  const pendingAutoFitRef = useRef(true);
  const fetchTokenRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);

  const horizontal = useMemo(
    () => computeHorizontalAlignment(pis, metadata, template),
    [pis, metadata, template]
  );

  // Keep endpoint PVI station synchronized with horizontal alignment total length
  useEffect(() => {
    if (horizontal.totalLengthM <= 0 || pvis.length < 2) return;
    const sorted = [...pvis].sort((a, b) => a.station - b.station);
    const last = sorted[sorted.length - 1];
    if (Math.abs(last.station - horizontal.totalLengthM) > 1) {
      setPvis((prev) => {
        if (prev.length < 2) return prev;
        const ordered = [...prev].sort((a, b) => a.station - b.station);
        const endId = ordered[ordered.length - 1].id;
        return ordered
          .filter((p) => p.id === endId || p.station < horizontal.totalLengthM - 15)
          .map((p) =>
            p.id === endId
              ? { ...p, station: Number(horizontal.totalLengthM.toFixed(1)) }
              : p
          );
      });
    }
  }, [horizontal.totalLengthM, pvis.length]);

  const fetchDemElevations = useCallback(
    async (
      stations = horizontal.stations,
      source = demSource,
      totalLen = horizontal.totalLengthM,
      speed = metadata.designSpeedKmh,
      autoFitPvis = false
    ) => {
      if (stations.length === 0) {
        setTerrainData([]);
        setDemLoading(false);
        return;
      }

      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      const token = ++fetchTokenRef.current;
      setDemLoading(true);
      setDemError(null);

      try {
        const maxQueryStations = 140;
        const sampledIndices: number[] = [];
        if (stations.length <= maxQueryStations) {
          for (let i = 0; i < stations.length; i++) sampledIndices.push(i);
        } else {
          for (let k = 0; k < maxQueryStations - 1; k++) {
            sampledIndices.push(Math.round((k * (stations.length - 1)) / (maxQueryStations - 1)));
          }
          sampledIndices.push(stations.length - 1);
        }

        const uniqueSampled = Array.from(new Set(sampledIndices));
        const sampledStations = uniqueSampled.map((idx) => stations[idx]);

        const points: Array<{ lat: number; lng: number }> = [];
        for (const st of sampledStations) {
          for (const off of TERRAIN_CROSS_OFFSETS) {
            points.push({
              lat: Number((st.lat + st.normalLatOffsetPerM * off).toFixed(6)),
              lng: Number((st.lng + st.normalLngOffsetPerM * off).toFixed(6)),
            });
          }
        }

        const allElevations: number[] = [];
        let note = '';
        const chunkSize = 720;
        for (let i = 0; i < points.length; i += chunkSize) {
          const chunk = points.slice(i, i + chunkSize);
          const timeoutId = setTimeout(() => controller.abort(), 18000);
          try {
            const response = await fetch('/api/elevation', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ points: chunk, source }),
              signal: controller.signal,
            });
            const payload = await response.json();
            if (!response.ok) {
              throw new Error(payload?.error || `DEM query failed (${response.status})`);
            }
            allElevations.push(...(payload.elevations as number[]));
            note = payload.resolutionNote || payload.sourceUsed || source;
          } finally {
            clearTimeout(timeoutId);
          }
        }

        if (token !== fetchTokenRef.current) return;

        const offsetCount = TERRAIN_CROSS_OFFSETS.length;
        const sampledTerrain: StationTerrainData[] = sampledStations.map((st, sIdx) => {
          const base = sIdx * offsetCount;
          const crossPoints = TERRAIN_CROSS_OFFSETS.map((off, oIdx) => ({
            offsetM: off,
            elevationM: allElevations[base + oIdx] ?? 0,
          }));
          const centerPt = crossPoints.find((c) => c.offsetM === 0);
          return {
            station: st.station,
            centerlineElevationM: centerPt?.elevationM ?? 0,
            crossPoints,
          };
        });

        let parsedTerrain: StationTerrainData[];
        if (sampledTerrain.length === stations.length) {
          parsedTerrain = sampledTerrain;
        } else {
          let cursor = 0;
          parsedTerrain = stations.map((st) => {
            while (
              cursor < sampledTerrain.length - 2 &&
              sampledTerrain[cursor + 1].station < st.station
            ) {
              cursor++;
            }
            const a = sampledTerrain[cursor];
            const b = sampledTerrain[Math.min(sampledTerrain.length - 1, cursor + 1)];
            const span = Math.max(1e-6, b.station - a.station);
            const t = Math.max(0, Math.min(1, (st.station - a.station) / span));
            const crossPoints = TERRAIN_CROSS_OFFSETS.map((off, idx) => ({
              offsetM: off,
              elevationM: Number(
                (a.crossPoints[idx].elevationM + t * (b.crossPoints[idx].elevationM - a.crossPoints[idx].elevationM)).toFixed(2)
              ),
            }));
            const centerPt = crossPoints.find((c) => c.offsetM === 0);
            return {
              station: st.station,
              centerlineElevationM: centerPt?.elevationM ?? 0,
              crossPoints,
            };
          });
        }

        setTerrainData(parsedTerrain);
        setDemResolutionNote(note);
        setDemStale(false);

        if (autoFitPvis || pendingAutoFitRef.current) {
          pendingAutoFitRef.current = false;
          setPvis(autoGenerateBalancedPVIs(parsedTerrain, totalLen, speed, metadata.designStandard));
        }
      } catch (err) {
        if (token !== fetchTokenRef.current) return;
        if (err instanceof DOMException && err.name === 'AbortError') {
          setDemError('DEM request timed out or was cancelled. Please retry.');
        } else {
          setDemError(err instanceof Error ? err.message : 'Unable to fetch open DEM elevations.');
        }
      } finally {
        if (token === fetchTokenRef.current) {
          setDemLoading(false);
        }
      }
    },
    [horizontal.stations, horizontal.totalLengthM, demSource, metadata.designSpeedKmh]
  );

  useEffect(() => {
    fetchDemElevations(
      horizontal.stations,
      demSource,
      horizontal.totalLengthM,
      metadata.designSpeedKmh,
      true
    );
  }, []);

  const vertical = useMemo(
    () =>
      computeVerticalAlignment(
        pvis,
        horizontal.totalLengthM,
        metadata,
        terrainData,
        horizontal.stations
      ),
    [pvis, horizontal.totalLengthM, metadata, terrainData, horizontal.stations]
  );

  const superelevationProfile = useMemo(
    () => computeSuperelevationProfile(horizontal, template),
    [horizontal, template]
  );

  const coordinationFindings = useMemo(
    () =>
      auditAlignmentCoordination(
        horizontal,
        vertical.curves,
        vertical.samples,
        pvis,
        superelevationProfile,
        metadata
      ),
    [horizontal, vertical.curves, vertical.samples, pvis, superelevationProfile, metadata]
  );

  const { crossSections, earthwork } = useMemo(
    () =>
      computeCrossSectionsAndEarthwork(
        horizontal.stations,
        vertical.samples,
        terrainData,
        template,
        metadata,
        structures,
        economics,
        horizontal.curves
      ),
    [horizontal.stations, horizontal.curves, vertical.samples, terrainData, template, metadata, structures, economics]
  );

  const handleUpdateMetadata = (patch: Partial<ProjectMetadata>) => {
    setMetadata((prev) => ({ ...prev, ...patch }));
    if (patch.stationIntervalM !== undefined) {
      setDemStale(true);
    }
  };

  const handleChangePis = (nextPis: HorizontalPI[]) => {
    setPis(nextPis);
    setDemStale(true);
  };

  const handleSelectPreset = (preset: CorridorPreset) => {
    setMetadata(preset.metadata);
    setPis(preset.pis);
    setTemplate(preset.template);
    setStructures(preset.structures);
    setEconomics(preset.economics);
    const nextH = computeHorizontalAlignment(preset.pis, preset.metadata, preset.template);
    pendingAutoFitRef.current = true;
    fetchDemElevations(
      nextH.stations,
      demSource,
      nextH.totalLengthM,
      preset.metadata.designSpeedKmh,
      true
    );
  };

  const handleChangeDemSource = (source: DemRepository) => {
    setDemSource(source);
    fetchDemElevations(
      horizontal.stations,
      source,
      horizontal.totalLengthM,
      metadata.designSpeedKmh,
      false
    );
  };

  const handleImportProject = (data: {
    metadata: ProjectMetadata;
    pis: HorizontalPI[];
    pvis: VerticalPVI[];
    template: CrossSectionTemplate;
    structures?: StructureZone[];
    economics?: EconomicsConfig;
  }) => {
    setMetadata(data.metadata);
    setPis(data.pis);
    setPvis(data.pvis);
    setTemplate(data.template);
    setStructures(data.structures ?? []);
    setEconomics(data.economics ?? createDefaultEconomics(data.metadata.designStandard));
    const nextH = computeHorizontalAlignment(data.pis, data.metadata, data.template);
    pendingAutoFitRef.current = false;
    fetchDemElevations(
      nextH.stations,
      demSource,
      nextH.totalLengthM,
      data.metadata.designSpeedKmh,
      false
    );
  };

  const navTabs: Array<{ id: WorkflowTab; label: string }> = [
    { id: 'horizontal', label: 'Horizontal' },
    { id: 'vertical', label: 'Vertical' },
    { id: 'cross-section', label: 'Cross-Section' },
    { id: 'report', label: 'Earthwork & Report' },
    { id: 'guide', label: 'How to Use' },
  ];

  return (
    <div className="h-screen flex flex-col bg-[#f5f6f7] text-[#1c1e21] overflow-hidden print-flow">
      {/* 3-Zone Top Bar Contract */}
      <header className="no-print h-14 shrink-0 bg-white border-b border-[#dadde1] px-6 flex items-center justify-between gap-8">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab('horizontal');
          }}
          className="text-lg font-bold tracking-tight text-[#1c1e21] hover:text-[#2e8555] transition-colors whitespace-nowrap shrink-0 font-display"
        >
          TerraLine
        </a>

        <nav className="flex items-center gap-6 overflow-x-auto">
          {navTabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`py-4 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-[#2e8555] text-[#2e8555]'
                    : 'border-transparent text-[#525860] hover:text-[#2e8555]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>

        <div className="shrink-0">
          <button
            type="button"
            onClick={() => {
              if (activeTab === 'report') {
                window.print();
              } else {
                setActiveTab('report');
              }
            }}
            className="px-4 py-2 text-xs font-semibold text-white bg-[#2e8555] rounded-md hover:bg-[#29784c] transition-colors whitespace-nowrap shrink-0"
          >
            Export Report
          </button>
        </div>
      </header>

      <main className="flex-1 flex flex-col min-h-0">
        {activeTab === 'horizontal' && (
          <HorizontalWorkspace
            metadata={metadata}
            onUpdateMetadata={handleUpdateMetadata}
            pis={pis}
            onChangePis={handleChangePis}
            horizontal={horizontal}
            superelevationProfile={superelevationProfile}
            coordinationFindings={coordinationFindings}
            template={template}
            onSelectPreset={handleSelectPreset}
            onFetchDem={() =>
              fetchDemElevations(
                horizontal.stations,
                demSource,
                horizontal.totalLengthM,
                metadata.designSpeedKmh,
                pvis.length < 2
              )
            }
            demLoading={demLoading}
            demStale={demStale}
            hasDemData={terrainData.length > 0}
            demError={demError}
            onProceedToVertical={() => setActiveTab('vertical')}
          />
        )}

        {activeTab === 'vertical' && (
          <VerticalWorkspace
            metadata={metadata}
            totalLengthM={horizontal.totalLengthM}
            demSource={demSource}
            onChangeDemSource={handleChangeDemSource}
            demResolutionNote={demResolutionNote}
            demLoading={demLoading}
            demError={demError}
            demStale={demStale}
            onFetchDem={() =>
              fetchDemElevations(
                horizontal.stations,
                demSource,
                horizontal.totalLengthM,
                metadata.designSpeedKmh,
                pvis.length < 2
              )
            }
            terrainData={terrainData}
            pvis={pvis}
            onChangePvis={setPvis}
            onAutoBalancePvis={() =>
              setPvis(
                autoGenerateBalancedPVIs(
                  terrainData,
                  horizontal.totalLengthM,
                  metadata.designSpeedKmh,
                  metadata.designStandard
                )
              )
            }
            verticalCurves={vertical.curves}
            verticalSamples={vertical.samples}
            verticalWarnings={vertical.warnings}
            coordinationFindings={coordinationFindings}
            onProceedToCrossSection={() => setActiveTab('cross-section')}
          />
        )}

        {activeTab === 'cross-section' && (
          <CrossSectionWorkspace
            metadata={metadata}
            totalLengthM={horizontal.totalLengthM}
            template={template}
            onChangeTemplate={(patch) => setTemplate((prev) => ({ ...prev, ...patch }))}
            structures={structures}
            onChangeStructures={setStructures}
            crossSections={crossSections}
            onProceedToReport={() => setActiveTab('report')}
          />
        )}

        {activeTab === 'report' && (
          <ReportWorkspace
            metadata={metadata}
            onUpdateMetadata={handleUpdateMetadata}
            pis={pis}
            pvis={pvis}
            horizontal={horizontal}
            verticalCurves={vertical.curves}
            verticalWarnings={vertical.warnings}
            coordinationFindings={coordinationFindings}
            template={template}
            structures={structures}
            economics={economics}
            onChangeEconomics={(patch) => setEconomics((prev) => ({ ...prev, ...patch }))}
            onUpdatePavementLayerRate={(layerId, unitRatePerM3) =>
              setTemplate((prev) => ({
                ...prev,
                pavementLayers: (prev.pavementLayers ?? []).map((l) =>
                  l.id === layerId ? { ...l, unitRatePerM3 } : l
                ),
              }))
            }
            crossSections={crossSections}
            earthwork={earthwork}
            demResolutionNote={demResolutionNote}
            onImportProject={handleImportProject}
          />
        )}

        {activeTab === 'guide' && <HowToUseWorkspace onNavigateTab={setActiveTab} />}
      </main>
    </div>
  );
}
