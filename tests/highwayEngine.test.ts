import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TERRAIN_CROSS_OFFSETS,
  auditAlignmentCoordination,
  autoGenerateBalancedPVIs,
  computeCrossSectionsAndEarthwork,
  computeCurveExtraWidening,
  computeHorizontalAlignment,
  computeHorizontalMiddleOrdinate,
  computeSuperelevationProfile,
  computeVerticalAlignment,
  formatChainage,
  getMaxAllowableGrade,
  getMinVerticalKValues,
  getSideFrictionFactor,
  getStoppingSightDistance,
  latLngToLocalXY,
  localXYToLatLng,
} from '../src/engine/highwayEngine.ts';
import { CORRIDOR_PRESETS, createDefaultEconomics, createDefaultPavementLayers } from '../src/data/presets.ts';
import type {
  AlignmentStationPoint,
  CrossSectionTemplate,
  HorizontalPI,
  ProjectMetadata,
  StationTerrainData,
  StructureZone,
  VerticalPVI,
} from '../src/types/highway.ts';

const baseMeta: ProjectMetadata = {
  projectName: 'Engineering Audit Test Corridor',
  projectCode: 'TL-TEST-01',
  clientOrganization: 'QA Civil Audit',
  designerName: 'Test Engineer',
  locationLabel: 'Test Range',
  designStandard: 'AASHTO',
  designSpeedKmh: 80,
  maxSuperelevationPct: 6,
  stationIntervalM: 25,
  rowWidthM: 45,
  terrainClass: 'Rolling',
};

const baseTemplate: CrossSectionTemplate = {
  lanes: 2,
  laneWidthM: 3.5,
  shoulderWidthM: 1.5,
  vergeWidthM: 0.5,
  medianWidthM: 0,
  normalCrownPct: 0, // zero crown for exact analytical trapezoid checks unless testing crown/e
  shoulderCrossSlopePct: 0,
  cutSlopeHV: 1.0,
  fillSlopeHV: 1.5,
  ditchWidthM: 0,
  ditchDepthM: 0,
  pavementThicknessM: 0.5,
  topsoilStripDepthM: 0.15,
  shrinkageFactor: 0.9,
  rockCutRatioPct: 25,
};

test('Chainage formatting formats kilometers and meters cleanly', () => {
  assert.equal(formatChainage(0), '0+000.0');
  assert.equal(formatChainage(25), '0+025.0');
  assert.equal(formatChainage(1450.5), '1+450.5');
});

test('Horizontal alignment handles 0 or 1 PI gracefully without crashing', () => {
  const empty = computeHorizontalAlignment([], baseMeta);
  assert.equal(empty.totalLengthM, 0);
  assert.equal(empty.stations.length, 0);
  assert.ok(empty.geometryWarnings.length > 0);

  const single = computeHorizontalAlignment(
    [{ id: 'pi-0', label: 'BOP (PI-0)', lat: 35.0, lng: -120.0, radiusM: 300, spiralLengthM: 0 }],
    baseMeta
  );
  assert.equal(single.totalLengthM, 0);
  assert.equal(single.curves.length, 0);
});

test('2-point straight horizontal alignment matches local tangent distance', () => {
  const originLat = 35.0;
  const originLng = -120.0;
  const p1 = localXYToLatLng(0, 1000, originLat, originLng);
  const pis: HorizontalPI[] = [
    { id: 'pi-0', label: 'BOP (PI-0)', lat: originLat, lng: originLng, radiusM: 300, spiralLengthM: 0 },
    { id: 'pi-1', label: 'EOP (PI-1)', lat: p1.lat, lng: p1.lng, radiusM: 300, spiralLengthM: 0 },
  ];

  const res = computeHorizontalAlignment(pis, baseMeta);
  assert.ok(Math.abs(res.totalLengthM - 1000) < 0.5, `Expected ~1000m, got ${res.totalLengthM}`);
  assert.equal(res.curves.length, 0);
  assert.equal(res.stations[0].station, 0);
  assert.ok(Math.abs(res.stations[res.stations.length - 1].station - 1000) < 0.5);
  assert.ok(Math.abs(res.stations[0].azimuthDeg - 0) < 0.1);
});

