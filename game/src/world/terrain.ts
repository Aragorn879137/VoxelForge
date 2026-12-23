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

export interface VillageInfo {
  rx: number;
  rz: number;
  cx: number;
  cy: number;
  cz: number;
  wood: 'oak' | 'birch';
}

const VILLAGE_GRID = 128;
const VILLAGE_RADIUS = 22;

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

    // 2.5. Deterministic procedural villages (cross-chunk well, gravel paths, cottages, blacksmith, farm, lampposts)
    this.stampVillagesIntoChunk(blocks, baseX, baseZ);

    // 3. Apply saved player deltas (player edits always win over generated terrain & villages)
    if (deltas) {
      for (const [idx, val] of deltas.entries()) {
        if (idx >= 0 && idx < CHUNK_VOLUME) {
          blocks[idx] = val;
        }
      }
    }

    return blocks;
  }

  private villageCache = new Map<string, VillageInfo | null>();

  getVillageInRegion(rx: number, rz: number): VillageInfo | null {
    const key = `${rx},${rz}`;
    if (this.villageCache.has(key)) {
      return this.villageCache.get(key) ?? null;
    }

    const isSpawnRegion = rx === 0 && rz === 0;
    // Outside spawn region, ~55% of regions attempt to host a village
    if (!isSpawnRegion && hash2DInt(rx, rz, this.seedInt + 7001) > 0.55) {
      this.villageCache.set(key, null);
      return null;
    }

    const attempts = isSpawnRegion ? 14 : 5;
    for (let a = 0; a < attempts; a++) {
      const ox = 28 + Math.floor(hash2DInt(rx * 17 + a, rz * 31 + 3, this.seedInt + 7013) * (VILLAGE_GRID - 56));
      const oz = 28 + Math.floor(hash2DInt(rx * 29 + 7, rz * 19 + a, this.seedInt + 7027) * (VILLAGE_GRID - 56));
      const cx = rx * VILLAGE_GRID + ox;
      const cz = rz * VILLAGE_GRID + oz;

      // Avoid placing the village directly on top of world origin (0,0) spawn point
      if (isSpawnRegion && Math.hypot(cx, cz) < 32) continue;

      const col = this.sampleColumn(cx, cz);
      if (col.height <= SEA_LEVEL + 2 || col.height > 68) continue;
      if (col.biome === 'river' || col.biome === 'mountains' || col.riverMask > 0.14) continue;

      // Verify reasonable terrain flatness across village footprint
      let flat = true;
      for (let dz = -14; dz <= 14 && flat; dz += 14) {
        for (let dx = -14; dx <= 14; dx += 14) {
          const nb = this.sampleColumn(cx + dx, cz + dz);
          if (nb.height <= SEA_LEVEL || Math.abs(nb.height - col.height) > 6) {
            flat = false;
            break;
          }
        }
      }
      if (!flat && !(isSpawnRegion && a >= attempts - 3)) continue;

      const wood: 'oak' | 'birch' =
        col.biome === 'birch_forest' || hash2DInt(cx, cz, this.seedInt + 7043) > 0.7 ? 'birch' : 'oak';
      const info: VillageInfo = { rx, rz, cx, cy: col.height, cz, wood };
      this.villageCache.set(key, info);
      return info;
    }

    this.villageCache.set(key, null);
    return null;
  }

  getNearestVillage(wx: number, wz: number, searchRegions = 3): VillageInfo | null {
    const baseRx = Math.floor(wx / VILLAGE_GRID);
    const baseRz = Math.floor(wz / VILLAGE_GRID);
    let best: VillageInfo | null = null;
    let bestDistSq = Infinity;

    for (let dz = -searchRegions; dz <= searchRegions; dz++) {
      for (let dx = -searchRegions; dx <= searchRegions; dx++) {
        const v = this.getVillageInRegion(baseRx + dx, baseRz + dz);
        if (!v) continue;
        const dSq = (v.cx - wx) * (v.cx - wx) + (v.cz - wz) * (v.cz - wz);
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          best = v;
        }
      }
    }
    return best;
  }

  private stampVillagesIntoChunk(blocks: Uint8Array, baseX: number, baseZ: number) {
    const minRx = Math.floor((baseX - VILLAGE_RADIUS - 4) / VILLAGE_GRID);
    const maxRx = Math.floor((baseX + CHUNK_SIZE + VILLAGE_RADIUS + 4) / VILLAGE_GRID);
    const minRz = Math.floor((baseZ - VILLAGE_RADIUS - 4) / VILLAGE_GRID);
    const maxRz = Math.floor((baseZ + CHUNK_SIZE + VILLAGE_RADIUS + 4) / VILLAGE_GRID);

    const setWB = (wx: number, wy: number, wz: number, id: BlockId) => {
      if (wy < 1 || wy >= CHUNK_HEIGHT - 1) return;
      const lx = wx - baseX;
      const lz = wz - baseZ;
      if (lx < 0 || lx >= CHUNK_SIZE || lz < 0 || lz >= CHUNK_SIZE) return;
      blocks[blockIndex(lx, wy, lz)] = id;
    };

    const getWB = (wx: number, wy: number, wz: number): BlockId => {
      if (wy < 0 || wy >= CHUNK_HEIGHT) return BlockId.AIR;
      const lx = wx - baseX;
      const lz = wz - baseZ;
      if (lx < 0 || lx >= CHUNK_SIZE || lz < 0 || lz >= CHUNK_SIZE) return BlockId.AIR;
      return blocks[blockIndex(lx, wy, lz)] as BlockId;
    };

    for (let rz = minRz; rz <= maxRz; rz++) {
      for (let rx = minRx; rx <= maxRx; rx++) {
        const v = this.getVillageInRegion(rx, rz);
        if (!v) continue;

        // Fast chunk-vs-village AABB rejection
        if (
          v.cx + VILLAGE_RADIUS + 2 < baseX ||
          v.cx - VILLAGE_RADIUS - 2 >= baseX + CHUNK_SIZE ||
          v.cz + VILLAGE_RADIUS + 2 < baseZ ||
          v.cz - VILLAGE_RADIUS - 2 >= baseZ + CHUNK_SIZE
        ) {
          continue;
        }

        const logId = v.wood === 'birch' ? BlockId.BIRCH_LOG : BlockId.OAK_LOG;
        const planksId = v.wood === 'birch' ? BlockId.BIRCH_PLANKS : BlockId.OAK_PLANKS;

        // 1. Gravel crossroads (3 blocks wide, +/-19 blocks along X and Z)
        for (let d = -19; d <= 19; d++) {
          for (let w = -1; w <= 1; w++) {
            const pts: [number, number][] = [
              [v.cx + d, v.cz + w],
              [v.cx + w, v.cz + d],
            ];
            for (const [px, pz] of pts) {
              if (Math.abs(px - v.cx) <= 2 && Math.abs(pz - v.cz) <= 2) continue;
              const py = Math.max(SEA_LEVEL + 1, this.sampleColumn(px, pz).height);
              setWB(px, py, pz, BlockId.GRAVEL);
              // Support under path if over water/dip, clear trees above path
              for (let sy = py - 1; sy >= py - 3; sy--) {
                const cur = getWB(px, sy, pz);
                if (cur === BlockId.AIR || cur === BlockId.WATER) setWB(px, sy, pz, BlockId.DIRT);
              }
              for (let ay = py + 1; ay <= py + 6; ay++) {
                setWB(px, ay, pz, BlockId.AIR);
              }
            }
          }
        }

        // 2. Central Town Well (5x5 at v.cx, v.cz)
        const wy = v.cy;
        for (let dz = -2; dz <= 2; dz++) {
          for (let dx = -2; dx <= 2; dx++) {
            const wx = v.cx + dx;
            const wz = v.cz + dz;
            const isEdge = Math.abs(dx) === 2 || Math.abs(dz) === 2;
            const isCorner = Math.abs(dx) === 2 && Math.abs(dz) === 2;

            // Foundation under well
            for (let sy = wy - 4; sy <= wy; sy++) {
              if (isEdge || sy === wy - 4) {
                setWB(wx, sy, wz, BlockId.COBBLESTONE);
              } else {
                setWB(wx, sy, wz, BlockId.WATER);
              }
            }
            // Clear air above well
            for (let ay = wy + 1; ay <= wy + 6; ay++) setWB(wx, ay, wz, BlockId.AIR);

            if (isEdge) setWB(wx, wy + 1, wz, BlockId.COBBLESTONE);
            if (isCorner) {
              setWB(wx, wy + 2, wz, logId);
              setWB(wx, wy + 3, wz, logId);
            }
            // Roof
            setWB(wx, wy + 4, wz, planksId);
          }
        }
        setWB(v.cx, wy + 5, v.cz, planksId);
        setWB(v.cx + 2, wy + 2, v.cz, BlockId.TORCH);
        setWB(v.cx - 2, wy + 2, v.cz, BlockId.TORCH);

        // 3. Village Houses & Workshop in the 4 quadrants
        const buildHouse = (
          hx: number,
          hz: number,
          doorSide: 'north' | 'south' | 'east' | 'west',
          isBlacksmith: boolean,
        ) => {
          const hy = Math.max(SEA_LEVEL + 1, this.sampleColumn(hx, hz).height);
          const half = 3; // 7x7 footprint

          for (let dz = -half; dz <= half; dz++) {
            for (let dx = -half; dx <= half; dx++) {
              const wx = hx + dx;
              const wz = hz + dz;
              const onWall = Math.abs(dx) === half || Math.abs(dz) === half;
              const isCorner = Math.abs(dx) === half && Math.abs(dz) === half;

              // Solid Cobblestone foundation down into sloped terrain
              for (let fy = hy - 5; fy <= hy; fy++) {
                setWB(wx, fy, wz, fy === hy && !onWall ? planksId : BlockId.COBBLESTONE);
              }

              // Clear interior & headroom up to roof
              for (let ay = hy + 1; ay <= hy + 7; ay++) {
                setWB(wx, ay, wz, BlockId.AIR);
              }

              // Walls (height 1..4)
              if (onWall) {
                for (let wyOff = 1; wyOff <= 4; wyOff++) {
                  let mat: BlockId = isCorner ? logId : isBlacksmith && wyOff <= 2 ? BlockId.COBBLESTONE : planksId;

                  // Doorway opening (1x2)
                  const isDoor =
                    (doorSide === 'north' && dz === -half && dx === 0) ||
                    (doorSide === 'south' && dz === half && dx === 0) ||
                    (doorSide === 'east' && dx === half && dz === 0) ||
                    (doorSide === 'west' && dx === -half && dz === 0);
                  if (isDoor && wyOff <= 2) {
                    mat = BlockId.AIR;
                  } else if (!isCorner && wyOff === 2 && (Math.abs(dx) === 1 || Math.abs(dz) === 1)) {
                    // Glass windows on side walls
                    if (!isDoor) mat = BlockId.GLASS;
                  }
                  setWB(wx, hy + wyOff, wz, mat);
                }
              }
            }
          }

          // Stepped gable roof (overhanging 1 block for cozy silhouette)
          for (let dz = -half - 1; dz <= half + 1; dz++) {
            for (let dx = -half - 1; dx <= half + 1; dx++) {
              const dist = Math.max(Math.abs(dx), Math.abs(dz));
              if (dist === half + 1) {
                setWB(hx + dx, hy + 4, hz + dz, logId);
              } else if (dist === half) {
                setWB(hx + dx, hy + 5, hz + dz, planksId);
              } else if (dist <= half - 1) {
                setWB(hx + dx, hy + 6, hz + dz, planksId);
              }
            }
          }

          // Interior lighting & functional workstations
          setWB(hx, hy + 3, hz, BlockId.TORCH);
          if (isBlacksmith) {
            setWB(hx - 2, hy + 1, hz - 2, BlockId.CRAFTING_TABLE);
            setWB(hx - 1, hy + 1, hz - 2, BlockId.FURNACE_IDLE);
            setWB(hx + 2, hy + 1, hz - 2, BlockId.COBBLESTONE);
            setWB(hx + 2, hy + 2, hz - 2, BlockId.COBBLESTONE);
            setWB(hx + 2, hy + 3, hz - 2, BlockId.COBBLESTONE);
            setWB(hx + 2, hy + 4, hz - 2, BlockId.COBBLESTONE);
            setWB(hx + 2, hy + 5, hz - 2, BlockId.COBBLESTONE);
            setWB(hx + 2, hy + 6, hz - 2, BlockId.COBBLESTONE);
            setWB(hx + 2, hy + 7, hz - 2, BlockId.COBBLESTONE);
          } else {
            setWB(hx + 2, hy + 1, hz + 2, BlockId.CRAFTING_TABLE);
          }
        };

        // NE Cottage (door west toward N-S road)
        buildHouse(v.cx + 10, v.cz - 10, 'west', false);
        // NW Blacksmith / Workshop (door south toward E-W road)
        buildHouse(v.cx - 10, v.cz - 10, 'south', true);
        // SW Cottage (door east toward N-S road)
        buildHouse(v.cx - 10, v.cz + 10, 'east', false);

        // SE Village Farm Plot (7x5 bordered garden with water channel)
        const fx = v.cx + 10;
        const fz = v.cz + 10;
        const fy = Math.max(SEA_LEVEL + 1, this.sampleColumn(fx, fz).height);
        for (let dz = -2; dz <= 2; dz++) {
          for (let dx = -3; dx <= 3; dx++) {
            const wx = fx + dx;
            const wz = fz + dz;
            const border = Math.abs(dx) === 3 || Math.abs(dz) === 2;
            for (let sy = fy - 3; sy <= fy - 1; sy++) setWB(wx, sy, wz, BlockId.DIRT);
            for (let ay = fy + 1; ay <= fy + 4; ay++) setWB(wx, ay, wz, BlockId.AIR);
            if (border) {
              setWB(wx, fy, wz, logId);
            } else if (dx === 0) {
              setWB(wx, fy, wz, BlockId.WATER);
            } else {
              setWB(wx, fy, wz, BlockId.DIRT);
            }
          }
        }
        setWB(fx - 3, fy + 1, fz - 2, BlockId.TORCH);
        setWB(fx + 3, fy + 1, fz + 2, BlockId.TORCH);

        // 4. Village Torch Lampposts along the gravel crossroads
        const lampCoords: [number, number][] = [
          [v.cx + 12, v.cz + 2],
          [v.cx - 12, v.cz - 2],
          [v.cx + 2, v.cz + 12],
          [v.cx - 2, v.cz - 12],
        ];
        for (const [lx, lz] of lampCoords) {
          const ly = Math.max(SEA_LEVEL + 1, this.sampleColumn(lx, lz).height);
          setWB(lx, ly, lz, BlockId.COBBLESTONE);
          setWB(lx, ly + 1, lz, logId);
          setWB(lx, ly + 2, lz, logId);
          setWB(lx, ly + 3, lz, logId);
          setWB(lx, ly + 4, lz, BlockId.TORCH);
        }
      }
    }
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
