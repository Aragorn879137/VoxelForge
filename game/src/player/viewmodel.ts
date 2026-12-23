import * as THREE from 'three';
import { BlockId, BLOCK_DEFS, TileId } from '../voxel/blocks';
import { ATLAS_TILES_X, getProceduralAtlas, renderItemIconCanvas, TILE_SIZE } from '../voxel/atlas';
import { getItemDef, ItemStack } from '../inventory/items';

const itemMeshCache = new Map<string, THREE.BufferGeometry>();

function makeTileMaterial(tileId: TileId, transparent = false): THREE.MeshLambertMaterial {
  const atlas = getProceduralAtlas();
  const c = document.createElement('canvas');
  c.width = TILE_SIZE;
  c.height = TILE_SIZE;
  const ctx = c.getContext('2d')!;
  const sx = (tileId % ATLAS_TILES_X) * TILE_SIZE;
  const sy = Math.floor(tileId / ATLAS_TILES_X) * TILE_SIZE;
  ctx.drawImage(atlas.canvas, sx, sy, TILE_SIZE, TILE_SIZE, 0, 0, TILE_SIZE, TILE_SIZE);

  const tex = new THREE.CanvasTexture(c);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;

  return new THREE.MeshLambertMaterial({
    map: tex,
    transparent,
    alphaTest: transparent ? 0.1 : 0,
  });
}

/**
 * Synchronously build a crisp 3D extruded voxel sprite mesh from any item's 32x32 procedural icon
 * (sampled at 16x16 pixel resolution) so tools, ingots, food, and materials appear immediately with real 3D thickness!
 */
