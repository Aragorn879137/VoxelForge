import { BlockId } from '../voxel/blocks';
import { CHUNK_HEIGHT, CHUNK_SIZE, CHUNK_VOLUME, SEA_LEVEL, blockIndex } from '../voxel/constants';
import { SimplexNoise, hash2DInt, hash3DInt, hashSeed } from './noise';

export type BiomeType = 'plains' | 'oak_forest' | 'birch_forest' | 'beach' | 'mountains' | 'river';

export interface ColumnSample {
  height: number;
  biome: BiomeType;
  riverMask: number;
  mountainness: number;
}

export class TerrainGenerator {
  readonly seedInt: number;
  private continent: SimplexNoise;
  private detail: SimplexNoise;
  private ridge: SimplexNoise;
  private river: SimplexNoise;
  private biomeTemp: SimplexNoise;
  private biomeHumid: SimplexNoise;
  private caveA: SimplexNoise;
  private caveB: SimplexNoise;

  constructor(seed: string | number) {
    this.seedInt = hashSeed(seed);
    this.continent = new SimplexNoise(this.seedInt + 101);
    this.detail = new SimplexNoise(this.seedInt + 211);
    this.ridge = new SimplexNoise(this.seedInt + 307);
    this.river = new SimplexNoise(this.seedInt + 409);
    this.biomeTemp = new SimplexNoise(this.seedInt + 521);
    this.biomeHumid = new SimplexNoise(this.seedInt + 613);
    this.caveA = new SimplexNoise(this.seedInt + 733);
    this.caveB = new SimplexNoise(this.seedInt + 857);
  }

  sampleColumn(wx: number, wz: number): ColumnSample {
    const cont = this.continent.fbm2D(wx * 0.0028, wz * 0.0028, 4);
    const hills = this.detail.fbm2D(wx * 0.011, wz * 0.011, 3);
    const ridgeRaw = 1 - Math.abs(this.ridge.noise2D(wx * 0.0042, wz * 0.0042));
    const ridgeSharp = Math.pow(Math.max(0, ridgeRaw), 2.4);

    // Winding rivers carved gently where abs(riverNoise) is near 0
    const riverWarpX = wx + this.detail.noise2D(wx * 0.008, wz * 0.008) * 18;
    const riverWarpZ = wz + this.detail.noise2D((wx + 500) * 0.008, (wz - 500) * 0.008) * 18;
    const riverVal = Math.abs(this.river.noise2D(riverWarpX * 0.0032, riverWarpZ * 0.0032));
    const riverValley = Math.max(0, 1 - riverVal / 0.18);
    const riverMask = Math.max(0, 1 - riverVal / 0.07);

    const temp = this.biomeTemp.fbm2D(wx * 0.0032, wz * 0.0032, 3);
    const humid = this.biomeHumid.fbm2D(wx * 0.0032, wz * 0.0032, 3);

    const valleyDamp = 1 - riverValley * riverValley * 0.92;
    const mountainness = Math.max(0, (cont + 0.12) * 0.8 + ridgeSharp * 0.9 - 0.55) * valleyDamp;

    // Base elevation
    let h = SEA_LEVEL + 6 + cont * 15 + hills * 6;

    // Towering mountain ridges
    if (mountainness > 0) {
      h += Math.pow(mountainness, 1.35) * 44 + ridgeSharp * 10 * valleyDamp;
    }

    // Smoothly slope terrain toward river valley then carve riverbed
    if (riverValley > 0) {
      const bankTarget = SEA_LEVEL + 3 + hills * 1.5;
      const vt = riverValley * riverValley * (3 - 2 * riverValley);
      h = h * (1 - vt * 0.7) + bankTarget * (vt * 0.7);
    }
    if (riverMask > 0) {
      const riverBed = SEA_LEVEL - 4 + hills * 1.0;
      const t = riverMask * riverMask * (3 - 2 * riverMask);
      h = h * (1 - t) + riverBed * t;
    }

    // Shallow lakes where continental noise dips low
    if (cont < -0.32) {
      h -= (-0.32 - cont) * 26;
    }

    const height = Math.max(8, Math.min(CHUNK_HEIGHT - 14, Math.floor(h)));

    let biome: BiomeType = 'plains';
    if (riverMask > 0.45 && height <= SEA_LEVEL + 1) {
      biome = 'river';
    } else if (height >= 72 || mountainness > 0.42) {
      biome = 'mountains';
    } else if (height <= SEA_LEVEL + 2) {
      biome = 'beach';
    } else if (humid > 0.14) {
      biome = temp > 0.08 ? 'birch_forest' : 'oak_forest';
    } else {
      biome = 'plains';
    }

    return { height, biome, riverMask, mountainness };
  }

  private isCave(wx: number, y: number, wz: number, surfaceY: number): boolean {
    if (y <= 3 || y >= surfaceY - 3) return false;
    // Spaghetti tunnels (intersection of two 3D noise fields near 0) + occasional chambers
    const a = this.caveA.noise3D(wx * 0.042, y * 0.055, wz * 0.042);
    const b = this.caveB.noise3D(wx * 0.042, y * 0.055, wz * 0.042);
    const tunnel = a * a + b * b < 0.026;
    if (tunnel) return true;
    if (y < 36 && a > 0.62 && b > 0.15) return true;
    return false;
  }

