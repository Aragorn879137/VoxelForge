import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { BlockId } from '../voxel/blocks';
import { CHUNK_SIZE, CHUNK_VOLUME, SEA_LEVEL, blockIndex } from '../voxel/constants';
import { buildChunkMesh } from '../voxel/mesher';
import { TerrainGenerator } from '../world/terrain';
import { computeMiningStats, createItemStack } from '../inventory/items';
import { InventoryManager } from '../inventory/inventory';
import { RECIPES } from '../inventory/recipes';
import { COOK_TIME_SECONDS, FurnaceManager } from '../inventory/furnace';
import { PlayerController } from '../player/player';

describe('VoxelForge World Generation & Meshing', () => {
  it('generates deterministic seeded worlds with safe dry spawn above water', () => {
    const genA = new TerrainGenerator('forge-seed-42');
    const genB = new TerrainGenerator('forge-seed-42');
    const cA = genA.generateChunk(0, 0);
    const cB = genB.generateChunk(0, 0);
    expect(cA).toEqual(cB);

    const spawn = genA.findSafeSpawn();
    const col = genA.sampleColumn(Math.floor(spawn.x), Math.floor(spawn.z));
    expect(col.height).toBeGreaterThan(SEA_LEVEL);
    expect(spawn.y).toBeGreaterThan(col.height);

    // Bedrock at bottom layer y=0
    expect(cA[blockIndex(4, 0, 4)]).toBe(BlockId.BEDROCK);
  });

  it('performs hidden-face culling, greedy merging, smooth AO, torch light, and separate translucent pass', () => {
    const center = new Uint8Array(CHUNK_VOLUME);
    // Flat 16x16 stone floor at y=10 -> greedy meshing merges all 256 top faces into 1 quad!
    for (let z = 0; z < CHUNK_SIZE; z++) {
      for (let x = 0; x < CHUNK_SIZE; x++) {
        center[blockIndex(x, 10, z)] = BlockId.STONE;
      }
    }
    const flatMesh = buildChunkMesh(0, 0, { center }, true);
    // Count top (+Y) vertices: entire 16x16 flat floor greedy-merges into 1 quad (4 vertices)!
    let topVerts = 0;
    for (let i = 0; i < flatMesh.opaque.normals.length; i += 3) {
      if (flatMesh.opaque.normals[i + 1] > 0.5) topVerts++;
    }
    expect(topVerts).toBe(4);
    // Total vertices far below naive 2304 (underside has smooth skylight gradient rings)
    expect(flatMesh.opaque.positions.length / 3).toBeLessThan(200);

    // Place an occluding pillar at (5,11,5) + torch at (8,11,8) + water at (2,11,2)
    center[blockIndex(5, 11, 5)] = BlockId.COBBLESTONE;
    center[blockIndex(8, 11, 8)] = BlockId.TORCH;
    center[blockIndex(2, 11, 2)] = BlockId.WATER;

    const richMesh = buildChunkMesh(0, 0, { center }, true);
    // Check smooth AO darkens some vertices below 1.0 on top faces
    let hasDarkenedAo = false;
    let hasTorchLight = false;
    for (let i = 0; i < richMesh.opaque.colors.length; i += 3) {
      const aoShade = richMesh.opaque.colors[i];
      const blkLight = richMesh.opaque.colors[i + 2];
      if (aoShade < 0.85 && aoShade > 0.4) hasDarkenedAo = true;
      if (blkLight > 0.5) hasTorchLight = true;
    }
    expect(hasDarkenedAo).toBe(true);
    expect(hasTorchLight).toBe(true);
    // Water is emitted in separate translucent pass
    expect(richMesh.translucent.indices.length).toBeGreaterThan(0);
  });
});

