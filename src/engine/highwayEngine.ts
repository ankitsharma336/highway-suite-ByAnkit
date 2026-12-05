import { createDefaultEconomics } from '../data/presets';
import type {
  AlignmentCoordinationFinding,
  AlignmentStationPoint,
  BoqCostItem,
  CrossSectionTemplate,
  DesignCrossVertex,
  DesignStandard,
  EarthworkSegment,
  EarthworkSummary,
  EconomicsConfig,
  HorizontalAlignmentResult,
  HorizontalCurveScheduleItem,
  HorizontalPI,
  HorizontalSightlineEnvelope,
  PavementLayer,
  PavementLayerQuantity,
  ProjectMetadata,
  StationCrossSectionResult,
  StationTerrainData,
  StructureQuantityItem,
  StructureZone,
  SuperelevationStationSample,
  TerrainCrossPoint,
  VerticalCurveScheduleItem,
  VerticalPVI,
  VerticalProfileSample,
} from '../types/highway';

export const TERRAIN_CROSS_OFFSETS = [-35, -24, -15, -8, 0, 8, 15, 24, 35];

export function formatChainage(meters: number): string {
  const safe = Math.max(0, meters);
  const km = Math.floor(safe / 1000);
  const rem = safe - km * 1000;
  const remStr = rem.toFixed(1).padStart(5, '0');
  return `${km}+${remStr}`;
}

export function getSideFrictionFactor(
  speedKmh: number,
  standard: DesignStandard = 'AASHTO'
): number {
  if (standard === 'IRC') {
    // IRC:73 / IRC:38 specifies constant design lateral friction factor f = 0.15
    return 0.15;
  }
  if (speedKmh <= 40) return 0.17;
  if (speedKmh <= 50) return 0.16;
  if (speedKmh <= 60) return 0.15;
  if (speedKmh <= 80) return 0.14;
  if (speedKmh <= 100) return 0.12;
  return 0.09;
}

export function getStoppingSightDistance(
  speedKmh: number,
  standard: DesignStandard = 'AASHTO'
): number {
  if (standard === 'IRC') {
    // IRC:73 Table 6 / IRC:66 / IRC:SP:99 Stopping Sight Distance (m)
    const ircTable: Record<number, number> = {
      40: 45,
      50: 60,
      60: 80,
      70: 100,
      80: 120,
      90: 150,
      100: 180,
      110: 210,
      120: 240,
    };
    if (ircTable[speedKmh]) return ircTable[speedKmh];
  }
  const table: Record<number, number> = {
    40: 50,
    50: 65,
    60: 85,
    70: 105,
    80: 130,
    90: 160,
    100: 185,
    110: 220,
    120: 250,
  };
  if (table[speedKmh]) return table[speedKmh];
  const v = speedKmh / 3.6;
  return Math.round(v * 2.5 + (v * v) / (2 * (standard === 'IRC' ? 3.5 : 3.4)));
}

export function getMinVerticalKValues(
  speedKmh: number,
  standard: DesignStandard = 'AASHTO'
): {
  ssd: number;
  crestMinK: number;
  sagMinK: number;
  minAbsoluteLengthM: number;
} {
  const ssd = getStoppingSightDistance(speedKmh, standard);
  // IRC:73 / IRC:SP:23 uses H=1.20m, h=0.15m => Kcrest = S^2 / 440; headlight sag Ksag = S^2 / (150 + 3.5*S)
  // AASHTO Green Book uses H=1.08m, h=0.60m => Kcrest = S^2 / 658; headlight sag Ksag = S^2 / (120 + 3.5*S)
  const crestDenom = standard === 'IRC' ? 440 : 658;
  const sagBase = standard === 'IRC' ? 150 : 120;
  const crestMinK = (ssd * ssd) / crestDenom;
  const sagMinK = (ssd * ssd) / (sagBase + 3.5 * ssd);
  const minAbsoluteLengthM = Math.ceil(0.6 * speedKmh);
  return {
    ssd,
    crestMinK: Number(crestMinK.toFixed(1)),
    sagMinK: Number(sagMinK.toFixed(1)),
    minAbsoluteLengthM,
  };
}

export function getMaxAllowableGrade(
  speedKmh: number,
  terrainClass: ProjectMetadata['terrainClass'],
  standard: DesignStandard = 'AASHTO'
): number {
  if (standard === 'IRC') {
    // IRC:73 Table 5 & IRC:52 Limiting / Maximum Gradients (%)
    const ircByTerrain: Record<ProjectMetadata['terrainClass'], number> = {
      Flat: 5.0,
      Rolling: 5.0,
      Mountainous: 6.0,
      Escarpment: 7.0,
    };
    const lim = ircByTerrain[terrainClass];
    if (speedKmh >= 100 && terrainClass === 'Flat') return 3.3;
    if (speedKmh >= 100) return Math.min(lim, 4.0);
    return lim;
  }
  const baseByTerrain: Record<ProjectMetadata['terrainClass'], number> = {
    Flat: 3.5,
    Rolling: 5.0,
    Mountainous: 7.0,
    Escarpment: 8.5,
  };
  const base = baseByTerrain[terrainClass];
  if (speedKmh >= 100) return Math.max(3.0, base - 1.5);
  if (speedKmh >= 80) return Math.max(3.5, base - 0.5);
  return base;
}

export function getMinSpiralLengthM(
  radiusM: number,
  superelevationPct: number,
  carriagewayWidthM: number,
  extraWideningM: number,
  meta: ProjectMetadata
): number {
  const safeR = Math.max(15, radiusM);
  const byComfort = (0.0215 * Math.pow(meta.designSpeedKmh, 3)) / safeR;
  if (meta.designStandard === 'IRC') {
    // IRC:73 checks rate of change of centrifugal acceleration C (80/(75+V) clamped 0.5..0.8),
    // superelevation runoff rate (1 in 150 plain/rolling, 1 in 60 hill), and empirical 2.7*V^2/R
    const cVal = Math.max(0.5, Math.min(0.8, 80 / (75 + meta.designSpeedKmh)));
    const lsComfortIrc = (0.0215 * Math.pow(meta.designSpeedKmh, 3)) / (cVal * safeR);
    const rateDenominator = meta.terrainClass === 'Mountainous' || meta.terrainClass === 'Escarpment' ? 60 : 150;
    const lsRunoff = ((superelevationPct / 100) * rateDenominator * (carriagewayWidthM + extraWideningM)) / 2;
    const lsEmpirical =
      meta.terrainClass === 'Mountainous' || meta.terrainClass === 'Escarpment'
        ? (meta.designSpeedKmh * meta.designSpeedKmh) / safeR
        : (2.7 * meta.designSpeedKmh * meta.designSpeedKmh) / safeR;
    return Math.max(20, Math.round(Math.max(lsComfortIrc, lsRunoff, lsEmpirical * 0.45)));
  }
  return Math.max(20, Math.round(byComfort));
}

/**
 * Computes IRC:73 / AASHTO Extra Widening (mechanical + psychological) on horizontal curves.
 */
export function computeCurveExtraWidening(
  radiusM: number,
  speedKmh: number,
  lanes: number,
  standard: DesignStandard
): number {
  if (!Number.isFinite(radiusM) || radiusM <= 0) return 0;
  if (standard === 'IRC') {
    if (radiusM > 300) return 0;
    const wheelbase = 6.0;
    const wm = (lanes * wheelbase * wheelbase) / (2 * radiusM);
    const wps = speedKmh / (9.5 * Math.sqrt(radiusM));
    const total = wm + wps;
    return total < 0.1 ? 0 : Number((Math.round(total * 20) / 20).toFixed(2));
  }
  if (radiusM > 350) return 0;
  const wheelbase = 6.1;
  const offTrack = radiusM - Math.sqrt(Math.max(0, radiusM * radiusM - wheelbase * wheelbase));
  const wm = lanes * offTrack;
  const wps = speedKmh / (10 * Math.sqrt(radiusM));
  const total = wm + wps;
  return total < 0.15 ? 0 : Number((Math.round(total * 20) / 20).toFixed(2));
}

/**
 * Computes Horizontal Sight Distance Middle Ordinate M (HSO) using SSD and curve length L.
 */
export function computeHorizontalMiddleOrdinate(
  radiusM: number,
  curveLengthM: number,
  ssdM: number
): number {
  if (radiusM <= 0 || curveLengthM <= 0 || ssdM <= 0) return 0;
  if (ssdM <= curveLengthM) {
    const halfAngle = ssdM / (2 * radiusM);
    return Number((radiusM * (1 - Math.cos(halfAngle))).toFixed(2));
  }
  // AASHTO S > L formula: M = L * (2S - L) / (8R)
  const m = (curveLengthM * (2 * ssdM - curveLengthM)) / (8 * radiusM);
  return Number(Math.max(0, m).toFixed(2));
}

function getMetersPerDegree(originLat: number) {
  const latRad = (originLat * Math.PI) / 180;
  const a = 6378137.0;
  const e2 = 0.00669437999014;
  const sinLat = Math.sin(latRad);
  const cosLat = Math.cos(latRad);
  const denom = 1 - e2 * sinLat * sinLat;
  const M = (a * (1 - e2)) / Math.pow(denom, 1.5);
  const N = a / Math.sqrt(denom);
  const metersPerDegLat = (M * Math.PI) / 180;
  const metersPerDegLng = (N * cosLat * Math.PI) / 180;
  return { metersPerDegLat, metersPerDegLng };
}

export function latLngToLocalXY(lat: number, lng: number, originLat: number, originLng: number) {
  const { metersPerDegLat, metersPerDegLng } = getMetersPerDegree(originLat);
  return {
    x: (lng - originLng) * metersPerDegLng,
    y: (lat - originLat) * metersPerDegLat,
  };
}

export function localXYToLatLng(x: number, y: number, originLat: number, originLng: number) {
  const { metersPerDegLat, metersPerDegLng } = getMetersPerDegree(originLat);
  return {
    lat: originLat + y / metersPerDegLat,
    lng: originLng + x / metersPerDegLng,
  };
}

function vectorToAzimuthDeg(dx: number, dy: number): number {
  const rad = Math.atan2(dx, dy);
  const deg = (rad * 180) / Math.PI;
  return (deg + 360) % 360;
}

function clothoidLocalCoords(s: number, R: number, Ls: number): { u: number; v: number } {
  if (Ls <= 0 || s <= 0 || !Number.isFinite(R)) {
    return { u: s, v: 0 };
  }
  const A2 = R * Ls;
  const s2 = s * s;
  const s4 = s2 * s2;
  const denom2 = 4 * A2 * A2;
  const u = s * (1 - s4 / (40 * A2 * A2) + (s4 * s4) / (3456 * A2 * A2 * A2 * A2));
  const v = ((s * s2) / (6 * A2)) * (1 - s4 / (56 * denom2) + (s4 * s4) / (7040 * denom2 * denom2));
  return { u, v };
}