test('90-degree pure circular curve (Ls=0) satisfies T=R and Lc=pi*R/2', () => {
  const oLat = 35.0;
  const oLng = -120.0;
  const p1 = localXYToLatLng(0, 600, oLat, oLng);
  const p2 = localXYToLatLng(600, 600, oLat, oLng);
  const R = 300;
  const pis: HorizontalPI[] = [
    { id: 'pi-0', label: 'BOP (PI-0)', lat: oLat, lng: oLng, radiusM: R, spiralLengthM: 0 },
    { id: 'pi-1', label: 'PI-1', lat: p1.lat, lng: p1.lng, radiusM: R, spiralLengthM: 0 },
    { id: 'pi-2', label: 'EOP (PI-2)', lat: p2.lat, lng: p2.lng, radiusM: R, spiralLengthM: 0 },
  ];

  const res = computeHorizontalAlignment(pis, baseMeta);
  assert.equal(res.curves.length, 1);
  const c = res.curves[0];
  assert.equal(c.turnDirection, 'Right');
  assert.ok(Math.abs(c.deflectionDeg - 90) < 0.2);
  assert.ok(Math.abs(c.tangentLengthM - R) < 0.5);
  assert.ok(Math.abs(c.circularLengthM - (Math.PI * R) / 2) < 0.8);
  const expectedTotal = (600 - R) + (Math.PI * R) / 2 + (600 - R);
  assert.ok(Math.abs(res.totalLengthM - expectedTotal) < 1.0);
});

test('Clothoid-circular-clothoid curves maintain continuous geometry for Left and Right turns', () => {
  const oLat = 35.0;
  const oLng = -120.0;

  for (const turnX of [700, -700]) {
    const p1 = localXYToLatLng(0, 700, oLat, oLng);
    const p2 = localXYToLatLng(turnX, 900, oLat, oLng);
    const pis: HorizontalPI[] = [
      { id: 'pi-0', label: 'BOP (PI-0)', lat: oLat, lng: oLng, radiusM: 300, spiralLengthM: 0 },
      { id: 'pi-1', label: 'PI-1', lat: p1.lat, lng: p1.lng, radiusM: 300, spiralLengthM: 60 },
      { id: 'pi-2', label: 'EOP (PI-2)', lat: p2.lat, lng: p2.lng, radiusM: 300, spiralLengthM: 0 },
    ];

    const res = computeHorizontalAlignment(pis, baseMeta);
    assert.equal(res.curves.length, 1);
    const c = res.curves[0];
    assert.equal(c.turnDirection, turnX > 0 ? 'Right' : 'Left');
    assert.equal(c.spiralLengthM, 60);
    assert.ok(c.compliant);

    // Check continuity across every station step in polylinePoints
    for (let i = 1; i < res.polylinePoints.length; i++) {
      const a = latLngToLocalXY(res.polylinePoints[i - 1].lat, res.polylinePoints[i - 1].lng, oLat, oLng);
      const b = latLngToLocalXY(res.polylinePoints[i].lat, res.polylinePoints[i].lng, oLat, oLng);
      const stepDist = Math.hypot(b.x - a.x, b.y - a.y);
      assert.ok(stepDist <= 10.5, `Discontinuity jump of ${stepDist.toFixed(2)}m between polyline points`);
    }
  }
});

test('Horizontal compliance flags R < Rmin and clamps excessive spiral Ls', () => {
  const oLat = 35.0;
  const oLng = -120.0;
  const p1 = localXYToLatLng(0, 500, oLat, oLng);
  const p2 = localXYToLatLng(200, 900, oLat, oLng); // ~26.5 deg deflection (~0.46 rad)

  const pis: HorizontalPI[] = [
    { id: 'pi-0', label: 'BOP (PI-0)', lat: oLat, lng: oLng, radiusM: 120, spiralLengthM: 0 },
    { id: 'pi-1', label: 'PI-1', lat: p1.lat, lng: p1.lng, radiusM: 120, spiralLengthM: 120 },
    { id: 'pi-2', label: 'EOP (PI-2)', lat: p2.lat, lng: p2.lng, radiusM: 120, spiralLengthM: 0 },
  ];

  const fMax = getSideFrictionFactor(baseMeta.designSpeedKmh);
  const expectedRmin = Math.ceil((80 * 80) / (127 * (0.06 + fMax)));

  const res = computeHorizontalAlignment(pis, baseMeta);
  assert.equal(res.curves[0].minAllowedRadiusM, expectedRmin);
  assert.equal(res.curves[0].compliant, false);
  assert.ok(res.curves[0].spiralLengthM < 120, 'Ls exceeding R*delta must be clamped');
  assert.ok(res.geometryWarnings.length > 0);
});

