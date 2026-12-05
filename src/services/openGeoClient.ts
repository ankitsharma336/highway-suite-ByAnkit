import type { DemRepository } from '../types/highway';

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface GeocodeResult {
  id: number;
  displayName: string;
  lat: number;
  lng: number;
  type: string;
}

export interface DemQueryResponse {
  elevations: number[];
  sourceUsed: DemRepository;
  fallbackUsed: boolean;
  resolutionNote: string;
}

interface DecodedTile {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  timestamp: number;
}

const TILE_ZOOM = 13;
const MAX_CACHED_TILES = 120;
const tileCache = new Map<string, DecodedTile>();

let backendApiStatus: 'unknown' | 'available' | 'static' =
  typeof window !== 'undefined' && window.location.hostname.endsWith('.github.io')
    ? 'static'
    : 'unknown';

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

async function decodePngBlobToPixels(blob: Blob): Promise<{ width: number; height: number; data: Uint8ClampedArray }> {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable for DEM tile decoding.');
  }

  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    try {
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      ctx.drawImage(bitmap, 0, 0);
      return {
        width: bitmap.width,
        height: bitmap.height,
        data: ctx.getImageData(0, 0, bitmap.width, bitmap.height).data,
      };
    } finally {
      bitmap.close();
    }
  }

  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.crossOrigin = 'anonymous';
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Failed to decode Terrarium PNG tile.'));
      image.src = objectUrl;
    });
    canvas.width = img.width;
    canvas.height = img.height;
    ctx.drawImage(img, 0, 0);
    return {
      width: img.width,
      height: img.height,
      data: ctx.getImageData(0, 0, img.width, img.height).data,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function fetchTerrariumTileBrowser(
  z: number,
  x: number,
  y: number,
  parentSignal?: AbortSignal
): Promise<DecodedTile> {
  const key = `${z}/${x}/${y}`;
  const cached = tileCache.get(key);
  if (cached) {
    cached.timestamp = Date.now();
    return cached;
  }

  const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  parentSignal?.addEventListener('abort', onParentAbort, { once: true });
  const timeout = setTimeout(() => controller.abort(), 12000);

  try {
    const response = await fetch(url, { mode: 'cors', signal: controller.signal });
    if (!response.ok) {
      throw new Error(`Terrarium tile HTTP ${response.status}`);
    }
    const blob = await response.blob();
    const pixels = await decodePngBlobToPixels(blob);
    const decoded: DecodedTile = {
      width: pixels.width,
      height: pixels.height,
      data: pixels.data,
      timestamp: Date.now(),
    };
    tileCache.set(key, decoded);
    pruneTileCache();
    return decoded;
  } finally {
    clearTimeout(timeout);
    parentSignal?.removeEventListener('abort', onParentAbort);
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

async function queryAwsTerrariumBrowser(points: GeoPoint[], signal?: AbortSignal): Promise<number[]> {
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
      const tile = await fetchTerrariumTileBrowser(chosenZoom, t.x, t.y, signal);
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

async function queryOpenMeteoBrowser(points: GeoPoint[], parentSignal?: AbortSignal): Promise<number[]> {
  const results: number[] = [];
  const batchSize = 90;
  for (let i = 0; i < points.length; i += batchSize) {
    const batch = points.slice(i, i + batchSize);
    const lats = batch.map((p) => p.lat.toFixed(6)).join(',');
    const lngs = batch.map((p) => p.lng.toFixed(6)).join(',');
    const url = `https://api.open-meteo.com/v1/elevation?latitude=${encodeURIComponent(lats)}&longitude=${encodeURIComponent(lngs)}`;

    const controller = new AbortController();
    const onParentAbort = () => controller.abort();
    parentSignal?.addEventListener('abort', onParentAbort, { once: true });
    const timeout = setTimeout(() => controller.abort(), 9000);
    try {
      const response = await fetch(url, { signal: controller.signal });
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
      parentSignal?.removeEventListener('abort', onParentAbort);
    }
  }
  return results;
}

async function queryOpenTopoDataBrowser(points: GeoPoint[], parentSignal?: AbortSignal): Promise<number[]> {
  const results: number[] = [];
  const batchSize = 90;
  for (let i = 0; i < points.length; i += batchSize) {
    const batch = points.slice(i, i + batchSize);
    const locations = batch.map((p) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`).join('|');
    const url = `https://api.opentopodata.org/v1/srtm30m?locations=${encodeURIComponent(locations)}`;

    const controller = new AbortController();
    const onParentAbort = () => controller.abort();
    parentSignal?.addEventListener('abort', onParentAbort, { once: true });
    const timeout = setTimeout(() => controller.abort(), 9000);
    try {
      const response = await fetch(url, { signal: controller.signal });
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
      parentSignal?.removeEventListener('abort', onParentAbort);
    }
  }
  return results;
}

function validatePoints(points: GeoPoint[]): GeoPoint[] {
  return points.map((pt) => {
    if (
      !Number.isFinite(pt.lat) ||
      !Number.isFinite(pt.lng) ||
      pt.lat < -85 ||
      pt.lat > 85 ||
      pt.lng < -180 ||
      pt.lng > 180
    ) {
      throw new Error('Each coordinate must have valid finite lat (-85..85) and lng (-180..180).');
    }
    return { lat: pt.lat, lng: pt.lng };
  });
}

export async function fetchDemElevationsSmart(
  points: GeoPoint[],
  requestedSource: DemRepository,
  signal?: AbortSignal
): Promise<DemQueryResponse> {
  const sanitized = validatePoints(points);

  if (backendApiStatus !== 'static') {
    try {
      const response = await fetch('/api/elevation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ points: sanitized, source: requestedSource }),
        signal,
      });
      const contentType = response.headers.get('content-type') || '';
      if (response.status === 404 || response.status === 405 || !contentType.includes('application/json')) {
        backendApiStatus = 'static';
      } else {
        const payload = (await response.json()) as DemQueryResponse & { error?: string };
        if (response.ok && Array.isArray(payload.elevations)) {
          backendApiStatus = 'available';
          return payload;
        }
        throw new Error(payload?.error || `DEM query failed (${response.status})`);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      // Fall through to direct browser DEM clients when backend is unavailable (e.g., GitHub Pages)
      if (backendApiStatus === 'unknown') {
        backendApiStatus = 'static';
      }
    }
  }

  const allSources: DemRepository[] = ['aws-terrarium', 'open-meteo', 'opentopodata'];
  const order: DemRepository[] = [
    requestedSource,
    ...allSources.filter((s) => s !== requestedSource),
  ];

  const errors: string[] = [];
  for (const source of order) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    try {
      let elevations: number[];
      if (source === 'aws-terrarium') {
        elevations = await queryAwsTerrariumBrowser(sanitized, signal);
      } else if (source === 'open-meteo') {
        elevations = await queryOpenMeteoBrowser(sanitized, signal);
      } else {
        elevations = await queryOpenTopoDataBrowser(sanitized, signal);
      }
      return {
        elevations,
        sourceUsed: source,
        fallbackUsed: source !== requestedSource,
        resolutionNote:
          source === 'aws-terrarium'
            ? 'AWS Terrain Tiles (SRTM/NED/ALOS ~19m Z13 · Direct)'
            : source === 'open-meteo'
              ? 'Open-Meteo Copernicus DEM (90m · Direct)'
              : 'OpenTopoData SRTM (30m · Direct)',
      };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError' && signal?.aborted) {
        throw err;
      }
      errors.push(`${source}: ${err instanceof Error ? err.message : 'failed'}`);
    }
  }

  throw new Error(`All open DEM repositories failed (${errors.join('; ')})`);
}

export async function searchGeocodeSmart(
  rawQuery: string,
  signal?: AbortSignal
): Promise<GeocodeResult[]> {
  const query = rawQuery.trim();
  if (!query || query.length > 140) {
    throw new Error('Query must be between 1 and 140 characters.');
  }

  if (backendApiStatus !== 'static') {
    try {
      const response = await fetch(`/api/geocode?q=${encodeURIComponent(query)}`, { signal });
      const contentType = response.headers.get('content-type') || '';
      if (response.status === 404 || response.status === 405 || !contentType.includes('application/json')) {
        backendApiStatus = 'static';
      } else {
        const data = (await response.json()) as { results?: GeocodeResult[]; error?: string };
        if (response.ok && Array.isArray(data.results)) {
          backendApiStatus = 'available';
          return data.results;
        }
        throw new Error(data.error || `Geocoding failed (${response.status})`);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      if (backendApiStatus === 'unknown') {
        backendApiStatus = 'static';
      }
    }
  }

  const nominatimUrl = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&q=${encodeURIComponent(query)}`;
  const response = await fetch(nominatimUrl, {
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!response.ok) {
    throw new Error(`OpenStreetMap Nominatim failed with status ${response.status}`);
  }
  const rawResults = (await response.json()) as Array<{
    place_id: number;
    display_name: string;
    lat: string;
    lon: string;
    type?: string;
  }>;
  return rawResults.map((item) => ({
    id: item.place_id,
    displayName: item.display_name,
    lat: Number(item.lat),
    lng: Number(item.lon),
    type: item.type ?? 'place',
  }));
}