export function computeHorizontalAlignment(
  pis: HorizontalPI[],
  meta: ProjectMetadata,
  template?: Partial<CrossSectionTemplate>
): HorizontalAlignmentResult {
  if (pis.length < 2) {
    return {
      totalLengthM: 0,
      originLat: pis[0]?.lat ?? 0,
      originLng: pis[0]?.lng ?? 0,
      stations: [],
      polylinePoints: [],
      curves: [],
      sightlineEnvelopes: [],
      geometryWarnings: ['Add at least 2 Points of Intersection (BOP and EOP) to compute an alignment.'],
    };
  }

  const originLat = pis[0].lat;
  const originLng = pis[0].lng;
  const xyPts = pis.map((p) => latLngToLocalXY(p.lat, p.lng, originLat, originLng));
  const { metersPerDegLat, metersPerDegLng } = getMetersPerDegree(originLat);

  const fMax = getSideFrictionFactor(meta.designSpeedKmh, meta.designStandard);
  const eMaxDec = meta.maxSuperelevationPct / 100;
  const minAllowedRadiusM = Math.ceil((meta.designSpeedKmh * meta.designSpeedKmh) / (127 * (eMaxDec + fMax)));
  const ssdM = getStoppingSightDistance(meta.designSpeedKmh, meta.designStandard);

  const lanes = template?.lanes ?? 2;
  const laneWidthM = template?.laneWidthM ?? 3.5;
  const medianWidthM = lanes > 2 ? (template?.medianWidthM ?? 3.6) : 0;
  const applyWidening = template?.applyCurveWidening ?? true;
  const insideLaneCenterOffset = medianWidthM / 2 + Math.max(0, (lanes / 2 - 0.5) * laneWidthM);
  const insideRowClearanceM = Math.max(1, meta.rowWidthM / 2 - insideLaneCenterOffset);

  interface ResolvedCorner {
    piIndex: number;
    validCurve: boolean;
    deltaRad: number;
    turnSign: number;
    turnDirection: 'Left' | 'Right' | 'Straight';
    R: number;
    Ls: number;
    T: number;
    Lc: number;
    thetaS: number;
    tsPoint: { x: number; y: number };
    stPoint: { x: number; y: number };
    scPoint: { x: number; y: number };
    csPoint: { x: number; y: number };
    centerPoint: { x: number; y: number };
    uIn: { x: number; y: number };
    uOut: { x: number; y: number };
    superelevationPct: number;
    warning?: string;
  }

  const corners: ResolvedCorner[] = [];
  const warnings: string[] = [];

  for (let i = 1; i < pis.length - 1; i++) {
    const prev = xyPts[i - 1];
    const curr = xyPts[i];
    const next = xyPts[i + 1];

    const vInX = curr.x - prev.x;
    const vInY = curr.y - prev.y;
    const lenIn = Math.hypot(vInX, vInY);

    const vOutX = next.x - curr.x;
    const vOutY = next.y - curr.y;
    const lenOut = Math.hypot(vOutX, vOutY);

    if (lenIn < 1 || lenOut < 1) {
      corners.push({
        piIndex: i,
        validCurve: false,
        deltaRad: 0,
        turnSign: 0,
        turnDirection: 'Straight',
        R: pis[i].radiusM,
        Ls: 0,
        T: 0,
        Lc: 0,
        thetaS: 0,
        tsPoint: curr,
        stPoint: curr,
        scPoint: curr,
        csPoint: curr,
        centerPoint: curr,
        uIn: { x: 1, y: 0 },
        uOut: { x: 1, y: 0 },
        superelevationPct: 0,
        warning: `${pis[i].label}: Adjacent PI spacing < 1 m.`,
      });
      continue;
    }

    const uIn = { x: vInX / lenIn, y: vInY / lenIn };
    const uOut = { x: vOutX / lenOut, y: vOutY / lenOut };
    const dot = Math.max(-1, Math.min(1, uIn.x * uOut.x + uIn.y * uOut.y));
    const deltaRad = Math.acos(dot);
    const cross = uIn.x * uOut.y - uIn.y * uOut.x;
    const turnSign = cross < 0 ? 1 : -1;
    const turnDirection: 'Left' | 'Right' | 'Straight' =
      deltaRad < 0.005 ? 'Straight' : turnSign > 0 ? 'Right' : 'Left';

    if (turnDirection === 'Straight') {
      corners.push({
        piIndex: i,
        validCurve: false,
        deltaRad: 0,
        turnSign: 0,
        turnDirection: 'Straight',
        R: pis[i].radiusM,
        Ls: 0,
        T: 0,
        Lc: 0,
        thetaS: 0,
        tsPoint: curr,
        stPoint: curr,
        scPoint: curr,
        csPoint: curr,
        centerPoint: curr,
        uIn,
        uOut,
        superelevationPct: 0,
      });
      continue;
    }

    const R = Math.max(15, pis[i].radiusM);
    let Ls = Math.max(0, pis[i].spiralLengthM);
    let warning: string | undefined;

    if (Ls > 0 && Ls / R > deltaRad) {
      Ls = Math.max(0, Math.floor(R * deltaRad * 0.9));
      warning = `${pis[i].label}: Spiral length clamped to ${Ls} m so spirals fit within deflection angle.`;
    }

    const thetaS = Ls > 0 ? Ls / (2 * R) : 0;
    const { u: xs, v: ys } = clothoidLocalCoords(Ls, R, Ls);
    const p = Ls > 0 ? ys - R * (1 - Math.cos(thetaS)) : 0;
    const k = Ls > 0 ? xs - R * Math.sin(thetaS) : 0;
    const T = (R + p) * Math.tan(deltaRad / 2) + k;
    const deltaC = Math.max(0, deltaRad - 2 * thetaS);
    const Lc = R * deltaC;

    const tsPoint = { x: curr.x - uIn.x * T, y: curr.y - uIn.y * T };
    const stPoint = { x: curr.x + uOut.x * T, y: curr.y + uOut.y * T };

    const inwardIn =
      turnSign > 0 ? { x: uIn.y, y: -uIn.x } : { x: -uIn.y, y: uIn.x };
    const scPoint = {
      x: tsPoint.x + uIn.x * xs + inwardIn.x * ys,
      y: tsPoint.y + uIn.y * xs + inwardIn.y * ys,
    };

    const inwardOut =
      turnSign > 0 ? { x: uOut.y, y: -uOut.x } : { x: -uOut.y, y: uOut.x };
    const csPoint = {
      x: stPoint.x - uOut.x * xs + inwardOut.x * ys,
      y: stPoint.y - uOut.y * xs + inwardOut.y * ys,
    };

    const centerPoint = {
      x: tsPoint.x + uIn.x * k + inwardIn.x * (R + p),
      y: tsPoint.y + uIn.y * k + inwardIn.y * (R + p),
    };

    const rawSuperPct =
      meta.designStandard === 'IRC'
        ? ((meta.designSpeedKmh * meta.designSpeedKmh) / (225 * R)) * 100
        : meta.maxSuperelevationPct * (minAllowedRadiusM / R);
    const eReq = Math.min(
      meta.maxSuperelevationPct,
      Math.max(2.5, Number(rawSuperPct.toFixed(1)))
    );

    const previewWidening = applyWidening
      ? computeCurveExtraWidening(R, meta.designSpeedKmh, lanes, meta.designStandard)
      : 0;
    const minSpiralLengthM = getMinSpiralLengthM(
      R,
      eReq,
      lanes * laneWidthM,
      previewWidening,
      meta
    );

    if (R < minAllowedRadiusM) {
      warning = `${pis[i].label}: Radius ${R} m is below ${meta.designStandard} minimum ${minAllowedRadiusM} m for ${meta.designSpeedKmh} km/h.`;
    } else if (Ls > 0 && Ls < minSpiralLengthM) {
      warning = `${pis[i].label}: Spiral Ls=${Ls} m is shorter than recommended minimum ${minSpiralLengthM} m for ${meta.designSpeedKmh} km/h.`;
    }

    corners.push({
      piIndex: i,
      validCurve: true,
      deltaRad,
      turnSign,
      turnDirection,
      R,
      Ls,
      T,
      Lc,
      thetaS,
      tsPoint,
      stPoint,
      scPoint,
      csPoint,
      centerPoint,
      uIn,
      uOut,
      superelevationPct: eReq,
      warning,
    });
  }

  // Check tangent overlaps between consecutive corners and segments
  for (let sIdx = 0; sIdx < pis.length - 1; sIdx++) {
    const segLen = Math.hypot(xyPts[sIdx + 1].x - xyPts[sIdx].x, xyPts[sIdx + 1].y - xyPts[sIdx].y);
    const leftCorner = sIdx > 0 ? corners[sIdx - 1] : null;
    const rightCorner = sIdx < pis.length - 2 ? corners[sIdx] : null;
    const tPrev = leftCorner?.validCurve ? leftCorner.T : 0;
    const tNext = rightCorner?.validCurve ? rightCorner.T : 0;
    if (tPrev + tNext > segLen) {
      const scale = (segLen * 0.94) / Math.max(1, tPrev + tNext);
      const rescaleCorner = (c: ResolvedCorner) => {
        c.T *= scale;
        c.R *= scale;
        c.Ls *= scale;
        c.Lc *= scale;
        const curr = xyPts[c.piIndex];
        c.tsPoint = { x: curr.x - c.uIn.x * c.T, y: curr.y - c.uIn.y * c.T };
        c.stPoint = { x: curr.x + c.uOut.x * c.T, y: curr.y + c.uOut.y * c.T };
        const inwardIn = c.turnSign > 0 ? { x: c.uIn.y, y: -c.uIn.x } : { x: -c.uIn.y, y: c.uIn.x };
        const inwardOut = c.turnSign > 0 ? { x: c.uOut.y, y: -c.uOut.x } : { x: -c.uOut.y, y: c.uOut.x };
        const { u: xs, v: ys } = clothoidLocalCoords(c.Ls, c.R, c.Ls);
        const p = c.Ls > 0 ? ys - c.R * (1 - Math.cos(c.thetaS)) : 0;
        const k = c.Ls > 0 ? xs - c.R * Math.sin(c.thetaS) : 0;
        c.scPoint = {
          x: c.tsPoint.x + c.uIn.x * xs + inwardIn.x * ys,
          y: c.tsPoint.y + c.uIn.y * xs + inwardIn.y * ys,
        };
        c.csPoint = {
          x: c.stPoint.x - c.uOut.x * xs + inwardOut.x * ys,
          y: c.stPoint.y - c.uOut.y * xs + inwardOut.y * ys,
        };
        c.centerPoint = {
          x: c.tsPoint.x + c.uIn.x * k + inwardIn.x * (c.R + p),
          y: c.tsPoint.y + c.uIn.y * k + inwardIn.y * (c.R + p),
        };
      };
      if (leftCorner?.validCurve) rescaleCorner(leftCorner);
      if (rightCorner?.validCurve) rescaleCorner(rightCorner);
      warnings.push(
        `Tangent overlap between ${pis[sIdx].label} and ${pis[sIdx + 1].label}; curve radii auto-scaled to fit ${segLen.toFixed(0)} m tangent.`
      );
    }
  }

  interface AlignmentPiece {
    type: AlignmentStationPoint['elementType'];
    startStation: number;
    length: number;
    evalAt: (localS: number) => {
      x: number;
      y: number;
      tx: number;
      ty: number;
      radiusM: number | null;
      turnDirection: 'Left' | 'Right' | 'Straight';
      superelevationPct: number;
      extraWideningM: number;
      requiredSightOffsetM: number;
    };
  }

  const pieces: AlignmentPiece[] = [];
  const curves: HorizontalCurveScheduleItem[] = [];
  let runningStation = 0;

  for (let i = 0; i < pis.length - 1; i++) {
    const startPt = i === 0 ? xyPts[0] : corners[i - 1].stPoint;
    const endPt = i === pis.length - 2 ? xyPts[pis.length - 1] : corners[i].tsPoint;
    const dx = endPt.x - startPt.x;
    const dy = endPt.y - startPt.y;
    const segLen = Math.hypot(dx, dy);

    if (segLen > 0.01) {
      const tx = dx / segLen;
      const ty = dy / segLen;
      const s0 = runningStation;
      pieces.push({
        type: 'Tangent',
        startStation: s0,
        length: segLen,
        evalAt: (localS) => ({
          x: startPt.x + tx * localS,
          y: startPt.y + ty * localS,
          tx,
          ty,
          radiusM: null,
          turnDirection: 'Straight',
          superelevationPct: 0,
          extraWideningM: 0,
          requiredSightOffsetM: 0,
        }),
      });
      runningStation += segLen;
    }

    if (i < pis.length - 2) {
      const c = corners[i];
      if (!c.validCurve) continue;

      const tsStation = runningStation;
      const scStation = tsStation + c.Ls;
      const csStation = scStation + c.Lc;
      const stStation = csStation + c.Ls;
      const piStation = tsStation + c.T;
      const totalCurveLen = 2 * c.Ls + c.Lc;

      const fullExtraWidening = applyWidening
        ? computeCurveExtraWidening(c.R, meta.designSpeedKmh, lanes, meta.designStandard)
        : 0;
      const requiredSightOffsetM = computeHorizontalMiddleOrdinate(c.R, totalCurveLen, ssdM);
      const sightlineObstructed = requiredSightOffsetM > insideRowClearanceM;

      let combinedWarning = c.warning;
      if (sightlineObstructed) {
        const sightNote = `${pis[c.piIndex].label}: Required sightline HSO M=${requiredSightOffsetM.toFixed(1)} m exceeds inside ROW margin ${insideRowClearanceM.toFixed(1)} m.`;
        combinedWarning = combinedWarning ? `${combinedWarning} ${sightNote}` : sightNote;
      }
      if (combinedWarning) warnings.push(combinedWarning);

      const minSpiralLengthM = getMinSpiralLengthM(
        Math.max(15, c.R),
        c.superelevationPct,
        lanes * laneWidthM,
        fullExtraWidening,
        meta
      );

      curves.push({
        piId: pis[c.piIndex].id,
        piLabel: pis[c.piIndex].label,
        piStation,
        tsStation,
        scStation,
        csStation,
        stStation,
        deflectionDeg: Number(((c.deltaRad * 180) / Math.PI).toFixed(2)),
        turnDirection: c.turnDirection,
        radiusM: Number(c.R.toFixed(1)),
        spiralLengthM: Number(c.Ls.toFixed(1)),
        tangentLengthM: Number(c.T.toFixed(2)),
        circularLengthM: Number(c.Lc.toFixed(2)),
        totalCurveLengthM: Number(totalCurveLen.toFixed(2)),
        externalDistanceM: Number((c.R * (1 / Math.cos(c.deltaRad / 2) - 1)).toFixed(2)),
        middleOrdinateM: Number((c.R * (1 - Math.cos(c.deltaRad / 2))).toFixed(2)),
        superelevationPct: c.superelevationPct,
        minAllowedRadiusM,
        minSpiralLengthM,
        extraWideningM: fullExtraWidening,
        requiredSightOffsetM,
        sightDistanceUsedM: Math.round(Math.min(ssdM, totalCurveLen)),
        insideClearanceM: Number(insideRowClearanceM.toFixed(2)),
        sightlineObstructed,
        compliant: c.R >= minAllowedRadiusM && !c.warning,
        warning: combinedWarning,
      });

      const inwardIn =
        c.turnSign > 0 ? { x: c.uIn.y, y: -c.uIn.x } : { x: -c.uIn.y, y: c.uIn.x };
      const inwardOut =
        c.turnSign > 0 ? { x: c.uOut.y, y: -c.uOut.x } : { x: -c.uOut.y, y: c.uOut.x };

      if (c.Ls > 0.1) {
        pieces.push({
          type: 'Spiral-In',
          startStation: tsStation,
          length: c.Ls,
          evalAt: (localS) => {
            const { u, v } = clothoidLocalCoords(localS, c.R, c.Ls);
            const theta = (localS * localS) / (2 * c.R * c.Ls);
            const tx = c.uIn.x * Math.cos(theta) + inwardIn.x * Math.sin(theta);
            const ty = c.uIn.y * Math.cos(theta) + inwardIn.y * Math.sin(theta);
            const ratio = localS / c.Ls;
            return {
              x: c.tsPoint.x + c.uIn.x * u + inwardIn.x * v,
              y: c.tsPoint.y + c.uIn.y * u + inwardIn.y * v,
              tx,
              ty,
              radiusM: localS > 1 ? (c.R * c.Ls) / localS : null,
              turnDirection: c.turnDirection,
              superelevationPct: Number((c.superelevationPct * ratio).toFixed(2)),
              extraWideningM: Number((fullExtraWidening * ratio).toFixed(2)),
              requiredSightOffsetM: Number((requiredSightOffsetM * ratio).toFixed(2)),
            };
          },
        });
      }

      if (c.Lc > 0.1) {
        const startVecX = c.scPoint.x - c.centerPoint.x;
        const startVecY = c.scPoint.y - c.centerPoint.y;
        const startAngle = Math.atan2(startVecY, startVecX);
        pieces.push({
          type: 'Circular',
          startStation: scStation,
          length: c.Lc,
          evalAt: (localS) => {
            const sweep = (-c.turnSign * localS) / c.R;
            const ang = startAngle + sweep;
            const x = c.centerPoint.x + c.R * Math.cos(ang);
            const y = c.centerPoint.y + c.R * Math.sin(ang);
            const tx = c.turnSign > 0 ? Math.sin(ang) : -Math.sin(ang);
            const ty = c.turnSign > 0 ? -Math.cos(ang) : Math.cos(ang);
            return {
              x,
              y,
              tx,
              ty,
              radiusM: c.R,
              turnDirection: c.turnDirection,
              superelevationPct: c.superelevationPct,
              extraWideningM: fullExtraWidening,
              requiredSightOffsetM,
            };
          },
        });
      }

      if (c.Ls > 0.1) {
        pieces.push({
          type: 'Spiral-Out',
          startStation: csStation,
          length: c.Ls,
          evalAt: (localS) => {
            const revS = c.Ls - localS;
            const { u, v } = clothoidLocalCoords(revS, c.R, c.Ls);
            const theta = (revS * revS) / (2 * c.R * c.Ls);
            const tx = c.uOut.x * Math.cos(theta) - inwardOut.x * Math.sin(theta);
            const ty = c.uOut.y * Math.cos(theta) - inwardOut.y * Math.sin(theta);
            const ratio = revS / c.Ls;
            return {
              x: c.stPoint.x - c.uOut.x * u + inwardOut.x * v,
              y: c.stPoint.y - c.uOut.y * u + inwardOut.y * v,
              tx,
              ty,
              radiusM: revS > 1 ? (c.R * c.Ls) / revS : null,
              turnDirection: c.turnDirection,
              superelevationPct: Number((c.superelevationPct * ratio).toFixed(2)),
              extraWideningM: Number((fullExtraWidening * ratio).toFixed(2)),
              requiredSightOffsetM: Number((requiredSightOffsetM * ratio).toFixed(2)),
            };
          },
        });
      }

      runningStation = stStation;
    }
  }

  const totalLengthM = runningStation;

  function evaluateAtStation(station: number): AlignmentStationPoint {
    if (pieces.length === 0) {
      return {
        station: 0,
        lat: originLat,
        lng: originLng,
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
      };
    }
    const clamped = Math.max(0, Math.min(totalLengthM, station));
    let piece = pieces[pieces.length - 1];
    for (const p of pieces) {
      if (clamped <= p.startStation + p.length + 1e-6) {
        piece = p;
        break;
      }
    }
    const localS = Math.max(0, Math.min(piece.length, clamped - piece.startStation));
    const res = piece.evalAt(localS);
    const ll = localXYToLatLng(res.x, res.y, originLat, originLng);
    const tNorm = Math.hypot(res.tx, res.ty) || 1;
    const ux = res.tx / tNorm;
    const uy = res.ty / tNorm;
    const rx = uy;
    const ry = -ux;

    return {
      station: clamped,
      lat: ll.lat,
      lng: ll.lng,
      xM: res.x,
      yM: res.y,
      azimuthDeg: Number(vectorToAzimuthDeg(ux, uy).toFixed(2)),
      normalLatOffsetPerM: ry / metersPerDegLat,
      normalLngOffsetPerM: rx / metersPerDegLng,
      elementType: piece.type,
      radiusM: res.radiusM ? Number(res.radiusM.toFixed(1)) : null,
      turnDirection: res.turnDirection,
      superelevationPct: res.superelevationPct,
      extraWideningM: res.extraWideningM,
      requiredSightOffsetM: res.requiredSightOffsetM,
    };
  }

  const polylinePoints: HorizontalAlignmentResult['polylinePoints'] = [];
  for (const p of pieces) {
    const steps = Math.max(2, Math.ceil(p.length / 8));
    for (let k = 0; k <= steps; k++) {
      const s = p.startStation + (p.length * k) / steps;
      const pt = evaluateAtStation(s);
      polylinePoints.push({
        lat: pt.lat,
        lng: pt.lng,
        station: pt.station,
        elementType: p.type,
      });
    }
  }

  // Build map sightline envelopes (inner curve clear zone boundary)
  const sightlineEnvelopes: HorizontalSightlineEnvelope[] = [];
  for (const c of curves) {
    if (c.turnDirection === 'Straight' || c.requiredSightOffsetM < 0.2) continue;
    const sign = c.turnDirection === 'Right' ? 1 : -1;
    const steps = Math.max(8, Math.ceil(c.totalCurveLengthM / 20));
    const boundary: Array<[number, number]> = [];
    for (let k = 0; k <= steps; k++) {
      const s = c.tsStation + (c.totalCurveLengthM * k) / steps;
      const pt = evaluateAtStation(s);
      const offsetTotal = insideLaneCenterOffset + c.requiredSightOffsetM;
      boundary.push([
        pt.lat + pt.normalLatOffsetPerM * sign * offsetTotal,
        pt.lng + pt.normalLngOffsetPerM * sign * offsetTotal,
      ]);
    }
    // Close back along centerline arc so polygon draws clear-sight wedge cleanly
    for (let k = steps; k >= 0; k--) {
      const s = c.tsStation + (c.totalCurveLengthM * k) / steps;
      const pt = evaluateAtStation(s);
      boundary.push([
        pt.lat + pt.normalLatOffsetPerM * sign * insideLaneCenterOffset,
        pt.lng + pt.normalLngOffsetPerM * sign * insideLaneCenterOffset,
      ]);
    }
    sightlineEnvelopes.push({
      piId: c.piId,
      piLabel: c.piLabel,
      turnDirection: c.turnDirection,
      requiredOffsetM: c.requiredSightOffsetM,
      obstructed: c.sightlineObstructed,
      innerBoundaryLatLngs: boundary,
    });
  }

  const interval = Math.max(10, meta.stationIntervalM);
  const stations: AlignmentStationPoint[] = [];
  for (let s = 0; s < totalLengthM - 0.5; s += interval) {
    stations.push(evaluateAtStation(s));
  }
  if (totalLengthM > 0.5) {
    stations.push(evaluateAtStation(totalLengthM));
  }

  return {
    totalLengthM,
    originLat,
    originLng,
    stations,
    polylinePoints,
    curves,
    sightlineEnvelopes,
    geometryWarnings: warnings,
  };
}

