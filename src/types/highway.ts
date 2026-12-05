export type WorkflowTab = 'horizontal' | 'vertical' | 'cross-section' | 'report' | 'guide';

export type DemRepository = 'aws-terrarium' | 'open-meteo' | 'opentopodata';

export type DesignStandard = 'AASHTO' | 'IRC';

export interface ProjectMetadata {
  projectName: string;
  projectCode: string;
  clientOrganization: string;
  designerName: string;
  locationLabel: string;
  designStandard: DesignStandard;
  designSpeedKmh: number;
  maxSuperelevationPct: number;
  stationIntervalM: number;
  rowWidthM: number;
  terrainClass: 'Flat' | 'Rolling' | 'Mountainous' | 'Escarpment';
}

export interface HorizontalPI {
  id: string;
  label: string;
  lat: number;
  lng: number;
  radiusM: number;
  spiralLengthM: number;
}

export interface HorizontalCurveScheduleItem {
  piId: string;
  piLabel: string;
  piStation: number;
  tsStation: number;
  scStation: number;
  csStation: number;
  stStation: number;
  deflectionDeg: number;
  turnDirection: 'Left' | 'Right' | 'Straight';
  radiusM: number;
  spiralLengthM: number;
  tangentLengthM: number;
  circularLengthM: number;
  totalCurveLengthM: number;
  externalDistanceM: number;
  middleOrdinateM: number;
  superelevationPct: number;
  minAllowedRadiusM: number;
  minSpiralLengthM?: number;
  extraWideningM: number;
  requiredSightOffsetM: number;
  sightDistanceUsedM: number;
  insideClearanceM: number;
  sightlineObstructed: boolean;
  compliant: boolean;
  warning?: string;
}

export interface AlignmentStationPoint {
  station: number;
  lat: number;
  lng: number;
  xM: number;
  yM: number;
  azimuthDeg: number;
  normalLatOffsetPerM: number;
  normalLngOffsetPerM: number;
  elementType: 'Tangent' | 'Spiral-In' | 'Circular' | 'Spiral-Out';
  radiusM: number | null;
  turnDirection: 'Left' | 'Right' | 'Straight';
  superelevationPct: number;
  extraWideningM: number;
  requiredSightOffsetM: number;
}

export interface SuperelevationStationSample {
  station: number;
  leftEdgeRelM: number;
  centerlineRelM: number;
  rightEdgeRelM: number;
  crossSlopeLeftPct: number;
  crossSlopeRightPct: number;
  elementType: AlignmentStationPoint['elementType'];
  inTangentRunout: boolean;
}

export interface HorizontalSightlineEnvelope {
  piId: string;
  piLabel: string;
  turnDirection: 'Left' | 'Right';
  requiredOffsetM: number;
  obstructed: boolean;
  innerBoundaryLatLngs: Array<[number, number]>;
}

export interface HorizontalAlignmentResult {
  totalLengthM: number;
  originLat: number;
  originLng: number;
  stations: AlignmentStationPoint[];
  polylinePoints: Array<{ lat: number; lng: number; station: number; elementType: AlignmentStationPoint['elementType'] }>;
  curves: HorizontalCurveScheduleItem[];
  sightlineEnvelopes: HorizontalSightlineEnvelope[];
  geometryWarnings: string[];
}

export interface VerticalPVI {
  id: string;
  label: string;
  station: number;
  elevationM: number;
  curveLengthM: number;
}

export interface VerticalCurveScheduleItem {
  pviId: string;
  label: string;
  pviStation: number;
  pviElevationM: number;
  bvcStation: number;
  bvcElevationM: number;
  evcStation: number;
  evcElevationM: number;
  gradeInPct: number;
  gradeOutPct: number;
  gradeChangePct: number;
  curveLengthM: number;
  curveType: 'Crest' | 'Sag' | 'Grade Break';
  kValue: number;
  minRequiredK: number;
  minRequiredLengthM: number;
  sightDistanceM: number;
  highLowStation: number | null;
  highLowElevationM: number | null;
  compliant: boolean;
  warning?: string;
}

export interface VerticalProfileSample {
  station: number;
  designElevationM: number;
  gradePct: number;
  terrainElevationM: number | null;
}

export interface AlignmentCoordinationFinding {
  id: string;
  category: 'Crest-Curve' | 'Sag-Curve' | 'Broken-Back' | 'Reverse-Tangent' | 'Max-Grade' | 'Drainage-Flat';
  severity: 'critical' | 'warning';
  stationRange: string;
  title: string;
  detail: string;
}

export interface PavementLayer {
  id: string;
  name: string;
  thicknessMm: number;
  color: string;
  unitRatePerM3: number;
}

export interface StructureZone {
  id: string;
  name: string;
  type: 'Bridge' | 'Box Culvert' | 'Retaining Wall';
  fromStation: number;
  toStation: number;
  wallSide?: 'Left' | 'Right' | 'Both';
  wallOffsetM?: number;
  culvertOpeningAreaM2?: number;
}

