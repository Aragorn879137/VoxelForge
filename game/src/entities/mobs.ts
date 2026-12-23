import * as THREE from 'three';
import { BlockId, isBlockLiquid, isBlockSolid } from '../voxel/blocks';
import { Difficulty, SEA_LEVEL } from '../voxel/constants';
import { createItemStack, ItemStack } from '../inventory/items';

export type MobKind = 'cow' | 'sheep' | 'pig' | 'zombie' | 'villager';

interface MobEntity {
  id: number;
  kind: MobKind;
  hostile: boolean;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  yaw: number;
  health: number;
  maxHealth: number;
  hurtTimer: number;
  aiTimer: number;
  walkDirX: number;
  walkDirZ: number;
  isWalking: boolean;
  walkPhase: number;
  attackCooldown: number;
  onGround: boolean;
  radius: number;
  height: number;
  root: THREE.Group;
  headPivot: THREE.Group;
  limbs: THREE.Group[];
  materials: THREE.MeshLambertMaterial[];
  baseColors: number[];
}

function makePart(
  w: number,
  h: number,
  d: number,
  color: number,
  materials: THREE.MeshLambertMaterial[],
  baseColors: number[],
): THREE.Mesh {
  const mat = new THREE.MeshLambertMaterial({ color });
  materials.push(mat);
  baseColors.push(color);
  return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
}

function buildQuadruped(
  kind: 'cow' | 'sheep' | 'pig',
): {
  root: THREE.Group;
  headPivot: THREE.Group;
  limbs: THREE.Group[];
  materials: THREE.MeshLambertMaterial[];
  baseColors: number[];
  height: number;
} {
  const root = new THREE.Group();
  const materials: THREE.MeshLambertMaterial[] = [];
  const baseColors: number[] = [];

  const bodyColor = kind === 'cow' ? 0x4f392a : kind === 'sheep' ? 0xeaeae6 : 0xf09ea8;
  const headColor = kind === 'cow' ? 0x5c4332 : kind === 'sheep' ? 0xd8c4b0 : 0xf2a8b2;
  const legColor = kind === 'cow' ? 0x3b2a1f : kind === 'sheep' ? 0xc2ae9a : 0xdf8c96;
  const legLen = kind === 'pig' ? 0.36 : 0.52;
  const bodyH = kind === 'pig' ? 0.48 : 0.56;
  const bodyW = kind === 'sheep' ? 0.68 : 0.62;
  const bodyL = kind === 'pig' ? 0.92 : 1.06;

  // Body
  const body = makePart(bodyW, bodyH, bodyL, bodyColor, materials, baseColors);
  body.position.set(0, legLen + bodyH * 0.5, 0);
  root.add(body);

  // Cow spots
  if (kind === 'cow') {
    const spot = makePart(bodyW + 0.02, 0.24, 0.36, 0xe8e4dc, materials, baseColors);
    spot.position.set(0, legLen + bodyH * 0.58, -0.12);
    root.add(spot);
  }

  // Head pivot
  const headPivot = new THREE.Group();
  headPivot.position.set(0, legLen + bodyH * 0.72, bodyL * 0.5);
  const headSize = kind === 'pig' ? 0.44 : 0.46;
  const head = makePart(headSize, headSize, headSize, headColor, materials, baseColors);
  head.position.set(0, 0.04, headSize * 0.45);
  headPivot.add(head);

  // Eyes
  const eyeL = makePart(0.07, 0.07, 0.04, 0x161618, materials, baseColors);
  eyeL.position.set(-0.11, 0.1, headSize * 0.9);
  const eyeR = makePart(0.07, 0.07, 0.04, 0x161618, materials, baseColors);
  eyeR.position.set(0.11, 0.1, headSize * 0.9);
  headPivot.add(eyeL, eyeR);

  // Snout / horns
  if (kind === 'pig') {
    const snout = makePart(0.22, 0.15, 0.1, 0xd87c8a, materials, baseColors);
    snout.position.set(0, -0.04, headSize * 0.95);
    headPivot.add(snout);
  } else if (kind === 'cow') {
    const hornL = makePart(0.07, 0.16, 0.07, 0xd6cfc2, materials, baseColors);
    hornL.position.set(-0.22, 0.25, headSize * 0.35);
    const hornR = makePart(0.07, 0.16, 0.07, 0xd6cfc2, materials, baseColors);
    hornR.position.set(0.22, 0.25, headSize * 0.35);
    headPivot.add(hornL, hornR);
  }
  root.add(headPivot);

  // 4 Articulated Legs
  const limbs: THREE.Group[] = [];
  const legOffsets: [number, number][] = [
    [-bodyW * 0.32, bodyL * 0.34],
    [bodyW * 0.32, bodyL * 0.34],
    [-bodyW * 0.32, -bodyL * 0.34],
    [bodyW * 0.32, -bodyL * 0.34],
  ];
  for (const [lx, lz] of legOffsets) {
    const pivot = new THREE.Group();
    pivot.position.set(lx, legLen, lz);
    const leg = makePart(0.18, legLen, 0.18, legColor, materials, baseColors);
    leg.position.set(0, -legLen * 0.5, 0);
    pivot.add(leg);
    root.add(pivot);
    limbs.push(pivot);
  }

  return { root, headPivot, limbs, materials, baseColors, height: legLen + bodyH + 0.35 };
}