test('Parabolic vertical curve checks crest turning point, SSD K-value, and prevents curve overlap', () => {
  const pvis: VerticalPVI[] = [
    { id: 'v0', label: 'PVI-0 (BOP)', station: 0, elevationM: 100, curveLengthM: 0 },
    { id: 'v1', label: 'PVI-1', station: 500, elevationM: 120, curveLengthM: 400 }, // +4% in
    { id: 'v2', label: 'PVI-2', station: 700, elevationM: 112, curveLengthM: 400 }, // -4% out -> overlap!
    { id: 'v3', label: 'PVI-3 (EOP)', station: 1200, elevationM: 112, curveLengthM: 0 },
  ];

  const stations: AlignmentStationPoint[] = [];
  for (let s = 0; s <= 1200; s += 25) {
    stations.push({
      station: s,
      lat: 35,
      lng: -120,
      xM: 0,
      yM: s,
      azimuthDeg: 0,
      normalLatOffsetPerM: 0,
      normalLngOffsetPerM: 0,
      elementType: 'Tangent',
      radiusM: null,
      turnDirection: 'Straight',
      superelevationPct: 0,
      extraWideningM: 0,
      requiredSightOffsetM: 0,
    });
  }

  const terrain: StationTerrainData[] = stations.map((st) => ({
    station: st.station,
    centerlineElevationM: 110,
    crossPoints: TERRAIN_CROSS_OFFSETS.map((o) => ({ offsetM: o, elevationM: 110 })),
  }));

  const vRes = computeVerticalAlignment(pvis, 1200, baseMeta, terrain, stations);
  assert.equal(vRes.curves.length, 2);
  assert.ok(
    vRes.curves[0].evcStation <= vRes.curves[1].bvcStation + 1e-6,
    `Expected non-overlapping vertical curves: EVC1=${vRes.curves[0].evcStation}, BVC2=${vRes.curves[1].bvcStation}`
  );
  assert.equal(vRes.curves[0].curveType, 'Crest');

  // Verify single-curve crest high point mathematically: +4% to -4% at L=300 => peak right at PVI
  const singleCrest = computeVerticalAlignment(
    [
      { id: 'v0', label: 'PVI-0', station: 0, elevationM: 100, curveLengthM: 0 },
      { id: 'v1', label: 'PVI-1', station: 500, elevationM: 120, curveLengthM: 300 },
      { id: 'v2', label: 'PVI-2', station: 1000, elevationM: 100, curveLengthM: 0 },
    ],
    1000,
    baseMeta,
    terrain,
    stations.filter((s) => s.station <= 1000)
  );
  assert.equal(singleCrest.curves[0].highLowStation, 500);
  // Tangent at 500 is 120m; midpoint offset = A*L/800 = 8*300/800 = 3.0m => 117.0m
  assert.equal(singleCrest.curves[0].highLowElevationM, 117);
  // K = 300 / 8 = 37.5; SSD@80 = 130 => minK = 130^2 / 658 = 25.7 => compliant
  assert.equal(singleCrest.curves[0].sightDistanceM, getStoppingSightDistance(80));
  assert.equal(singleCrest.curves[0].compliant, true);
  assert.ok(getMaxAllowableGrade(80, 'Rolling') >= 4.0);
});

test('Cross-section cut & fill areas match analytical trapezoid equations within 1.5%', () => {
  const halfFormation = (baseTemplate.lanes / 2) * baseTemplate.laneWidthM + baseTemplate.shoulderWidthM + baseTemplate.vergeWidthM;
  const fullSubgradeW = 2 * halfFormation; // 2 * (3.5 + 1.5 + 0.5) = 11.0 m

  const stations: AlignmentStationPoint[] = [
    {
      station: 0,
      lat: 35,
      lng: -120,
      xM: 0,
      yM: 0,
      azimuthDeg: 0,
      normalLatOffsetPerM: 0,
      normalLngOffsetPerM: 0,
      elementType: 'Tangent',
      radiusM: null,
      turnDirection: 'Straight',
      superelevationPct: 0,
      extraWideningM: 0,
      requiredSightOffsetM: 0,
    },
    {
      station: 100,
      lat: 35,
      lng: -120,
      xM: 0,
      yM: 100,
      azimuthDeg: 0,
      normalLatOffsetPerM: 0,
      normalLngOffsetPerM: 0,
      elementType: 'Tangent',
      radiusM: null,
      turnDirection: 'Straight',
      superelevationPct: 0,
      extraWideningM: 0,
      requiredSightOffsetM: 0,
    },
  ];

  // Case 1: Pure Cut of depth d = 4.0m (FGL=100.5, SGL=100.0, Terrain=104.0)
  const cutTerrain: StationTerrainData[] = stations.map((s) => ({
    station: s.station,
    centerlineElevationM: 104,
    crossPoints: TERRAIN_CROSS_OFFSETS.map((o) => ({ offsetM: o, elevationM: 104 })),
  }));
  const cutSamples = stations.map((s) => ({
    station: s.station,
    designElevationM: 100.5,
    gradePct: 0,
    terrainElevationM: 104,
  }));

  const cutRes = computeCrossSectionsAndEarthwork(stations, cutSamples, cutTerrain, baseTemplate, baseMeta);
  const expectedCutArea = (fullSubgradeW + 4.0 * baseTemplate.cutSlopeHV) * 4.0; // (11 + 4) * 4 = 60 m^2
  assert.ok(
    Math.abs(cutRes.crossSections[0].cutAreaM2 - expectedCutArea) / expectedCutArea < 0.015,
    `Expected cut area ~${expectedCutArea}, got ${cutRes.crossSections[0].cutAreaM2}`
  );
  assert.equal(cutRes.crossSections[0].fillAreaM2, 0);
  assert.equal(cutRes.earthwork.totalCutAvgEndM3, cutRes.earthwork.totalCutPrismoidalM3);

  // Case 2: Pure Fill of height h = 4.0m (FGL=100.5, SGL=100.0, Terrain=96.0)
  const fillTerrain: StationTerrainData[] = stations.map((s) => ({
    station: s.station,
    centerlineElevationM: 96,
    crossPoints: TERRAIN_CROSS_OFFSETS.map((o) => ({ offsetM: o, elevationM: 96 })),
  }));
  const fillRes = computeCrossSectionsAndEarthwork(stations, cutSamples, fillTerrain, baseTemplate, baseMeta);
  const expectedFillArea = (fullSubgradeW + 4.0 * baseTemplate.fillSlopeHV) * 4.0; // (11 + 6) * 4 = 68 m^2
  assert.ok(
    Math.abs(fillRes.crossSections[0].fillAreaM2 - expectedFillArea) / expectedFillArea < 0.015,
    `Expected fill area ~${expectedFillArea}, got ${fillRes.crossSections[0].fillAreaM2}`
  );
  assert.equal(fillRes.crossSections[0].cutAreaM2, 0);
});