export function evaluateCrossSlopesAtStation(
  station: number,
  elementType: AlignmentStationPoint['elementType'],
  turnDirection: AlignmentStationPoint['turnDirection'],
  superelevationPct: number,
  curves: HorizontalCurveScheduleItem[],
  crownPct: number
): { leftSlopePct: number; rightSlopePct: number; inTangentRunout: boolean } {
  let leftSlopePct = -crownPct;
  let rightSlopePct = -crownPct;
  let inTangentRunout = false;

  if (elementType !== 'Tangent' && turnDirection !== 'Straight') {
    const eMag = superelevationPct;
    if (turnDirection === 'Right') {
      leftSlopePct = eMag;
      rightSlopePct = -Math.max(crownPct, eMag);
    } else {
      rightSlopePct = eMag;
      leftSlopePct = -Math.max(crownPct, eMag);
    }
    return { leftSlopePct, rightSlopePct, inTangentRunout };
  }

  for (const c of curves) {
    if (c.turnDirection === 'Straight' || c.superelevationPct <= 0) continue;
    const lsEff = Math.max(25, c.spiralLengthM || 40);
    const runoutLen = Math.max(15, (lsEff * crownPct) / Math.max(0.5, c.superelevationPct));
    if (station >= c.tsStation - runoutLen - 0.05 && station <= c.tsStation + 0.05) {
      const blend = Math.max(0, Math.min(1, (station - (c.tsStation - runoutLen)) / runoutLen));
      inTangentRunout = blend > 0.01 && blend < 0.99;
      if (c.turnDirection === 'Right') {
        leftSlopePct = -crownPct * (1 - blend);
      } else {
        rightSlopePct = -crownPct * (1 - blend);
      }
      break;
    }
    if (station >= c.stStation - 0.05 && station <= c.stStation + runoutLen + 0.05) {
      const blend = Math.max(0, Math.min(1, 1 - (station - c.stStation) / runoutLen));
      inTangentRunout = blend > 0.01 && blend < 0.99;
      if (c.turnDirection === 'Right') {
        leftSlopePct = -crownPct * (1 - blend);
      } else {
        rightSlopePct = -crownPct * (1 - blend);
      }
      break;
    }
  }

  return { leftSlopePct, rightSlopePct, inTangentRunout };
}

/**
 * Computes full superelevation attainment profile including Tangent Runout before TS / after ST
 * and Spiral Runoff rotation along Left Edge, Centerline, and Right Edge.
 */