  private pickOre(wx: number, y: number, wz: number): BlockId {
    // Depth-weighted ore veins via clustered 3D cell hashing + noise
    const cx = Math.floor(wx / 2);
    const cy = Math.floor(y / 2);
    const cz = Math.floor(wz / 2);

    if (y <= 16 && y >= 3) {
      const r = hash3DInt(cx, cy, cz, this.seedInt + 911);
      if (r > 0.991 && hash3DInt(wx, y, wz, this.seedInt + 912) > 0.35) {
        return BlockId.DIAMOND_ORE;
      }
    }
    if (y <= 30 && y >= 5) {
      const r = hash3DInt(cx, cy, cz, this.seedInt + 921);
      if (r > 0.985 && hash3DInt(wx, y, wz, this.seedInt + 922) > 0.35) {
        return BlockId.GOLD_ORE;
      }
    }
    if (y <= 54 && y >= 5) {
      const r = hash3DInt(cx, cy, cz, this.seedInt + 931);
      if (r > 0.968 && hash3DInt(wx, y, wz, this.seedInt + 932) > 0.35) {
        return BlockId.IRON_ORE;
      }
    }
    if (y <= 68 && y >= 16) {
      const r = hash3DInt(cx, cy, cz, this.seedInt + 941);
      if (r > 0.962 && hash3DInt(wx, y, wz, this.seedInt + 942) > 0.35) {
        return BlockId.COPPER_ORE;
      }
    }
    if (y <= 82 && y >= 10) {
      const r = hash3DInt(cx, cy, cz, this.seedInt + 951);
      if (r > 0.952 && hash3DInt(wx, y, wz, this.seedInt + 952) > 0.3) {
        return BlockId.COAL_ORE;
      }
    }
    if (y <= 48 && y >= 12) {
      const r = hash3DInt(cx, cy, cz, this.seedInt + 961);
      if (r > 0.982) return BlockId.GRAVEL;
    }
    return BlockId.STONE;
  }