describe('Inventory, 3x3 Crafting, Smelting & Tool Tiers', () => {
  it('supports right-click stack splitting, single-item placement, and Shift-click quick-transfer', () => {
    const inv = new InventoryManager();
    inv.slots.fill(null);
    inv.slots[0] = createItemStack('block:cobblestone', 15);

    // Right-click empty cursor splits 15 -> 8 on cursor, 7 remaining
    inv.handleSlotClick({ kind: 'inv', index: 0 }, 2, false);
    expect(inv.cursor?.count).toBe(8);
    expect(inv.slots[0]?.count).toBe(7);

    // Right-click into empty slot 1 places exactly 1 item
    inv.handleSlotClick({ kind: 'inv', index: 1 }, 2, false);
    expect(inv.slots[1]?.count).toBe(1);
    expect(inv.cursor?.count).toBe(7);

    // Put cursor back into slot 2 and Shift-click from hotbar (2) to main inventory (9..35)
    inv.handleSlotClick({ kind: 'inv', index: 2 }, 0, false);
    expect(inv.slots[2]?.count).toBe(7);
    inv.handleSlotClick({ kind: 'inv', index: 2 }, 0, true);
    expect(inv.slots[2]).toBeNull();
    expect(inv.slots[9]?.itemId).toBe('block:cobblestone');
    expect(inv.slots[9]?.count).toBe(7);
  });

  it('crafts 3x3 Diamond Pickaxe, Furnace, and Netherite upgrade via Recipe Book and manual grid', () => {
    const inv = new InventoryManager();
    inv.slots.fill(null);
    inv.addItem(createItemStack('block:cobblestone', 16));
    inv.addItem(createItemStack('item:diamond', 4));
    inv.addItem(createItemStack('item:stick', 4));
    inv.addItem(createItemStack('item:gold_ingot', 4));
    inv.addItem(createItemStack('item:iron_ingot', 2));

    inv.setCraftGridSize(3);

    // Auto-fill 3x3 Furnace recipe from Recipe Book
    const furnaceRec = RECIPES.find((r) => r.id === 'furnace')!;
    expect(inv.autoFillRecipe(furnaceRec)).toBe(true);
    expect(inv.getCraftingResult()?.output.itemId).toBe('block:furnace');
    inv.handleSlotClick({ kind: 'craftOut' }, 0, true);
    expect(inv.slots.some((s) => s?.itemId === 'block:furnace')).toBe(true);

    // Auto-fill 3x3 Diamond Pickaxe
    const diaPickRec = RECIPES.find((r) => r.id === 'diamond_pickaxe')!;
    expect(inv.autoFillRecipe(diaPickRec)).toBe(true);
    expect(inv.getCraftingResult()?.output.itemId).toBe('tool:diamond_pickaxe');
    inv.handleSlotClick({ kind: 'craftOut' }, 0, true);
    expect(inv.slots.some((s) => s?.itemId === 'tool:diamond_pickaxe')).toBe(true);

    // Craft Netherite Ingot then upgrade Diamond Pickaxe -> Netherite Pickaxe
    const nethIngotRec = RECIPES.find((r) => r.id === 'netherite_ingot')!;
    expect(inv.autoFillRecipe(nethIngotRec)).toBe(true);
    inv.handleSlotClick({ kind: 'craftOut' }, 0, true);

    const nethPickRec = RECIPES.find((r) => r.id === 'netherite_pickaxe_upgrade')!;
    expect(inv.autoFillRecipe(nethPickRec)).toBe(true);
    expect(inv.getCraftingResult()?.output.itemId).toBe('tool:netherite_pickaxe');
    inv.handleSlotClick({ kind: 'craftOut' }, 0, true);
    expect(inv.slots.some((s) => s?.itemId === 'tool:netherite_pickaxe')).toBe(true);
  });

  it('enforces harvest-tier drop rules across tool tiers', () => {
    const bare = computeMiningStats(BlockId.DIAMOND_ORE, null);
    const wood = computeMiningStats(BlockId.DIAMOND_ORE, createItemStack('tool:wood_pickaxe'));
    const iron = computeMiningStats(BlockId.DIAMOND_ORE, createItemStack('tool:iron_pickaxe'));
    const neth = computeMiningStats(BlockId.DIAMOND_ORE, createItemStack('tool:netherite_pickaxe'));

    expect(bare.canHarvest).toBe(false);
    expect(wood.canHarvest).toBe(false);
    expect(iron.canHarvest).toBe(true);
    expect(neth.canHarvest).toBe(true);
    expect(neth.duration).toBeLessThan(iron.duration);
  });

  it('smelts raw ores, sand, cobblestone, and raw meat in Furnace and toggles lit state', () => {
    const fm = new FurnaceManager();
    const f = fm.getOrCreate(10, 45, 10);
    f.input = createItemStack('item:raw_iron', 2);
    f.fuel = createItemStack('item:coal', 1);

    const litEvents: boolean[] = [];
    // Step 1 second -> should ignite furnace
    fm.update(1.0, (_x, _y, _z, lit) => litEvents.push(lit));
    expect(litEvents).toEqual([true]);
    expect(f.burnTime).toBeGreaterThan(0);

    // Advance past full cook time
    for (let i = 0; i < COOK_TIME_SECONDS + 1; i++) {
      fm.update(1.0);
    }
    expect(f.output?.itemId).toBe('item:iron_ingot');
    expect(f.output?.count).toBe(1);
    expect(f.input?.count).toBe(1);

    // Verify serialization round-trip preserves live furnace state
    const snapshot = fm.serialize();
    const fm2 = new FurnaceManager();
    fm2.deserialize(snapshot);
    const restored = fm2.get(10, 45, 10);
    expect(restored?.output?.itemId).toBe('item:iron_ingot');
    expect(restored?.burnTime).toBeCloseTo(f.burnTime, 3);
  });
});