test('Superelevation orientation and ROW containment checks behave accurately', () => {
  const stations: AlignmentStationPoint[] = [
    {
      station: 0,
      lat: 35,
      lng: -120,
      xM: 0,
      yM: 0,
      azimuthDeg: 0,
      normalLatOffsetPerM: 0,
      normalLngOffsetPerM: 0,
      elementType: 'Circular',
      radiusM: 250,
      turnDirection: 'Right',
      superelevationPct: 6,
      extraWideningM: 0,
      requiredSightOffsetM: 0,
    },
  ];
  const samples = [{ station: 0, designElevationM: 100, gradePct: 0, terrainElevationM: 120 }];
  const terrain: StationTerrainData[] = [
    {
      station: 0,
      centerlineElevationM: 120,
      crossPoints: TERRAIN_CROSS_OFFSETS.map((o) => ({ offsetM: o, elevationM: 120 })),
    },
  ];

  const res = computeCrossSectionsAndEarthwork(stations, samples, terrain, baseTemplate, {
    ...baseMeta,
    rowWidthM: 30, // half ROW = 15m; 20m cut exceeds ROW!
  });
  const cs = res.crossSections[0];
  const leftLane = cs.designProfile.find((v) => v.part === 'lane' && v.offsetM < 0)!;
  const rightLane = cs.designProfile.find((v) => v.part === 'lane' && v.offsetM > 0)!;
  assert.ok(leftLane.elevationM > 100 && rightLane.elevationM < 100, 'Right turn must elevate left outer edge');
  assert.equal(cs.rowExceeded, true, 'Deep 20m cut must flag ROW exceedance');
});

test('All corridor presets compute valid geometry, balanced PVIs, and earthwork summaries', () => {
  for (const preset of CORRIDOR_PRESETS) {
    const horiz = computeHorizontalAlignment(preset.pis, preset.metadata, preset.template);
    assert.ok(horiz.totalLengthM > 500, `${preset.id} totalLengthM should exceed 500m`);
    assert.ok(horiz.curves.length >= 2, `${preset.id} should have curves`);
    for (const curve of horiz.curves) {
      assert.equal(curve.compliant, true, `${preset.id} ${curve.piLabel} should satisfy standard Rmin`);
    }

    const fakeTerrain: StationTerrainData[] = horiz.stations.map((s) => ({
      station: s.station,
      centerlineElevationM: 500 + Math.sin(s.station / 250) * 8,
      crossPoints: TERRAIN_CROSS_OFFSETS.map((o) => ({
        offsetM: o,
        elevationM: 500 + Math.sin(s.station / 250) * 8 + o * 0.05,
      })),
    }));

    const pvis = autoGenerateBalancedPVIs(
      fakeTerrain,
      horiz.totalLengthM,
      preset.metadata.designSpeedKmh,
      preset.metadata.designStandard
    );
    const vert = computeVerticalAlignment(pvis, horiz.totalLengthM, preset.metadata, fakeTerrain, horiz.stations);
    const { crossSections, earthwork } = computeCrossSectionsAndEarthwork(
      horiz.stations,
      vert.samples,
      fakeTerrain,
      preset.template,
      preset.metadata,
      preset.structures,
      preset.economics,
      horiz.curves
    );

    assert.equal(crossSections.length, horiz.stations.length);
    assert.ok(earthwork.segments.length === crossSections.length - 1);
    assert.ok(earthwork.totalCutAvgEndM3 > 0 || earthwork.totalFillAvgEndM3 > 0);
  }
});

