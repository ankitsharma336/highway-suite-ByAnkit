import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { PNG } from 'pngjs';
import dotenv from 'dotenv';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

type DemSource = 'aws-terrarium' | 'open-meteo' | 'opentopodata';

interface LatLngPoint {
  lat: number;
  lng: number;
}

interface DecodedTile {
  width: number;
  height: number;
  data: Buffer;
  timestamp: number;
}

const TILE_ZOOM = 13;
const MAX_CACHED_TILES = 120;
const tileCache = new Map<string, DecodedTile>();

function pruneTileCache() {
  if (tileCache.size <= MAX_CACHED_TILES) return;
  const entries = Array.from(tileCache.entries()).sort((a, b) => a[1].timestamp - b[1].timestamp);
  const removeCount = tileCache.size - MAX_CACHED_TILES;
  for (let i = 0; i < removeCount; i++) {
    tileCache.delete(entries[i][0]);
  }
}

function latLngToTileCoords(lat: number, lng: number, zoom: number) {
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const n = Math.pow(2, zoom);
  const xFloat = ((lng + 180) / 360) * n;
  const latRad = (clampedLat * Math.PI) / 180;
  const yFloat = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;

  const tileX = Math.max(0, Math.min(n - 1, Math.floor(xFloat)));
  const tileY = Math.max(0, Math.min(n - 1, Math.floor(yFloat)));
  const fracX = (xFloat - tileX) * 256;
  const fracY = (yFloat - tileY) * 256;

  return { tileX, tileY, fracX, fracY };
}

async function fetchTerrariumTile(z: number, x: number, y: number): Promise<DecodedTile> {
  const key = `${z}/${x}/${y}`;
  const cached = tileCache.get(key);
  if (cached) {
    cached.timestamp = Date.now();
    return cached;
  }

  const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'TerraLine-CivilStudio/1.0' },
    });
    if (!response.ok) {
      throw new Error(`Terrarium tile HTTP ${response.status}`);
    }
    const arrayBuffer = await response.arrayBuffer();
    const png = PNG.sync.read(Buffer.from(arrayBuffer));
    const decoded: DecodedTile = {
      width: png.width,
      height: png.height,
      data: png.data,
      timestamp: Date.now(),
    };
    tileCache.set(key, decoded);
    pruneTileCache();
    return decoded;
  } finally {
    clearTimeout(timeout);
  }
}

function decodeTerrariumPixel(tile: DecodedTile, px: number, py: number): number {
  const x = Math.max(0, Math.min(tile.width - 1, px));
  const y = Math.max(0, Math.min(tile.height - 1, py));
  const idx = (y * tile.width + x) * 4;
  const r = tile.data[idx];
  const g = tile.data[idx + 1];
  const b = tile.data[idx + 2];
  return r * 256 + g + b / 256 - 32768;
}

function sampleTileBilinear(tile: DecodedTile, fracX: number, fracY: number): number {
  const x0 = Math.max(0, Math.min(tile.width - 1, Math.floor(fracX)));
  const y0 = Math.max(0, Math.min(tile.height - 1, Math.floor(fracY)));
  const x1 = Math.min(tile.width - 1, x0 + 1);
  const y1 = Math.min(tile.height - 1, y0 + 1);
  const dx = Math.max(0, Math.min(1, fracX - x0));
  const dy = Math.max(0, Math.min(1, fracY - y0));

  const e00 = decodeTerrariumPixel(tile, x0, y0);
  const e10 = decodeTerrariumPixel(tile, x1, y0);
  const e01 = decodeTerrariumPixel(tile, x0, y1);
  const e11 = decodeTerrariumPixel(tile, x1, y1);

  const top = e00 * (1 - dx) + e10 * dx;
  const bottom = e01 * (1 - dx) + e11 * dx;
  return Number((top * (1 - dy) + bottom * dy).toFixed(2));
}

async function queryAwsTerrarium(points: LatLngPoint[]): Promise<number[]> {
  let chosenZoom = TILE_ZOOM;
  let coords = points.map((p) => latLngToTileCoords(p.lat, p.lng, chosenZoom));
  let uniqueTileKeys = new Map<string, { x: number; y: number }>();

  for (const z of [TILE_ZOOM, 12, 11, 10]) {
    chosenZoom = z;
    coords = points.map((p) => latLngToTileCoords(p.lat, p.lng, z));
    uniqueTileKeys = new Map<string, { x: number; y: number }>();
    for (const c of coords) {
      const key = `${z}/${c.tileX}/${c.tileY}`;
      if (!uniqueTileKeys.has(key)) {
        uniqueTileKeys.set(key, { x: c.tileX, y: c.tileY });
      }
    }
    if (uniqueTileKeys.size <= 36) break;
  }

  if (uniqueTileKeys.size > 45) {
    throw new Error('Corridor span exceeds single DEM tile batch limit');
  }

  const tileEntries = await Promise.all(
    Array.from(uniqueTileKeys.entries()).map(async ([key, t]) => {
      const tile = await fetchTerrariumTile(chosenZoom, t.x, t.y);
      return [key, tile] as const;
    })
  );
  const tileMap = new Map<string, DecodedTile>(tileEntries);

  return coords.map((c) => {
    const tile = tileMap.get(`${chosenZoom}/${c.tileX}/${c.tileY}`);
    if (!tile) return 0;
    return sampleTileBilinear(tile, c.fracX, c.fracY);
  });
}

