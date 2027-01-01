/** Loads the coastline tiles for an area. The format is in docs/LAND_FILE.md. */

import { fetchBytes } from '../fetchBytes';
import type { LatLonBox } from '../weather/cropping';

export type LandTile = Uint8Array<ArrayBuffer>;

const TILE_DEG = 5;

/** Keeps the tiles it has, so that a larger area only loads what is new. */
export class LandTiles {
  readonly #folderUrls: string[];
  readonly #tiles = new Map<string, LandTile>();
  /** The address of each tile there is. */
  #existing: Map<string, string> | null = null;

  /** A tile comes from the first folder that has it. */
  constructor(...folderUrls: string[]) {
    this.#folderUrls = folderUrls;
  }

  /** Whether loading this area would add anything. */
  holds(box: LatLonBox): boolean {
    return tilesIn(box).every(
      (tile) => this.#existing?.has(tile) === false || this.#tiles.has(tile),
    );
  }

  /** All tiles so far, with those of the area. */
  async load(box: LatLonBox): Promise<LandTile[]> {
    const existing = (this.#existing ??= await this.#loadLists());
    await Promise.all(
      tilesIn(box).map(async (tile) => {
        const url = existing.get(tile);
        if (url && !this.#tiles.has(tile)) this.#tiles.set(tile, await loadBytes(url));
      }),
    );
    return [...this.#tiles.values()];
  }

  async #loadLists(): Promise<Map<string, string>> {
    const lists = await Promise.all(
      this.#folderUrls.map(async (folderUrl) => {
        const list = new TextDecoder().decode(await loadBytes(`${folderUrl}tiles.json`));
        const tiles = JSON.parse(list) as string[];
        return tiles.map((tile): [string, string] => [tile, `${folderUrl}${tile}.bin`]);
      }),
    );
    // Of two with the same name a map keeps the last one.
    return new Map(lists.reverse().flat());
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

function loadBytes(url: string): Promise<LandTile> {
  return fetchBytes(url, 'The coastline');
}
