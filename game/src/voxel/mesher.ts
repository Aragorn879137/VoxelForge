import { BLOCK_DEFS, BlockId, TileId } from './blocks';
import { CHUNK_HEIGHT, CHUNK_SIZE, blockIndex } from './constants';

export interface MeshBuffers {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  tiles: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
}

export interface ChunkMeshResult {
  cx: number;
  cz: number;
  opaque: MeshBuffers;
  translucent: MeshBuffers;
}

export interface ChunkNeighborhood {
  center: Uint8Array;
  nx?: Uint8Array; // cx - 1
  px?: Uint8Array; // cx + 1
  nz?: Uint8Array; // cz - 1
  pz?: Uint8Array; // cz + 1
  nxnz?: Uint8Array;
  pxnz?: Uint8Array;
  nxpz?: Uint8Array;
  pxpz?: Uint8Array;
}

const ATLAS_TILES_X = 16;
const ATLAS_TILES_Y = 16;
const INV_TILES_X = 1 / ATLAS_TILES_X;
const INV_TILES_Y = 1 / ATLAS_TILES_Y;

// AO brightness curve for 0..3 occluders
const AO_CURVE = [1.0, 0.80, 0.62, 0.44];

// Directional face shade factors for crisp blocky readability
const FACE_SHADE = [
  1.0,  // +Y (top)
  0.54, // -Y (bottom)
  0.82, // +X (east)
  0.82, // -X (west)
  0.90, // +Z (south)
  0.74, // -Z (north)
];

class MeshBuilder {
  positions: number[] = [];
  normals: number[] = [];
  uvs: number[] = [];
  tiles: number[] = [];
  colors: number[] = [];
  indices: number[] = [];

  pushQuad(
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
    n: [number, number, number],
    w: number,
    h: number,
    tileId: TileId,
    ao: [number, number, number, number],
    faceShade: number,
    skyLight: number,
    blockLight: number,
  ) {
    const base = this.positions.length / 3;
    const tx = (tileId % ATLAS_TILES_X) * INV_TILES_X;
    const ty = Math.floor(tileId / ATLAS_TILES_X) * INV_TILES_Y;

    const sky = skyLight / 15;
    const blk = blockLight / 15;

    const verts: [number, number, number][] = [p0, p1, p2, p3];
    const uvCoords: [number, number][] = [
      [0, h],
      [w, h],
      [w, 0],
      [0, 0],
    ];

    for (let i = 0; i < 4; i++) {
      this.positions.push(verts[i][0], verts[i][1], verts[i][2]);
      this.normals.push(n[0], n[1], n[2]);
      this.uvs.push(uvCoords[i][0], uvCoords[i][1]);
      this.tiles.push(tx, ty);
      this.colors.push(ao[i] * faceShade, sky, blk);
    }

    // Flip quad diagonal when needed to prevent AO interpolation anisotropy
    if (ao[0] + ao[2] > ao[1] + ao[3]) {
      this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    } else {
      this.indices.push(base + 1, base + 2, base + 3, base + 1, base + 3, base);
    }
  }

  toBuffers(): MeshBuffers {
    return {
      positions: new Float32Array(this.positions),
      normals: new Float32Array(this.normals),
      uvs: new Float32Array(this.uvs),
      tiles: new Float32Array(this.tiles),
      colors: new Float32Array(this.colors),
      indices: new Uint32Array(this.indices),
    };
  }
}

function getNeighborBlock(nb: ChunkNeighborhood, lx: number, y: number, lz: number): BlockId {
  if (y < 0 || y >= CHUNK_HEIGHT) return BlockId.AIR;
  if (lx >= 0 && lx < CHUNK_SIZE && lz >= 0 && lz < CHUNK_SIZE) {
    return nb.center[blockIndex(lx, y, lz)] as BlockId;
  }
  const cxOff = lx < 0 ? -1 : lx >= CHUNK_SIZE ? 1 : 0;
  const czOff = lz < 0 ? -1 : lz >= CHUNK_SIZE ? 1 : 0;
  const nlx = (lx + CHUNK_SIZE) & 15;
  const nlz = (lz + CHUNK_SIZE) & 15;

  let chunk: Uint8Array | undefined;
  if (cxOff === -1 && czOff === 0) chunk = nb.nx;
  else if (cxOff === 1 && czOff === 0) chunk = nb.px;
  else if (cxOff === 0 && czOff === -1) chunk = nb.nz;
  else if (cxOff === 0 && czOff === 1) chunk = nb.pz;
  else if (cxOff === -1 && czOff === -1) chunk = nb.nxnz;
  else if (cxOff === 1 && czOff === -1) chunk = nb.pxnz;
  else if (cxOff === -1 && czOff === 1) chunk = nb.nxpz;
  else if (cxOff === 1 && czOff === 1) chunk = nb.pxpz;

  if (!chunk) return BlockId.AIR;
  return chunk[blockIndex(nlx, y, nlz)] as BlockId;
}