async function queryOpenMeteo(points: LatLngPoint[]): Promise<number[]> {
  const results: number[] = [];
  const batchSize = 90;
  for (let i = 0; i < points.length; i += batchSize) {
    const batch = points.slice(i, i + batchSize);
    const lats = batch.map((p) => p.lat.toFixed(6)).join(',');
    const lngs = batch.map((p) => p.lng.toFixed(6)).join(',');
    const url = `https://api.open-meteo.com/v1/elevation?latitude=${encodeURIComponent(lats)}&longitude=${encodeURIComponent(lngs)}`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { 'User-Agent': 'TerraLine-CivilStudio/1.0' },
      });
      if (!response.ok) {
        throw new Error(`Open-Meteo HTTP ${response.status}`);
      }
      const data = (await response.json()) as { elevation?: number[] };
      if (!Array.isArray(data.elevation) || data.elevation.length !== batch.length) {
        throw new Error('Invalid Open-Meteo elevation payload');
      }
      for (const val of data.elevation) {
        results.push(typeof val === 'number' && Number.isFinite(val) ? Number(val.toFixed(2)) : 0);
      }
    } finally {
      clearTimeout(timeout);
    }
  }
  return results;
}

async function queryOpenTopoData(points: LatLngPoint[]): Promise<number[]> {
  const results: number[] = [];
  const batchSize = 90;
  for (let i = 0; i < points.length; i += batchSize) {
    const batch = points.slice(i, i + batchSize);
    const locations = batch.map((p) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`).join('|');
    const url = `https://api.opentopodata.org/v1/srtm30m?locations=${encodeURIComponent(locations)}`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { 'User-Agent': 'TerraLine-CivilStudio/1.0' },
      });
      if (!response.ok) {
        throw new Error(`OpenTopoData HTTP ${response.status}`);
      }
      const data = (await response.json()) as {
        status?: string;
        results?: Array<{ elevation: number | null }>;
      };
      if (data.status !== 'OK' || !Array.isArray(data.results) || data.results.length !== batch.length) {
        throw new Error('Invalid OpenTopoData elevation payload');
      }
      for (const item of data.results) {
        const val = item?.elevation;
        results.push(typeof val === 'number' && Number.isFinite(val) ? Number(val.toFixed(2)) : 0);
      }
    } finally {
      clearTimeout(timeout);
    }
  }
  return results;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/geocode', async (req, res) => {
    const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!rawQuery || rawQuery.length > 140) {
      res.status(400).json({ error: 'Query must be between 1 and 140 characters.' });
      return;
    }

    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&q=${encodeURIComponent(rawQuery)}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'TerraLine-CivilStudio/1.0 (https://openstreetmap.org)',
          Accept: 'application/json',
        },
      });
      if (!response.ok) {
        res.status(502).json({ error: `Nominatim geocoding failed with status ${response.status}` });
        return;
      }
      const rawResults = (await response.json()) as Array<{
        place_id: number;
        display_name: string;
        lat: string;
        lon: string;
        type?: string;
      }>;
      const results = rawResults.map((item) => ({
        id: item.place_id,
        displayName: item.display_name,
        lat: Number(item.lat),
        lng: Number(item.lon),
        type: item.type ?? 'place',
      }));
      res.json({ results });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to reach OpenStreetMap Nominatim service.',
      });
    } finally {
      clearTimeout(timeout);
    }
  });

  app.post('/api/elevation', async (req, res) => {
    const body = req.body as { points?: unknown; source?: unknown };
    if (!Array.isArray(body?.points) || body.points.length === 0 || body.points.length > 1500) {
      res.status(400).json({ error: 'Provide between 1 and 1500 coordinate points.' });
      return;
    }

    const sanitizedPoints: LatLngPoint[] = [];
    for (const pt of body.points) {
      if (
        !pt ||
        typeof pt !== 'object' ||
        typeof (pt as LatLngPoint).lat !== 'number' ||
        typeof (pt as LatLngPoint).lng !== 'number' ||
        !Number.isFinite((pt as LatLngPoint).lat) ||
        !Number.isFinite((pt as LatLngPoint).lng) ||
        (pt as LatLngPoint).lat < -85 ||
        (pt as LatLngPoint).lat > 85 ||
        (pt as LatLngPoint).lng < -180 ||
        (pt as LatLngPoint).lng > 180
      ) {
        res.status(400).json({ error: 'Each point must have valid finite lat (-85..85) and lng (-180..180).' });
        return;
      }
      sanitizedPoints.push({ lat: (pt as LatLngPoint).lat, lng: (pt as LatLngPoint).lng });
    }

    const allowedSources: DemSource[] = ['aws-terrarium', 'open-meteo', 'opentopodata'];
    const requestedSource: DemSource =
      typeof body.source === 'string' && allowedSources.includes(body.source as DemSource)
        ? (body.source as DemSource)
        : 'aws-terrarium';

    const order: DemSource[] = [
      requestedSource,
      ...allowedSources.filter((s) => s !== requestedSource),
    ];

    const errors: string[] = [];
    for (const source of order) {
      try {
        let elevations: number[];
        if (source === 'aws-terrarium') {
          elevations = await queryAwsTerrarium(sanitizedPoints);
        } else if (source === 'open-meteo') {
          elevations = await queryOpenMeteo(sanitizedPoints);
        } else {
          elevations = await queryOpenTopoData(sanitizedPoints);
        }
        res.json({
          elevations,
          sourceUsed: source,
          fallbackUsed: source !== requestedSource,
          resolutionNote:
            source === 'aws-terrarium'
              ? 'AWS Terrain Tiles (SRTM/NED/ALOS ~19m Z13)'
              : source === 'open-meteo'
                ? 'Open-Meteo Copernicus DEM (90m)'
                : 'OpenTopoData SRTM (30m)',
        });
        return;
      } catch (err) {
        errors.push(`${source}: ${err instanceof Error ? err.message : 'failed'}`);
      }
    }

    res.status(502).json({
      error: `All open DEM repositories failed (${errors.join('; ')})`,
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`TerraLine server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