function buildZombie(): {
  root: THREE.Group;
  headPivot: THREE.Group;
  limbs: THREE.Group[];
  materials: THREE.MeshLambertMaterial[];
  baseColors: number[];
  height: number;
} {
  const root = new THREE.Group();
  const materials: THREE.MeshLambertMaterial[] = [];
  const baseColors: number[] = [];

  const skin = 0x527a44;
  const shirt = 0x2f6c7a;
  const pants = 0x353b6e;

  // Torso
  const torso = makePart(0.5, 0.68, 0.26, shirt, materials, baseColors);
  torso.position.set(0, 1.04, 0);
  root.add(torso);

  // Head
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 1.38, 0);
  const head = makePart(0.46, 0.46, 0.46, skin, materials, baseColors);
  head.position.set(0, 0.23, 0);
  const eyeL = makePart(0.08, 0.06, 0.04, 0x161618, materials, baseColors);
  eyeL.position.set(-0.11, 0.25, 0.23);
  const eyeR = makePart(0.08, 0.06, 0.04, 0x161618, materials, baseColors);
  eyeR.position.set(0.11, 0.25, 0.23);
  headPivot.add(head, eyeL, eyeR);
  root.add(headPivot);

  const limbs: THREE.Group[] = [];
  // Legs (indices 0, 1)
  for (const lx of [-0.14, 0.14]) {
    const legPivot = new THREE.Group();
    legPivot.position.set(lx, 0.7, 0);
    const leg = makePart(0.22, 0.7, 0.22, pants, materials, baseColors);
    leg.position.set(0, -0.35, 0);
    legPivot.add(leg);
    root.add(legPivot);
    limbs.push(legPivot);
  }
  // Outstretched zombie arms (indices 2, 3)
  for (const ax of [-0.36, 0.36]) {
    const armPivot = new THREE.Group();
    armPivot.position.set(ax, 1.32, 0);
    armPivot.rotation.x = -Math.PI * 0.46;
    const arm = makePart(0.2, 0.66, 0.2, skin, materials, baseColors);
    arm.position.set(0, -0.3, 0);
    armPivot.add(arm);
    root.add(armPivot);
    limbs.push(armPivot);
  }

  return { root, headPivot, limbs, materials, baseColors, height: 1.85 };
}

