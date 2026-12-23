import * as THREE from 'three';
import { BlockId, BLOCK_DEFS, isBlockLiquid, isBlockSolid } from '../voxel/blocks';
import {
  FLY_SPEED,
  FLY_SPRINT_SPEED,
  GRAVITY,
  GameMode,
  JUMP_VELOCITY,
  PLAYER_EYE_HEIGHT,
  PLAYER_HEIGHT,
  PLAYER_SNEAK_EYE_HEIGHT,
  PLAYER_WIDTH,
  SNEAK_SPEED,
  SPRINT_SPEED,
  SWIM_UP_VELOCITY,
  WALK_SPEED,
  WATER_GRAVITY,
} from '../voxel/constants';
import { getProceduralAtlas } from '../voxel/atlas';

export interface PlayerInputState {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  jump: boolean;
  sprint: boolean;
  sneak: boolean;
}

export interface SerializedPlayer {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  health: number;
  hunger: number;
  gameMode: GameMode;
  flying: boolean;
}

export class PlayerController {
  position = new THREE.Vector3(0.5, 65, 0.5);
  velocity = new THREE.Vector3();
  yaw = 0;
  pitch = 0;

  health = 20;
  maxHealth = 20;
  hunger = 20;
  maxHunger = 20;
  gameMode: GameMode = 'survival';
  flying = false;
  onGround = false;
  inWater = false;
  eyesInWater = false;
  sneaking = false;
  sprinting = false;

  fallStartY: number | null = null;
  hurtFlashTimer = 0;
  private lastSpacePressTime = 0;
  private regenTimer = 0;
  private hungerDrainAcc = 0;
  private stepDistAcc = 0;
  private wasInWater = false;

  // Viewmodel + mining overlay visuals
  readonly viewmodelGroup = new THREE.Group();
  private armMesh: THREE.Mesh;
  private swingProgress = 0;
  private bobPhase = 0;

  readonly selectionBox: THREE.LineSegments;
  readonly crackMesh: THREE.Mesh;
  private crackMaterial: THREE.MeshBasicMaterial;

  onFootstep?: (blockId: BlockId) => void;
  onSplash?: () => void;
  onHurt?: (amount: number) => void;
  onDeath?: () => void;

