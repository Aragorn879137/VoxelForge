import * as THREE from 'three';
import { BlockId, BLOCK_DEFS, TileId } from './blocks';

export const ATLAS_TILES_X = 16;
export const ATLAS_TILES_Y = 16;
export const TILE_SIZE = 16;
export const ATLAS_WIDTH = ATLAS_TILES_X * TILE_SIZE;
export const ATLAS_HEIGHT = ATLAS_TILES_Y * TILE_SIZE;

function hash2(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function clampByte(n: number): number {
  return n < 0 ? 0 : n > 255 ? 255 : n | 0;
}

function varyColor(r: number, g: number, b: number, delta: number, a = 255): [number, number, number, number] {
  return [clampByte(r + delta), clampByte(g + delta), clampByte(b + delta), a];
}

function setPixel(img: ImageData, tx: number, ty: number, x: number, y: number, rgba: [number, number, number, number]) {
  const px = tx * TILE_SIZE + x;
  const py = ty * TILE_SIZE + y;
  const idx = (py * ATLAS_WIDTH + px) * 4;
  img.data[idx] = rgba[0];
  img.data[idx + 1] = rgba[1];
  img.data[idx + 2] = rgba[2];
  img.data[idx + 3] = rgba[3];
}

function fillTile(
  img: ImageData,
  tileId: number,
  fn: (x: number, y: number) => [number, number, number, number],
) {
  const tx = tileId % ATLAS_TILES_X;
  const ty = Math.floor(tileId / ATLAS_TILES_X);
  for (let y = 0; y < TILE_SIZE; y++) {
    for (let x = 0; x < TILE_SIZE; x++) {
      setPixel(img, tx, ty, x, y, fn(x, y));
    }
  }
}

function drawStoneBase(x: number, y: number, seed: number): [number, number, number, number] {
  const n = (hash2(x, y, seed) - 0.5) * 26;
  const band = Math.sin((y + hash2(x >> 1, y >> 1, seed + 7) * 2) * 0.8) * 6;
  const v = 128 + n + band;
  return [clampByte(v), clampByte(v), clampByte(v + 3), 255];
}

function drawOreTile(
  img: ImageData,
  tileId: number,
  seed: number,
  oreRgb: [number, number, number],
  hiRgb: [number, number, number],
) {
  fillTile(img, tileId, (x, y) => {
    const base = drawStoneBase(x, y, seed);
    const vein = hash2(Math.floor(x / 2), Math.floor(y / 2), seed + 91);
    const fine = hash2(x, y, seed + 131);
    if (vein > 0.77 && fine > 0.25 && x > 0 && x < 15 && y > 0 && y < 15) {
      return fine > 0.72 ? [hiRgb[0], hiRgb[1], hiRgb[2], 255] : [oreRgb[0], oreRgb[1], oreRgb[2], 255];
    }
    return base;
  });
}

export interface ProceduralAtlas {
  canvas: HTMLCanvasElement;
  texture: THREE.CanvasTexture;
  crackTextures: THREE.CanvasTexture[];
}

let cachedAtlas: ProceduralAtlas | null = null;

export function getProceduralAtlas(): ProceduralAtlas {
  if (cachedAtlas) return cachedAtlas;

  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_WIDTH;
  canvas.height = ATLAS_HEIGHT;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(ATLAS_WIDTH, ATLAS_HEIGHT);

  // 0: GRASS_TOP
  fillTile(img, TileId.GRASS_TOP, (x, y) => {
    const n = (hash2(x, y, 11) - 0.5) * 32;
    const tuft = hash2(x, y, 12) > 0.85 ? -14 : 0;
    return varyColor(96, 168, 66, n + tuft);
  });

  // 1: GRASS_SIDE
  fillTile(img, TileId.GRASS_SIDE, (x, y) => {
    const overhang = 3 + Math.floor(hash2(x, 0, 15) * 3);
    if (y < overhang) {
      const n = (hash2(x, y, 16) - 0.5) * 26;
      return varyColor(94, 164, 62, n);
    }
    const n = (hash2(x, y, 17) - 0.5) * 28;
    const pebble = hash2(x, y, 18) > 0.9 ? 22 : 0;
    return varyColor(134, 96, 67, n + pebble);
  });

  // 2: DIRT
  fillTile(img, TileId.DIRT, (x, y) => {
    const n = (hash2(x, y, 21) - 0.5) * 30;
    const speck = hash2(x, y, 22) > 0.88 ? 24 : hash2(x, y, 23) > 0.9 ? -22 : 0;
    return varyColor(134, 96, 67, n + speck);
  });

  // 3: STONE
  fillTile(img, TileId.STONE, (x, y) => drawStoneBase(x, y, 31));

  // 4: COBBLESTONE
  fillTile(img, TileId.COBBLESTONE, (x, y) => {
    const row = Math.floor(y / 4);
    const col = Math.floor((x + (row % 2) * 2) / 5);
    const isMortar = y % 4 === 0 || (x + (row % 2) * 2) % 5 === 0;
    if (isMortar) {
      const n = (hash2(x, y, 41) - 0.5) * 16;
      return varyColor(78, 78, 82, n);
    }
    const stoneTone = 108 + hash2(col, row, 42) * 38;
    const n = (hash2(x, y, 43) - 0.5) * 22;
    return varyColor(stoneTone, stoneTone, stoneTone + 2, n);
  });

  // 5: SAND
  fillTile(img, TileId.SAND, (x, y) => {
    const n = (hash2(x, y, 51) - 0.5) * 24;
    const ripple = Math.sin((x + y * 2) * 0.5) * 5;
    return varyColor(224, 210, 154, n + ripple);
  });

  // 6: GRAVEL
  fillTile(img, TileId.GRAVEL, (x, y) => {
    const p = hash2(x, y, 61);
    const v = p > 0.72 ? 156 : p > 0.38 ? 124 : 92;
    const n = (hash2(x, y, 62) - 0.5) * 18;
    return varyColor(v, v - 2, v - 4, n);
  });

  // 7: WATER (translucent)
  fillTile(img, TileId.WATER, (x, y) => {
    const wave = Math.sin((x * 0.7) + (y * 0.5)) * 12;
    const foam = hash2(x, y, 71) > 0.9 ? 24 : 0;
    return [
      clampByte(42 + wave * 0.4 + foam),
      clampByte(126 + wave + foam),
      clampByte(214 + wave * 0.8 + foam),
      178,
    ];
  });

  // 8: OAK_LOG_SIDE
  fillTile(img, TileId.OAK_LOG_SIDE, (x, y) => {
    const ridge = (x % 3 === 0 ? -16 : x % 3 === 1 ? 8 : 0) + (hash2(x, y, 81) - 0.5) * 22;
    return varyColor(108, 80, 48, ridge);
  });

  // 9: OAK_LOG_TOP
  fillTile(img, TileId.OAK_LOG_TOP, (x, y) => {
    const dx = x - 7.5;
    const dy = y - 7.5;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist > 6.6) {
      return varyColor(94, 68, 40, (hash2(x, y, 91) - 0.5) * 18);
    }
    const ring = Math.floor(dist) % 2 === 0 ? -12 : 10;
    return varyColor(178, 144, 96, ring + (hash2(x, y, 92) - 0.5) * 14);
  });

  // 10: BIRCH_LOG_SIDE
  fillTile(img, TileId.BIRCH_LOG_SIDE, (x, y) => {
    const strip = hash2(Math.floor(x / 3), y, 101);
    if (strip > 0.84 && (y % 3 === 1)) {
      return varyColor(52, 50, 48, (hash2(x, y, 102) - 0.5) * 20);
    }
    return varyColor(228, 224, 212, (hash2(x, y, 103) - 0.5) * 18);
  });

  // 11: BIRCH_LOG_TOP
  fillTile(img, TileId.BIRCH_LOG_TOP, (x, y) => {
    const dx = x - 7.5;
    const dy = y - 7.5;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist > 6.6) return varyColor(220, 216, 206, (hash2(x, y, 111) - 0.5) * 16);
    const ring = Math.floor(dist) % 2 === 0 ? -10 : 8;
    return varyColor(204, 184, 134, ring + (hash2(x, y, 112) - 0.5) * 12);
  });

  // 12: OAK_PLANKS
  fillTile(img, TileId.OAK_PLANKS, (x, y) => {
    const plank = Math.floor(y / 4);
    const seam = y % 4 === 0 || (x === (plank % 2 === 0 ? 0 : 8));
    if (seam) return varyColor(112, 82, 46, (hash2(x, y, 121) - 0.5) * 10);
    const grain = (hash2(x, plank, 122) - 0.5) * 18 + (hash2(x, y, 123) - 0.5) * 10;
    return varyColor(172, 134, 82, grain);
  });

  // 13: BIRCH_PLANKS
  fillTile(img, TileId.BIRCH_PLANKS, (x, y) => {
    const plank = Math.floor(y / 4);
    const seam = y % 4 === 0 || (x === (plank % 2 === 0 ? 4 : 12));
    if (seam) return varyColor(160, 144, 104, (hash2(x, y, 131) - 0.5) * 10);
    const grain = (hash2(x, plank, 132) - 0.5) * 16 + (hash2(x, y, 133) - 0.5) * 10;
    return varyColor(214, 198, 148, grain);
  });

  // 14: OAK_LEAVES
  fillTile(img, TileId.OAK_LEAVES, (x, y) => {
    const h = hash2(x, y, 141);
    if (h < 0.22) return [36, 78, 28, 255];
    if (h > 0.78) return [92, 152, 54, 255];
    return varyColor(64, 118, 42, (hash2(x, y, 142) - 0.5) * 22);
  });

  // 15: BIRCH_LEAVES
  fillTile(img, TileId.BIRCH_LEAVES, (x, y) => {
    const h = hash2(x, y, 151);
    if (h < 0.22) return [56, 98, 40, 255];
    if (h > 0.78) return [124, 174, 72, 255];
    return varyColor(94, 142, 58, (hash2(x, y, 152) - 0.5) * 20);
  });

  // 16: BEDROCK
  fillTile(img, TileId.BEDROCK, (x, y) => {
    const h = hash2(x, y, 161);
    const v = h > 0.75 ? 92 : h > 0.35 ? 58 : 30;
    return [v, v, v + 2, 255];
  });

  // 17..21: ORES
  drawOreTile(img, TileId.COAL_ORE, 171, [34, 34, 38], [58, 58, 64]);
  drawOreTile(img, TileId.COPPER_ORE, 181, [202, 110, 62], [108, 186, 146]);
  drawOreTile(img, TileId.IRON_ORE, 191, [208, 174, 146], [238, 212, 188]);
  drawOreTile(img, TileId.GOLD_ORE, 201, [238, 196, 44], [255, 238, 128]);
  drawOreTile(img, TileId.DIAMOND_ORE, 211, [66, 218, 224], [164, 250, 255]);

  // 22: GLASS
  fillTile(img, TileId.GLASS, (x, y) => {
    const border = x === 0 || y === 0 || x === 15 || y === 15;
    if (border) return [196, 226, 236, 230];
    const glint = (x + y === 6 || x + y === 7 || (x === 3 && y === 3) || (x === 12 && y === 11));
    if (glint) return [236, 250, 255, 190];
    return [180, 220, 235, 58];
  });

  // 23: TORCH_SIDE
  fillTile(img, TileId.TORCH_SIDE, (x, y) => {
    if (y < 4) {
      return y < 2 ? [255, 242, 152, 255] : [255, 174, 42, 255];
    }
    return varyColor(142, 102, 54, (hash2(x, y, 231) - 0.5) * 20);
  });

  // 24: TORCH_TOP
  fillTile(img, TileId.TORCH_TOP, (x, y) => {
    const center = x > 3 && x < 12 && y > 3 && y < 12;
    return center ? [255, 248, 184, 255] : [255, 158, 36, 255];
  });

  // 25: CRAFTING_TOP
  fillTile(img, TileId.CRAFTING_TOP, (x, y) => {
    if (x === 0 || y === 0 || x === 15 || y === 15) return [104, 72, 38, 255];
    if (x === 5 || x === 10 || y === 5 || y === 10) return [84, 56, 28, 255];
    return varyColor(184, 144, 90, (hash2(x, y, 251) - 0.5) * 16);
  });

  // 26: CRAFTING_SIDE
  fillTile(img, TileId.CRAFTING_SIDE, (x, y) => {
    if (y < 3) return varyColor(118, 84, 46, (hash2(x, y, 261) - 0.5) * 12);
    if (x === 0 || x === 15 || y === 15) return [96, 66, 36, 255];
    if ((x === 4 || x === 5) && y >= 5 && y <= 11) return [72, 72, 78, 255];
    if ((x === 10 || x === 11) && y >= 6 && y <= 12) return [124, 124, 132, 255];
    return varyColor(168, 128, 76, (hash2(x, y, 262) - 0.5) * 14);
  });

  // 27: CRAFTING_FRONT
  fillTile(img, TileId.CRAFTING_FRONT, (x, y) => {
    if (y < 3) return varyColor(118, 84, 46, (hash2(x, y, 271) - 0.5) * 12);
    if (x === 0 || x === 15 || y === 15) return [96, 66, 36, 255];
    if (x >= 4 && x <= 11 && y >= 5 && y <= 12 && (x === 4 || x === 11 || y === 5 || y === 12)) {
      return [112, 78, 44, 255];
    }
    return varyColor(168, 128, 76, (hash2(x, y, 272) - 0.5) * 14);
  });

  // 28: FURNACE_TOP
  fillTile(img, TileId.FURNACE_TOP, (x, y) => {
    if (x === 0 || y === 0 || x === 15 || y === 15) return [84, 84, 88, 255];
    return drawStoneBase(x, y, 281);
  });

  // 29: FURNACE_SIDE
  fillTile(img, TileId.FURNACE_SIDE, (x, y) => {
    if (y === 0 || y === 7 || y === 15) return [82, 82, 86, 255];
    return drawStoneBase(x, y, 291);
  });

  // 30: FURNACE_FRONT_IDLE
  fillTile(img, TileId.FURNACE_FRONT_IDLE, (x, y) => {
    const inTopMouth = x >= 3 && x <= 12 && y >= 2 && y <= 6;
    const inFirebox = x >= 4 && x <= 11 && y >= 10 && y <= 14;
    if (inTopMouth || inFirebox) {
      return varyColor(36, 36, 40, (hash2(x, y, 301) - 0.5) * 10);
    }
    if (y === 8) return [76, 76, 80, 255];
    return drawStoneBase(x, y, 302);
  });

  // 31: FURNACE_FRONT_LIT
  fillTile(img, TileId.FURNACE_FRONT_LIT, (x, y) => {
    const inTopMouth = x >= 3 && x <= 12 && y >= 2 && y <= 6;
    const inFirebox = x >= 4 && x <= 11 && y >= 10 && y <= 14;
    if (inTopMouth) {
      return varyColor(42, 34, 30, (hash2(x, y, 311) - 0.5) * 12);
    }
    if (inFirebox) {
      const h = hash2(x, y, 312);
      if (y >= 12) return h > 0.4 ? [255, 224, 92, 255] : [255, 134, 28, 255];
      return h > 0.5 ? [255, 152, 32, 255] : [214, 64, 18, 255];
    }
    if (y === 8) return [76, 76, 80, 255];
    return drawStoneBase(x, y, 313);
  });

  // 32: SNOW_TOP
  fillTile(img, TileId.SNOW_TOP, (x, y) => {
    const n = (hash2(x, y, 321) - 0.5) * 14;
    return varyColor(238, 244, 250, n);
  });

  // 33: SNOW_GRASS_SIDE
  fillTile(img, TileId.SNOW_GRASS_SIDE, (x, y) => {
    const overhang = 4 + Math.floor(hash2(x, 0, 331) * 3);
    if (y < overhang) {
      return varyColor(236, 242, 248, (hash2(x, y, 332) - 0.5) * 12);
    }
    return varyColor(134, 96, 67, (hash2(x, y, 333) - 0.5) * 26);
  });

  // 34: WOOL
  fillTile(img, TileId.WOOL, (x, y) => {
    const weave = ((x + y) % 2 === 0 ? 6 : -6) + (hash2(x, y, 341) - 0.5) * 14;
    return varyColor(232, 232, 228, weave);
  });

  // 35: NETHERITE_BLOCK
  fillTile(img, TileId.NETHERITE_BLOCK, (x, y) => {
    const border = x === 0 || y === 0 || x === 15 || y === 15;
    if (border) return [42, 36, 44, 255];
    const plate = (x === 7 || y === 7) ? -14 : 0;
    return varyColor(68, 62, 70, plate + (hash2(x, y, 351) - 0.5) * 18);
  });

  ctx.putImageData(img, 0, 0);

  // Generate 10-stage mining crack overlay textures (0..9)
  const crackTextures: THREE.CanvasTexture[] = [];
  for (let stage = 0; stage < 10; stage++) {
    const c = document.createElement('canvas');
    c.width = TILE_SIZE;
    c.height = TILE_SIZE;
    const cctx = c.getContext('2d')!;
    cctx.clearRect(0, 0, TILE_SIZE, TILE_SIZE);

    // Deterministic branching fracture paths expanding outward from center with stage
    const rays = 4 + Math.floor(stage * 0.9);
    const maxLen = 2 + stage * 1.1;
    cctx.fillStyle = `rgba(12, 12, 14, ${0.42 + stage * 0.055})`;
    for (let r = 0; r < rays; r++) {
      let cx = 7.5;
      let cy = 7.5;
      let angle = (r / rays) * Math.PI * 2 + (hash2(r, 3, 901) - 0.5) * 0.6;
      for (let step = 0; step < maxLen; step++) {
        const px = Math.floor(cx);
        const py = Math.floor(cy);
        if (px >= 0 && px < 16 && py >= 0 && py < 16) {
          cctx.fillRect(px, py, 1, 1);
          if (stage >= 6 && step < maxLen * 0.5) {
            cctx.fillRect(Math.min(15, px + 1), py, 1, 1);
          }
        }
        angle += (hash2(r, step, 905) - 0.5) * 0.85;
        cx += Math.cos(angle);
        cy += Math.sin(angle);
      }
    }
    // Also copy into atlas tile CRACK_0 + stage for completeness
    const tileId = TileId.CRACK_0 + stage;
    const tx = (tileId % ATLAS_TILES_X) * TILE_SIZE;
    const ty = Math.floor(tileId / ATLAS_TILES_X) * TILE_SIZE;
    ctx.drawImage(c, tx, ty);

    const tex = new THREE.CanvasTexture(c);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.colorSpace = THREE.SRGBColorSpace;
    crackTextures.push(tex);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.flipY = false;
  texture.needsUpdate = true;

  cachedAtlas = { canvas, texture, crackTextures };
  return cachedAtlas;
}