export function computeSuperelevationProfile(
  horizontal: HorizontalAlignmentResult,
  template: Partial<CrossSectionTemplate>
): SuperelevationStationSample[] {
  if (horizontal.stations.length === 0) return [];
  const crownPct = template.normalCrownPct ?? 2.5;
  const carriagewayHalf = ((template.lanes ?? 2) / 2) * (template.laneWidthM ?? 3.5);

  // Merge regular alignment stations with exact tangent-runout & spiral break points for crisp attainment diagrams
  const stationPts = [...horizontal.stations];
  const existingSet = new Set(stationPts.map((s) => Math.round(s.station * 10)));
  for (const c of horizontal.curves) {
    if (c.turnDirection === 'Straight' || c.superelevationPct <= 0) continue;
    const lsEff = Math.max(25, c.spiralLengthM || 40);
    const runoutLen = Math.max(15, (lsEff * crownPct) / Math.max(0.5, c.superelevationPct));
    const keyStations = [
      { st: Math.max(0, c.tsStation - runoutLen), el: 'Tangent' as const, turn: 'Straight' as const, e: 0 },
      { st: c.tsStation, el: 'Spiral-In' as const, turn: c.turnDirection, e: 0 },
      { st: c.scStation, el: 'Circular' as const, turn: c.turnDirection, e: c.superelevationPct },
      { st: c.csStation, el: 'Circular' as const, turn: c.turnDirection, e: c.superelevationPct },
      { st: c.stStation, el: 'Spiral-Out' as const, turn: c.turnDirection, e: 0 },
      { st: Math.min(horizontal.totalLengthM, c.stStation + runoutLen), el: 'Tangent' as const, turn: 'Straight' as const, e: 0 },
    ];
    for (const ks of keyStations) {
      const k = Math.round(ks.st * 10);
      if (!existingSet.has(k) && ks.st >= 0 && ks.st <= horizontal.totalLengthM) {
        existingSet.add(k);
        stationPts.push({
          station: Number(ks.st.toFixed(2)),
          lat: 0,
          lng: 0,
          xM: 0,
          yM: 0,
          azimuthDeg: 0,
          normalLatOffsetPerM: 0,
          normalLngOffsetPerM: 0,
          elementType: ks.el,
          radiusM: null,
          turnDirection: ks.turn,
          superelevationPct: ks.e,
          extraWideningM: 0,
          requiredSightOffsetM: 0,
        });
      }
    }
  }
  stationPts.sort((a, b) => a.station - b.station);

  return stationPts.map((st) => {
    const { leftSlopePct, rightSlopePct, inTangentRunout } = evaluateCrossSlopesAtStation(
      st.station,
      st.elementType,
      st.turnDirection,
      st.superelevationPct,
      horizontal.curves,
      crownPct
    );

    return {
      station: st.station,
      leftEdgeRelM: Number(((leftSlopePct / 100) * carriagewayHalf).toFixed(3)),
      centerlineRelM: 0,
      rightEdgeRelM: Number(((rightSlopePct / 100) * carriagewayHalf).toFixed(3)),
      crossSlopeLeftPct: Number(leftSlopePct.toFixed(2)),
      crossSlopeRightPct: Number(rightSlopePct.toFixed(2)),
      elementType: st.elementType,
      inTangentRunout,
    };
  });
}

/**
 * 3D Alignment Coordination & Drainage Flat-Zone Audit (AASHTO Green Book & IRC:73/SP:84).
 */
export function auditAlignmentCoordination(
  horizontal: HorizontalAlignmentResult,
  verticalCurves: VerticalCurveScheduleItem[],
  verticalSamples: VerticalProfileSample[],
  pvis: VerticalPVI[],
  superelevationProfile: SuperelevationStationSample[],
  meta: ProjectMetadata
): AlignmentCoordinationFinding[] {
  const findings: AlignmentCoordinationFinding[] = [];
  const fMax = getSideFrictionFactor(meta.designSpeedKmh, meta.designStandard);
  const minR = Math.ceil((meta.designSpeedKmh * meta.designSpeedKmh) / (127 * (meta.maxSuperelevationPct / 100 + fMax)));

  // 1. Crest + Sharp Horizontal Curve / Sag + Sharp Horizontal Curve
  for (const hc of horizontal.curves) {
    if (hc.turnDirection === 'Straight') continue;
    for (const vc of verticalCurves) {
      const overlaps =
        hc.tsStation <= vc.evcStation + 60 && hc.stStation >= vc.bvcStation - 60;
      if (!overlaps) continue;

      if (vc.curveType === 'Crest' && hc.radiusM < minR * 2.0) {
        findings.push({
          id: `coord-crest-${hc.piId}-${vc.pviId}`,
          category: 'Crest-Curve',
          severity: hc.radiusM < minR * 1.35 ? 'critical' : 'warning',
          stationRange: `${formatChainage(Math.min(hc.tsStation, vc.bvcStation))} – ${formatChainage(Math.max(hc.stStation, vc.evcStation))}`,
          title: `Sharp Horizontal Curve (${hc.piLabel}) Hidden Over Crest (${vc.label})`,
          detail: `R=${hc.radiusM}m (< 2×Rmin=${minR * 2}m) overlaps or starts immediately past Crest ${vc.label}. Drivers may not perceive the curve turn before entering.`,
        });
      } else if (vc.curveType === 'Sag' && hc.radiusM < minR * 1.5) {
        findings.push({
          id: `coord-sag-${hc.piId}-${vc.pviId}`,
          category: 'Sag-Curve',
          severity: 'warning',
          stationRange: `${formatChainage(Math.min(hc.tsStation, vc.bvcStation))} – ${formatChainage(Math.max(hc.stStation, vc.evcStation))}`,
          title: `Sharp Curve (${hc.piLabel}) Inside Sag (${vc.label})`,
          detail: `Combined centrifugal lateral force and vertical sag acceleration increases driver discomfort; increase R above ${Math.round(minR * 1.5)}m or shift ${vc.label}.`,
        });
      }
    }
  }

  // 2. Broken-Back Curves (same direction separated by short tangent) & Reverse Tangent Checks
  const minBrokenBackTangentM = Math.max(120, 3 * meta.designSpeedKmh);
  for (let i = 0; i < horizontal.curves.length - 1; i++) {
    const c1 = horizontal.curves[i];
    const c2 = horizontal.curves[i + 1];
    if (c1.turnDirection === 'Straight' || c2.turnDirection === 'Straight') continue;
    const tangentGap = c2.tsStation - c1.stStation;
    if (c1.turnDirection === c2.turnDirection && tangentGap < minBrokenBackTangentM) {
      findings.push({
        id: `coord-bb-${c1.piId}-${c2.piId}`,
        category: 'Broken-Back',
        severity: tangentGap < 60 ? 'critical' : 'warning',
        stationRange: `${formatChainage(c1.stStation)} – ${formatChainage(c2.tsStation)}`,
        title: `Broken-Back Same-Direction Curves (${c1.piLabel} → ${c2.piLabel})`,
        detail: `Only ${tangentGap.toFixed(1)} m tangent between two ${c1.turnDirection} curves (recommended ≥ ${minBrokenBackTangentM} m). Consider a single compound/continuous curve.`,
      });
    } else if (c1.turnDirection !== c2.turnDirection && tangentGap < 50) {
      findings.push({
        id: `coord-rev-${c1.piId}-${c2.piId}`,
        category: 'Reverse-Tangent',
        severity: tangentGap < 20 ? 'critical' : 'warning',
        stationRange: `${formatChainage(c1.stStation)} – ${formatChainage(c2.tsStation)}`,
        title: `Short Superelevation Reversal Tangent (${c1.piLabel} → ${c2.piLabel})`,
        detail: `Reverse curves (${c1.turnDirection} to ${c2.turnDirection}) have ${tangentGap.toFixed(1)} m between ST and TS (< 50 m needed for clean crown runoff).`,
      });
    }
  }

  // 3. Max Allowable Grade by Terrain Class
  const sortedPvis = [...pvis].sort((a, b) => a.station - b.station);
  const maxGrade = getMaxAllowableGrade(meta.designSpeedKmh, meta.terrainClass, meta.designStandard);
  for (let i = 0; i < sortedPvis.length - 1; i++) {
    const ds = Math.max(0.1, sortedPvis[i + 1].station - sortedPvis[i].station);
    const gradePct = ((sortedPvis[i + 1].elevationM - sortedPvis[i].elevationM) / ds) * 100;
    if (Math.abs(gradePct) > maxGrade) {
      findings.push({
        id: `coord-grade-${i}`,
        category: 'Max-Grade',
        severity: Math.abs(gradePct) > maxGrade + 1.5 ? 'critical' : 'warning',
        stationRange: `${formatChainage(sortedPvis[i].station)} – ${formatChainage(sortedPvis[i + 1].station)}`,
        title: `Steep Longitudinal Grade (${gradePct.toFixed(2)}%)`,
        detail: `Exceeds ${maxGrade.toFixed(1)}% limit for ${meta.terrainClass} terrain (${meta.designStandard}) at ${meta.designSpeedKmh} km/h (${sortedPvis[i].label} to ${sortedPvis[i + 1].label}).`,
      });
    }
  }

  // 4. Flat Drainage Ponding Zone (0% crossfall transition coinciding with <0.3% longitudinal grade)
  const vMap = new Map<number, VerticalProfileSample>();
  for (const v of verticalSamples) vMap.set(Math.round(v.station * 10), v);
  const flatStations: number[] = [];
  for (const sp of superelevationProfile) {
    const nearZeroCross =
      Math.abs(sp.crossSlopeLeftPct) < 0.5 || Math.abs(sp.crossSlopeRightPct) < 0.5;
    if (!nearZeroCross) continue;
    const vs = vMap.get(Math.round(sp.station * 10));
    if (vs && Math.abs(vs.gradePct) < 0.3) {
      flatStations.push(sp.station);
    }
  }
  if (flatStations.length > 0) {
    findings.push({
      id: 'coord-drainage-flat',
      category: 'Drainage-Flat',
      severity: 'warning',
      stationRange: `${formatChainage(flatStations[0])} – ${formatChainage(flatStations[flatStations.length - 1])}`,
      title: `Flat Drainage Transition Zone (${flatStations.length} station${flatStations.length > 1 ? 's' : ''})`,
      detail: `Cross-slope passes near 0% while longitudinal grade is < 0.3%. Increase grade ≥ 0.35% or shift spiral runout to prevent hydroplaning.`,
    });
  }

  return findings;
}