test('Earthwork volumes distinguish Average End Area vs Prismoidal and track Mass Haul balance stations', () => {
  const stations: AlignmentStationPoint[] = [0, 60, 120].map((s) => ({
    station: s,
    lat: 35,
    lng: -120,
    xM: 0,
    yM: s,
    azimuthDeg: 0,
    normalLatOffsetPerM: 0,
    normalLngOffsetPerM: 0,
    elementType: 'Tangent',
    radiusM: null,
    turnDirection: 'Straight',
    superelevationPct: 0,
    extraWideningM: 0,
    requiredSightOffsetM: 0,
  }));

  // Station 0: ~6m cut; Station 60: ~0m transition; Station 120: ~6m fill
  const terrain: StationTerrainData[] = [
    { station: 0, centerlineElevationM: 106, crossPoints: TERRAIN_CROSS_OFFSETS.map((o) => ({ offsetM: o, elevationM: 106 })) },
    { station: 60, centerlineElevationM: 99.5, crossPoints: TERRAIN_CROSS_OFFSETS.map((o) => ({ offsetM: o, elevationM: 99.5 })) },
    { station: 120, centerlineElevationM: 93.5, crossPoints: TERRAIN_CROSS_OFFSETS.map((o) => ({ offsetM: o, elevationM: 93.5 })) },
  ];
  const samples = stations.map((s) => ({
    station: s.station,
    designElevationM: 100,
    gradePct: 0,
    terrainElevationM: terrain.find((t) => t.station === s.station)!.centerlineElevationM,
  }));

  const dividedTemplate: CrossSectionTemplate = {
    ...baseTemplate,
    lanes: 4,
    medianWidthM: 3.6,
  };
  const { crossSections, earthwork } = computeCrossSectionsAndEarthwork(
    stations,
    samples,
    terrain,
    dividedTemplate,
    baseMeta
  );

  // Verify 4-lane divided profile includes median vertices
  assert.ok(crossSections[0].designProfile.some((v) => v.part === 'median'));
  // Segment 0 tapers from large cut to 0 => Avg End > Prismoidal strictly
  assert.ok(earthwork.totalCutAvgEndM3 > earthwork.totalCutPrismoidalM3);
  // Balance station must exist between cut section and fill section
  assert.ok(earthwork.balanceStations.length >= 1, 'Expected at least one Mass Haul balance station');
  assert.equal(
    earthwork.netEarthworkPrismoidalM3,
    earthwork.totalAdjustedCutPrismoidalM3 - earthwork.totalFillPrismoidalM3
  );
});