  constructor(private scene: THREE.Scene, private camera: THREE.PerspectiveCamera) {
    // Block selection wireframe outline
    const boxGeo = new THREE.BoxGeometry(1.006, 1.006, 1.006);
    const edges = new THREE.EdgesGeometry(boxGeo);
    boxGeo.dispose();
    const lineMat = new THREE.LineBasicMaterial({ color: 0x111111, transparent: true, opacity: 0.78 });
    this.selectionBox = new THREE.LineSegments(edges, lineMat);
    this.selectionBox.visible = false;
    this.scene.add(this.selectionBox);

    // 10-stage mining crack overlay
    const atlas = getProceduralAtlas();
    const crackGeo = new THREE.BoxGeometry(1.008, 1.008, 1.008);
    this.crackMaterial = new THREE.MeshBasicMaterial({
      map: atlas.crackTextures[0],
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    this.crackMesh = new THREE.Mesh(crackGeo, this.crackMaterial);
    this.crackMesh.visible = false;
    this.crackMesh.renderOrder = 5;
    this.scene.add(this.crackMesh);

    // Subtle first-person swinging hand/tool viewmodel attached to camera
    const armGeo = new THREE.BoxGeometry(0.18, 0.18, 0.52);
    const armMat = new THREE.MeshLambertMaterial({ color: 0xd7a882 });
    this.armMesh = new THREE.Mesh(armGeo, armMat);
    this.armMesh.position.set(0.36, -0.32, -0.52);
    this.armMesh.rotation.set(0.25, -0.22, 0.08);
    this.viewmodelGroup.add(this.armMesh);
    this.camera.add(this.viewmodelGroup);
  }

  setViewmodelColor(hex: number, isTool = false) {
    (this.armMesh.material as THREE.MeshLambertMaterial).color.setHex(hex);
    if (isTool) {
      this.armMesh.scale.set(0.55, 0.55, 1.35);
    } else {
      this.armMesh.scale.set(1, 1, 1);
    }
  }

  triggerSwing() {
    this.swingProgress = 1.0;
  }

  setCrackOverlay(x: number, y: number, z: number, progress: number) {
    if (progress <= 0) {
      this.crackMesh.visible = false;
      return;
    }
    const atlas = getProceduralAtlas();
    const stage = Math.min(9, Math.max(0, Math.floor(progress * 10)));
    this.crackMaterial.map = atlas.crackTextures[stage];
    this.crackMaterial.needsUpdate = true;
    this.crackMesh.position.set(x + 0.5, y + 0.5, z + 0.5);
    this.crackMesh.visible = true;
  }

  /**
   * Call when Space is freshly pressed (keydown without repeat) to handle double-tap Creative flight.
   */
  handleSpaceTap(nowMs: number): boolean {
    if (this.gameMode !== 'creative') return false;
    if (nowMs - this.lastSpacePressTime <= 300) {
      this.flying = !this.flying;
      this.velocity.y = 0;
      this.fallStartY = null;
      this.lastSpacePressTime = 0;
      return true;
    }
    this.lastSpacePressTime = nowMs;
    return false;
  }

  setGameMode(mode: GameMode) {
    this.gameMode = mode;
    if (mode === 'survival') {
      this.flying = false;
    }
  }

  damage(amount: number) {
    if (this.gameMode === 'creative' || this.health <= 0 || amount <= 0) return;
    this.health = Math.max(0, this.health - amount);
    this.hurtFlashTimer = 0.35;
    this.onHurt?.(amount);
    if (this.health <= 0) {
      this.onDeath?.();
    }
  }

  eatFood(restore: number): boolean {
    if (this.gameMode === 'creative') return false;
    if (this.hunger >= this.maxHunger) return false;
    this.hunger = Math.min(this.maxHunger, this.hunger + restore);
    return true;
  }

  respawn(spawnPos: { x: number; y: number; z: number }) {
    this.position.set(spawnPos.x, spawnPos.y, spawnPos.z);
    this.velocity.set(0, 0, 0);
    this.health = this.maxHealth;
    this.hunger = this.maxHunger;
    this.fallStartY = null;
    this.flying = false;
  }

  getEyePosition(out = new THREE.Vector3()): THREE.Vector3 {
    const eyeH = this.sneaking && !this.flying ? PLAYER_SNEAK_EYE_HEIGHT : PLAYER_EYE_HEIGHT;
    return out.set(this.position.x, this.position.y + eyeH, this.position.z);
  }

  getLookDirection(out = new THREE.Vector3()): THREE.Vector3 {
    const cosPitch = Math.cos(this.pitch);
    return out
      .set(-Math.sin(this.yaw) * cosPitch, Math.sin(this.pitch), -Math.cos(this.yaw) * cosPitch)
      .normalize();
  }

  intersectsBlock(bx: number, by: number, bz: number): boolean {
    const halfW = PLAYER_WIDTH / 2;
    return (
      this.position.x + halfW > bx &&
      this.position.x - halfW < bx + 1 &&
      this.position.y + PLAYER_HEIGHT > by &&
      this.position.y < by + 1 &&
      this.position.z + halfW > bz &&
      this.position.z - halfW < bz + 1
    );
  }

  private collidesAt(
    x: number,
    y: number,
    z: number,
    getBlock: (bx: number, by: number, bz: number) => BlockId,
  ): boolean {
    const halfW = PLAYER_WIDTH / 2 - 0.001;
    const minX = Math.floor(x - halfW);
    const maxX = Math.floor(x + halfW);
    const minY = Math.floor(y + 0.001);
    const maxY = Math.floor(y + PLAYER_HEIGHT - 0.001);
    const minZ = Math.floor(z - halfW);
    const maxZ = Math.floor(z + halfW);

    for (let by = minY; by <= maxY; by++) {
      for (let bz = minZ; bz <= maxZ; bz++) {
        for (let bx = minX; bx <= maxX; bx++) {
          if (isBlockSolid(getBlock(bx, by, bz))) {
            return true;
          }
        }
      }
    }
    return false;
  }

  /**
   * Check whether a position has solid footing directly underneath (used for Shift sneak ledge-safety).
   */
  private hasSupportBelow(
    x: number,
    y: number,
    z: number,
    getBlock: (bx: number, by: number, bz: number) => BlockId,
  ): boolean {
    return this.collidesAt(x, y - 0.12, z, getBlock);
  }

  update(
    dt: number,
    input: PlayerInputState,
    getBlock: (bx: number, by: number, bz: number) => BlockId,
  ) {
    if (this.hurtFlashTimer > 0) this.hurtFlashTimer = Math.max(0, this.hurtFlashTimer - dt);

    // Check water immersion at feet/body and eyes
    const feetBlock = getBlock(Math.floor(this.position.x), Math.floor(this.position.y + 0.25), Math.floor(this.position.z));
    const torsoBlock = getBlock(Math.floor(this.position.x), Math.floor(this.position.y + 0.95), Math.floor(this.position.z));
    const eyeBlock = getBlock(Math.floor(this.position.x), Math.floor(this.position.y + PLAYER_EYE_HEIGHT), Math.floor(this.position.z));

    this.inWater = isBlockLiquid(feetBlock) || isBlockLiquid(torsoBlock);
    this.eyesInWater = isBlockLiquid(eyeBlock);

    if (this.inWater && !this.wasInWater) {
      this.onSplash?.();
    }
    this.wasInWater = this.inWater;

    // Landing in water immediately negates all fall damage!
    if (this.inWater) {
      this.fallStartY = null;
    }

    // Movement vector in XZ plane relative to player yaw
    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    let moveX = 0;
    let moveZ = 0;
    if (input.forward) {
      moveX -= sinY;
      moveZ -= cosY;
    }
    if (input.backward) {
      moveX += sinY;
      moveZ += cosY;
    }
    if (input.left) {
      moveX -= cosY;
      moveZ += sinY;
    }
    if (input.right) {
      moveX += cosY;
      moveZ -= sinY;
    }

    const moveLen = Math.hypot(moveX, moveZ);
    if (moveLen > 0) {
      moveX /= moveLen;
      moveZ /= moveLen;
    }

    this.sneaking = input.sneak && !this.flying;
    this.sprinting = input.sprint && input.forward && !this.sneaking && (this.gameMode === 'creative' || this.hunger > 6);

    let speed = WALK_SPEED;
    if (this.flying) {
      speed = input.sprint ? FLY_SPRINT_SPEED : FLY_SPEED;
    } else if (this.sneaking) {
      speed = SNEAK_SPEED;
    } else if (this.sprinting) {
      speed = SPRINT_SPEED;
    }
    if (this.inWater && !this.flying) {
      speed *= 0.62;
    }

    this.velocity.x = moveX * speed;
    this.velocity.z = moveZ * speed;

    // Vertical physics
    if (this.flying) {
      let vy = 0;
      if (input.jump) vy += FLY_SPEED * 0.85;
      if (input.sneak) vy -= FLY_SPEED * 0.85;
      this.velocity.y = vy;
      this.fallStartY = null;
    } else if (this.inWater) {
      if (input.jump) {
        this.velocity.y = SWIM_UP_VELOCITY;
      } else if (input.sneak) {
        this.velocity.y = -3.4;
      } else {
        this.velocity.y -= WATER_GRAVITY * dt;
        this.velocity.y = Math.max(-3.6, Math.min(4.8, this.velocity.y));
      }
      this.velocity.y *= Math.pow(0.2, dt);
    } else {
      if (input.jump && this.onGround) {
        this.velocity.y = JUMP_VELOCITY;
        this.onGround = false;
      }
      this.velocity.y -= GRAVITY * dt;
      if (this.velocity.y < -48) this.velocity.y = -48;
    }

    // Track fall height in survival when airborne & descending
    if (!this.onGround && !this.flying && !this.inWater) {
      if (this.velocity.y < 0) {
        if (this.fallStartY === null || this.position.y > this.fallStartY) {
          this.fallStartY = this.position.y;
        }
      }
    }

    // Swept axis-separated AABB resolution (sub-stepped for fast movement / high fall velocity)
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(this.velocity.x), Math.abs(this.velocity.y), Math.abs(this.velocity.z)) * dt / 0.25));
    const subDt = dt / steps;
    const prevX = this.position.x;
    const prevZ = this.position.z;