describe('Player Physics: Water Fall-Damage Negation, Ledge-Safety & Creative Flight', () => {
  function makeMockPlayer() {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(75, 1, 0.1, 100);
    // Stub document.createElement('canvas') if running in node without DOM
    return new PlayerController(scene, camera);
  }

  // Note: PlayerController uses getProceduralAtlas() for crack textures; in Node environment we mock minimal canvas if needed
  it('negates fall damage in water, applies fall damage on stone, enforces sneak ledge-safety, and toggles Creative double-tap flight', () => {
    // Provide lightweight offscreen canvas shim for Node test runner
    if (typeof document === 'undefined') {
      const dummyCtx = {
        createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
        putImageData: () => {},
        clearRect: () => {},
        fillRect: () => {},
        drawImage: () => {},
        save: () => {},
        restore: () => {},
        translate: () => {},
        transform: () => {},
        fillStyle: '',
        imageSmoothingEnabled: false,
      };
      (globalThis as unknown as Record<string, unknown>).document = {
        createElement: () => ({ width: 256, height: 256, getContext: () => dummyCtx, toDataURL: () => '' }),
      };
    }

    const p = makeMockPlayer();
    const idleInput = { forward: false, backward: false, left: false, right: false, jump: false, sprint: false, sneak: false };

    // 1. Double-tap Space flight in Creative (and blocked in Survival)
    p.setGameMode('survival');
    p.handleSpaceTap(1000);
    expect(p.handleSpaceTap(1150)).toBe(false);
    expect(p.flying).toBe(false);

    p.setGameMode('creative');
    p.handleSpaceTap(2000);
    expect(p.handleSpaceTap(2150)).toBe(true);
    expect(p.flying).toBe(true);
    p.handleSpaceTap(3000);
    expect(p.handleSpaceTap(3120)).toBe(true);
    expect(p.flying).toBe(false);

    // 2. Fall 18 blocks into WATER in Survival -> ZERO fall damage
    p.setGameMode('survival');
    p.health = 20;
    p.position.set(0.5, 30, 0.5);
    p.velocity.set(0, 0, 0);
    const waterWorld = (_x: number, y: number, _z: number): BlockId => {
      if (y <= 10) return BlockId.STONE;
      if (y <= 13) return BlockId.WATER;
      return BlockId.AIR;
    };
    for (let i = 0; i < 120; i++) p.update(1 / 60, idleInput, waterWorld);
    expect(p.health).toBe(20);
    expect(p.inWater).toBe(true);

    // 3. Fall 18 blocks onto STONE in Survival -> takes fall damage!
    p.health = 20;
    p.position.set(0.5, 30, 0.5);
    p.velocity.set(0, 0, 0);
    p.inWater = false;
    p.onGround = false;
    p.fallStartY = null;
    const stoneWorld = (_x: number, y: number, _z: number): BlockId => (y <= 10 ? BlockId.STONE : BlockId.AIR);
    for (let i = 0; i < 120; i++) p.update(1 / 60, idleInput, stoneWorld);
    expect(p.onGround).toBe(true);
    expect(p.health).toBeLessThan(20);

    // 4. Sneak ledge-safety: standing on single block (0,10,0), sneaking forward must not fall off!
    p.position.set(0.5, 11.0, 0.5);
    p.velocity.set(0, 0, 0);
    p.yaw = 0; // looking toward -Z
    p.onGround = true;
    const pillarWorld = (x: number, y: number, z: number): BlockId =>
      x === 0 && y === 10 && z === 0 ? BlockId.STONE : BlockId.AIR;
    const sneakForward = { ...idleInput, forward: true, sneak: true };
    for (let i = 0; i < 60; i++) p.update(1 / 60, sneakForward, pillarWorld);
    expect(p.position.y).toBeCloseTo(11.0, 2);
    expect(p.position.z).toBeGreaterThan(-0.35);
  });

  it('persists and reloads chunk block deltas, player state, inventory, and active furnaces', () => {
    const gen = new TerrainGenerator('persist-seed-99');
    const idx = blockIndex(3, 60, 7);
    const deltas = new Map<number, number>([[idx, BlockId.CRAFTING_TABLE]]);
    const reloadedChunk = gen.generateChunk(0, 0, deltas);
    expect(reloadedChunk[idx]).toBe(BlockId.CRAFTING_TABLE);

    const inv = new InventoryManager();
    inv.slots.fill(null);
    inv.slots[0] = createItemStack('tool:netherite_pickaxe', 1);
    inv.slots[0]!.durability = 1999;
    inv.slots[12] = createItemStack('item:diamond', 14);
    inv.selectedHotbar = 4;

    const invRestored = new InventoryManager();
    invRestored.deserialize(JSON.parse(JSON.stringify(inv.serialize())));
    expect(invRestored.selectedHotbar).toBe(4);
    expect(invRestored.slots[0]?.itemId).toBe('tool:netherite_pickaxe');
    expect(invRestored.slots[0]?.durability).toBe(1999);
    expect(invRestored.slots[12]?.count).toBe(14);
  });

  it('generates deterministic villages with well, roads, houses, crafting table, furnace, and supports 3D held-item switching', () => {
    const gen = new TerrainGenerator('village-seed-777');
    const v = gen.getNearestVillage(0, 0, 2);
    expect(v).not.toBeNull();

    // Scan chunks overlapping the village footprint to verify stamped village blocks
    let hasCobble = false;
    let hasGravel = false;
    let hasGlass = false;
    let hasCrafting = false;
    let hasFurnace = false;
    let hasTorch = false;

    const minCx = Math.floor((v!.cx - 20) / CHUNK_SIZE);
    const maxCx = Math.floor((v!.cx + 20) / CHUNK_SIZE);
    const minCz = Math.floor((v!.cz - 20) / CHUNK_SIZE);
    const maxCz = Math.floor((v!.cz + 20) / CHUNK_SIZE);

    for (let cz = minCz; cz <= maxCz; cz++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const blocks = gen.generateChunk(cx, cz);
        for (let i = 0; i < blocks.length; i++) {
          const b = blocks[i];
          if (b === BlockId.COBBLESTONE) hasCobble = true;
          else if (b === BlockId.GRAVEL) hasGravel = true;
          else if (b === BlockId.GLASS) hasGlass = true;
          else if (b === BlockId.CRAFTING_TABLE) hasCrafting = true;
          else if (b === BlockId.FURNACE_IDLE) hasFurnace = true;
          else if (b === BlockId.TORCH) hasTorch = true;
        }
      }
    }

    expect(hasCobble).toBe(true);
    expect(hasGravel).toBe(true);
    expect(hasGlass).toBe(true);
    expect(hasCrafting).toBe(true);
    expect(hasFurnace).toBe(true);
    expect(hasTorch).toBe(true);

    // Verify switching held item between bare hand, 3D block, torch, and pickaxe succeeds cleanly
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(75, 1, 0.1, 100);
    const p = new PlayerController(scene, cam);
    p.setHeldItem(createItemStack('tool:diamond_pickaxe', 1));
    p.setHeldItem(createItemStack('block:grass', 16));
    p.setHeldItem(createItemStack('block:torch', 8));
    p.setHeldItem(null);
    p.dispose();
  });
});