test('Vertical K-value warning system flags non-compliant curves when designSpeedKmh increases and provides exact minRequiredLengthM', () => {
  const stations: AlignmentStationPoint[] = [];
  for (let s = 0; s <= 1000; s += 20) {
    stations.push({
      station: s,
      lat: 35,
      lng: -120,
      xM: 0,
      yM: s,
      azimuthDeg: 0,
      normalLatOffsetPerM: 0,
      normalLngOffsetPerM: 0,
      elementType: 'Tangent',
      radiusM: null,
      turnDirection: 'Straight',
      superelevationPct: 0,
      extraWideningM: 0,
      requiredSightOffsetM: 0,
    });
  }
  const terrain: StationTerrainData[] = [0, 250, 500, 750, 1000].map((s) => ({
    station: s,
    centerlineElevationM: 100,
    crossPoints: TERRAIN_CROSS_OFFSETS.map((o) => ({ offsetM: o, elevationM: 100 })),
  }));
  const pvis: VerticalPVI[] = [
    { id: 'v0', label: 'PVI-0 (BOP)', station: 0, elevationM: 100, curveLengthM: 0 },
    { id: 'v1', label: 'PVI-1', station: 500, elevationM: 115, curveLengthM: 100 }, // +3% to -3% => A=6%, K=16.7
    { id: 'v2', label: 'PVI-2 (EOP)', station: 1000, elevationM: 100, curveLengthM: 0 },
  ];

  // At 60 km/h (Crest Kmin=11.0, minAbsL=36m), K=16.7 passes!
  const v60 = computeVerticalAlignment(pvis, 1000, { ...baseMeta, designSpeedKmh: 60 }, terrain, stations);
  assert.equal(v60.curves[0].compliant, true);
  assert.equal(v60.curves[0].warning, undefined);

  // At 100 km/h (SSD=185m, Crest Kmin=52.0), K=16.7 MUST fail with Lmin >= 6 * 52.0 = 312m!
  const v100 = computeVerticalAlignment(pvis, 1000, { ...baseMeta, designSpeedKmh: 100 }, terrain, stations);
  const k100 = getMinVerticalKValues(100);
  assert.equal(v100.curves[0].compliant, false);
  assert.equal(v100.curves[0].minRequiredK, k100.crestMinK);
  assert.ok(v100.curves[0].minRequiredLengthM >= Math.ceil(6 * k100.crestMinK));
  assert.ok(v100.warnings.some((w) => w.includes('K=16.7') && w.includes('100 km/h')));

  // Terrain interpolation fallback: 20m stations still get interpolated DEM elevations from 250m-spaced terrainData
  assert.ok(v100.samples.every((s) => s.terrainElevationM !== null));

  // Fixing curve length to minRequiredLengthM makes it pass cleanly
  const fixed = computeVerticalAlignment(
    pvis.map((p) => (p.id === 'v1' ? { ...p, curveLengthM: v100.curves[0].minRequiredLengthM } : p)),
    1000,
    { ...baseMeta, designSpeedKmh: 100 },
    terrain,
    stations
  );
  assert.equal(fixed.curves[0].compliant, true);
});

test('Coincident horizontal PIs do not crash station evaluation', () => {
  const pis: HorizontalPI[] = [
    { id: 'pi-0', label: 'BOP (PI-0)', lat: 35.0, lng: -120.0, radiusM: 200, spiralLengthM: 0 },
    { id: 'pi-1', label: 'EOP (PI-1)', lat: 35.0, lng: -120.0, radiusM: 200, spiralLengthM: 0 },
  ];
  const res = computeHorizontalAlignment(pis, baseMeta);
  assert.equal(res.totalLengthM, 0);
  assert.equal(res.stations.length, 0);
});

test('Curve Extra Widening and Horizontal Sight Distance HSO Middle Ordinate M compute accurately', () => {
  const wIrc = computeCurveExtraWidening(150, 60, 2, 'IRC');
  // IRC: (2*36)/(2*150) + 60/(9.5*sqrt(150)) = 0.24 + 0.515 = 0.755 -> 0.75m
  assert.ok(wIrc >= 0.7 && wIrc <= 0.8, `Expected ~0.75m widening, got ${wIrc}`);
  assert.equal(computeCurveExtraWidening(450, 80, 2, 'IRC'), 0);

  // HSO M for R=200m, L=300m, S=130m: M = 200*(1 - cos(130/400)) = ~10.46m
  const hso = computeHorizontalMiddleOrdinate(200, 300, 130);
  assert.ok(Math.abs(hso - 10.46) < 0.15, `Expected ~10.46m HSO M, got ${hso}`);

  // Alignment builds sightline envelopes and detects tight inside ROW clearance
  const oLat = 35.0;
  const oLng = -120.0;
  const p1 = localXYToLatLng(0, 500, oLat, oLng);
  const p2 = localXYToLatLng(450, 750, oLat, oLng);
  const pis: HorizontalPI[] = [
    { id: 'pi-0', label: 'BOP (PI-0)', lat: oLat, lng: oLng, radiusM: 180, spiralLengthM: 0 },
    { id: 'pi-1', label: 'PI-1', lat: p1.lat, lng: p1.lng, radiusM: 180, spiralLengthM: 50 },
    { id: 'pi-2', label: 'EOP (PI-2)', lat: p2.lat, lng: p2.lng, radiusM: 180, spiralLengthM: 0 },
  ];
  const narrowRowMeta = { ...baseMeta, designStandard: 'IRC' as const, designSpeedKmh: 80, rowWidthM: 16 };
  const hRes = computeHorizontalAlignment(pis, narrowRowMeta, baseTemplate);
  assert.equal(hRes.sightlineEnvelopes.length, 1);
  assert.equal(hRes.curves[0].sightlineObstructed, true);
  assert.ok(hRes.curves[0].extraWideningM > 0.5);
});