  private getTreeAt(wx: number, wz: number): { kind: 'oak' | 'birch'; trunkHeight: number; baseY: number } | null {
    // Deterministic spacing: at most one tree per 3x3 cell so trunks never collide
    const col = this.sampleColumn(wx, wz);
    if (col.height <= SEA_LEVEL + 2 || col.height >= 76) return null;
    let chance = 0;
    let kind: 'oak' | 'birch' = 'oak';
    if (col.biome === 'oak_forest') {
      chance = 0.032;
      kind = hash2DInt(wx, wz, this.seedInt + 1101) > 0.85 ? 'birch' : 'oak';
    } else if (col.biome === 'birch_forest') {
      chance = 0.030;
      kind = hash2DInt(wx, wz, this.seedInt + 1102) > 0.85 ? 'oak' : 'birch';
    } else if (col.biome === 'plains') {
      chance = 0.0032;
      kind = hash2DInt(wx, wz, this.seedInt + 1103) > 0.55 ? 'birch' : 'oak';
    } else {
      return null;
    }

    const r = hash2DInt(wx, wz, this.seedInt + 1117);
    if (r >= chance) return null;

    // Ensure local maximum so two adjacent blocks don't both spawn trees
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        if (dx === 0 && dz === 0) continue;
        if (hash2DInt(wx + dx, wz + dz, this.seedInt + 1117) < r) {
          return null;
        }
      }
    }

    const trunkHeight = 4 + Math.floor(hash2DInt(wx, wz, this.seedInt + 1129) * 3);
    return { kind, trunkHeight, baseY: col.height + 1 };
  }

  generateChunk(cx: number, cz: number, deltas?: Map<number, number>): Uint8Array {
    const blocks = new Uint8Array(CHUNK_VOLUME);
    const baseX = cx * CHUNK_SIZE;
    const baseZ = cz * CHUNK_SIZE;

    // 1. Base terrain, water, caves, bedrock, ores
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      const wz = baseZ + lz;
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const wx = baseX + lx;
        const col = this.sampleColumn(wx, wz);
        const surfY = col.height;

        for (let y = 0; y < CHUNK_HEIGHT; y++) {
          let id = BlockId.AIR;

          if (y === 0 || (y <= 2 && hash3DInt(wx, y, wz, this.seedInt + 17) > y * 0.35)) {
            id = BlockId.BEDROCK;
          } else if (y <= surfY) {
            if (this.isCave(wx, y, wz, surfY)) {
              id = y <= 8 ? BlockId.AIR : BlockId.AIR;
            } else if (y === surfY) {
              if (surfY <= SEA_LEVEL + 1 && (col.biome === 'beach' || col.biome === 'river')) {
                id = surfY < SEA_LEVEL - 2 ? BlockId.GRAVEL : BlockId.SAND;
              } else if (surfY < SEA_LEVEL) {
                id = BlockId.SAND;
              } else if (surfY >= 80) {
                id = BlockId.SNOW_BLOCK;
              } else if (surfY >= 70) {
                id = BlockId.SNOW_GRASS;
              } else if (col.biome === 'mountains' && surfY >= 64) {
                id = BlockId.STONE;
              } else {
                id = BlockId.GRASS;
              }
            } else if (y >= surfY - 3) {
              if (surfY <= SEA_LEVEL + 1 && (col.biome === 'beach' || col.biome === 'river')) {
                id = BlockId.SAND;
              } else if (col.biome === 'mountains' && surfY >= 64) {
                id = BlockId.STONE;
              } else {
                id = BlockId.DIRT;
              }
            } else {
              id = this.pickOre(wx, y, wz);
            }
          } else if (y <= SEA_LEVEL) {
            id = BlockId.WATER;
          }

          if (id !== BlockId.AIR) {
            blocks[blockIndex(lx, y, lz)] = id;
          }
        }
      }
    }

    // 2. Deterministic trees (including 2-block margin outside chunk so canopies cross chunk boundaries cleanly!)
    for (let tz = -2; tz < CHUNK_SIZE + 2; tz++) {
      const wz = baseZ + tz;
      for (let tx = -2; tx < CHUNK_SIZE + 2; tx++) {
        const wx = baseX + tx;
        const tree = this.getTreeAt(wx, wz);
        if (!tree) continue;

        const logId = tree.kind === 'birch' ? BlockId.BIRCH_LOG : BlockId.OAK_LOG;
        const leafId = tree.kind === 'birch' ? BlockId.BIRCH_LEAVES : BlockId.OAK_LEAVES;
        const topY = tree.baseY + tree.trunkHeight;

        // Canopy layers
        for (let dy = -2; dy <= 1; dy++) {
          const ly = topY + dy;
          if (ly < 1 || ly >= CHUNK_HEIGHT) continue;
          const radius = dy === 1 ? 1 : dy === 0 ? 2 : 2;
          for (let dz = -radius; dz <= radius; dz++) {
            const lz = tz + dz;
            if (lz < 0 || lz >= CHUNK_SIZE) continue;
            for (let dx = -radius; dx <= radius; dx++) {
              const lx = tx + dx;
              if (lx < 0 || lx >= CHUNK_SIZE) continue;
              // Trim corners for rounded blocky canopy
              if (Math.abs(dx) === radius && Math.abs(dz) === radius && (dy >= 0 || hash2DInt(wx + dx, wz + dz, ly) > 0.45)) {
                continue;
              }
              const bi = blockIndex(lx, ly, lz);
              if (blocks[bi] === BlockId.AIR) {
                blocks[bi] = leafId;
              }
            }
          }
        }

        // Trunk
        if (tx >= 0 && tx < CHUNK_SIZE && tz >= 0 && tz < CHUNK_SIZE) {
          for (let h = 0; h < tree.trunkHeight; h++) {
            const ly = tree.baseY + h;
            if (ly >= 1 && ly < CHUNK_HEIGHT) {
              blocks[blockIndex(tx, ly, tz)] = logId;
            }
          }
        }
      }
    }

    // 3. Apply saved player deltas
    if (deltas) {
      for (const [idx, val] of deltas.entries()) {
        if (idx >= 0 && idx < CHUNK_VOLUME) {
          blocks[idx] = val;
        }
      }
    }

    return blocks;
  }

  /**
   * Scan outward from origin in a spiral to locate dry, solid ground above sea level.
   */
  findSafeSpawn(): { x: number; y: number; z: number } {
    const checkSpot = (wx: number, wz: number): { x: number; y: number; z: number } | null => {
      const col = this.sampleColumn(wx, wz);
      if (col.height <= SEA_LEVEL + 2 || col.height > 66) return null;
      if (col.biome === 'river' || col.riverMask > 0.12) return null;
      if (this.getTreeAt(wx, wz)) return null;
      // Ensure gentle surrounding terrain (no steep cliff immediately beside spawn)
      for (let dz = -2; dz <= 2; dz += 2) {
        for (let dx = -2; dx <= 2; dx += 2) {
          const nb = this.sampleColumn(wx + dx, wz + dz);
          if (nb.height <= SEA_LEVEL || Math.abs(nb.height - col.height) > 3) {
            return null;
          }
        }
      }
      return { x: wx + 0.5, y: col.height + 1.05, z: wz + 0.5 };
    };

    const origin = checkSpot(0, 0);
    if (origin) return origin;

    for (let r = 2; r <= 128; r += 2) {
      for (let a = 0; a < 16; a++) {
        const angle = (a / 16) * Math.PI * 2;
        const wx = Math.round(Math.cos(angle) * r);
        const wz = Math.round(Math.sin(angle) * r);
        const found = checkSpot(wx, wz);
        if (found) return found;
      }
    }
    const fallback = this.sampleColumn(0, 0);
    return { x: 0.5, y: Math.max(SEA_LEVEL + 3, fallback.height + 2), z: 0.5 };
  }
}