export interface EconomicsConfig {
  currencySymbol: string;
  freeHaulDistanceM: number;
  commonExcavationRate: number;
  rockExcavationRate: number;
  embankmentFillRate: number;
  overhaulRatePerM3100m: number;
  borrowImportRate: number;
  spoilDisposalRate: number;
  topsoilStripRate: number;
  bridgeRatePerM: number;
  culvertRateEach: number;
  retainingWallRatePerM2: number;
}

export interface CrossSectionTemplate {
  lanes: 2 | 4 | 6;
  laneWidthM: number;
  shoulderWidthM: number;
  vergeWidthM: number;
  medianWidthM: number;
  normalCrownPct: number;
  shoulderCrossSlopePct: number;
  cutSlopeHV: number;
  fillSlopeHV: number;
  ditchWidthM: number;
  ditchDepthM: number;
  pavementThicknessM: number;
  topsoilStripDepthM: number;
  shrinkageFactor: number;
  rockCutRatioPct: number;
  applyCurveWidening?: boolean;
  enableBenching?: boolean;
  cutBenchIntervalM?: number;
  cutBenchWidthM?: number;
  fillBenchIntervalM?: number;
  fillBenchWidthM?: number;
  soilOverburdenDepthM?: number;
  rockCutSlopeHV?: number;
  pavementLayers?: PavementLayer[];
}

export interface TerrainCrossPoint {
  offsetM: number;
  elevationM: number;
}

export interface StationTerrainData {
  station: number;
  centerlineElevationM: number;
  crossPoints: TerrainCrossPoint[];
}

export interface DesignCrossVertex {
  offsetM: number;
  elevationM: number;
  part: 'left-catch' | 'ditch' | 'verge' | 'shoulder' | 'lane' | 'median' | 'right-catch' | 'bench' | 'wall' | 'rock-break';
}

export interface StationCrossSectionResult {
  station: number;
  centerlineLat: number;
  centerlineLng: number;
  designFglM: number;
  subgradeElevM: number;
  terrainCenterM: number;
  cutFillCenterM: number;
  turnDirection: 'Left' | 'Right' | 'Straight';
  superelevationPct: number;
  gradePct: number;
  extraWideningM: number;
  requiredSightOffsetM: number;
  sightlineObstructed: boolean;
  structureType: StructureZone['type'] | null;
  structureName: string | null;
  retainingWallLeftM: number | null;
  retainingWallRightM: number | null;
  cutAreaM2: number;
  fillAreaM2: number;
  stripAreaM2: number;
  pavementAreaM2: number;
  leftCatchOffsetM: number;
  leftCatchElevM: number;
  rightCatchOffsetM: number;
  rightCatchElevM: number;
  rowExceeded: boolean;
  designProfile: DesignCrossVertex[];
  pavementBottomProfile: Array<{ offsetM: number; elevationM: number }>;
  terrainProfile: TerrainCrossPoint[];
}

export interface EarthworkSegment {
  fromStation: number;
  toStation: number;
  lengthM: number;
  cutAreaStartM2: number;
  cutAreaEndM2: number;
  fillAreaStartM2: number;
  fillAreaEndM2: number;
  cutVolumeAvgEndM3: number;
  fillVolumeAvgEndM3: number;
  cutVolumePrismoidalM3: number;
  fillVolumePrismoidalM3: number;
  stripVolumeM3: number;
  pavementVolumeM3: number;
  adjustedCutM3: number;
  netBalanceM3: number;
  massHaulOrdinateM3: number;
  structureExcluded?: boolean;
}

export interface PavementLayerQuantity {
  layerId: string;
  name: string;
  thicknessMm: number;
  color: string;
  areaM2: number;
  volumeM3: number;
  unitRatePerM3: number;
  cost: number;
}

export interface StructureQuantityItem {
  id: string;
  name: string;
  type: StructureZone['type'];
  fromStation: number;
  toStation: number;
  lengthM: number;
  wallAreaM2: number;
  estimatedCost: number;
}

export interface BoqCostItem {
  code: string;
  description: string;
  unit: string;
  quantity: number;
  unitRate: number;
  amount: number;
}

export interface EarthworkSummary {
  segments: EarthworkSegment[];
  totalCutAvgEndM3: number;
  totalFillAvgEndM3: number;
  totalCutPrismoidalM3: number;
  totalFillPrismoidalM3: number;
  totalAdjustedCutM3: number;
  totalAdjustedCutPrismoidalM3: number;
  netEarthworkM3: number;
  netEarthworkPrismoidalM3: number;
  totalTopsoilStripM3: number;
  totalPavementVolumeM3: number;
  rockCutVolumeM3: number;
  commonCutVolumeM3: number;
  maxCutDepthM: number;
  maxFillHeightM: number;
  maxHaulOrdinateM3: number;
  minHaulOrdinateM3: number;
  balanceStations: number[];
  freeHaulStationsPct: number;
  freeHaulVolumeM3: number;
  overhaulVolumeStationM3: number;
  avgHaulDistanceM: number;
  borrowVolumeM3: number;
  wasteVolumeM3: number;
  pavementLayerQuantities: PavementLayerQuantity[];
  structureQuantities: StructureQuantityItem[];
  boqItems: BoqCostItem[];
  totalEstimatedCost: number;
}