test('Superelevation Attainment models Tangent Runout and 3D Coordination catches Crest-Curve + Flat Drainage', () => {
  const oLat = 35.0;
  const oLng = -120.0;
  const p1 = localXYToLatLng(0, 400, oLat, oLng);
  const p2 = localXYToLatLng(350, 700, oLat, oLng);
  const p3 = localXYToLatLng(750, 950, oLat, oLng); // Same-direction broken-back turn within short tangent
  const pis: HorizontalPI[] = [
    { id: 'pi-0', label: 'BOP (PI-0)', lat: oLat, lng: oLng, radiusM: 250, spiralLengthM: 0 },
    { id: 'pi-1', label: 'PI-1', lat: p1.lat, lng: p1.lng, radiusM: 240, spiralLengthM: 50 },
    { id: 'pi-2', label: 'PI-2', lat: p2.lat, lng: p2.lng, radiusM: 250, spiralLengthM: 50 },
    { id: 'pi-3', label: 'EOP (PI-3)', lat: p3.lat, lng: p3.lng, radiusM: 250, spiralLengthM: 0 },
  ];
  const hRes = computeHorizontalAlignment(pis, { ...baseMeta, stationIntervalM: 10 }, baseTemplate);
  const supProf = computeSuperelevationProfile(hRes, { ...baseTemplate, normalCrownPct: 2.5 });
  assert.ok(supProf.some((s) => s.inTangentRunout), 'Expected Tangent Runout transition stations before/after curves');

  const c1 = hRes.curves[0];
  const pvis: VerticalPVI[] = [
    { id: 'v0', label: 'PVI-0', station: 0, elevationM: 100, curveLengthM: 0 },
    { id: 'v1', label: 'PVI-1', station: Math.round(c1.tsStation + 40), elevationM: 120, curveLengthM: 200 },
    { id: 'v2', label: 'PVI-2', station: Math.round(hRes.totalLengthM), elevationM: 110, curveLengthM: 0 },
  ];
  const terrain: StationTerrainData[] = hRes.stations.map((s) => ({
    station: s.station,
    centerlineElevationM: 110,
    crossPoints: TERRAIN_CROSS_OFFSETS.map((o) => ({ offsetM: o, elevationM: 110 })),
  }));
  const vRes = computeVerticalAlignment(pvis, hRes.totalLengthM, baseMeta, terrain, hRes.stations);
  const findings = auditAlignmentCoordination(hRes, vRes.curves, vRes.samples, pvis, supProf, baseMeta);
  assert.ok(findings.some((f) => f.category === 'Crest-Curve'), 'Expected Crest-Curve coordination finding');
});

test('Benched cut slopes and Bridge / Culvert / Retaining Wall structure zones alter cross-sections accurately', () => {
  const stations: AlignmentStationPoint[] = [0, 50, 100, 150, 200].map((s) => ({
    station: s,
    lat: 35,
    lng: -120,
    xM: 0,
    yM: s,
    azimuthDeg: 0,
    normalLatOffsetPerM: 0,
    normalLngOffsetPerM: 0,
    elementType: 'Tangent',
    radiusM: null,
    turnDirection: 'Straight',
    superelevationPct: 0,
    extraWideningM: 0,
    requiredSightOffsetM: 0,
  }));

  // Deep 16m cut at station 0 & 50, flat fill at 100-200
  const terrain: StationTerrainData[] = stations.map((s) => ({
    station: s.station,
    centerlineElevationM: s.station <= 50 ? 116 : 92,
    crossPoints: TERRAIN_CROSS_OFFSETS.map((o) => ({
      offsetM: o,
      elevationM: s.station <= 50 ? 116 : 92,
    })),
  }));
  const samples = stations.map((s) => ({
    station: s.station,
    designElevationM: 100,
    gradePct: 0,
    terrainElevationM: terrain.find((t) => t.station === s.station)!.centerlineElevationM,
  }));

  const benchTemplate: CrossSectionTemplate = {
    ...baseTemplate,
    enableBenching: true,
    cutBenchIntervalM: 6,
    cutBenchWidthM: 2.5,
    fillBenchIntervalM: 6,
    fillBenchWidthM: 2.0,
    rockCutSlopeHV: 0.5,
    soilOverburdenDepthM: 3.0,
    pavementLayers: createDefaultPavementLayers(500, 'AASHTO'),
  };

  const structures: StructureZone[] = [
    { id: 'br-1', name: 'Creek Bridge', type: 'Bridge', fromStation: 100, toStation: 150 },
    { id: 'rw-1', name: 'Toe Wall', type: 'Retaining Wall', fromStation: 190, toStation: 200, wallSide: 'Right', wallOffsetM: 7.0 },
  ];

  const { crossSections, earthwork } = computeCrossSectionsAndEarthwork(
    stations,
    samples,
    terrain,
    benchTemplate,
    baseMeta,
    structures,
    createDefaultEconomics('AASHTO')
  );

  // Station 0 (16m deep cut) must include intermediate bench vertices
  assert.ok(crossSections[0].designProfile.some((v) => v.part === 'bench'), 'Expected bench vertices on 16m deep cut');
  // Stations 100 & 150 inside Bridge span must have zero cut/fill/pavement
  assert.equal(crossSections[2].structureType, 'Bridge');
  assert.equal(crossSections[2].cutAreaM2, 0);
  assert.equal(crossSections[2].fillAreaM2, 0);
  assert.equal(crossSections[2].pavementAreaM2, 0);
  assert.equal(earthwork.segments[2].structureExcluded, true);
  // Station 200 Retaining Wall clips fill slope on right side at ~7.0m
  assert.equal(crossSections[4].structureType, 'Retaining Wall');
  assert.ok(Math.abs(crossSections[4].rightCatchOffsetM - 7.0) < 0.2);
  assert.ok((crossSections[4].retainingWallRightM ?? 0) > 5);
  // Multi-layer pavement quantities & BOQ cost estimate computed
  assert.equal(earthwork.pavementLayerQuantities.length, 4);
  assert.ok(earthwork.totalEstimatedCost > 0);
  // Compound soil/rock cut on 16m cut produces explicit rock-break slope transition vertex
  assert.ok(crossSections[0].designProfile.some((v) => v.part === 'rock-break'), 'Expected rock-break vertex on compound rock cut');
});