function buildVillager(): {
  root: THREE.Group;
  headPivot: THREE.Group;
  limbs: THREE.Group[];
  materials: THREE.MeshLambertMaterial[];
  baseColors: number[];
  height: number;
} {
  const root = new THREE.Group();
  const materials: THREE.MeshLambertMaterial[] = [];
  const baseColors: number[] = [];

  const skin = 0xc5926e;
  const robePalette = [0x6e472b, 0x3b6e3c, 0x7c3434, 0x4b537a];
  const robe = robePalette[Math.floor(Math.random() * robePalette.length)];
  const trim = 0x452b18;

  // Robe body
  const torso = makePart(0.5, 0.78, 0.3, robe, materials, baseColors);
  torso.position.set(0, 1.0, 0);
  root.add(torso);

  // Classic folded villager arms across chest
  const foldedArms = makePart(0.68, 0.22, 0.24, robe, materials, baseColors);
  foldedArms.position.set(0, 1.12, 0.16);
  root.add(foldedArms);

  // Tall villager head with iconic nose & brow
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 1.4, 0);
  const head = makePart(0.44, 0.56, 0.44, skin, materials, baseColors);
  head.position.set(0, 0.28, 0);
  const brow = makePart(0.42, 0.06, 0.05, 0x4a3122, materials, baseColors);
  brow.position.set(0, 0.36, 0.225);
  const eyeL = makePart(0.08, 0.07, 0.04, 0x267542, materials, baseColors);
  eyeL.position.set(-0.11, 0.28, 0.225);
  const eyeR = makePart(0.08, 0.07, 0.04, 0x267542, materials, baseColors);
  eyeR.position.set(0.11, 0.28, 0.225);
  const nose = makePart(0.12, 0.22, 0.14, 0xb4805c, materials, baseColors);
  nose.position.set(0, 0.18, 0.26);
  headPivot.add(head, brow, eyeL, eyeR, nose);
  root.add(headPivot);

  // 2 articulated legs
  const limbs: THREE.Group[] = [];
  for (const lx of [-0.14, 0.14]) {
    const legPivot = new THREE.Group();
    legPivot.position.set(lx, 0.62, 0);
    const leg = makePart(0.2, 0.62, 0.2, trim, materials, baseColors);
    leg.position.set(0, -0.31, 0);
    legPivot.add(leg);
    root.add(legPivot);
    limbs.push(legPivot);
  }

  return { root, headPivot, limbs, materials, baseColors, height: 1.95 };
}

export class MobManager {
  private mobs: MobEntity[] = [];
  private nextId = 1;
  private spawnTimer = 2.0;

  onMobDrop?: (stack: ItemStack, x: number, y: number, z: number) => void;
  onMobHurt?: () => void;
  onPlayerAttacked?: (damage: number) => void;

  constructor(private scene: THREE.Scene) {}

  spawnMob(kind: MobKind, x: number, y: number, z: number): MobEntity {
    const built =
      kind === 'zombie'
        ? buildZombie()
        : kind === 'villager'
          ? buildVillager()
          : buildQuadruped(kind);
    built.root.position.set(x, y, z);
    this.scene.add(built.root);

    const maxHealth = kind === 'zombie' || kind === 'villager' ? 16 : kind === 'cow' ? 10 : 8;
    const mob: MobEntity = {
      id: this.nextId++,
      kind,
      hostile: kind === 'zombie',
      position: new THREE.Vector3(x, y, z),
      velocity: new THREE.Vector3(),
      yaw: Math.random() * Math.PI * 2,
      health: maxHealth,
      maxHealth,
      hurtTimer: 0,
      aiTimer: 1 + Math.random() * 3,
      walkDirX: 0,
      walkDirZ: 0,
      isWalking: false,
      walkPhase: Math.random() * 10,
      attackCooldown: 0,
      onGround: false,
      radius: kind === 'zombie' || kind === 'villager' ? 0.36 : 0.46,
      ...built,
    };
    this.mobs.push(mob);
    return mob;
  }

  /**
   * Ray/cone attack check from player eye along lookDir within reach.
   */
  tryAttackMob(
    eyePos: THREE.Vector3,
    lookDir: THREE.Vector3,
    reach: number,
    damage: number,
  ): boolean {
    let best: MobEntity | null = null;
    let bestDist = reach;

    for (const mob of this.mobs) {
      const center = new THREE.Vector3(mob.position.x, mob.position.y + mob.height * 0.5, mob.position.z);
      const toMob = center.sub(eyePos);
      const proj = toMob.dot(lookDir);
      if (proj < 0 || proj > bestDist) continue;
      const perpSq = toMob.lengthSq() - proj * proj;
      const hitRad = mob.radius + 0.35;
      if (perpSq <= hitRad * hitRad) {
        best = mob;
        bestDist = proj;
      }
    }

    if (!best) return false;

    best.health -= damage;
    best.hurtTimer = 0.28;
    // Knockback away from player + hop
    const kx = best.position.x - eyePos.x;
    const kz = best.position.z - eyePos.z;
    const klen = Math.max(0.01, Math.hypot(kx, kz));
    best.velocity.x = (kx / klen) * 6.5;
    best.velocity.z = (kz / klen) * 6.5;
    best.velocity.y = 4.6;
    this.onMobHurt?.();

    if (best.health <= 0) {
      this.killMob(best);
    }
    return true;
  }