    for (let s = 0; s < steps; s++) {
      // --- X Axis ---
      const nextX = this.position.x + this.velocity.x * subDt;
      if (!this.collidesAt(nextX, this.position.y, this.position.z, getBlock)) {
        // Ledge safety when sneaking on ground
        if (this.sneaking && this.onGround && !this.hasSupportBelow(nextX, this.position.y, this.position.z, getBlock)) {
          this.velocity.x = 0;
        } else {
          this.position.x = nextX;
        }
      } else if (this.onGround && !this.sneaking && !this.collidesAt(nextX, this.position.y + 0.55, this.position.z, getBlock)) {
        // Smooth half-block step-up assist
        this.position.x = nextX;
        this.position.y += 0.55;
      } else {
        this.velocity.x = 0;
      }

      // --- Z Axis ---
      const nextZ = this.position.z + this.velocity.z * subDt;
      if (!this.collidesAt(this.position.x, this.position.y, nextZ, getBlock)) {
        if (this.sneaking && this.onGround && !this.hasSupportBelow(this.position.x, this.position.y, nextZ, getBlock)) {
          this.velocity.z = 0;
        } else {
          this.position.z = nextZ;
        }
      } else if (this.onGround && !this.sneaking && !this.collidesAt(this.position.x, this.position.y + 0.55, nextZ, getBlock)) {
        this.position.z = nextZ;
        this.position.y += 0.55;
      } else {
        this.velocity.z = 0;
      }

      // --- Y Axis ---
      const nextY = this.position.y + this.velocity.y * subDt;
      if (!this.collidesAt(this.position.x, nextY, this.position.z, getBlock)) {
        this.position.y = nextY;
        this.onGround = false;
      } else {
        if (this.velocity.y < 0) {
          // Landed on ground
          const landedBlock = getBlock(Math.floor(this.position.x), Math.floor(nextY), Math.floor(this.position.z));
          const feetLiquid = isBlockLiquid(getBlock(Math.floor(this.position.x), Math.floor(this.position.y + 0.1), Math.floor(this.position.z)));
          if (this.fallStartY !== null && !this.inWater && !feetLiquid && !isBlockLiquid(landedBlock) && this.gameMode === 'survival') {
            const fallDist = this.fallStartY - this.position.y;
            if (fallDist > 3.2) {
              const dmg = Math.floor(fallDist - 3.0);
              if (dmg > 0) this.damage(dmg);
            }
          }
          this.fallStartY = null;
          this.onGround = true;
          // Snap neatly onto block top
          this.position.y = Math.floor(nextY) + 1.0;
          if (this.flying) this.flying = false;
        }
        this.velocity.y = 0;
      }
    }

