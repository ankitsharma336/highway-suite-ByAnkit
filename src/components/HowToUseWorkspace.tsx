import React from 'react';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Compass,
  FileText,
  Layers,
  TrendingUp,
  AlertTriangle,
} from 'lucide-react';
import type { WorkflowTab } from '../types/highway';

interface HowToUseWorkspaceProps {
  onNavigateTab: (tab: WorkflowTab) => void;
}

interface InputRow {
  parameter: string;
  stage: string;
  typical: string;
  guidance: string;
}

const INPUT_REFERENCE: InputRow[] = [
  {
    parameter: 'Design Standard',
    stage: 'Horizontal',
    typical: 'AASHTO / IRC:73',
    guidance: 'Sets superelevation distribution law (AASHTO Method 5 vs IRC mixed-traffic V²/225R) and geometric checks.',
  },
  {
    parameter: 'Design Speed (km/h)',
    stage: 'Horizontal',
    typical: '40 – 120 km/h',
    guidance: 'Drives minimum curve radius Rmin, Stopping Sight Distance (SSD), max grade, and required vertical K-values.',
  },
  {
    parameter: 'Max Superelevation e (%)',
    stage: 'Horizontal',
    typical: '4% – 10% (7% hill, 6% plain)',
    guidance: 'Caps horizontal banking and determines Rmin = V² / [127(e + f)].',
  },
  {
    parameter: 'Station Interval (m)',
    stage: 'Horizontal',
    typical: '10, 20, 25, or 50 m',
    guidance: 'Spacing for centerline stations, DEM cross-offsets, cross-sections, and earthwork prismoidal/avg-end segments.',
  },
  {
    parameter: 'ROW Width (m)',
    stage: 'Horizontal',
    typical: '30 – 60 m',
    guidance: 'Total Right-of-Way corridor width (±ROW/2 from centerline). Daylight catch points outside this band are flagged.',
  },
  {
    parameter: 'Radius R, Spiral Ls, We & HSO M',
    stage: 'Horizontal (Interior PIs)',
    typical: 'R ≥ Rmin · Ls ≥ 0.0215·V³/R',
    guidance: 'Interior PIs compute extra widening We, HSO middle ordinate M sightline envelopes, and superelevation attainment.',
  },
  {
    parameter: 'Open DEM Repository',
    stage: 'Vertical',
    typical: 'AWS Terrarium / Copernicus / SRTM',
    guidance: 'Extracts real ground elevations along the centerline and 9 perpendicular cross-offsets (±35 m) for earthwork.',
  },
  {
    parameter: 'PVI Station, Elev & Curve L (m)',
    stage: 'Vertical',
    typical: 'L ≥ max(0.6·V, |g₂−g₁|·Kmin)',
    guidance: 'Drag PVI handles or edit values. K-value warnings and 3D Crest-Curve coordination checks alert automatically.',
  },
  {
    parameter: 'Soil/Rock Cut, Fill & Benching',
    stage: 'Cross-Section',
    typical: 'Bench 2.0–2.5 m every 8 m · Rock 0.5:1',
    guidance: 'Supports soil overburden transitioning to steeper rock cut slopes plus intermediate cut/fill benches.',
  },
  {
    parameter: 'Multi-Layer Pavement & Structures',
    stage: 'Cross-Section',
    typical: 'BC, DBM, WMM, GSB · Bridge / Culvert / Wall',
    guidance: 'Breaks pavement into structural layers and marks Bridges, Culverts, or Retaining Walls for earthwork exclusion/clipping.',
  },
  {
    parameter: 'Haul Economics & BOQ Rates',
    stage: 'Earthwork & Report',
    typical: 'Free-Haul 200 m · Currency & Unit Rates',
    guidance: 'Computes free-haul vs overhaul (m³·100m), borrow/waste volumes, and a complete Preliminary Civil BOQ Cost Estimate.',
  },
];