// ---------- Procedural Item & Block UI Icon Cache ----------

const iconCache = new Map<string, string>();
const iconCanvasCache = new Map<string, HTMLCanvasElement>();

const TIER_COLORS: Record<string, [string, string]> = {
  wood: ['#9e7442', '#73512a'],
  stone: ['#9a9a9e', '#6f6f74'],
  copper: ['#d47742', '#9e5128'],
  iron: ['#d8dde2', '#9ea6ae'],
  gold: ['#f6cf3e', '#c6931e'],
  diamond: ['#53e4ea', '#25a7b4'],
  netherite: ['#534c56', '#2e2932'],
};

function drawPixelGrid(ctx: CanvasRenderingContext2D, rows: string[], palette: Record<string, string>) {
  for (let y = 0; y < rows.length; y++) {
    const row = rows[y];
    for (let x = 0; x < row.length; x++) {
      const ch = row[x];
      const color = palette[ch];
      if (color) {
        ctx.fillStyle = color;
        ctx.fillRect(x * 2, y * 2, 2, 2);
      }
    }
  }
}

export function getItemIconUrl(itemId: string, blockId?: BlockId): string {
  const cached = iconCache.get(itemId);
  if (cached) return cached;
  const c = renderItemIconCanvas(itemId, blockId);
  const url = c.toDataURL();
  iconCache.set(itemId, url);
  return url;
}