  private killMob(mob: MobEntity) {
    const { x, y, z } = mob.position;
    if (mob.kind === 'cow') {
      this.onMobDrop?.(createItemStack('item:raw_beef', 1 + Math.floor(Math.random() * 2)), x, y + 0.5, z);
      this.onMobDrop?.(createItemStack('item:leather', 1), x, y + 0.5, z);
    } else if (mob.kind === 'sheep') {
      this.onMobDrop?.(createItemStack('block:wool', 1), x, y + 0.5, z);
      this.onMobDrop?.(createItemStack('item:raw_pork', 1), x, y + 0.5, z);
    } else if (mob.kind === 'pig') {
      this.onMobDrop?.(createItemStack('item:raw_pork', 1 + Math.floor(Math.random() * 2)), x, y + 0.5, z);
    } else if (mob.kind === 'zombie') {
      this.onMobDrop?.(createItemStack(Math.random() > 0.7 ? 'item:iron_ingot' : 'item:coal', 1), x, y + 0.5, z);
    }
    this.removeMob(mob);
  }

  private removeMob(mob: MobEntity) {
    const idx = this.mobs.indexOf(mob);
    if (idx !== -1) this.mobs.splice(idx, 1);
    this.scene.remove(mob.root);
    mob.root.traverse((obj) => {
      if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
    });
    for (const mat of mob.materials) mat.dispose();
  }

  private findSurfaceY(
    wx: number,
    wz: number,
    getBlock: (x: number, y: number, z: number) => BlockId,
  ): number | null {
    for (let y = 110; y >= SEA_LEVEL + 1; y--) {
      const id = getBlock(wx, y, wz);
      if (isBlockLiquid(id)) return null;
      if (isBlockSolid(id)) {
        if (!isBlockSolid(getBlock(wx, y + 1, wz)) && !isBlockSolid(getBlock(wx, y + 2, wz))) {
          return y + 1;
        }
        return null;
      }
    }
    return null;
  }

  update(
    dt: number,
    playerPos: THREE.Vector3,
    isNight: boolean,
    difficulty: Difficulty,
    getBlock: (x: number, y: number, z: number) => BlockId,
    isChunkLoaded: (x: number, z: number) => boolean,
    nearestVillage?: { cx: number; cz: number } | null,
  ) {
    // Despawn hostiles on peaceful or far away
    for (let i = this.mobs.length - 1; i >= 0; i--) {
      const m = this.mobs[i];
      if (m.hostile && difficulty === 'peaceful') {
        this.removeMob(m);
        continue;
      }
      if (m.hostile && !isNight) {
        // Zombies burn away in daylight
        m.health -= dt * 3.5;
        m.hurtTimer = 0.15;
        if (m.health <= 0) {
          this.removeMob(m);
          continue;
        }
      }
      const dist = Math.hypot(m.position.x - playerPos.x, m.position.z - playerPos.z);
      if (dist > 78) {
        this.removeMob(m);
      }
    }

    // Periodic ambient spawning
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this.spawnTimer = 3.2;
      const passiveCount = this.mobs.filter((m) => !m.hostile && m.kind !== 'villager').length;
      const villagerCount = this.mobs.filter((m) => m.kind === 'villager').length;
      const hostileCount = this.mobs.filter((m) => m.hostile).length;

      const trySpawnKind = (kind: MobKind) => {
        const angle = Math.random() * Math.PI * 2;
        const r = 16 + Math.random() * 28;
        const wx = Math.floor(playerPos.x + Math.cos(angle) * r);
        const wz = Math.floor(playerPos.z + Math.sin(angle) * r);
        if (!isChunkLoaded(wx, wz)) return;
        const sy = this.findSurfaceY(wx, wz, getBlock);
        if (sy !== null) {
          this.spawnMob(kind, wx + 0.5, sy, wz + 0.5);
        }
      };

      if (passiveCount < 10) {
        const kinds: MobKind[] = ['cow', 'sheep', 'pig'];
        trySpawnKind(kinds[Math.floor(Math.random() * kinds.length)]);
      }
      if (nearestVillage && villagerCount < 4) {
        const vDist = Math.hypot(nearestVillage.cx - playerPos.x, nearestVillage.cz - playerPos.z);
        if (vDist < 62) {
          const vx = Math.floor(nearestVillage.cx + (Math.random() - 0.5) * 20);
          const vz = Math.floor(nearestVillage.cz + (Math.random() - 0.5) * 20);
          if (isChunkLoaded(vx, vz)) {
            const sy = this.findSurfaceY(vx, vz, getBlock);
            if (sy !== null) {
              this.spawnMob('villager', vx + 0.5, sy, vz + 0.5);
            }
          }
        }
      }
      if (isNight && difficulty !== 'peaceful' && hostileCount < (difficulty === 'normal' ? 6 : 3)) {
        trySpawnKind('zombie');
      }
    }

