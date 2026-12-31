/** Loads the coastline tiles for an area. The format is in docs/LAND_FILE.md. */

import type { LatLonBox } from '../weather/cropping';

export type LandTile = Uint8Array<ArrayBuffer>;

const TILE_DEG = 5;
const LONGEST_WAIT_MS = 20_000;
const TRIES = 2;

/** Keeps the tiles it has, so that a larger area only loads what is new. */
export class LandTiles {
  readonly #folderUrl: string;
  readonly #tiles = new Map<string, LandTile>();
  #existing: Set<string> | null = null;

  constructor(folderUrl: string) {
    this.#folderUrl = folderUrl;
  }

  /** Whether loading this area would add anything. */
  holds(box: LatLonBox): boolean {
    return tilesIn(box).every(
      (tile) => this.#existing?.has(tile) === false || this.#tiles.has(tile),
    );
  }

  /** All tiles so far, with those of the area. */
  async load(box: LatLonBox): Promise<LandTile[]> {
    this.#existing ??= new Set(
      JSON.parse(await loadText(`${this.#folderUrl}tiles.json`)) as string[],
    );
    const missing = tilesIn(box).filter(
      (tile) => this.#existing?.has(tile) && !this.#tiles.has(tile),
    );
    await Promise.all(
      missing.map(async (tile) => {
        this.#tiles.set(tile, await loadBytes(`${this.#folderUrl}${tile}.bin`));
      }),
    );
    return [...this.#tiles.values()];
  }
}

/** Names of all tiles that touch the box, such as 40_-90. */
export function tilesIn({ southDeg, westDeg, northDeg, eastDeg }: LatLonBox): string[] {
  const eastOfWestDeg = eastDeg < westDeg ? eastDeg + 360 : eastDeg;
  const tiles: string[] = [];
  for (let lat = floorToTile(southDeg); lat <= northDeg; lat += TILE_DEG) {
    for (let lon = floorToTile(westDeg); lon <= eastOfWestDeg; lon += TILE_DEG) {
      tiles.push(`${lat}_${((((lon + 180) % 360) + 360) % 360) - 180}`);
    }
  }
  return tiles;
}

function floorToTile(degrees: number): number {
  return Math.floor(degrees / TILE_DEG) * TILE_DEG;
}

async function loadText(url: string): Promise<string> {
  return new TextDecoder().decode(await loadBytes(url));
}

async function loadBytes(url: string): Promise<Uint8Array<ArrayBuffer>> {
  for (let tried = 1; ; tried++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(LONGEST_WAIT_MS) });
      if (!response.ok) throw new Error(`The server answered ${response.status}.`);
      return new Uint8Array(await response.arrayBuffer());
    } catch (error) {
      if (tried === TRIES) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new Error(`The coastline could not be loaded. ${reason}`, { cause: error });
      }
    }
  }
}