function isOpaque(id: BlockId): boolean {
  return BLOCK_DEFS[id]?.opaque ?? false;
}

function vertexAO(side1: boolean, side2: boolean, corner: boolean): number {
  if (side1 && side2) return 3;
  return (side1 ? 1 : 0) + (side2 ? 1 : 0) + (corner ? 1 : 0);
}

/**
 * Compute lightweight skylight (high nibble) and blocklight (low nibble) for the chunk
 * with 1-block horizontal margin (18 x 128 x 18) so borders and neighbor lights bleed seamlessly.
 */
function computeLighting(nb: ChunkNeighborhood): Uint8Array {
  const PAD = CHUNK_SIZE + 2; // 18
  const light = new Uint8Array(PAD * CHUNK_HEIGHT * PAD);
  const idx = (px: number, y: number, pz: number) => (y * PAD + pz) * PAD + px;

  const skyQueue: number[] = [];
  const blkQueue: number[] = [];

  // 1. Seed direct skylight from top down & scan light emitters (including 1-block border)
  for (let pz = 0; pz < PAD; pz++) {
    const lz = pz - 1;
    for (let px = 0; px < PAD; px++) {
      const lx = px - 1;
      let sky = 15;
      for (let y = CHUNK_HEIGHT - 1; y >= 0; y--) {
        const id = getNeighborBlock(nb, lx, y, lz);
        const def = BLOCK_DEFS[id];
        if (def.opaque) {
          sky = 0;
        } else if (def.liquid && sky > 0) {
          sky = Math.max(0, sky - 2);
        }

        const emit = def.lightEmission;
        const i = idx(px, y, pz);
        if (sky > 0 || emit > 0) {
          light[i] = (sky << 4) | emit;
        }
        if (sky === 15 && !def.opaque) {
          // Only enqueue border of shadowed areas later; fast check below
        }
        if (emit > 0) {
          blkQueue.push(px, y, pz, emit);
        }
      }
    }
  }

  // Also seed lights from 2..4 blocks into immediate orthogonal neighbor chunks so torches near borders glow across chunks
  const scanExtraEmitter = (lx: number, y: number, lz: number, px: number, pz: number, dist: number) => {
    const id = getNeighborBlock(nb, lx, y, lz);
    const emit = BLOCK_DEFS[id]?.lightEmission ?? 0;
    const rem = emit - dist;
    if (rem > 0) {
      const i = idx(px, y, pz);
      if ((light[i] & 0x0f) < rem) {
        light[i] = (light[i] & 0xf0) | rem;
        blkQueue.push(px, y, pz, rem);
      }
    }
  };
  for (let y = 1; y < CHUNK_HEIGHT - 1; y++) {
    for (let s = 0; s < CHUNK_SIZE; s++) {
      for (let d = 2; d <= 5; d++) {
        scanExtraEmitter(-d, y, s, 0, s + 1, d - 1);
        scanExtraEmitter(CHUNK_SIZE - 1 + d, y, s, PAD - 1, s + 1, d - 1);
        scanExtraEmitter(s, y, -d, s + 1, 0, d - 1);
        scanExtraEmitter(s, y, CHUNK_SIZE - 1 + d, s + 1, PAD - 1, d - 1);
      }
    }
  }

  // Enqueue skylight cells adjacent to lower-light non-opaque cells (fast cave/overhang bleed)
  for (let y = 0; y < CHUNK_HEIGHT; y++) {
    for (let pz = 0; pz < PAD; pz++) {
      for (let px = 0; px < PAD; px++) {
        const s = light[idx(px, y, pz)] >> 4;
        if (s <= 1) continue;
        // Check if any neighbor has lower skylight
        if (
          (px > 0 && (light[idx(px - 1, y, pz)] >> 4) < s - 1) ||
          (px < PAD - 1 && (light[idx(px + 1, y, pz)] >> 4) < s - 1) ||
          (pz > 0 && (light[idx(px, y, pz - 1)] >> 4) < s - 1) ||
          (pz < PAD - 1 && (light[idx(px, y, pz + 1)] >> 4) < s - 1) ||
          (y > 0 && (light[idx(px, y - 1, pz)] >> 4) < s - 1)
        ) {
          skyQueue.push(px, y, pz, s);
        }
      }
    }
  }

  const dirs = [
    [1, 0, 0],
    [-1, 0, 0],
    [0, 1, 0],
    [0, -1, 0],
    [0, 0, 1],
    [0, 0, -1],
  ];

  // BFS skylight
  let head = 0;
  while (head < skyQueue.length) {
    const px = skyQueue[head++];
    const y = skyQueue[head++];
    const pz = skyQueue[head++];
    const level = skyQueue[head++];
    const next = level - 1;
    if (next <= 0) continue;

    for (let d = 0; d < 6; d++) {
      const nx = px + dirs[d][0];
      const ny = y + dirs[d][1];
      const nz = pz + dirs[d][2];
      if (nx < 0 || nx >= PAD || ny < 0 || ny >= CHUNK_HEIGHT || nz < 0 || nz >= PAD) continue;
      if (isOpaque(getNeighborBlock(nb, nx - 1, ny, nz - 1))) continue;
      const ni = idx(nx, ny, nz);
      if ((light[ni] >> 4) < next) {
        light[ni] = (next << 4) | (light[ni] & 0x0f);
        skyQueue.push(nx, ny, nz, next);
      }
    }
  }

  // BFS blocklight (torches & lit furnaces)
  head = 0;
  while (head < blkQueue.length) {
    const px = blkQueue[head++];
    const y = blkQueue[head++];
    const pz = blkQueue[head++];
    const level = blkQueue[head++];
    const next = level - 1;
    if (next <= 0) continue;

    for (let d = 0; d < 6; d++) {
      const nx = px + dirs[d][0];
      const ny = y + dirs[d][1];
      const nz = pz + dirs[d][2];
      if (nx < 0 || nx >= PAD || ny < 0 || ny >= CHUNK_HEIGHT || nz < 0 || nz >= PAD) continue;
      if (isOpaque(getNeighborBlock(nb, nx - 1, ny, nz - 1))) continue;
      const ni = idx(nx, ny, nz);
      if ((light[ni] & 0x0f) < next) {
        light[ni] = (light[ni] & 0xf0) | next;
        blkQueue.push(nx, ny, nz, next);
      }
    }
  }

  return light;
}