export function computeVerticalAlignment(
  pvis: VerticalPVI[],
  totalLengthM: number,
  meta: ProjectMetadata,
  terrainData: StationTerrainData[],
  stations: AlignmentStationPoint[]
): {
  curves: VerticalCurveScheduleItem[];
  samples: VerticalProfileSample[];
  warnings: string[];
} {
  if (pvis.length < 2 || totalLengthM <= 0) {
    return { curves: [], samples: [], warnings: [] };
  }

  const sorted = [...pvis].sort((a, b) => a.station - b.station);
  const { ssd, crestMinK, sagMinK, minAbsoluteLengthM } = getMinVerticalKValues(meta.designSpeedKmh, meta.designStandard);
  const maxGrade = getMaxAllowableGrade(meta.designSpeedKmh, meta.terrainClass, meta.designStandard);
  const warnings: string[] = [];

  const curves: VerticalCurveScheduleItem[] = [];

  const segGrades: number[] = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    const rawDs = sorted[i + 1].station - sorted[i].station;
    if (rawDs < 20) {
      warnings.push(
        `PVIs ${sorted[i].label} and ${sorted[i + 1].label} are spaced only ${rawDs.toFixed(1)} m apart (minimum 20 m recommended).`
      );
    }
    const ds = Math.max(0.1, rawDs);
    const gradePct = ((sorted[i + 1].elevationM - sorted[i].elevationM) / ds) * 100;
    segGrades.push(gradePct);
    if (Math.abs(gradePct) > maxGrade) {
      warnings.push(
        `Grade between ${sorted[i].label} and ${sorted[i + 1].label} (${gradePct.toFixed(2)}%) exceeds max ${maxGrade.toFixed(1)}% for ${meta.terrainClass} terrain at ${meta.designSpeedKmh} km/h.`
      );
    }
  }

  interface ActiveVC {
    bvcStation: number;
    evcStation: number;
    bvcElev: number;
    g1: number;
    g2: number;
    L: number;
  }

  const activeCurves: ActiveVC[] = [];
  const resolvedLengths: number[] = sorted.map((pvi, idx) => {
    if (idx === 0 || idx === sorted.length - 1) return 0;
    const distLeft = pvi.station - sorted[idx - 1].station;
    const distRight = sorted[idx + 1].station - pvi.station;
    const maxSingle = Math.min(distLeft * 1.95, distRight * 1.95);
    return Math.max(0, Math.min(pvi.curveLengthM, maxSingle));
  });

  for (let i = 1; i < sorted.length - 2; i++) {
    const segLen = Math.max(0.1, sorted[i + 1].station - sorted[i].station);
    const halfSum = resolvedLengths[i] / 2 + resolvedLengths[i + 1] / 2;
    if (halfSum > segLen) {
      const scale = (segLen * 0.96) / halfSum;
      resolvedLengths[i] = Math.floor(resolvedLengths[i] * scale);
      resolvedLengths[i + 1] = Math.floor(resolvedLengths[i + 1] * scale);
    }
  }

  for (let i = 1; i < sorted.length - 1; i++) {
    const pvi = sorted[i];
    const g1Pct = segGrades[i - 1];
    const g2Pct = segGrades[i];
    const g1 = g1Pct / 100;
    const g2 = g2Pct / 100;
    const A = Math.abs(g2Pct - g1Pct);
    const L = resolvedLengths[i];
    if (L < pvi.curveLengthM - 0.5) {
      warnings.push(`${pvi.label}: Curve length clamped to ${L.toFixed(0)} m to prevent overlap with adjacent PVI.`);
    }

    const bvcStation = pvi.station - L / 2;
    const evcStation = pvi.station + L / 2;
    const bvcElev = pvi.elevationM - g1 * (L / 2);
    const evcElev = pvi.elevationM + g2 * (L / 2);

    const curveType: VerticalCurveScheduleItem['curveType'] =
      A < 0.05 ? 'Grade Break' : g1Pct > g2Pct ? 'Crest' : 'Sag';
    const kValue = A > 0.01 ? L / A : 999;
    const minRequiredK =
      curveType === 'Crest' ? crestMinK : curveType === 'Sag' ? sagMinK : 0;
    const minRequiredLengthM =
      A < 0.05 ? 0 : Math.ceil(Math.max(minAbsoluteLengthM, A * minRequiredK));

    let highLowStation: number | null = null;
    let highLowElevationM: number | null = null;
    if (L > 1 && Math.abs(g2 - g1) > 1e-6) {
      const xTurn = (-g1 * L) / (g2 - g1);
      if (xTurn > 0 && xTurn < L) {
        highLowStation = Number((bvcStation + xTurn).toFixed(2));
        highLowElevationM = Number(
          (bvcElev + g1 * xTurn + ((g2 - g1) / (2 * L)) * xTurn * xTurn).toFixed(2)
        );
      }
    }

    const kRounded = Number(kValue.toFixed(1));
    const minKRounded = Number(minRequiredK.toFixed(1));
    const kCompliant = A < 0.05 || kRounded >= minKRounded;
    const lengthCompliant = A < 0.05 || L >= minAbsoluteLengthM - 0.5;
    const compliant = kCompliant && lengthCompliant;

    let warning: string | undefined;
    if (!kCompliant) {
      warning = `${pvi.label} (${curveType}): K=${kRounded.toFixed(1)} is below minimum K=${minKRounded.toFixed(1)} for ${meta.designSpeedKmh} km/h (increase L to ≥ ${minRequiredLengthM} m).`;
      warnings.push(warning);
    } else if (!lengthCompliant) {
      warning = `${pvi.label} (${curveType}): Curve L=${L.toFixed(0)} m is below AASHTO minimum length ${minAbsoluteLengthM} m (0.6V) for ${meta.designSpeedKmh} km/h.`;
      warnings.push(warning);
    }

    curves.push({
      pviId: pvi.id,
      label: pvi.label,
      pviStation: pvi.station,
      pviElevationM: pvi.elevationM,
      bvcStation,
      bvcElevationM: bvcElev,
      evcStation,
      evcElevationM: evcElev,
      gradeInPct: Number(g1Pct.toFixed(2)),
      gradeOutPct: Number(g2Pct.toFixed(2)),
      gradeChangePct: Number(A.toFixed(2)),
      curveLengthM: Number(L.toFixed(1)),
      curveType,
      kValue: kRounded,
      minRequiredK: minKRounded,
      minRequiredLengthM,
      sightDistanceM: ssd,
      highLowStation,
      highLowElevationM,
      compliant,
      warning,
    });

    if (L > 0.5) {
      activeCurves.push({ bvcStation, evcStation, bvcElev, g1, g2, L });
    }
  }

  function evaluateGradeLine(station: number): { elevation: number; gradePct: number } {
    for (const vc of activeCurves) {
      if (station >= vc.bvcStation - 1e-6 && station <= vc.evcStation + 1e-6) {
        const x = Math.max(0, Math.min(vc.L, station - vc.bvcStation));
        const elev = vc.bvcElev + vc.g1 * x + ((vc.g2 - vc.g1) / (2 * vc.L)) * x * x;
        const slope = vc.g1 + ((vc.g2 - vc.g1) / vc.L) * x;
        return { elevation: elev, gradePct: slope * 100 };
      }
    }
    for (let i = 0; i < sorted.length - 1; i++) {
      if (station <= sorted[i + 1].station + 1e-4 || i === sorted.length - 2) {
        const ds = Math.max(0.1, sorted[i + 1].station - sorted[i].station);
        const slope = (sorted[i + 1].elevationM - sorted[i].elevationM) / ds;
        const elev = sorted[i].elevationM + slope * (station - sorted[i].station);
        return { elevation: elev, gradePct: slope * 100 };
      }
    }
    return { elevation: sorted[0].elevationM, gradePct: 0 };
  }

  const sortedTerrain = [...terrainData].sort((a, b) => a.station - b.station);
  const samples: VerticalProfileSample[] = stations.map((st) => {
    const res = evaluateGradeLine(st.station);
    const interpolated = lookupTerrainAtStation(sortedTerrain, st.station);
    return {
      station: st.station,
      designElevationM: Number(res.elevation.toFixed(2)),
      gradePct: Number(res.gradePct.toFixed(2)),
      terrainElevationM: interpolated ? Number(interpolated.centerlineElevationM.toFixed(2)) : null,
    };
  });

  return { curves, samples, warnings };
}

function lookupTerrainAtStation(sortedTerrain: StationTerrainData[], station: number): StationTerrainData | null {
  if (sortedTerrain.length === 0) return null;
  if (station <= sortedTerrain[0].station) return sortedTerrain[0];
  const last = sortedTerrain[sortedTerrain.length - 1];
  if (station >= last.station) return last;

  let lo = 0;
  let hi = sortedTerrain.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (sortedTerrain[mid].station <= station) lo = mid;
    else hi = mid;
  }
  const a = sortedTerrain[lo];
  const b = sortedTerrain[hi];
  if (Math.abs(a.station - station) < 0.15) return a;
  if (Math.abs(b.station - station) < 0.15) return b;

  const t = (station - a.station) / Math.max(1e-6, b.station - a.station);
  const crossPoints = TERRAIN_CROSS_OFFSETS.map((off, idx) => {
    const ea =
      a.crossPoints[idx]?.offsetM === off
        ? a.crossPoints[idx].elevationM
        : a.crossPoints.length > 0
          ? interpolateTerrainElevation(a.crossPoints, off)
          : a.centerlineElevationM;
    const eb =
      b.crossPoints[idx]?.offsetM === off
        ? b.crossPoints[idx].elevationM
        : b.crossPoints.length > 0
          ? interpolateTerrainElevation(b.crossPoints, off)
          : b.centerlineElevationM;
    return {
      offsetM: off,
      elevationM: Number((ea + t * (eb - ea)).toFixed(2)),
    };
  });
  return {
    station,
    centerlineElevationM: Number((a.centerlineElevationM + t * (b.centerlineElevationM - a.centerlineElevationM)).toFixed(2)),
    crossPoints,
  };
}

export function interpolateTerrainElevation(crossPoints: TerrainCrossPoint[], offsetM: number): number {
  if (crossPoints.length === 0) return 0;
  if (offsetM <= crossPoints[0].offsetM) {
    if (crossPoints.length === 1) return crossPoints[0].elevationM;
    const slope =
      (crossPoints[1].elevationM - crossPoints[0].elevationM) /
      Math.max(0.01, crossPoints[1].offsetM - crossPoints[0].offsetM);
    return crossPoints[0].elevationM + slope * (offsetM - crossPoints[0].offsetM);
  }
  const last = crossPoints[crossPoints.length - 1];
  if (offsetM >= last.offsetM) {
    if (crossPoints.length === 1) return last.elevationM;
    const prev = crossPoints[crossPoints.length - 2];
    const slope = (last.elevationM - prev.elevationM) / Math.max(0.01, last.offsetM - prev.offsetM);
    return last.elevationM + slope * (offsetM - last.offsetM);
  }
  for (let i = 0; i < crossPoints.length - 1; i++) {
    const a = crossPoints[i];
    const b = crossPoints[i + 1];
    if (offsetM >= a.offsetM && offsetM <= b.offsetM) {
      const t = (offsetM - a.offsetM) / Math.max(1e-6, b.offsetM - a.offsetM);
      return a.elevationM + t * (b.elevationM - a.elevationM);
    }
  }
  return last.elevationM;
}

interface DaylightOptions {
  enableBenching: boolean;
  cutBenchIntervalM: number;
  cutBenchWidthM: number;
  fillBenchIntervalM: number;
  fillBenchWidthM: number;
  soilOverburdenDepthM: number;
  rockCutSlopeHV: number;
  useRockSlope: boolean;
  retainingWallOffsetM: number | null;
}

function solveDaylightCatch(
  hingeOffset: number,
  hingeElev: number,
  direction: -1 | 1,
  terrainPoints: TerrainCrossPoint[],
  cutSlopeHV: number,
  fillSlopeHV: number,
  ditchWidthM: number,
  ditchDepthM: number,
  opts: DaylightOptions
): {
  isCut: boolean;
  catchOffsetM: number;
  catchElevM: number;
  wallHeightM: number | null;
  slopeVertices: DesignCrossVertex[];
} {
  const groundAtHinge = interpolateTerrainElevation(terrainPoints, hingeOffset);
  const isCut = hingeElev < groundAtHinge;

  const slopeVertices: DesignCrossVertex[] = [];
  let startOffset = hingeOffset;
  let startElev = hingeElev;

  if (isCut && ditchWidthM > 0 && ditchDepthM > 0) {
    const foreslopeW = ditchWidthM * 0.4;
    const bottomW = ditchWidthM * 0.35;
    const p1Off = hingeOffset + direction * foreslopeW;
    const p1Elev = hingeElev - ditchDepthM;
    const p2Off = p1Off + direction * bottomW;
    const p2Elev = p1Elev;
    slopeVertices.push(
      { offsetM: p1Off, elevationM: p1Elev, part: 'ditch' },
      { offsetM: p2Off, elevationM: p2Elev, part: 'ditch' }
    );
    startOffset = p2Off;
    startElev = p2Elev;
  }

  // Retaining wall termination mode: clip side slope cleanly at vertical wall face
  if (opts.retainingWallOffsetM !== null) {
    const wallAbs = Math.max(Math.abs(startOffset) + 0.1, opts.retainingWallOffsetM);
    const wallX = direction * wallAbs;
    const distToWall = Math.abs(wallX - startOffset);
    const baseSlopeRate = isCut ? 1 / Math.max(0.25, cutSlopeHV) : -1 / Math.max(0.25, fillSlopeHV);
    const topWallElev = startElev + baseSlopeRate * distToWall;
    const groundAtWall = interpolateTerrainElevation(terrainPoints, wallX);
    const wallHeight = Math.max(0.5, Math.abs(topWallElev - groundAtWall));
    if (distToWall > 0.15) {
      slopeVertices.push({
        offsetM: Number(wallX.toFixed(2)),
        elevationM: Number(topWallElev.toFixed(2)),
        part: 'wall',
      });
    }
    slopeVertices.push({
      offsetM: Number(wallX.toFixed(2)),
      elevationM: Number(groundAtWall.toFixed(2)),
      part: direction < 0 ? 'left-catch' : 'right-catch',
    });
    return {
      isCut,
      catchOffsetM: Number(wallX.toFixed(2)),
      catchElevM: Number(groundAtWall.toFixed(2)),
      wallHeightM: Number(wallHeight.toFixed(2)),
      slopeVertices,
    };
  }

  // March outward up to 75m with step-wise soil/rock slope change and intermediate benches
  const maxReach = 75;
  const step = 0.25;
  let currOff = startOffset;
  let currElev = startElev;
  let stepVerticalAccum = 0;
  let prevDiff = currElev - interpolateTerrainElevation(terrainPoints, currOff);

  const benchInterval = isCut ? Math.max(3, opts.cutBenchIntervalM) : Math.max(3, opts.fillBenchIntervalM);
  const benchWidth = isCut ? Math.max(0, opts.cutBenchWidthM) : Math.max(0, opts.fillBenchWidthM);

  let traveled = 0;
  let prevWasRock: boolean | null = null;
  while (traveled < maxReach) {
    const groundHere = interpolateTerrainElevation(terrainPoints, currOff);
    const depthBelowGround = Math.max(0, groundHere - currElev);

    // Compound cut slope: switch to rockCutSlopeHV below soil overburden depth
    const usingRock = Boolean(isCut && opts.useRockSlope && depthBelowGround > opts.soilOverburdenDepthM);
    if (prevWasRock !== null && usingRock !== prevWasRock) {
      slopeVertices.push({
        offsetM: Number(currOff.toFixed(2)),
        elevationM: Number(currElev.toFixed(2)),
        part: 'rock-break',
      });
    }
    prevWasRock = usingRock;
    const activeCutHV = usingRock ? opts.rockCutSlopeHV : cutSlopeHV;
    const slopeRate = isCut ? 1 / Math.max(0.25, activeCutHV) : -1 / Math.max(0.25, fillSlopeHV);

    const nextOff = currOff + direction * step;
    const nextElev = currElev + slopeRate * step;
    const nextGround = interpolateTerrainElevation(terrainPoints, nextOff);
    const diff = nextElev - nextGround;

    if ((isCut && diff >= 0 && prevDiff <= 0) || (!isCut && diff <= 0 && prevDiff >= 0)) {
      const frac = Math.abs(prevDiff) / Math.max(1e-6, Math.abs(prevDiff) + Math.abs(diff));
      const catchOffsetM = Number((currOff + direction * frac * step).toFixed(2));
      const catchElevM = Number((currElev + slopeRate * frac * step).toFixed(2));
      slopeVertices.push({
        offsetM: catchOffsetM,
        elevationM: catchElevM,
        part: direction < 0 ? 'left-catch' : 'right-catch',
      });
      return { isCut, catchOffsetM, catchElevM, wallHeightM: null, slopeVertices };
    }

    currOff = nextOff;
    currElev = nextElev;
    prevDiff = diff;
    traveled += step;
    stepVerticalAccum += Math.abs(slopeRate * step);

    // Insert intermediate berm/bench if enabled and step rise/drop exceeds threshold
    if (opts.enableBenching && benchWidth > 0.2 && stepVerticalAccum >= benchInterval && traveled < maxReach - benchWidth) {
      slopeVertices.push({
        offsetM: Number(currOff.toFixed(2)),
        elevationM: Number(currElev.toFixed(2)),
        part: 'bench',
      });
      const benchEndOff = currOff + direction * benchWidth;
      const benchEndElev = currElev + (isCut ? -0.02 * benchWidth : -0.02 * benchWidth);
      const groundBenchEnd = interpolateTerrainElevation(terrainPoints, benchEndOff);
      const benchDiff = benchEndElev - groundBenchEnd;
      if ((isCut && benchDiff >= 0) || (!isCut && benchDiff <= 0)) {
        slopeVertices.push({
          offsetM: Number(benchEndOff.toFixed(2)),
          elevationM: Number(groundBenchEnd.toFixed(2)),
          part: direction < 0 ? 'left-catch' : 'right-catch',
        });
        return {
          isCut,
          catchOffsetM: Number(benchEndOff.toFixed(2)),
          catchElevM: Number(groundBenchEnd.toFixed(2)),
          wallHeightM: null,
          slopeVertices,
        };
      }
      slopeVertices.push({
        offsetM: Number(benchEndOff.toFixed(2)),
        elevationM: Number(benchEndElev.toFixed(2)),
        part: 'bench',
      });
      currOff = benchEndOff;
      currElev = benchEndElev;
      prevDiff = benchDiff;
      stepVerticalAccum = 0;
      traveled += benchWidth;
    }
  }

  const fallbackOff = Number(currOff.toFixed(2));
  const fallbackElev = Number(currElev.toFixed(2));
  slopeVertices.push({
    offsetM: fallbackOff,
    elevationM: fallbackElev,
    part: direction < 0 ? 'left-catch' : 'right-catch',
  });
  return { isCut, catchOffsetM: fallbackOff, catchElevM: fallbackElev, wallHeightM: null, slopeVertices };
}