    // Update each mob's AI, physics, cliff avoidance, and articulated animation
    for (const mob of this.mobs) {
      if (mob.hurtTimer > 0) {
        mob.hurtTimer = Math.max(0, mob.hurtTimer - dt);
      }
      if (mob.attackCooldown > 0) {
        mob.attackCooldown = Math.max(0, mob.attackCooldown - dt);
      }

      // Red damage flash
      const isHurt = mob.hurtTimer > 0;
      for (let m = 0; m < mob.materials.length; m++) {
        mob.materials[m].color.setHex(isHurt ? 0xe63939 : mob.baseColors[m]);
      }

      let desiredSpeed = 0;
      if (mob.hostile) {
        const dx = playerPos.x - mob.position.x;
        const dz = playerPos.z - mob.position.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 26 && dist > 1.05) {
          mob.walkDirX = dx / dist;
          mob.walkDirZ = dz / dist;
          mob.isWalking = true;
          desiredSpeed = 2.6;
        } else {
          mob.isWalking = false;
        }
        if (dist <= 1.35 && Math.abs(playerPos.y - mob.position.y) < 1.6 && mob.attackCooldown <= 0) {
          mob.attackCooldown = 1.25;
          this.onPlayerAttacked?.(difficulty === 'normal' ? 4 : 2);
        }
      } else {
        mob.aiTimer -= dt;
        if (mob.aiTimer <= 0) {
          mob.aiTimer = 1.8 + Math.random() * 3.5;
          if (Math.random() < 0.62) {
            const ang = Math.random() * Math.PI * 2;
            mob.walkDirX = Math.sin(ang);
            mob.walkDirZ = Math.cos(ang);
            mob.isWalking = true;
          } else {
            mob.isWalking = false;
          }
        }
        if (mob.isWalking) desiredSpeed = 1.55;
      }

      // Cliff avoidance & 1-block ledge jump lookahead
      if (mob.isWalking && mob.onGround) {
        const lookX = Math.floor(mob.position.x + mob.walkDirX * 0.9);
        const lookZ = Math.floor(mob.position.z + mob.walkDirZ * 0.9);
        const curY = Math.floor(mob.position.y);
        const aheadSolid = isBlockSolid(getBlock(lookX, curY, lookZ));
        const aheadAboveFree = !isBlockSolid(getBlock(lookX, curY + 1, lookZ));

        if (aheadSolid && aheadAboveFree) {
          // Jump 1-block ledge
          mob.velocity.y = 7.8;
          mob.onGround = false;
        } else if (!aheadSolid) {
          // Check cliff depth (avoid dropping 2+ blocks or walking into water for passive mobs)
          const below1 = getBlock(lookX, curY - 1, lookZ);
          const below2 = getBlock(lookX, curY - 2, lookZ);
          const highCliff = !isBlockSolid(below1) && !isBlockSolid(below2);
          const waterHazard = !mob.hostile && (isBlockLiquid(below1) || isBlockLiquid(getBlock(lookX, curY, lookZ)));
          if (highCliff || waterHazard) {
            mob.walkDirX = -mob.walkDirX;
            mob.walkDirZ = -mob.walkDirZ;
            mob.aiTimer = 1.5;
          }
        }
      }