export const HowToUseWorkspace: React.FC<HowToUseWorkspaceProps> = ({ onNavigateTab }) => {
  const steps: Array<{
    tab: WorkflowTab;
    stepNum: string;
    title: string;
    icon: React.ReactNode;
    summary: string;
    bullets: string[];
    cta: string;
  }> = [
    {
      tab: 'horizontal',
      stepNum: '01',
      title: 'Horizontal Alignment (OSM)',
      icon: <Compass className="w-4 h-4 text-[#2e8555]" />,
      summary: 'Lay out centerline tangents, circular curves, and clothoid transition spirals on OpenStreetMap.',
      bullets: [
        'Pick an Indian Highway Corridor (NH-3, NH-48, NH-58, NH-9, NH-7, NH-275), search any place on OSM, or click Clear & Draw New.',
        'Drag PI squares on the map or enter exact Radius R (m) and Spiral Ls (m) for each interior vertex.',
        'Click Extract DEM & Design Vertical once your centerline is ready.',
      ],
      cta: 'Open Horizontal',
    },
    {
      tab: 'vertical',
      stepNum: '02',
      title: 'Vertical Profile (Open DEM)',
      icon: <TrendingUp className="w-4 h-4 text-[#2e8555]" />,
      summary: 'Sample ground elevations from open DEM repositories and design an SSD-compliant Finished Grade Line.',
      bullets: [
        'Select AWS Terrain Tiles (~19m), Open-Meteo Copernicus (90m), or OpenTopoData SRTM (30m).',
        'Click Auto-Fit for a balanced grade line, then drag PVI handles or edit Station, Elev, and Curve L.',
        'Watch the K-Value Warning bar—if any crest or sag violates designSpeedKmh criteria, click Increase L to Meet Min K.',
      ],
      cta: 'Open Vertical',
    },
    {
      tab: 'cross-section',
      stepNum: '03',
      title: 'Cross-Section Design',
      icon: <Layers className="w-4 h-4 text-[#2e8555]" />,
      summary: 'Configure roadway widths, superelevation, ditches, and side slopes, then inspect daylight catch limits.',
      bullets: [
        'Choose 2-lane undivided or 4/6-lane divided carriageway, shoulders, verges, and pavement box thickness.',
        'Scrub along chainages or jump straight to Max Cut, Max Fill, or Max Superelevation.',
        'Switch to Review Sheet to inspect multiple station cross-sections side by side.',
      ],
      cta: 'Open Cross-Section',
    },
    {
      tab: 'report',
      stepNum: '04',
      title: 'Earthwork & DPR Export',
      icon: <FileText className="w-4 h-4 text-[#2e8555]" />,
      summary: 'Audit geometric compliance, inspect Mass Haul balance, and export CAD/GIS and print reports.',
      bullets: [
        'Toggle between Average End Area and Prismoidal earthwork volume summaries and Mass Haul ordinates.',
        'Review Section 02 to confirm horizontal radii, vertical K-values, and ROW containment pass.',
        'Download CSV quantities, LandXML, GeoJSON, or JSON project backups, or print a multi-page PDF DPR.',
      ],
      cta: 'Open Report',
    },
  ];

  return (
    <div className="flex-1 overflow-y-auto bg-[#f5f6f7]">
      <div className="max-w-5xl mx-auto p-4 sm:p-6 space-y-6">
        {/* Intro Sheet */}
        <section className="bg-white border border-[#dadde1] rounded-md p-6 space-y-3">
          <div className="flex items-center gap-2 text-xs font-mono text-[#2e8555] font-semibold">
            <BookOpen className="w-4 h-4" />
            USER GUIDE &amp; INPUT SPECIFICATION
          </div>
          <h1 className="text-2xl font-bold text-[#1c1e21] font-display">
            How to Use the Highway Alignment &amp; Earthwork Designer
          </h1>
          <p className="text-sm text-[#525860] leading-relaxed">
            Follow the four engineering stages from left to right in the top bar—starting with OpenStreetMap horizontal
            geometry, extracting open DEM ground elevations for vertical parabolic curves, sizing typical roadway
            cross-sections, and generating earthwork volumes and Detailed Project Reports (DPR).
          </p>
        </section>

        {/* Admonition Callouts */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-[#e6f6ed]/50 border border-[#b7e4c7] rounded-md p-4 space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#205d3b]">
              <CheckCircle2 className="w-4 h-4 text-[#2e8555]" />
              RECOMMENDED STARTER INPUTS (2-LANE RURAL / HILL)
            </div>
            <p className="text-xs text-[#525860] leading-relaxed">
              Try <span className="font-mono text-[#1c1e21]">Standard: IRC:73</span>,{' '}
              <span className="font-mono text-[#1c1e21]">Speed: 60 km/h</span>,{' '}
              <span className="font-mono text-[#1c1e21]">Max e: 7%</span>,{' '}
              <span className="font-mono text-[#1c1e21]">R: 160–200 m</span>,{' '}
              <span className="font-mono text-[#1c1e21]">Ls: 45–50 m</span>,{' '}
              <span className="font-mono text-[#1c1e21]">Interval: 25 m</span>, and{' '}
              <span className="font-mono text-[#1c1e21]">ROW: 45 m</span>.
            </p>
          </div>

          <div className="bg-amber-50/60 border border-amber-200 rounded-md p-4 space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-900">
              <AlertTriangle className="w-4 h-4 text-amber-600" />
              KEY GEOMETRIC NOTES
            </div>
            <p className="text-xs text-[#525860] leading-relaxed">
              Curve radius <span className="font-mono text-[#1c1e21]">R</span> and spiral{' '}
              <span className="font-mono text-[#1c1e21]">Ls</span> apply only at interior PIs (3+ points required).
              After editing horizontal PIs or station intervals, click{' '}
              <span className="font-medium text-[#1c1e21]">Sample DEM Terrain</span> to refresh ground elevations.
            </p>
          </div>
        </div>

        {/* 4-Step Workflow Grid */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {steps.map((s) => (
            <div
              key={s.tab}
              className="bg-white border border-[#dadde1] rounded-md p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-mono font-bold text-[#2e8555]">STEP {s.stepNum}</span>
                  {s.icon}
                </div>
                <h2 className="text-base font-semibold text-[#1c1e21]">{s.title}</h2>
                <p className="text-xs text-[#525860]">{s.summary}</p>
                <ul className="space-y-1.5 text-xs text-[#1c1e21] list-disc pl-4">
                  {s.bullets.map((b, i) => (
                    <li key={i}>{b}</li>
                  ))}
                </ul>
              </div>

              <button
                type="button"
                onClick={() => onNavigateTab(s.tab)}
                className="self-start px-3 py-1.5 rounded-md border border-[#dadde1] bg-[#f5f6f7] hover:bg-[#e6f6ed] hover:border-[#2e8555] text-xs font-semibold text-[#1c1e21] hover:text-[#205d3b] inline-flex items-center gap-1.5 transition-colors"
              >
                {s.cta}
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </section>

        {/* Complete Input Reference Table */}
        <section className="bg-white border border-[#dadde1] rounded-md overflow-hidden">
          <div className="px-5 py-4 border-b border-[#dadde1]">
            <h2 className="text-base font-semibold text-[#1c1e21]">
              Input Parameter Reference &amp; Design Rules
            </h2>
            <p className="text-xs text-[#525860] mt-0.5">
              Every engineering input available across the suite, its standard range, and how it affects calculations.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-[#f5f6f7] border-b border-[#dadde1] text-[#525860] font-medium">
                <tr>
                  <th className="py-2.5 px-4">Input Parameter</th>
                  <th className="py-2.5 px-4">Workspace</th>
                  <th className="py-2.5 px-4">Typical Value / Range</th>
                  <th className="py-2.5 px-4">Engineering Effect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ebedf0]">
                {INPUT_REFERENCE.map((row) => (
                  <tr key={row.parameter} className="hover:bg-[#f5f6f7]">
                    <td className="py-2.5 px-4 font-semibold text-[#1c1e21] whitespace-nowrap">
                      {row.parameter}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[#205d3b] whitespace-nowrap">{row.stage}</td>
                    <td className="py-2.5 px-4 font-mono text-[#525860] whitespace-nowrap">{row.typical}</td>
                    <td className="py-2.5 px-4 text-[#525860]">{row.guidance}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
};