function interpolatePiecewiseLine(pts: Array<{ offsetM: number; elevationM: number }>, offsetM: number): number {
  if (pts.length === 0) return 0;
  const sorted = [...pts].sort((a, b) => a.offsetM - b.offsetM);
  return interpolateTerrainElevation(sorted, offsetM);
}

export function getEffectivePavementThicknessM(template: CrossSectionTemplate): number {
  if (template.pavementLayers && template.pavementLayers.length > 0) {
    const sumMm = template.pavementLayers.reduce((acc, l) => acc + Math.max(0, l.thicknessMm), 0);
    return Number((sumMm / 1000).toFixed(3));
  }
  return template.pavementThicknessM;
}

export function computeCrossSectionsAndEarthwork(
  stations: AlignmentStationPoint[],
  verticalSamples: VerticalProfileSample[],
  terrainData: StationTerrainData[],
  template: CrossSectionTemplate,
  meta: ProjectMetadata,
  structures: StructureZone[] = [],
  economicsConfig?: EconomicsConfig,
  horizontalCurves: HorizontalCurveScheduleItem[] = []
): {
  crossSections: StationCrossSectionResult[];
  earthwork: EarthworkSummary;
} {
  const economics = economicsConfig ?? createDefaultEconomics(meta.designStandard);
  const sortedTerrain = [...terrainData].sort((a, b) => a.station - b.station);
  const effectivePavThickness = getEffectivePavementThicknessM(template);

  const vMap = new Map<number, VerticalProfileSample>();
  for (const v of verticalSamples) {
    vMap.set(Math.round(v.station * 10), v);
  }

  const halfMedian = template.lanes > 2 ? template.medianWidthM / 2 : 0;
  const baseCarriagewayHalf = (template.lanes / 2) * template.laneWidthM;
  const applyWidening = template.applyCurveWidening ?? true;

  const daylightOptsBase: Omit<DaylightOptions, 'retainingWallOffsetM'> = {
    enableBenching: template.enableBenching ?? false,
    cutBenchIntervalM: template.cutBenchIntervalM ?? 8.0,
    cutBenchWidthM: template.cutBenchWidthM ?? 2.5,
    fillBenchIntervalM: template.fillBenchIntervalM ?? 8.0,
    fillBenchWidthM: template.fillBenchWidthM ?? 2.0,
    soilOverburdenDepthM: template.soilOverburdenDepthM ?? 3.5,
    rockCutSlopeHV: template.rockCutSlopeHV ?? Math.min(template.cutSlopeHV, 0.5),
    useRockSlope: template.rockCutRatioPct > 0 && template.rockCutSlopeHV !== undefined && template.rockCutSlopeHV < template.cutSlopeHV,
  };

  const crossSections: StationCrossSectionResult[] = stations.map((st) => {
    const key = Math.round(st.station * 10);
    const vSample = vMap.get(key);
    const tData = lookupTerrainAtStation(sortedTerrain, st.station);

    const fgl = vSample?.designElevationM ?? tData?.centerlineElevationM ?? 0;
    const sgl = fgl - effectivePavThickness;
    const terrainCenter = tData?.centerlineElevationM ?? fgl;
    const terrainProfile: TerrainCrossPoint[] =
      tData?.crossPoints && tData.crossPoints.length > 0
        ? tData.crossPoints
        : TERRAIN_CROSS_OFFSETS.map((o) => ({ offsetM: o, elevationM: terrainCenter }));

    // Determine active structure zone at this station (Bridge > Retaining Wall > Box Culvert)
    const matchingStructures = structures.filter(
      (z) => st.station >= Math.min(z.fromStation, z.toStation) - 0.1 && st.station <= Math.max(z.fromStation, z.toStation) + 0.1
    );
    const activeBridge = matchingStructures.find((z) => z.type === 'Bridge') ?? null;
    const activeWall = matchingStructures.find((z) => z.type === 'Retaining Wall') ?? null;
    const activeCulvert = matchingStructures.find((z) => z.type === 'Box Culvert') ?? null;
    const primaryStructure = activeBridge ?? activeWall ?? activeCulvert;

    const extraW = applyWidening ? (st.extraWideningM ?? 0) : 0;
    const leftExtra = st.turnDirection === 'Left' ? extraW : 0;
    const rightExtra = st.turnDirection === 'Right' ? extraW : 0;
    const leftCarriagewayHalf = baseCarriagewayHalf + leftExtra;
    const rightCarriagewayHalf = baseCarriagewayHalf + rightExtra;

    const leftOuterLane = -halfMedian - leftCarriagewayHalf;
    const rightOuterLane = halfMedian + rightCarriagewayHalf;
    const leftShoulderEnd = leftOuterLane - template.shoulderWidthM;
    const rightShoulderEnd = rightOuterLane + template.shoulderWidthM;
    const leftHinge = leftShoulderEnd - template.vergeWidthM;
    const rightHinge = rightShoulderEnd + template.vergeWidthM;

    // Determine left/right carriageway slopes consistently across tangent runout, spiral runoff, and circular arc
    const { leftSlopePct, rightSlopePct } = evaluateCrossSlopesAtStation(
      st.station,
      st.elementType,
      st.turnDirection,
      st.superelevationPct,
      horizontalCurves,
      template.normalCrownPct
    );
    const leftLaneSlope = leftSlopePct / 100;
    const rightLaneSlope = rightSlopePct / 100;

    const shoulderSlope = -template.shoulderCrossSlopePct / 100;
    const leftInnerEdge = -halfMedian;
    const rightInnerEdge = halfMedian;

    const elevLeftOuterLane = fgl + leftLaneSlope * leftCarriagewayHalf;
    const elevRightOuterLane = fgl + rightLaneSlope * rightCarriagewayHalf;
    const leftShoulderSlope =
      leftLaneSlope > 0 ? Math.max(shoulderSlope, leftLaneSlope - 0.08) : Math.min(shoulderSlope, leftLaneSlope);
    const rightShoulderSlope =
      rightLaneSlope > 0 ? Math.max(shoulderSlope, rightLaneSlope - 0.08) : Math.min(shoulderSlope, rightLaneSlope);
    const elevLeftShoulder = elevLeftOuterLane + leftShoulderSlope * template.shoulderWidthM;
    const elevRightShoulder = elevRightOuterLane + rightShoulderSlope * template.shoulderWidthM;
    const elevLeftHingeTop = elevLeftShoulder + leftShoulderSlope * template.vergeWidthM;
    const elevRightHingeTop = elevRightShoulder + rightShoulderSlope * template.vergeWidthM;

    const subLeftHinge = elevLeftHingeTop - effectivePavThickness;
    const subRightHinge = elevRightHingeTop - effectivePavThickness;

    // Bridge zone: deck spans valley/river -> zero earthwork & zero flexible pavement
    if (activeBridge) {
      const deckBottomLeft = elevLeftShoulder - 0.9;
      const deckBottomRight = elevRightShoulder - 0.9;
      const topRoadway: DesignCrossVertex[] = [
        { offsetM: leftShoulderEnd, elevationM: deckBottomLeft, part: 'wall' },
        { offsetM: leftShoulderEnd, elevationM: elevLeftShoulder, part: 'shoulder' },
        { offsetM: leftOuterLane, elevationM: elevLeftOuterLane, part: 'lane' },
        { offsetM: 0, elevationM: fgl, part: 'lane' },
        { offsetM: rightOuterLane, elevationM: elevRightOuterLane, part: 'lane' },
        { offsetM: rightShoulderEnd, elevationM: elevRightShoulder, part: 'shoulder' },
        { offsetM: rightShoulderEnd, elevationM: deckBottomRight, part: 'wall' },
      ];
      return {
        station: st.station,
        centerlineLat: st.lat,
        centerlineLng: st.lng,
        designFglM: Number(fgl.toFixed(2)),
        subgradeElevM: Number(sgl.toFixed(2)),
        terrainCenterM: Number(terrainCenter.toFixed(2)),
        cutFillCenterM: Number((fgl - terrainCenter).toFixed(2)),
        turnDirection: st.turnDirection,
        superelevationPct: st.superelevationPct,
        gradePct: vSample?.gradePct ?? 0,
        extraWideningM: extraW,
        requiredSightOffsetM: st.requiredSightOffsetM ?? 0,
        sightlineObstructed: false,
        structureType: 'Bridge',
        structureName: activeBridge.name,
        retainingWallLeftM: null,
        retainingWallRightM: null,
        cutAreaM2: 0,
        fillAreaM2: 0,
        stripAreaM2: 0,
        pavementAreaM2: 0,
        leftCatchOffsetM: Number(leftShoulderEnd.toFixed(2)),
        leftCatchElevM: Number(deckBottomLeft.toFixed(2)),
        rightCatchOffsetM: Number(rightShoulderEnd.toFixed(2)),
        rightCatchElevM: Number(deckBottomRight.toFixed(2)),
        rowExceeded: false,
        designProfile: topRoadway,
        pavementBottomProfile: [],
        terrainProfile,
      };
    }

    const wallLeftOffset =
      activeWall && (activeWall.wallSide === 'Left' || activeWall.wallSide === 'Both')
        ? activeWall.wallOffsetM ?? Math.abs(leftHinge) + 0.5
        : null;
    const wallRightOffset =
      activeWall && (activeWall.wallSide === 'Right' || activeWall.wallSide === 'Both' || !activeWall.wallSide)
        ? activeWall.wallOffsetM ?? Math.abs(rightHinge) + 0.5
        : null;

    const leftCatch = solveDaylightCatch(
      leftHinge,
      subLeftHinge,
      -1,
      terrainProfile,
      template.cutSlopeHV,
      template.fillSlopeHV,
      template.ditchWidthM,
      template.ditchDepthM,
      { ...daylightOptsBase, retainingWallOffsetM: wallLeftOffset }
    );
    const rightCatch = solveDaylightCatch(
      rightHinge,
      subRightHinge,
      1,
      terrainProfile,
      template.cutSlopeHV,
      template.fillSlopeHV,
      template.ditchWidthM,
      template.ditchDepthM,
      { ...daylightOptsBase, retainingWallOffsetM: wallRightOffset }
    );

    const topRoadway: DesignCrossVertex[] = [
      ...[...leftCatch.slopeVertices].reverse(),
      { offsetM: leftHinge, elevationM: elevLeftHingeTop, part: 'verge' },
      { offsetM: leftShoulderEnd, elevationM: elevLeftShoulder, part: 'shoulder' },
      { offsetM: leftOuterLane, elevationM: elevLeftOuterLane, part: 'lane' },
      ...(halfMedian > 0
        ? [
            { offsetM: leftInnerEdge, elevationM: fgl, part: 'median' as const },
            { offsetM: 0, elevationM: fgl - 0.15, part: 'median' as const },
            { offsetM: rightInnerEdge, elevationM: fgl, part: 'median' as const },
          ]
        : [{ offsetM: 0, elevationM: fgl, part: 'lane' as const }]),
      { offsetM: rightOuterLane, elevationM: elevRightOuterLane, part: 'lane' },
      { offsetM: rightShoulderEnd, elevationM: elevRightShoulder, part: 'shoulder' },
      { offsetM: rightHinge, elevationM: elevRightHingeTop, part: 'verge' },
      ...rightCatch.slopeVertices,
    ];

    const subgradeProfile: Array<{ offsetM: number; elevationM: number }> = [
      ...[...leftCatch.slopeVertices].reverse().map((v) => ({ offsetM: v.offsetM, elevationM: v.elevationM })),
      { offsetM: leftHinge, elevationM: subLeftHinge },
      { offsetM: leftOuterLane, elevationM: elevLeftOuterLane - effectivePavThickness },
      { offsetM: 0, elevationM: sgl },
      { offsetM: rightOuterLane, elevationM: elevRightOuterLane - effectivePavThickness },
      { offsetM: rightHinge, elevationM: subRightHinge },
      ...rightCatch.slopeVertices.map((v) => ({ offsetM: v.offsetM, elevationM: v.elevationM })),
    ];

    const pavementBottomProfile = [
      { offsetM: leftShoulderEnd, elevationM: elevLeftShoulder - effectivePavThickness },
      { offsetM: leftOuterLane, elevationM: elevLeftOuterLane - effectivePavThickness },
      { offsetM: 0, elevationM: sgl },
      { offsetM: rightOuterLane, elevationM: elevRightOuterLane - effectivePavThickness },
      { offsetM: rightShoulderEnd, elevationM: elevRightShoulder - effectivePavThickness },
    ];

    const minOff = Math.min(leftCatch.catchOffsetM, rightCatch.catchOffsetM);
    const maxOff = Math.max(leftCatch.catchOffsetM, rightCatch.catchOffsetM);
    const dx = 0.25;
    let cutArea = 0;
    let fillArea = 0;

    for (let x = minOff; x < maxOff; x += dx) {
      const xm = x + dx / 2;
      const subE = interpolatePiecewiseLine(subgradeProfile, xm);
      const terrE = interpolateTerrainElevation(terrainProfile, xm);
      const diff = terrE - subE;
      if (diff > 0) {
        cutArea += diff * dx;
      } else {
        fillArea += -diff * dx;
      }
    }

    // Box culvert deducts barrel void opening from embankment fill area
    if (activeCulvert && fillArea > 0) {
      const barrelArea = Math.max(0, activeCulvert.culvertOpeningAreaM2 ?? 6);
      fillArea = Math.max(0, fillArea - barrelArea);
    }

    const disturbWidth = maxOff - minOff;
    const stripArea = disturbWidth * template.topsoilStripDepthM;
    const totalPavWidth = leftCarriagewayHalf + rightCarriagewayHalf + template.shoulderWidthM * 2;
    const pavementArea = totalPavWidth * effectivePavThickness;
    const rowExceeded = Math.max(Math.abs(leftCatch.catchOffsetM), Math.abs(rightCatch.catchOffsetM)) > meta.rowWidthM / 2;

    // Horizontal sight distance check against inside ROW, cut slope/terrain profile (5 steps), and retaining walls
    const reqM = st.requiredSightOffsetM ?? 0;
    let sightlineObstructed = false;
    if (reqM > 0.2 && st.turnDirection !== 'Straight') {
      const sign = st.turnDirection === 'Right' ? 1 : -1;
      const insideLaneMid = sign * (halfMedian + Math.max(0, (template.lanes / 2 - 0.5) * template.laneWidthM));
      const sightTargetOff = insideLaneMid + sign * reqM;
      const eyeHeight = meta.designStandard === 'IRC' ? 1.2 : 1.08;
      if (Math.abs(sightTargetOff) > meta.rowWidthM / 2) {
        sightlineObstructed = true;
      } else {
        for (let step = 1; step <= 5; step++) {
          const sampleOff = insideLaneMid + (sign * reqM * step) / 5;
          const terrAtSight = interpolateTerrainElevation(terrainProfile, sampleOff);
          if (terrAtSight > fgl + eyeHeight) {
            sightlineObstructed = true;
            break;
          }
        }
        const insideWallOffset = sign > 0 ? wallRightOffset : wallLeftOffset;
        const insideWallH = sign > 0 ? rightCatch.wallHeightM : leftCatch.wallHeightM;
        const insideCut = sign > 0 ? rightCatch.isCut : leftCatch.isCut;
        if (insideCut && insideWallOffset !== null && insideWallH !== null && insideWallOffset < Math.abs(sightTargetOff)) {
          sightlineObstructed = true;
        }
      }
    }

    return {
      station: st.station,
      centerlineLat: st.lat,
      centerlineLng: st.lng,
      designFglM: Number(fgl.toFixed(2)),
      subgradeElevM: Number(sgl.toFixed(2)),
      terrainCenterM: Number(terrainCenter.toFixed(2)),
      cutFillCenterM: Number((fgl - terrainCenter).toFixed(2)),
      turnDirection: st.turnDirection,
      superelevationPct: st.superelevationPct,
      gradePct: vSample?.gradePct ?? 0,
      extraWideningM: extraW,
      requiredSightOffsetM: reqM,
      sightlineObstructed,
      structureType: primaryStructure ? primaryStructure.type : null,
      structureName: primaryStructure ? primaryStructure.name : null,
      retainingWallLeftM: leftCatch.wallHeightM,
      retainingWallRightM: rightCatch.wallHeightM,
      cutAreaM2: Number(cutArea.toFixed(2)),
      fillAreaM2: Number(fillArea.toFixed(2)),
      stripAreaM2: Number(stripArea.toFixed(2)),
      pavementAreaM2: Number(pavementArea.toFixed(2)),
      leftCatchOffsetM: leftCatch.catchOffsetM,
      leftCatchElevM: leftCatch.catchElevM,
      rightCatchOffsetM: rightCatch.catchOffsetM,
      rightCatchElevM: rightCatch.catchElevM,
      rowExceeded,
      designProfile: topRoadway,
      pavementBottomProfile,
      terrainProfile,
    };
  });

  // Earthwork Volume Calculations (Average End Area & Prismoidal)
  const segments: EarthworkSegment[] = [];
  let totalCutAvgEnd = 0;
  let totalFillAvgEnd = 0;
  let totalCutPrism = 0;
  let totalFillPrism = 0;
  let totalStrip = 0;
  let totalPav = 0;
  let totalPavSurfaceArea = 0;
  let runningMassHaul = 0;
  let maxHaul = 0;
  let minHaul = 0;
  const balanceStations: number[] = [];

  for (let i = 0; i < crossSections.length - 1; i++) {
    const s1 = crossSections[i];
    const s2 = crossSections[i + 1];
    const L = Math.max(0.01, s2.station - s1.station);
    const isBridgeSpan = s1.structureType === 'Bridge' && s2.structureType === 'Bridge';

    const cutAvgEnd = isBridgeSpan ? 0 : ((s1.cutAreaM2 + s2.cutAreaM2) / 2) * L;
    const fillAvgEnd = isBridgeSpan ? 0 : ((s1.fillAreaM2 + s2.fillAreaM2) / 2) * L;

    const aMidCut = Math.pow((Math.sqrt(s1.cutAreaM2) + Math.sqrt(s2.cutAreaM2)) / 2, 2);
    const aMidFill = Math.pow((Math.sqrt(s1.fillAreaM2) + Math.sqrt(s2.fillAreaM2)) / 2, 2);
    const cutPrism = isBridgeSpan ? 0 : (L / 6) * (s1.cutAreaM2 + 4 * aMidCut + s2.cutAreaM2);
    const fillPrism = isBridgeSpan ? 0 : (L / 6) * (s1.fillAreaM2 + 4 * aMidFill + s2.fillAreaM2);

    const stripVol = isBridgeSpan ? 0 : ((s1.stripAreaM2 + s2.stripAreaM2) / 2) * L;
    const pavVol = isBridgeSpan ? 0 : ((s1.pavementAreaM2 + s2.pavementAreaM2) / 2) * L;
    if (!isBridgeSpan) {
      const w1 = effectivePavThickness > 0 ? s1.pavementAreaM2 / effectivePavThickness : 0;
      const w2 = effectivePavThickness > 0 ? s2.pavementAreaM2 / effectivePavThickness : 0;
      totalPavSurfaceArea += ((w1 + w2) / 2) * L;
    }

    const adjCut = cutAvgEnd * template.shrinkageFactor;
    const netSeg = adjCut - fillAvgEnd;
    const prevHaul = runningMassHaul;
    runningMassHaul += netSeg;

    if (i > 0 && ((prevHaul < 0 && runningMassHaul >= 0) || (prevHaul > 0 && runningMassHaul <= 0))) {
      const frac = Math.abs(prevHaul) / Math.max(1e-6, Math.abs(prevHaul) + Math.abs(runningMassHaul));
      balanceStations.push(Number((s1.station + frac * L).toFixed(1)));
    }

    maxHaul = Math.max(maxHaul, runningMassHaul);
    minHaul = Math.min(minHaul, runningMassHaul);

    totalCutAvgEnd += cutAvgEnd;
    totalFillAvgEnd += fillAvgEnd;
    totalCutPrism += cutPrism;
    totalFillPrism += fillPrism;
    totalStrip += stripVol;
    totalPav += pavVol;

    segments.push({
      fromStation: s1.station,
      toStation: s2.station,
      lengthM: Number(L.toFixed(2)),
      cutAreaStartM2: s1.cutAreaM2,
      cutAreaEndM2: s2.cutAreaM2,
      fillAreaStartM2: s1.fillAreaM2,
      fillAreaEndM2: s2.fillAreaM2,
      cutVolumeAvgEndM3: Number(cutAvgEnd.toFixed(1)),
      fillVolumeAvgEndM3: Number(fillAvgEnd.toFixed(1)),
      cutVolumePrismoidalM3: Number(cutPrism.toFixed(1)),
      fillVolumePrismoidalM3: Number(fillPrism.toFixed(1)),
      stripVolumeM3: Number(stripVol.toFixed(1)),
      pavementVolumeM3: Number(pavVol.toFixed(1)),
      adjustedCutM3: Number(adjCut.toFixed(1)),
      netBalanceM3: Number(netSeg.toFixed(1)),
      massHaulOrdinateM3: Number(runningMassHaul.toFixed(1)),
      structureExcluded: isBridgeSpan,
    });
  }

  let maxCutDepthM = 0;
  let maxFillHeightM = 0;
  for (const cs of crossSections) {
    if (cs.cutFillCenterM < 0) {
      maxCutDepthM = Math.max(maxCutDepthM, Math.abs(cs.cutFillCenterM));
    } else {
      maxFillHeightM = Math.max(maxFillHeightM, cs.cutFillCenterM);
    }
  }

  const totalAdjustedCut = totalCutAvgEnd * template.shrinkageFactor;
  const totalAdjustedCutPrism = totalCutPrism * template.shrinkageFactor;
  const rockRatio = Math.max(0, Math.min(1, template.rockCutRatioPct / 100));
  const rockCutVolumeM3 = totalCutAvgEnd * rockRatio;
  const commonCutVolumeM3 = totalCutAvgEnd * (1 - rockRatio);

  // Haul Economics: Mass Haul Free-Haul vs Overhaul integration relative to net-closure chord
  const matchedHaulVol = Math.min(totalAdjustedCut, totalFillAvgEnd);
  const totalMoved = Math.max(1, Math.max(totalAdjustedCut, totalFillAvgEnd));
  const freeHaulStationsPct = Number(((matchedHaulVol / totalMoved) * 100).toFixed(1));

  const totalLen = Math.max(1, segments.reduce((acc, s) => acc + s.lengthM, 0));
  const finalOrd = segments.length > 0 ? segments[segments.length - 1].massHaulOrdinateM3 : 0;
  let totalHaulMomentM3M = 0;
  let prevOrd = 0;
  let cumDist = 0;
  for (const seg of segments) {
    const midDist = cumDist + seg.lengthM / 2;
    const closureBaseline = (midDist / totalLen) * finalOrd;
    const avgDeviation = Math.abs((prevOrd + seg.massHaulOrdinateM3) / 2 - closureBaseline);
    totalHaulMomentM3M += avgDeviation * seg.lengthM;
    prevOrd = seg.massHaulOrdinateM3;
    cumDist += seg.lengthM;
  }
  const rawAvgHaul = matchedHaulVol > 1 ? Math.round(totalHaulMomentM3M / matchedHaulVol) : 0;
  const avgHaulDistanceM = Math.min(Math.round(totalLen), rawAvgHaul);
  const freeHaulDist = Math.max(50, economics.freeHaulDistanceM);
  const freeFraction =
    avgHaulDistanceM <= freeHaulDist ? 1 : Math.max(0.05, freeHaulDist / avgHaulDistanceM);
  const freeHaulVolumeM3 = Math.round(matchedHaulVol * freeFraction);
  const overhaulDistM = Math.max(0, avgHaulDistanceM - freeHaulDist);
  const overhaulVolumeStationM3 = Math.round((matchedHaulVol * overhaulDistM) / 100);
  const borrowVolumeM3 = Math.round(Math.max(0, totalFillAvgEnd - totalAdjustedCut));
  const wasteVolumeM3 = Math.round(Math.max(0, totalAdjustedCut - totalFillAvgEnd));

  // Multi-layer Pavement Quantities
  const activeLayers: PavementLayer[] =
    template.pavementLayers && template.pavementLayers.length > 0
      ? template.pavementLayers
      : [
          {
            id: 'layer-composite',
            name: 'Composite Pavement Structure',
            thicknessMm: Math.round(effectivePavThickness * 1000),
            color: '#334155',
            unitRatePerM3: 110,
          },
        ];

  const pavementLayerQuantities: PavementLayerQuantity[] = activeLayers.map((layer) => {
    const vol = totalPavSurfaceArea * (Math.max(0, layer.thicknessMm) / 1000);
    const cost = vol * layer.unitRatePerM3;
    return {
      layerId: layer.id,
      name: layer.name,
      thicknessMm: layer.thicknessMm,
      color: layer.color,
      areaM2: Math.round(totalPavSurfaceArea),
      volumeM3: Math.round(vol),
      unitRatePerM3: layer.unitRatePerM3,
      cost: Math.round(cost),
    };
  });

  // Structure Quantities & Cost
  const structureQuantities: StructureQuantityItem[] = structures.map((z) => {
    const sLo = Math.min(z.fromStation, z.toStation);
    const sHi = Math.max(z.fromStation, z.toStation);
    const lengthM = Math.max(0, Number((sHi - sLo).toFixed(1)));
    let wallAreaM2 = 0;
    let estimatedCost = 0;

    if (z.type === 'Bridge') {
      estimatedCost = lengthM * economics.bridgeRatePerM;
    } else if (z.type === 'Box Culvert') {
      estimatedCost = economics.culvertRateEach;
    } else if (z.type === 'Retaining Wall') {
      const wallStations = crossSections.filter((c) => c.station >= sLo - 0.1 && c.station <= sHi + 0.1);
      for (let k = 0; k < wallStations.length - 1; k++) {
        const segL = wallStations[k + 1].station - wallStations[k].station;
        const h1 = (wallStations[k].retainingWallLeftM ?? 0) + (wallStations[k].retainingWallRightM ?? 0);
        const h2 = (wallStations[k + 1].retainingWallLeftM ?? 0) + (wallStations[k + 1].retainingWallRightM ?? 0);
        wallAreaM2 += ((h1 + h2) / 2) * segL;
      }
      if (wallStations.length === 1) {
        wallAreaM2 = ((wallStations[0].retainingWallLeftM ?? 0) + (wallStations[0].retainingWallRightM ?? 0)) * Math.max(10, lengthM);
      }
      estimatedCost = wallAreaM2 * economics.retainingWallRatePerM2;
    }

    return {
      id: z.id,
      name: z.name,
      type: z.type,
      fromStation: sLo,
      toStation: sHi,
      lengthM,
      wallAreaM2: Math.round(wallAreaM2),
      estimatedCost: Math.round(estimatedCost),
    };
  });

  // Preliminary Engineer's BOQ
  const boqItems: BoqCostItem[] = [
    {
      code: 'EW-01',
      description: 'Topsoil Stripping & Clearing',
      unit: 'm³',
      quantity: Math.round(totalStrip),
      unitRate: economics.topsoilStripRate,
      amount: Math.round(totalStrip * economics.topsoilStripRate),
    },
    {
      code: 'EW-02',
      description: 'Roadway Excavation in Common Soil',
      unit: 'm³',
      quantity: Math.round(commonCutVolumeM3),
      unitRate: economics.commonExcavationRate,
      amount: Math.round(commonCutVolumeM3 * economics.commonExcavationRate),
    },
    {
      code: 'EW-03',
      description: 'Roadway Excavation in Rock',
      unit: 'm³',
      quantity: Math.round(rockCutVolumeM3),
      unitRate: economics.rockExcavationRate,
      amount: Math.round(rockCutVolumeM3 * economics.rockExcavationRate),
    },
    {
      code: 'EW-04',
      description: 'Embankment Compaction & Shaping (Matched Cut)',
      unit: 'm³',
      quantity: Math.round(Math.min(totalAdjustedCut, totalFillAvgEnd)),
      unitRate: economics.embankmentFillRate,
      amount: Math.round(Math.min(totalAdjustedCut, totalFillAvgEnd) * economics.embankmentFillRate),
    },
    {
      code: 'EW-05',
      description: `Overhaul Beyond Free-Haul (${freeHaulDist} m)`,
      unit: 'm³·100m',
      quantity: overhaulVolumeStationM3,
      unitRate: economics.overhaulRatePerM3100m,
      amount: Math.round(overhaulVolumeStationM3 * economics.overhaulRatePerM3100m),
    },
    ...(borrowVolumeM3 > 0
      ? [
          {
            code: 'EW-06',
            description: 'Imported Borrow Fill Material',
            unit: 'm³',
            quantity: borrowVolumeM3,
            unitRate: economics.borrowImportRate,
            amount: Math.round(borrowVolumeM3 * economics.borrowImportRate),
          },
        ]
      : []),
    ...(wasteVolumeM3 > 0
      ? [
          {
            code: 'EW-07',
            description: 'Surplus Spoil Haul & Disposal',
            unit: 'm³',
            quantity: wasteVolumeM3,
            unitRate: economics.spoilDisposalRate,
            amount: Math.round(wasteVolumeM3 * economics.spoilDisposalRate),
          },
        ]
      : []),
    ...pavementLayerQuantities.map((pl, idx) => ({
      code: `PV-0${idx + 1}`,
      description: `${pl.name} (${pl.thicknessMm} mm)`,
      unit: 'm³',
      quantity: pl.volumeM3,
      unitRate: pl.unitRatePerM3,
      amount: pl.cost,
    })),
    ...structureQuantities.map((sq, idx) => ({
      code: `ST-0${idx + 1}`,
      description: `${sq.type}: ${sq.name}`,
      unit: sq.type === 'Bridge' ? 'm' : sq.type === 'Retaining Wall' ? 'm²' : 'Each',
      quantity: sq.type === 'Bridge' ? Math.round(sq.lengthM) : sq.type === 'Retaining Wall' ? sq.wallAreaM2 : 1,
      unitRate:
        sq.type === 'Bridge'
          ? economics.bridgeRatePerM
          : sq.type === 'Retaining Wall'
            ? economics.retainingWallRatePerM2
            : economics.culvertRateEach,
      amount: sq.estimatedCost,
    })),
  ];

  const totalEstimatedCost = boqItems.reduce((acc, item) => acc + item.amount, 0);

  return {
    crossSections,
    earthwork: {
      segments,
      totalCutAvgEndM3: Math.round(totalCutAvgEnd),
      totalFillAvgEndM3: Math.round(totalFillAvgEnd),
      totalCutPrismoidalM3: Math.round(totalCutPrism),
      totalFillPrismoidalM3: Math.round(totalFillPrism),
      totalAdjustedCutM3: Math.round(totalAdjustedCut),
      totalAdjustedCutPrismoidalM3: Math.round(totalAdjustedCutPrism),
      netEarthworkM3: Math.round(totalAdjustedCut - totalFillAvgEnd),
      netEarthworkPrismoidalM3: Math.round(totalAdjustedCutPrism - totalFillPrism),
      totalTopsoilStripM3: Math.round(totalStrip),
      totalPavementVolumeM3: Math.round(totalPav),
      rockCutVolumeM3: Math.round(rockCutVolumeM3),
      commonCutVolumeM3: Math.round(commonCutVolumeM3),
      maxCutDepthM: Number(maxCutDepthM.toFixed(2)),
      maxFillHeightM: Number(maxFillHeightM.toFixed(2)),
      maxHaulOrdinateM3: Math.round(maxHaul),
      minHaulOrdinateM3: Math.round(minHaul),
      balanceStations,
      freeHaulStationsPct,
      freeHaulVolumeM3,
      overhaulVolumeStationM3,
      avgHaulDistanceM,
      borrowVolumeM3,
      wasteVolumeM3,
      pavementLayerQuantities,
      structureQuantities,
      boqItems,
      totalEstimatedCost,
    },
  };
}