      // Blend knockback with desired walk velocity
      const blend = Math.min(1, dt * 6);
      if (mob.hurtTimer <= 0.05) {
        mob.velocity.x += (mob.walkDirX * desiredSpeed - mob.velocity.x) * blend;
        mob.velocity.z += (mob.walkDirZ * desiredSpeed - mob.velocity.z) * blend;
      }
      mob.velocity.y -= 24 * dt;

      // Move X/Z with collision
      const nextX = mob.position.x + mob.velocity.x * dt;
      if (!isBlockSolid(getBlock(Math.floor(nextX + Math.sign(mob.velocity.x) * mob.radius), Math.floor(mob.position.y + 0.3), Math.floor(mob.position.z)))) {
        mob.position.x = nextX;
      } else {
        mob.velocity.x = 0;
      }

      const nextZ = mob.position.z + mob.velocity.z * dt;
      if (!isBlockSolid(getBlock(Math.floor(mob.position.x), Math.floor(mob.position.y + 0.3), Math.floor(nextZ + Math.sign(mob.velocity.z) * mob.radius)))) {
        mob.position.z = nextZ;
      } else {
        mob.velocity.z = 0;
      }

      // Move Y with ground collision
      const nextY = mob.position.y + mob.velocity.y * dt;
      if (mob.velocity.y <= 0 && isBlockSolid(getBlock(Math.floor(mob.position.x), Math.floor(nextY), Math.floor(mob.position.z)))) {
        mob.position.y = Math.floor(nextY) + 1.0;
        mob.velocity.y = 0;
        mob.onGround = true;
      } else {
        mob.position.y = nextY;
        mob.onGround = false;
      }

      // Smooth yaw toward walk direction
      const horizSpeed = Math.hypot(mob.velocity.x, mob.velocity.z);
      if (horizSpeed > 0.2) {
        const targetYaw = Math.atan2(mob.velocity.x, mob.velocity.z);
        let diff = targetYaw - mob.yaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        mob.yaw += diff * Math.min(1, dt * 8);
      }

      // Articulated leg & head animation
      mob.root.position.copy(mob.position);
      mob.root.rotation.y = mob.yaw;
      if (horizSpeed > 0.25) {
        mob.walkPhase += dt * horizSpeed * 3.8;
        const swing = Math.sin(mob.walkPhase) * 0.55;
        if (mob.kind === 'zombie') {
          mob.limbs[0].rotation.x = swing;
          mob.limbs[1].rotation.x = -swing;
          mob.limbs[2].rotation.x = -Math.PI * 0.46 + swing * 0.15;
          mob.limbs[3].rotation.x = -Math.PI * 0.46 - swing * 0.15;
        } else if (mob.kind === 'villager') {
          mob.limbs[0].rotation.x = swing;
          mob.limbs[1].rotation.x = -swing;
        } else {
          mob.limbs[0].rotation.x = swing;
          mob.limbs[1].rotation.x = -swing;
          mob.limbs[2].rotation.x = -swing;
          mob.limbs[3].rotation.x = swing;
        }
      } else {
        const legCount = mob.kind === 'zombie' || mob.kind === 'villager' ? 2 : 4;
        for (let l = 0; l < legCount; l++) {
          mob.limbs[l].rotation.x *= Math.pow(0.05, dt);
        }
      }
      // Subtle head look bob
      mob.headPivot.rotation.y = Math.sin(mob.walkPhase * 0.35 + mob.id) * 0.22;
      mob.headPivot.rotation.x = Math.sin(mob.walkPhase * 0.2 + mob.id) * 0.08;
    }
  }

  getCount(): number {
    return this.mobs.length;
  }

  dispose() {
    while (this.mobs.length > 0) this.removeMob(this.mobs[0]);
  }
}