function addTorchGeometry(
  builder: MeshBuilder,
  lx: number,
  y: number,
  lz: number,
  skyLight: number,
) {
  const x0 = lx + 0.4375;
  const x1 = lx + 0.5625;
  const z0 = lz + 0.4375;
  const z1 = lz + 0.5625;
  const y0 = y;
  const y1 = y + 0.625;
  const ao: [number, number, number, number] = [1, 1, 1, 1];
  const blk = 15;

  // Top flame
  builder.pushQuad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], 1, 1, TileId.TORCH_TOP, ao, 1.0, skyLight, blk);
  // Sides
  builder.pushQuad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], 1, 1, TileId.TORCH_SIDE, ao, 0.95, skyLight, blk);
  builder.pushQuad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], 1, 1, TileId.TORCH_SIDE, ao, 0.95, skyLight, blk);
  builder.pushQuad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], 1, 1, TileId.TORCH_SIDE, ao, 0.92, skyLight, blk);
  builder.pushQuad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], 1, 1, TileId.TORCH_SIDE, ao, 0.92, skyLight, blk);
}

/**
 * Build greedy-merged opaque + translucent meshes with smooth AO and voxel lighting.
 */
export function buildChunkMesh(
  cx: number,
  cz: number,
  nb: ChunkNeighborhood,
  smoothLighting = true,
): ChunkMeshResult {
  const opaque = new MeshBuilder();
  const translucent = new MeshBuilder();
  const light = computeLighting(nb);
  const PAD = CHUNK_SIZE + 2;

  const sampleLight = (lx: number, y: number, lz: number): [number, number] => {
    if (y < 0) return [0, 0];
    if (y >= CHUNK_HEIGHT) return [15, 0];
    const px = Math.max(0, Math.min(PAD - 1, lx + 1));
    const pz = Math.max(0, Math.min(PAD - 1, lz + 1));
    const packed = light[(y * PAD + pz) * PAD + px];
    return [packed >> 4, packed & 0x0f];
  };

  const solidOcc = (lx: number, y: number, lz: number): boolean =>
    isOpaque(getNeighborBlock(nb, lx, y, lz));

  // ---------- 1. Greedy Meshing for Opaque Cube Faces ----------
  // Face configurations:
  // 0: +Y, 1: -Y, 2: +X, 3: -X, 4: +Z, 5: -Z
  const maskSize = CHUNK_SIZE * CHUNK_HEIGHT;
  const maskKey = new Int32Array(maskSize);
  const maskTile = new Uint16Array(maskSize);
  const maskAo = new Uint8Array(maskSize); // 4 vertices * 2 bits = 8 bits
  const maskSky = new Uint8Array(maskSize);
  const maskBlk = new Uint8Array(maskSize);

  // Helper to compute 4 corner AO codes for a given face at (x, y, z)
  const computeFaceAO = (face: number, x: number, y: number, z: number): [number, number, number, number] => {
    if (!smoothLighting) return [0, 0, 0, 0];
    switch (face) {
      case 0: { // +Y (p0: x,z+1; p1: x+1,z+1; p2: x+1,z; p3: x,z)
        const ay = y + 1;
        return [
          vertexAO(solidOcc(x - 1, ay, z), solidOcc(x, ay, z + 1), solidOcc(x - 1, ay, z + 1)),
          vertexAO(solidOcc(x + 1, ay, z), solidOcc(x, ay, z + 1), solidOcc(x + 1, ay, z + 1)),
          vertexAO(solidOcc(x + 1, ay, z), solidOcc(x, ay, z - 1), solidOcc(x + 1, ay, z - 1)),
          vertexAO(solidOcc(x - 1, ay, z), solidOcc(x, ay, z - 1), solidOcc(x - 1, ay, z - 1)),
        ];
      }
      case 1: { // -Y (p0: x,z; p1: x+1,z; p2: x+1,z+1; p3: x,z+1)
        const ay = y - 1;
        return [
          vertexAO(solidOcc(x - 1, ay, z), solidOcc(x, ay, z - 1), solidOcc(x - 1, ay, z - 1)),
          vertexAO(solidOcc(x + 1, ay, z), solidOcc(x, ay, z - 1), solidOcc(x + 1, ay, z - 1)),
          vertexAO(solidOcc(x + 1, ay, z), solidOcc(x, ay, z + 1), solidOcc(x + 1, ay, z + 1)),
          vertexAO(solidOcc(x - 1, ay, z), solidOcc(x, ay, z + 1), solidOcc(x - 1, ay, z + 1)),
        ];
      }
      case 2: { // +X (p0: y,z+1; p1: y,z; p2: y+1,z; p3: y+1,z+1)
        const ax = x + 1;
        return [
          vertexAO(solidOcc(ax, y - 1, z), solidOcc(ax, y, z + 1), solidOcc(ax, y - 1, z + 1)),
          vertexAO(solidOcc(ax, y - 1, z), solidOcc(ax, y, z - 1), solidOcc(ax, y - 1, z - 1)),
          vertexAO(solidOcc(ax, y + 1, z), solidOcc(ax, y, z - 1), solidOcc(ax, y + 1, z - 1)),
          vertexAO(solidOcc(ax, y + 1, z), solidOcc(ax, y, z + 1), solidOcc(ax, y + 1, z + 1)),
        ];
      }
      case 3: { // -X (p0: y,z; p1: y,z+1; p2: y+1,z+1; p3: y+1,z)
        const ax = x - 1;
        return [
          vertexAO(solidOcc(ax, y - 1, z), solidOcc(ax, y, z - 1), solidOcc(ax, y - 1, z - 1)),
          vertexAO(solidOcc(ax, y - 1, z), solidOcc(ax, y, z + 1), solidOcc(ax, y - 1, z + 1)),
          vertexAO(solidOcc(ax, y + 1, z), solidOcc(ax, y, z + 1), solidOcc(ax, y + 1, z + 1)),
          vertexAO(solidOcc(ax, y + 1, z), solidOcc(ax, y, z - 1), solidOcc(ax, y + 1, z - 1)),
        ];
      }
      case 4: { // +Z (p0: x,y; p1: x+1,y; p2: x+1,y+1; p3: x,y+1)
        const az = z + 1;
        return [
          vertexAO(solidOcc(x - 1, y, az), solidOcc(x, y - 1, az), solidOcc(x - 1, y - 1, az)),
          vertexAO(solidOcc(x + 1, y, az), solidOcc(x, y - 1, az), solidOcc(x + 1, y - 1, az)),
          vertexAO(solidOcc(x + 1, y, az), solidOcc(x, y + 1, az), solidOcc(x + 1, y + 1, az)),
          vertexAO(solidOcc(x - 1, y, az), solidOcc(x, y + 1, az), solidOcc(x - 1, y + 1, az)),
        ];
      }
      default: { // 5: -Z (p0: x+1,y; p1: x,y; p2: x,y+1; p3: x+1,y+1)
        const az = z - 1;
        return [
          vertexAO(solidOcc(x + 1, y, az), solidOcc(x, y - 1, az), solidOcc(x + 1, y - 1, az)),
          vertexAO(solidOcc(x - 1, y, az), solidOcc(x, y - 1, az), solidOcc(x - 1, y - 1, az)),
          vertexAO(solidOcc(x - 1, y, az), solidOcc(x, y + 1, az), solidOcc(x - 1, y + 1, az)),
          vertexAO(solidOcc(x + 1, y, az), solidOcc(x, y + 1, az), solidOcc(x + 1, y + 1, az)),
        ];
      }
    }
  };

  // Horizontal slices for +Y (face 0) and -Y (face 1)
  for (let face = 0; face <= 1; face++) {
    const dy = face === 0 ? 1 : -1;
    const normal: [number, number, number] = [0, dy, 0];
    const shade = FACE_SHADE[face];

    for (let y = 0; y < CHUNK_HEIGHT; y++) {
      let hasAny = false;
      for (let z = 0; z < CHUNK_SIZE; z++) {
        for (let x = 0; x < CHUNK_SIZE; x++) {
          const mi = z * CHUNK_SIZE + x;
          const id = nb.center[blockIndex(x, y, z)] as BlockId;
          const def = BLOCK_DEFS[id];
          if (!def.opaque || def.shape !== 'cube') {
            maskKey[mi] = 0;
            continue;
          }
          const neighbor = getNeighborBlock(nb, x, y + dy, z);
          if (isOpaque(neighbor)) {
            maskKey[mi] = 0;
            continue;
          }

          const tile = face === 0 ? def.faces.top : def.faces.bottom;
          const [a0, a1, a2, a3] = computeFaceAO(face, x, y, z);
          const aoPacked = a0 | (a1 << 2) | (a2 << 4) | (a3 << 6);
          const [sky, blk] = sampleLight(x, y + dy, z);
          // Only greedy-merge quads with uniform AO (all 4 corners equal) so AO gradients stay sharp
          const uniformAo = a0 === a1 && a1 === a2 && a2 === a3 ? 1 : 0;
          maskTile[mi] = tile;
          maskAo[mi] = aoPacked;
          maskSky[mi] = sky;
          maskBlk[mi] = blk;
          maskKey[mi] =
            uniformAo === 1
              ? (1 | (tile << 1) | (aoPacked << 10) | (sky << 18) | (blk << 22))
              : -(mi + 1); // negative = unique, do not merge
          hasAny = true;
        }
      }
      if (!hasAny) continue;

      for (let z = 0; z < CHUNK_SIZE; z++) {
        for (let x = 0; x < CHUNK_SIZE; ) {
          const mi = z * CHUNK_SIZE + x;
          const key = maskKey[mi];
          if (key === 0) {
            x++;
            continue;
          }

          let w = 1;
          let h = 1;
          if (key > 0) {
            while (x + w < CHUNK_SIZE && maskKey[z * CHUNK_SIZE + (x + w)] === key) w++;
            outer: while (z + h < CHUNK_SIZE) {
              for (let k = 0; k < w; k++) {
                if (maskKey[(z + h) * CHUNK_SIZE + (x + k)] !== key) break outer;
              }
              h++;
            }
          }

          const aoPacked = maskAo[mi];
          const ao: [number, number, number, number] = [
            AO_CURVE[aoPacked & 3],
            AO_CURVE[(aoPacked >> 2) & 3],
            AO_CURVE[(aoPacked >> 4) & 3],
            AO_CURVE[(aoPacked >> 6) & 3],
          ];
          const tile = maskTile[mi] as TileId;
          const sky = maskSky[mi];
          const blk = maskBlk[mi];

          if (face === 0) {
            const py = y + 1;
            opaque.pushQuad([x, py, z + h], [x + w, py, z + h], [x + w, py, z], [x, py, z], normal, w, h, tile, ao, shade, sky, blk);
          } else {
            opaque.pushQuad([x, y, z], [x + w, y, z], [x + w, y, z + h], [x, y, z + h], normal, w, h, tile, ao, shade, sky, blk);
          }

          for (let dz = 0; dz < h; dz++) {
            for (let dx = 0; dx < w; dx++) {
              maskKey[(z + dz) * CHUNK_SIZE + (x + dx)] = 0;
            }
          }
          x += w;
        }
      }
    }
  }

  // Vertical X slices for +X (face 2) and -X (face 3)
  for (let face = 2; face <= 3; face++) {
    const dx = face === 2 ? 1 : -1;
    const normal: [number, number, number] = [dx, 0, 0];
    const shade = FACE_SHADE[face];

    for (let x = 0; x < CHUNK_SIZE; x++) {
      let hasAny = false;
      for (let y = 0; y < CHUNK_HEIGHT; y++) {
        for (let z = 0; z < CHUNK_SIZE; z++) {
          const mi = y * CHUNK_SIZE + z;
          const id = nb.center[blockIndex(x, y, z)] as BlockId;
          const def = BLOCK_DEFS[id];
          if (!def.opaque || def.shape !== 'cube') {
            maskKey[mi] = 0;
            continue;
          }
          const neighbor = getNeighborBlock(nb, x + dx, y, z);
          if (isOpaque(neighbor)) {
            maskKey[mi] = 0;
            continue;
          }

          const tile = face === 2 ? def.faces.east : def.faces.west;
          const [a0, a1, a2, a3] = computeFaceAO(face, x, y, z);
          const aoPacked = a0 | (a1 << 2) | (a2 << 4) | (a3 << 6);
          const [sky, blk] = sampleLight(x + dx, y, z);
          const uniformAo = a0 === a1 && a1 === a2 && a2 === a3 ? 1 : 0;
          maskTile[mi] = tile;
          maskAo[mi] = aoPacked;
          maskSky[mi] = sky;
          maskBlk[mi] = blk;
          maskKey[mi] =
            uniformAo === 1
              ? (1 | (tile << 1) | (aoPacked << 10) | (sky << 18) | (blk << 22))
              : -(mi + 1);
          hasAny = true;
        }
      }
      if (!hasAny) continue;

      for (let y = 0; y < CHUNK_HEIGHT; y++) {
        for (let z = 0; z < CHUNK_SIZE; ) {
          const mi = y * CHUNK_SIZE + z;
          const key = maskKey[mi];
          if (key === 0) {
            z++;
            continue;
          }

          let w = 1; // along Z
          let h = 1; // along Y
          if (key > 0) {
            while (z + w < CHUNK_SIZE && maskKey[y * CHUNK_SIZE + (z + w)] === key) w++;
            outer: while (y + h < CHUNK_HEIGHT) {
              for (let k = 0; k < w; k++) {
                if (maskKey[(y + h) * CHUNK_SIZE + (z + k)] !== key) break outer;
              }
              h++;
            }
          }

          const aoPacked = maskAo[mi];
          const ao: [number, number, number, number] = [
            AO_CURVE[aoPacked & 3],
            AO_CURVE[(aoPacked >> 2) & 3],
            AO_CURVE[(aoPacked >> 4) & 3],
            AO_CURVE[(aoPacked >> 6) & 3],
          ];
          const tile = maskTile[mi] as TileId;
          const sky = maskSky[mi];
          const blk = maskBlk[mi];

          if (face === 2) {
            const px = x + 1;
            opaque.pushQuad([px, y, z + w], [px, y, z], [px, y + h, z], [px, y + h, z + w], normal, w, h, tile, ao, shade, sky, blk);
          } else {
            opaque.pushQuad([x, y, z], [x, y, z + w], [x, y + h, z + w], [x, y + h, z], normal, w, h, tile, ao, shade, sky, blk);
          }

          for (let dy2 = 0; dy2 < h; dy2++) {
            for (let dz2 = 0; dz2 < w; dz2++) {
              maskKey[(y + dy2) * CHUNK_SIZE + (z + dz2)] = 0;
            }
          }
          z += w;
        }
      }
    }
  }

  // Vertical Z slices for +Z (face 4) and -Z (face 5)
  for (let face = 4; face <= 5; face++) {
    const dz = face === 4 ? 1 : -1;
    const normal: [number, number, number] = [0, 0, dz];
    const shade = FACE_SHADE[face];

    for (let z = 0; z < CHUNK_SIZE; z++) {
      let hasAny = false;
      for (let y = 0; y < CHUNK_HEIGHT; y++) {
        for (let x = 0; x < CHUNK_SIZE; x++) {
          const mi = y * CHUNK_SIZE + x;
          const id = nb.center[blockIndex(x, y, z)] as BlockId;
          const def = BLOCK_DEFS[id];
          if (!def.opaque || def.shape !== 'cube') {
            maskKey[mi] = 0;
            continue;
          }
          const neighbor = getNeighborBlock(nb, x, y, z + dz);
          if (isOpaque(neighbor)) {
            maskKey[mi] = 0;
            continue;
          }

          const tile = face === 4 ? def.faces.south : def.faces.north;
          const [a0, a1, a2, a3] = computeFaceAO(face, x, y, z);
          const aoPacked = a0 | (a1 << 2) | (a2 << 4) | (a3 << 6);
          const [sky, blk] = sampleLight(x, y, z + dz);
          const uniformAo = a0 === a1 && a1 === a2 && a2 === a3 ? 1 : 0;
          maskTile[mi] = tile;
          maskAo[mi] = aoPacked;
          maskSky[mi] = sky;
          maskBlk[mi] = blk;
          maskKey[mi] =
            uniformAo === 1
              ? (1 | (tile << 1) | (aoPacked << 10) | (sky << 18) | (blk << 22))
              : -(mi + 1);
          hasAny = true;
        }
      }
      if (!hasAny) continue;

      for (let y = 0; y < CHUNK_HEIGHT; y++) {
        for (let x = 0; x < CHUNK_SIZE; ) {
          const mi = y * CHUNK_SIZE + x;
          const key = maskKey[mi];
          if (key === 0) {
            x++;
            continue;
          }

          let w = 1; // along X
          let h = 1; // along Y
          if (key > 0) {
            while (x + w < CHUNK_SIZE && maskKey[y * CHUNK_SIZE + (x + w)] === key) w++;
            outer: while (y + h < CHUNK_HEIGHT) {
              for (let k = 0; k < w; k++) {
                if (maskKey[(y + h) * CHUNK_SIZE + (x + k)] !== key) break outer;
              }
              h++;
            }
          }

          const aoPacked = maskAo[mi];
          const ao: [number, number, number, number] = [
            AO_CURVE[aoPacked & 3],
            AO_CURVE[(aoPacked >> 2) & 3],
            AO_CURVE[(aoPacked >> 4) & 3],
            AO_CURVE[(aoPacked >> 6) & 3],
          ];
          const tile = maskTile[mi] as TileId;
          const sky = maskSky[mi];
          const blk = maskBlk[mi];

          if (face === 4) {
            const pz = z + 1;
            opaque.pushQuad([x, y, pz], [x + w, y, pz], [x + w, y + h, pz], [x, y + h, pz], normal, w, h, tile, ao, shade, sky, blk);
          } else {
            opaque.pushQuad([x + w, y, z], [x, y, z], [x, y + h, z], [x + w, y + h, z], normal, w, h, tile, ao, shade, sky, blk);
          }

          for (let dy2 = 0; dy2 < h; dy2++) {
            for (let dx2 = 0; dx2 < w; dx2++) {
              maskKey[(y + dy2) * CHUNK_SIZE + (x + dx2)] = 0;
            }
          }
          x += w;
        }
      }
    }
  }

  // ---------- 2. Non-opaque blocks: Torches, Water, Glass ----------
  const flatAo: [number, number, number, number] = [1, 1, 1, 1];
  for (let y = 0; y < CHUNK_HEIGHT; y++) {
    for (let z = 0; z < CHUNK_SIZE; z++) {
      for (let x = 0; x < CHUNK_SIZE; x++) {
        const id = nb.center[blockIndex(x, y, z)] as BlockId;
        if (id === BlockId.AIR) continue;
        const def = BLOCK_DEFS[id];
        if (def.opaque) continue;

        if (def.shape === 'torch') {
          const [sky] = sampleLight(x, y, z);
          addTorchGeometry(opaque, x, y, z, sky);
          continue;
        }

        if (def.translucent) {
          const isWater = id === BlockId.WATER;
          const above = getNeighborBlock(nb, x, y + 1, z);
          const topY = isWater && above !== BlockId.WATER ? y + 0.88 : y + 1.0;

          const shouldEmit = (nx: number, ny: number, nz: number) => {
            const nid = getNeighborBlock(nb, nx, ny, nz);
            if (nid === id) return false;
            if (isOpaque(nid)) return false;
            return true;
          };

          // +Y
          if (shouldEmit(x, y + 1, z)) {
            const [sky, blk] = sampleLight(x, y + 1, z);
            translucent.pushQuad([x, topY, z + 1], [x + 1, topY, z + 1], [x + 1, topY, z], [x, topY, z], [0, 1, 0], 1, 1, def.faces.top, flatAo, 1.0, sky, blk);
          }
          // -Y
          if (shouldEmit(x, y - 1, z)) {
            const [sky, blk] = sampleLight(x, y - 1, z);
            translucent.pushQuad([x, y, z], [x + 1, y, z], [x + 1, y, z + 1], [x, y, z + 1], [0, -1, 0], 1, 1, def.faces.bottom, flatAo, 0.72, sky, blk);
          }
          // +X
          if (shouldEmit(x + 1, y, z)) {
            const [sky, blk] = sampleLight(x + 1, y, z);
            translucent.pushQuad([x + 1, y, z + 1], [x + 1, y, z], [x + 1, topY, z], [x + 1, topY, z + 1], [1, 0, 0], 1, 1, def.faces.east, flatAo, 0.86, sky, blk);
          }
          // -X
          if (shouldEmit(x - 1, y, z)) {
            const [sky, blk] = sampleLight(x - 1, y, z);
            translucent.pushQuad([x, y, z], [x, y, z + 1], [x, topY, z + 1], [x, topY, z], [-1, 0, 0], 1, 1, def.faces.west, flatAo, 0.86, sky, blk);
          }
          // +Z
          if (shouldEmit(x, y, z + 1)) {
            const [sky, blk] = sampleLight(x, y, z + 1);
            translucent.pushQuad([x, y, z + 1], [x + 1, y, z + 1], [x + 1, topY, z + 1], [x, topY, z + 1], [0, 0, 1], 1, 1, def.faces.south, flatAo, 0.92, sky, blk);
          }
          // -Z
          if (shouldEmit(x, y, z - 1)) {
            const [sky, blk] = sampleLight(x, y, z - 1);
            translucent.pushQuad([x + 1, y, z], [x, y, z], [x, topY, z], [x + 1, topY, z], [0, 0, -1], 1, 1, def.faces.north, flatAo, 0.82, sky, blk);
          }
        }
      }
    }
  }

  return {
    cx,
    cz,
    opaque: opaque.toBuffers(),
    translucent: translucent.toBuffers(),
  };
}