export function autoGenerateBalancedPVIs(
  terrainData: StationTerrainData[],
  totalLengthM: number,
  designSpeedKmh: number,
  standard: DesignStandard = 'IRC'
): VerticalPVI[] {
  if (terrainData.length < 2 || totalLengthM <= 0) {
    return [
      { id: 'pvi-0', label: 'PVI-0 (BOP)', station: 0, elevationM: 100, curveLengthM: 0 },
      { id: 'pvi-end', label: 'PVI-1 (EOP)', station: Math.round(totalLengthM), elevationM: 100, curveLengthM: 0 },
    ];
  }

  const sorted = [...terrainData].sort((a, b) => a.station - b.station);
  const n = sorted.length;
  const { crestMinK, sagMinK, minAbsoluteLengthM } = getMinVerticalKValues(designSpeedKmh, standard);

  const targetSegments = totalLengthM < 800 ? 3 : totalLengthM < 2200 ? 4 : 5;
  const pvis: VerticalPVI[] = [];

  for (let i = 0; i <= targetSegments; i++) {
    const idx = Math.min(n - 1, Math.round((i * (n - 1)) / targetSegments));
    const windowStart = Math.max(0, idx - 2);
    const windowEnd = Math.min(n - 1, idx + 2);
    let sum = 0;
    let count = 0;
    for (let w = windowStart; w <= windowEnd; w++) {
      sum += sorted[w].centerlineElevationM;
      count++;
    }
    const smoothedElev = Number((sum / Math.max(1, count)).toFixed(2));
    const st = i === 0 ? 0 : i === targetSegments ? Number(totalLengthM.toFixed(1)) : Number(sorted[idx].station.toFixed(1));
    pvis.push({
      id: `pvi-${i}`,
      label: i === 0 ? 'PVI-0 (BOP)' : i === targetSegments ? `PVI-${i} (EOP)` : `PVI-${i}`,
      station: st,
      elevationM: smoothedElev,
      curveLengthM: 0,
    });
  }

  for (let i = 1; i < pvis.length - 1; i++) {
    const g1 = ((pvis[i].elevationM - pvis[i - 1].elevationM) / Math.max(1, pvis[i].station - pvis[i - 1].station)) * 100;
    const g2 = ((pvis[i + 1].elevationM - pvis[i].elevationM) / Math.max(1, pvis[i + 1].station - pvis[i].station)) * 100;
    const A = Math.abs(g2 - g1);
    const kReq = g1 > g2 ? crestMinK : sagMinK;
    const maxAvail = Math.min(
      (pvis[i].station - pvis[i - 1].station) * 0.9,
      (pvis[i + 1].station - pvis[i].station) * 0.9
    );
    const desired = Math.ceil(Math.max(minAbsoluteLengthM, A * kReq) / 10) * 10;
    pvis[i].curveLengthM = Math.max(0, Math.min(desired, Math.floor(maxAvail)));
  }

  return pvis;
}