    // Clamp above void
    if (this.position.y < -16) {
      this.damage(20);
    }

    // Footstep sound & viewmodel bob
    const horizDist = Math.hypot(this.position.x - prevX, this.position.z - prevZ);
    if (this.onGround && !this.inWater && horizDist > 0.001) {
      this.stepDistAcc += horizDist;
      this.bobPhase += horizDist * 2.2;
      if (this.stepDistAcc >= 1.9) {
        this.stepDistAcc = 0;
        const under = getBlock(Math.floor(this.position.x), Math.floor(this.position.y - 0.2), Math.floor(this.position.z));
        if (under !== BlockId.AIR) this.onFootstep?.(under);
      }
    }

    // Survival hunger drain & natural health regeneration
    if (this.gameMode === 'survival' && this.health > 0) {
      const drainRate = this.sprinting ? 0.09 : moveLen > 0 ? 0.015 : 0.003;
      this.hungerDrainAcc += drainRate * dt;
      if (this.hungerDrainAcc >= 1) {
        this.hungerDrainAcc -= 1;
        this.hunger = Math.max(0, this.hunger - 1);
      }
      if (this.hunger >= 18 && this.health < this.maxHealth) {
        this.regenTimer += dt;
        if (this.regenTimer >= 3.5) {
          this.regenTimer = 0;
          this.health = Math.min(this.maxHealth, this.health + 1);
        }
      } else if (this.hunger === 0 && this.health > 1) {
        this.regenTimer += dt;
        if (this.regenTimer >= 4.0) {
          this.regenTimer = 0;
          this.damage(1);
        }
      }
    }

    // Sync camera position & orientation
    this.getEyePosition(this.camera.position);
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.y = this.yaw;
    this.camera.rotation.x = this.pitch;
    this.camera.rotation.z = 0;

    // Animate swinging viewmodel
    if (this.swingProgress > 0) {
      this.swingProgress = Math.max(0, this.swingProgress - dt * 5.5);
    }
    const swing = Math.sin(this.swingProgress * Math.PI);
    const bobX = Math.cos(this.bobPhase) * 0.025;
    const bobY = Math.abs(Math.sin(this.bobPhase)) * 0.028;
    this.armMesh.position.set(0.36 + bobX - swing * 0.14, -0.32 - bobY - swing * 0.08, -0.52 - swing * 0.12);
    this.armMesh.rotation.set(0.25 - swing * 0.95, -0.22 + swing * 0.4, 0.08 + swing * 0.25);
  }

  serialize(): SerializedPlayer {
    return {
      x: this.position.x,
      y: this.position.y,
      z: this.position.z,
      yaw: this.yaw,
      pitch: this.pitch,
      health: this.health,
      hunger: this.hunger,
      gameMode: this.gameMode,
      flying: this.flying,
    };
  }

  deserialize(data: SerializedPlayer) {
    this.position.set(data.x, data.y, data.z);
    this.velocity.set(0, 0, 0);
    this.yaw = data.yaw ?? 0;
    this.pitch = data.pitch ?? 0;
    this.health = data.health ?? 20;
    this.hunger = data.hunger ?? 20;
    this.gameMode = data.gameMode ?? 'survival';
    this.flying = Boolean(data.flying && this.gameMode === 'creative');
    this.fallStartY = null;
  }

  dispose() {
    this.scene.remove(this.selectionBox);
    this.selectionBox.geometry.dispose();
    (this.selectionBox.material as THREE.Material).dispose();
    this.scene.remove(this.crackMesh);
    this.crackMesh.geometry.dispose();
    this.crackMaterial.dispose();
    this.camera.remove(this.viewmodelGroup);
    this.armMesh.geometry.dispose();
    (this.armMesh.material as THREE.Material).dispose();
  }
}