test('IRC:73 vs AASHTO standards compute distinct f, SSD, Kmin, and max grades accurately', () => {
  assert.equal(getSideFrictionFactor(100, 'IRC'), 0.15);
  assert.equal(getSideFrictionFactor(100, 'AASHTO'), 0.12);

  assert.equal(getStoppingSightDistance(80, 'IRC'), 120);
  assert.equal(getStoppingSightDistance(80, 'AASHTO'), 130);

  const kIrc = getMinVerticalKValues(80, 'IRC');
  const kAashto = getMinVerticalKValues(80, 'AASHTO');
  assert.ok(kIrc.crestMinK > kAashto.crestMinK, 'IRC crest K (S^2/440) is stricter than AASHTO (S^2/658) at 80 km/h');
  assert.equal(getMaxAllowableGrade(80, 'Mountainous', 'IRC'), 6.0);
  assert.equal(CORRIDOR_PRESETS.length, 6);
  for (const preset of CORRIDOR_PRESETS) {
    assert.equal(preset.metadata.designStandard, 'IRC');
    assert.equal(preset.economics.currencySymbol, '₹');
  }
});

test('Mass Haul closure-chord bounds avgHaulDistanceM within corridor length and detects multi-step inside cut sightline obstruction', () => {
  const oLat = 24.87;
  const oLng = 73.68;
  const p1 = localXYToLatLng(0, 400, oLat, oLng);
  const p2 = localXYToLatLng(350, 700, oLat, oLng);
  const pis: HorizontalPI[] = [
    { id: 'pi-0', label: 'BOP (PI-0)', lat: oLat, lng: oLng, radiusM: 240, spiralLengthM: 0 },
    { id: 'pi-1', label: 'PI-1', lat: p1.lat, lng: p1.lng, radiusM: 240, spiralLengthM: 50 },
    { id: 'pi-2', label: 'EOP (PI-2)', lat: p2.lat, lng: p2.lng, radiusM: 240, spiralLengthM: 0 },
  ];
  const hRes = computeHorizontalAlignment(pis, { ...baseMeta, designStandard: 'IRC', rowWidthM: 60 }, baseTemplate);
  const terrain: StationTerrainData[] = hRes.stations.map((s) => ({
    station: s.station,
    centerlineElevationM: s.station < 300 ? 108 : 95,
    // Steep inside embankment/hill rising on +8m..+35m inside right curve
    crossPoints: TERRAIN_CROSS_OFFSETS.map((o) => ({
      offsetM: o,
      elevationM: (s.station < 300 ? 108 : 95) + (o > 5 ? 5 : 0),
    })),
  }));
  const samples = hRes.stations.map((s) => ({
    station: s.station,
    designElevationM: 100,
    gradePct: 0,
    terrainElevationM: s.station < 300 ? 108 : 95,
  }));
  const { crossSections, earthwork } = computeCrossSectionsAndEarthwork(
    hRes.stations,
    samples,
    terrain,
    baseTemplate,
    { ...baseMeta, designStandard: 'IRC', rowWidthM: 60 },
    [],
    createDefaultEconomics('IRC'),
    hRes.curves
  );
  assert.ok(earthwork.avgHaulDistanceM <= Math.ceil(hRes.totalLengthM));
  assert.ok(crossSections.some((cs) => cs.sightlineObstructed), 'Expected inside cut ridge to trigger sightline obstruction');
});

