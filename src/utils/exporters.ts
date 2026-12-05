import { formatChainage } from '../engine/highwayEngine';
import type {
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

function downloadTextFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'highway-project';
}

export function exportEarthworkCSV(
  meta: ProjectMetadata,
  crossSections: StationCrossSectionResult[],
  earthwork: EarthworkSummary
) {
  const headers = [
    'Station',
    'Chainage_m',
    'Latitude',
    'Longitude',
    'Structure_Zone',
    'Terrain_CL_m',
    'Design_FGL_m',
    'Subgrade_SGL_m',
    'Cut_Fill_CL_m',
    'Grade_Pct',
    'Superelevation_Pct',
    'Extra_Widening_m',
    'Sight_HSO_M_m',
    'Sightline_Status',
    'Cut_Area_m2',
    'Fill_Area_m2',
    'Strip_Area_m2',
    'Left_Catch_m',
    'Right_Catch_m',
    'ROW_Status',
    'Seg_Cut_AvgEnd_m3',
    'Seg_Fill_AvgEnd_m3',
    'Seg_Cut_Prismoidal_m3',
    'Seg_Fill_Prismoidal_m3',
    'Mass_Haul_Ordinate_m3',
  ];

  const rows = crossSections.map((cs, idx) => {
    const seg = idx > 0 ? earthwork.segments[idx - 1] : null;
    return [
      formatChainage(cs.station),
      cs.station.toFixed(2),
      cs.centerlineLat.toFixed(6),
      cs.centerlineLng.toFixed(6),
      cs.structureType ? `"${cs.structureType}: ${cs.structureName ?? ''}"` : 'Earthwork',
      cs.terrainCenterM.toFixed(2),
      cs.designFglM.toFixed(2),
      cs.subgradeElevM.toFixed(2),
      cs.cutFillCenterM.toFixed(2),
      cs.gradePct.toFixed(2),
      cs.superelevationPct.toFixed(2),
      cs.extraWideningM.toFixed(2),
      cs.requiredSightOffsetM.toFixed(2),
      cs.sightlineObstructed ? 'OBSTRUCTED' : 'CLEAR',
      cs.cutAreaM2.toFixed(2),
      cs.fillAreaM2.toFixed(2),
      cs.stripAreaM2.toFixed(2),
      cs.leftCatchOffsetM.toFixed(2),
      cs.rightCatchOffsetM.toFixed(2),
      cs.rowExceeded ? 'EXCEEDS_ROW' : 'WITHIN_ROW',
      seg ? seg.cutVolumeAvgEndM3.toFixed(1) : '0.0',
      seg ? seg.fillVolumeAvgEndM3.toFixed(1) : '0.0',
      seg ? seg.cutVolumePrismoidalM3.toFixed(1) : '0.0',
      seg ? seg.fillVolumePrismoidalM3.toFixed(1) : '0.0',
      seg ? seg.massHaulOrdinateM3.toFixed(1) : '0.0',
    ].join(',');
  });

  const csv = [headers.join(','), ...rows].join('\n');
  downloadTextFile(`${slugify(meta.projectName)}-earthwork-schedule.csv`, csv, 'text/csv;charset=utf-8');
}

export function exportAlignmentGeoJSON(
  meta: ProjectMetadata,
  horizontal: HorizontalAlignmentResult,
  pis: HorizontalPI[]
) {
  const features = [
    {
      type: 'Feature',
      properties: {
        featureType: 'HighwayCenterline',
        projectName: meta.projectName,
        projectCode: meta.projectCode,
        totalLengthM: Number(horizontal.totalLengthM.toFixed(2)),
        designSpeedKmh: meta.designSpeedKmh,
      },
      geometry: {
        type: 'LineString',
        coordinates: horizontal.polylinePoints.map((pt) => [
          Number(pt.lng.toFixed(6)),
          Number(pt.lat.toFixed(6)),
        ]),
      },
    },
    ...pis.map((pi, idx) => ({
      type: 'Feature',
      properties: {
        featureType: 'PointOfIntersection',
        index: idx,
        label: pi.label,
        radiusM: pi.radiusM,
        spiralLengthM: pi.spiralLengthM,
      },
      geometry: {
        type: 'Point',
        coordinates: [Number(pi.lng.toFixed(6)), Number(pi.lat.toFixed(6))],
      },
    })),
  ];

  const geojson = JSON.stringify({ type: 'FeatureCollection', features }, null, 2);
  downloadTextFile(`${slugify(meta.projectName)}-alignment.geojson`, geojson, 'application/geo+json');
}

function escapeXml(str: string): string {
  return str.replace(/[<>&'"]/g, (ch) => {
    switch (ch) {
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '&': return '&amp;';
      case "'": return '&apos;';
      case '"': return '&quot;';
      default: return ch;
    }
  });
}

export function exportLandXML(
  meta: ProjectMetadata,
  horizontal: HorizontalAlignmentResult,
  pvis: VerticalPVI[],
  verticalCurves: VerticalCurveScheduleItem[]
) {
  const stationCoords = horizontal.stations
    .map(
      (s) =>
        `        <CoordGeomPoint station="${s.station.toFixed(2)}" northing="${s.yM.toFixed(3)}" easting="${s.xM.toFixed(3)}" lat="${s.lat.toFixed(6)}" lng="${s.lng.toFixed(6)}" />`
    )
    .join('\n');

  const pviXml = [...pvis]
    .sort((a, b) => a.station - b.station)
    .map((p, i) => {
      const vc = verticalCurves.find((c) => c.pviId === p.id);
      if (vc && vc.curveLengthM > 0 && i > 0 && i < pvis.length - 1) {
        return `        <ParaCurve length="${vc.curveLengthM.toFixed(2)}">${p.station.toFixed(2)} ${p.elevationM.toFixed(3)}</ParaCurve>`;
      }
      return `        <PVI>${p.station.toFixed(2)} ${p.elevationM.toFixed(3)}</PVI>`;
    })
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" date="${new Date().toISOString().slice(0, 10)}" version="1.2">
  <Units>
    <Metric linearUnit="meter" areaUnit="squareMeter" volumeUnit="cubicMeter" angularUnit="decimal degrees" />
  </Units>
  <Project name="${escapeXml(meta.projectName)}" desc="${escapeXml(meta.locationLabel)}" />
  <Application name="TerraLine Highway Alignment Studio" version="1.0" />
  <Alignments>
    <Alignment name="${escapeXml(meta.projectCode)}" length="${horizontal.totalLengthM.toFixed(2)}" staStart="0.00">
      <CoordGeom>
${stationCoords}
      </CoordGeom>
      <Profile name="Design-FGL">
        <ProfAlign name="FGL-Centerline">
${pviXml}
        </ProfAlign>
      </Profile>
    </Alignment>
  </Alignments>
</LandXML>`;

  downloadTextFile(`${slugify(meta.projectName)}-alignment.xml`, xml, 'application/xml');
}

export function exportProjectJSON(payload: {
  metadata: ProjectMetadata;
  pis: HorizontalPI[];
  pvis: VerticalPVI[];
  template: CrossSectionTemplate;
  structures?: StructureZone[];
  economics?: EconomicsConfig;
}) {
  downloadTextFile(
    `${slugify(payload.metadata.projectName)}-project.json`,
    JSON.stringify(payload, null, 2),
    'application/json'
  );
}