function buildExtrudedItemMesh(itemId: string): THREE.Mesh {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const cached = itemMeshCache.get(itemId);
  if (cached) {
    return new THREE.Mesh(cached, mat);
  }

  const def = getItemDef(itemId);
  const srcCanvas = renderItemIconCanvas(itemId, def?.blockId);
  const srcCtx = srcCanvas.getContext('2d');
  const raw = srcCtx && typeof srcCtx.getImageData === 'function' ? srcCtx.getImageData(0, 0, 32, 32).data : null;

  if (!raw) {
    return new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.28, 0.04), mat);
  }

  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const pxSize = 0.025;
  const depth = 0.032;
  const halfD = depth * 0.5;

  const sampleAlpha = (x: number, y: number): number => {
    if (x < 0 || x >= 16 || y < 0 || y >= 16) return 0;
    return raw[((y * 2) * 32 + (x * 2)) * 4 + 3];
  };

  const isSolidPx = (x: number, y: number): boolean => sampleAlpha(x, y) > 40;

  const pushFace = (
    v0: [number, number, number],
    v1: [number, number, number],
    v2: [number, number, number],
    v3: [number, number, number],
    n: [number, number, number],
    r: number,
    g: number,
    b: number,
  ) => {
    const base = positions.length / 3;
    positions.push(...v0, ...v1, ...v2, ...v3);
    for (let i = 0; i < 4; i++) {
      normals.push(n[0], n[1], n[2]);
      colors.push(r, g, b);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };

  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      if (!isSolidPx(x, y)) continue;
      const idx = ((y * 2) * 32 + (x * 2)) * 4;
      const r = Math.pow(raw[idx] / 255, 2.2);
      const g = Math.pow(raw[idx + 1] / 255, 2.2);
      const b = Math.pow(raw[idx + 2] / 255, 2.2);

      const x0 = (x - 8) * pxSize;
      const x1 = x0 + pxSize;
      const y1 = (8 - y) * pxSize;
      const y0 = y1 - pxSize;

      // Front (+Z) & Back (-Z)
      pushFace([x0, y0, halfD], [x1, y0, halfD], [x1, y1, halfD], [x0, y1, halfD], [0, 0, 1], r, g, b);
      pushFace([x1, y0, -halfD], [x0, y0, -halfD], [x0, y1, -halfD], [x1, y1, -halfD], [0, 0, -1], r * 0.88, g * 0.88, b * 0.88);

      // Exposed extruded side edges
      if (!isSolidPx(x - 1, y)) {
        pushFace([x0, y0, -halfD], [x0, y0, halfD], [x0, y1, halfD], [x0, y1, -halfD], [-1, 0, 0], r * 0.76, g * 0.76, b * 0.76);
      }
      if (!isSolidPx(x + 1, y)) {
        pushFace([x1, y0, halfD], [x1, y0, -halfD], [x1, y1, -halfD], [x1, y1, halfD], [1, 0, 0], r * 0.76, g * 0.76, b * 0.76);
      }
      if (!isSolidPx(x, y - 1)) {
        pushFace([x0, y1, halfD], [x1, y1, halfD], [x1, y1, -halfD], [x0, y1, -halfD], [0, 1, 0], r * 0.95, g * 0.95, b * 0.95);
      }
      if (!isSolidPx(x, y + 1)) {
        pushFace([x0, y0, -halfD], [x1, y0, -halfD], [x1, y0, halfD], [x0, y0, halfD], [0, -1, 0], r * 0.68, g * 0.68, b * 0.68);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  itemMeshCache.set(itemId, geo);
  return new THREE.Mesh(geo, mat);
}

/**
 * First-person right-hand + held item/block/tool viewmodel attached to the camera.
 */
export class HeldItemViewmodel {
  readonly group = new THREE.Group();
  private armGroup = new THREE.Group();
  private itemHolder = new THREE.Group();
  private currentKey = '__empty__';
  private activeObject: THREE.Object3D | null = null;
  private equipTransition = 0;

  constructor() {
    // Classic blocky right arm + sleeve
    const armGeo = new THREE.BoxGeometry(0.18, 0.18, 0.56);
    const skinMat = new THREE.MeshLambertMaterial({ color: 0xd8a882 });
    const arm = new THREE.Mesh(armGeo, skinMat);
    arm.position.set(0.38, -0.34, -0.52);
    arm.rotation.set(0.24, -0.22, 0.08);
    this.armGroup.add(arm);

    const sleeveGeo = new THREE.BoxGeometry(0.195, 0.195, 0.22);
    const sleeveMat = new THREE.MeshLambertMaterial({ color: 0x2f7c8a });
    const sleeve = new THREE.Mesh(sleeveGeo, sleeveMat);
    sleeve.position.set(0.42, -0.38, -0.32);
    sleeve.rotation.set(0.24, -0.22, 0.08);
    this.armGroup.add(sleeve);

    this.group.add(this.armGroup);
    this.group.add(this.itemHolder);
  }

  setHeldItem(stack: ItemStack | null) {
    const key = stack ? stack.itemId : '__empty__';
    if (key === this.currentKey) return;
    this.currentKey = key;
    this.equipTransition = 1.0;

    if (this.activeObject) {
      this.itemHolder.remove(this.activeObject);
      this.activeObject = null;
    }

    if (!stack) {
      this.armGroup.visible = true;
      return;
    }

    const def = getItemDef(stack.itemId);
    if (!def) {
      this.armGroup.visible = true;
      return;
    }

    // Hide bare arm when holding a prominent 3D block or tool (keep subtle wrist feel)
    this.armGroup.visible = false;

    if (def.blockId !== undefined && def.blockId !== BlockId.AIR) {
      const bdef = BLOCK_DEFS[def.blockId];
      if (bdef.shape === 'torch') {
        const torchGroup = new THREE.Group();
        const stick = new THREE.Mesh(
          new THREE.BoxGeometry(0.065, 0.34, 0.065),
          makeTileMaterial(TileId.TORCH_SIDE),
        );
        const flame = new THREE.Mesh(
          new THREE.BoxGeometry(0.072, 0.075, 0.072),
          new THREE.MeshBasicMaterial({ color: 0xffe478 }),
        );
        flame.position.y = 0.18;
        torchGroup.add(stick, flame);
        torchGroup.position.set(0.36, -0.26, -0.56);
        torchGroup.rotation.set(0.18, -0.3, 0.14);
        this.activeObject = torchGroup;
      } else {
        // Real 6-face textured 3D voxel block cube!
        // BoxGeometry material order: +X, -X, +Y, -Y, +Z, -Z
        const transparent = bdef.translucent;
        const mats = [
          makeTileMaterial(bdef.faces.east, transparent),
          makeTileMaterial(bdef.faces.west, transparent),
          makeTileMaterial(bdef.faces.top, transparent),
          makeTileMaterial(bdef.faces.bottom, transparent),
          makeTileMaterial(bdef.faces.south, transparent),
          makeTileMaterial(bdef.faces.north, transparent),
        ];
        const blockMesh = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.27, 0.27), mats);
        blockMesh.position.set(0.38, -0.29, -0.56);
        blockMesh.rotation.set(0.18, -0.68, 0.06);
        this.activeObject = blockMesh;
      }
    } else {
      // 3D extruded pixel-art tool / ingot / food item!
      const itemMesh = buildExtrudedItemMesh(stack.itemId);
      if (def.toolCategory) {
        // Classic Minecraft first-person tool hold angle (handle down-right, head forward-up)
        itemMesh.position.set(0.40, -0.25, -0.56);
        itemMesh.rotation.set(0.12, -1.08, -0.18);
        itemMesh.scale.setScalar(1.08);
      } else {
        itemMesh.position.set(0.38, -0.28, -0.56);
        itemMesh.rotation.set(0.14, -0.62, 0.05);
        itemMesh.scale.setScalar(0.92);
      }
      this.activeObject = itemMesh;
    }

    if (this.activeObject) {
      this.itemHolder.add(this.activeObject);
    }
  }

  update(dt: number, swingProgress: number, bobPhase: number) {
    if (this.equipTransition > 0) {
      this.equipTransition = Math.max(0, this.equipTransition - dt * 5.2);
    }

    const swing = Math.sin(swingProgress * Math.PI);
    const equipDrop = this.equipTransition * this.equipTransition * 0.28;
    const bobX = Math.cos(bobPhase) * 0.022;
    const bobY = Math.abs(Math.sin(bobPhase)) * 0.024;

    this.group.position.set(
      bobX - swing * 0.16,
      -bobY - equipDrop - swing * 0.07,
      -swing * 0.14,
    );
    this.group.rotation.set(
      -swing * 0.88,
      swing * 0.38,
      swing * 0.22,
    );
  }

  dispose() {
    this.group.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (m.geometry && !Array.from(itemMeshCache.values()).includes(m.geometry)) {
        m.geometry.dispose();
      }
      if (m.material) {
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of mats) mat.dispose();
      }
    });
  }
}