export function renderItemIconCanvas(itemId: string, blockId?: BlockId): HTMLCanvasElement {
  const cached = iconCanvasCache.get(itemId);
  if (cached) return cached;

  const atlas = getProceduralAtlas();
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 32;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;

  if (blockId !== undefined && blockId !== BlockId.AIR) {
    const def = BLOCK_DEFS[blockId];
    if (def.shape === 'torch') {
      // Torch icon
      ctx.fillStyle = '#7c552b';
      ctx.fillRect(14, 12, 4, 18);
      ctx.fillStyle = '#ff9d22';
      ctx.fillRect(12, 6, 8, 6);
      ctx.fillStyle = '#fff08c';
      ctx.fillRect(14, 4, 4, 5);
    } else {
      // Crisp mini isometric 3-face cube preview sampled from the procedural atlas!
      const drawTile = (tileId: TileId, dx: number, dy: number, dw: number, dh: number, shade: number) => {
        const sx = (tileId % ATLAS_TILES_X) * TILE_SIZE;
        const sy = Math.floor(tileId / ATLAS_TILES_X) * TILE_SIZE;
        ctx.save();
        ctx.drawImage(atlas.canvas, sx, sy, TILE_SIZE, TILE_SIZE, dx, dy, dw, dh);
        if (shade < 1) {
          ctx.fillStyle = `rgba(0,0,0,${(1 - shade).toFixed(2)})`;
          ctx.fillRect(dx, dy, dw, dh);
        }
        ctx.restore();
      };

      // Top face (diamond skew)
      ctx.save();
      ctx.translate(16, 4);
      ctx.transform(0.86, 0.43, -0.86, 0.43, 0, 0);
      drawTile(def.faces.top, 0, 0, 14, 14, 1.0);
      ctx.restore();

      // Left face
      ctx.save();
      ctx.translate(4, 10);
      ctx.transform(0.86, 0.43, 0, 1.0, 0, 0);
      drawTile(def.faces.south, 0, 0, 14, 14, 0.82);
      ctx.restore();

      // Right face
      ctx.save();
      ctx.translate(16, 16);
      ctx.transform(0.86, -0.43, 0, 1.0, 0, 0);
      drawTile(def.faces.east, 0, 0, 14, 14, 0.66);
      ctx.restore();
    }
    iconCanvasCache.set(itemId, c);
    return c;
  }

  // Tool icons: tool:<tier>_<kind>
  const toolMatch = /^tool:(wood|stone|copper|iron|gold|diamond|netherite)_(pickaxe|axe|shovel|sword)$/.exec(itemId);
  if (toolMatch) {
    const [, tier, kind] = toolMatch;
    const [head, dark] = TIER_COLORS[tier];
    const pal: Record<string, string> = {
      H: head,
      D: dark,
      S: '#8a5c32',
      K: '#5d3b1e',
    };
    if (kind === 'pickaxe') {
      drawPixelGrid(ctx, [
        '................',
        '....HHHHHHH.....',
        '...HDDDDDDHH....',
        '..........DHH...',
        '.........S.DH...',
        '........SK..H...',
        '.......SK.......',
        '......SK........',
        '.....SK.........',
        '....SK..........',
        '...SK...........',
        '..SK............',
        '.SK.............',
        '.K..............',
        '................',
        '................',
      ], pal);
    } else if (kind === 'axe') {
      drawPixelGrid(ctx, [
        '................',
        '.......HHHH.....',
        '......HDDDDH....',
        '.....HDDDDDH....',
        '.....HDDDHH.....',
        '......HHSH......',
        '.......SK.......',
        '......SK........',
        '.....SK.........',
        '....SK..........',
        '...SK...........',
        '..SK............',
        '.SK.............',
        '.K..............',
        '................',
        '................',
      ], pal);
    } else if (kind === 'shovel') {
      drawPixelGrid(ctx, [
        '................',
        '..........HHH...',
        '.........HHDHH..',
        '.........HDDHH..',
        '........SHHHH...',
        '.......SK.......',
        '......SK........',
        '.....SK.........',
        '....SK..........',
        '...SK...........',
        '..SK............',
        '.SK.............',
        '.K..............',
        '................',
        '................',
        '................',
      ], pal);
    } else {
      drawPixelGrid(ctx, [
        '................',
        '............HH..',
        '...........HDH..',
        '..........HDH...',
        '.........HDH....',
        '........HDH.....',
        '.......HDH......',
        '......HDH.......',
        '...D.HDH........',
        '....DHH.........',
        '...SKD..........',
        '..SK..D.........',
        '.SK.............',
        '.K..............',
        '................',
        '................',
      ], pal);
    }
    iconCanvasCache.set(itemId, c);
    return c;
  }

  // Material & food icons
  const materialSprites: Record<string, { rows: string[]; pal: Record<string, string> }> = {
    'item:stick': {
      rows: [
        '................',
        '............S...',
        '...........SK...',
        '..........SK....',
        '.........SK.....',
        '........SK......',
        '.......SK.......',
        '......SK........',
        '.....SK.........',
        '....SK..........',
        '...SK...........',
        '..SK............',
        '..K.............',
        '................',
        '................',
        '................',
      ],
      pal: { S: '#9c6e3b', K: '#694520' },
    },
    'item:coal': {
      rows: [
        '................',
        '................',
        '.....CCCC.......',
        '....CGGGGCC.....',
        '...CGGCCCCGC....',
        '...CGCCCCCC.....',
        '...CCCCGCCCC....',
        '....CCCCCCCC....',
        '.....CCCCCC.....',
        '......CCCC......',
        '................',
        '................',
        '................',
        '................',
        '................',
        '................',
      ],
      pal: { C: '#26262b', G: '#4a4a54' },
    },
    'item:raw_copper': {
      rows: [
        '................',
        '.....OOOO.......',
        '...OOOHHOOO.....',
        '..OOGGHOOHOO....',
        '..OOGOOOOOO.....',
        '...OOOOOGOO.....',
        '....OOOOOO......',
        '.....OOOO.......',
        '................',
      ],
      pal: { O: '#c96b3b', H: '#e89862', G: '#5fb48f' },
    },
    'item:raw_iron': {
      rows: [
        '................',
        '.....OOOO.......',
        '...OOOHHOOO.....',
        '..OODDOOOHOO....',
        '..OODDOOOOO.....',
        '...OOOOODOO.....',
        '....OOOOOO......',
        '.....OOOO.......',
        '................',
      ],
      pal: { O: '#c69e7c', H: '#ebd1ba', D: '#8c6b50' },
    },
    'item:raw_gold': {
      rows: [
        '................',
        '.....OOOO.......',
        '...OOOHHOOO.....',
        '..OODDOOOHOO....',
        '..OODDOOOOO.....',
        '...OOOOODOO.....',
        '....OOOOOO......',
        '.....OOOO.......',
        '................',
      ],
      pal: { O: '#e3b229', H: '#fff08a', D: '#a87612' },
    },
    'item:copper_ingot': {
      rows: [
        '................',
        '................',
        '......HHHHH.....',
        '....HHMMMMMH....',
        '...HMMDDDDDM....',
        '..HMMDDDDDDM....',
        '..HDDDDDDDD.....',
        '...DDDDDD.......',
        '................',
      ],
      pal: { H: '#f4a572', M: '#d4743e', D: '#934820' },
    },
    'item:iron_ingot': {
      rows: [
        '................',
        '................',
        '......HHHHH.....',
        '....HHMMMMMH....',
        '...HMMDDDDDM....',
        '..HMMDDDDDDM....',
        '..HDDDDDDDD.....',
        '...DDDDDD.......',
        '................',
      ],
      pal: { H: '#ffffff', M: '#d2d7de', D: '#8b939e' },
    },
    'item:gold_ingot': {
      rows: [
        '................',
        '................',
        '......HHHHH.....',
        '....HHMMMMMH....',
        '...HMMDDDDDM....',
        '..HMMDDDDDDM....',
        '..HDDDDDDDD.....',
        '...DDDDDD.......',
        '................',
      ],
      pal: { H: '#fff699', M: '#f4c830', D: '#b48212' },
    },
    'item:diamond': {
      rows: [
        '................',
        '......DDDD......',
        '....DDHHHDDD....',
        '...DHHLLLLHDD...',
        '...DHLLLLLLDD...',
        '....DLLLLLDD....',
        '.....DLLLDD.....',
        '......DLDD......',
        '.......DD.......',
      ],
      pal: { H: '#d8ffff', L: '#5debf2', D: '#1da0af' },
    },
    'item:netherite_ingot': {
      rows: [
        '................',
        '................',
        '......HHHHH.....',
        '....HHMMMMMH....',
        '...HMMDDDDDM....',
        '..HMMDDDDDDM....',
        '..HDDDDDDDD.....',
        '...DDDDDD.......',
        '................',
      ],
      pal: { H: '#7a707e', M: '#514955', D: '#2c2630' },
    },
    'item:raw_beef': {
      rows: [
        '................',
        '....RRRRRR......',
        '...RFFRRRWR.....',
        '..RRFFRRRRWR....',
        '..RRRRRRRRR.....',
        '...RRRRRRR......',
        '....RRRRR.......',
        '................',
      ],
      pal: { R: '#bf3434', F: '#e56f6f', W: '#f4dcdc' },
    },
    'item:cooked_beef': {
      rows: [
        '................',
        '....BBBBBB......',
        '...BHHBBBDB.....',
        '..BBHHBBBBDB....',
        '..BBBBBBBBB.....',
        '...BBBBBBB......',
        '....BBBBB.......',
        '................',
      ],
      pal: { B: '#7b4122', H: '#a86438', D: '#4f2612' },
    },
    'item:raw_pork': {
      rows: [
        '................',
        '....PPPPPP......',
        '...PHHPPPPW.....',
        '..PPHHPPPPPW....',
        '..PPPPPPPPP.....',
        '...PPPPPPP......',
        '....PPPPP.......',
        '................',
      ],
      pal: { P: '#e88b8b', H: '#f7b2b2', W: '#ffe4e4' },
    },
    'item:cooked_pork': {
      rows: [
        '................',
        '....BBBBBB......',
        '...BHHBBBBW.....',
        '..BBHHBBBBBW....',
        '..BBBBBBBBB.....',
        '...BBBBBBB......',
        '....BBBBB.......',
        '................',
      ],
      pal: { B: '#b87743', H: '#dfa164', W: '#eed3a7' },
    },
    'item:leather': {
      rows: [
        '................',
        '....LL..LL......',
        '...LLLLLLLL.....',
        '...LLHLLLLL.....',
        '....LLLLLL......',
        '...LLLLLLLL.....',
        '...LLL..LLL.....',
        '................',
      ],
      pal: { L: '#a25c30', H: '#c67d4a' },
    },
  };

  const sprite = materialSprites[itemId];
  if (sprite) {
    ctx.save();
    ctx.translate(0, 4);
    drawPixelGrid(ctx, sprite.rows, sprite.pal);
    ctx.restore();
  } else {
    ctx.fillStyle = '#c850c0';
    ctx.fillRect(4, 4, 24, 24);
  }

  iconCanvasCache.set(itemId, c);
  return c;
}
