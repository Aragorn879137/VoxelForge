import * as THREE from 'three';
import { BlockId, isBlockSolid } from '../voxel/blocks';
import { getItemIconUrl } from '../voxel/atlas';
import { getItemDef, ItemStack } from '../inventory/items';

export interface DroppedItem {
  id: number;
  stack: ItemStack;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  age: number;
  pickupDelay: number;
  mesh: THREE.Mesh;
}

const iconTexCache = new Map<string, THREE.Texture>();

function getDropTexture(itemId: string): THREE.Texture {
  const cached = iconTexCache.get(itemId);
  if (cached) return cached;
  const def = getItemDef(itemId);
  const url = getItemIconUrl(itemId, def?.blockId);
  const img = new Image();
  img.src = url;
  const tex = new THREE.Texture(img);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  img.onload = () => {
    tex.needsUpdate = true;
  };
  iconTexCache.set(itemId, tex);
  return tex;
}

export class DroppedItemManager {
  private items: DroppedItem[] = [];
  private nextId = 1;
  private blockGeo = new THREE.BoxGeometry(0.28, 0.28, 0.28);
  private itemGeo = new THREE.BoxGeometry(0.32, 0.32, 0.06);

  constructor(private scene: THREE.Scene) {}

  spawn(
    stack: ItemStack,
    x: number,
    y: number,
    z: number,
    vx = (Math.random() - 0.5) * 2.2,
    vy = 3.6 + Math.random() * 1.2,
    vz = (Math.random() - 0.5) * 2.2,
    pickupDelay = 0.25,
  ) {
    const def = getItemDef(stack.itemId);
    const isBlock = def?.blockId !== undefined && def.blockId !== BlockId.AIR;
    const tex = getDropTexture(stack.itemId);
    const mat = new THREE.MeshLambertMaterial({
      map: tex,
      transparent: !isBlock,
      alphaTest: 0.25,
    });
    const mesh = new THREE.Mesh(isBlock ? this.blockGeo : this.itemGeo, mat);
    mesh.position.set(x, y, z);
    this.scene.add(mesh);

    this.items.push({
      id: this.nextId++,
      stack: { ...stack },
      position: new THREE.Vector3(x, y, z),
      velocity: new THREE.Vector3(vx, vy, vz),
      age: 0,
      pickupDelay,
      mesh,
    });
  }

  update(
    dt: number,
    playerPos: THREE.Vector3,
    getBlock: (bx: number, by: number, bz: number) => BlockId,
    onPickup: (stack: ItemStack) => boolean,
  ) {
    const targetX = playerPos.x;
    const targetY = playerPos.y + 0.9;
    const targetZ = playerPos.z;

    for (let i = this.items.length - 1; i >= 0; i--) {
      const item = this.items[i];
      item.age += dt;
      if (item.age > 300) {
        this.removeAt(i);
        continue;
      }

      // Gravity + ground collision
      item.velocity.y -= 18 * dt;
      const nx = item.position.x + item.velocity.x * dt;
      const nz = item.position.z + item.velocity.z * dt;
      if (!isBlockSolid(getBlock(Math.floor(nx), Math.floor(item.position.y), Math.floor(item.position.z)))) {
        item.position.x = nx;
      } else {
        item.velocity.x *= -0.3;
      }
      if (!isBlockSolid(getBlock(Math.floor(item.position.x), Math.floor(item.position.y), Math.floor(nz)))) {
        item.position.z = nz;
      } else {
        item.velocity.z *= -0.3;
      }

      const ny = item.position.y + item.velocity.y * dt;
      if (item.velocity.y < 0 && isBlockSolid(getBlock(Math.floor(item.position.x), Math.floor(ny - 0.14), Math.floor(item.position.z)))) {
        item.position.y = Math.floor(ny - 0.14) + 1.15;
        item.velocity.y = 0;
        item.velocity.x *= Math.pow(0.05, dt);
        item.velocity.z *= Math.pow(0.05, dt);
      } else {
        item.position.y = ny;
      }

      // Magnetic zip toward player when close
      const dx = targetX - item.position.x;
      const dy = targetY - item.position.y;
      const dz = targetZ - item.position.z;
      const dist = Math.hypot(dx, dy, dz);

      if (item.age >= item.pickupDelay && dist < 2.6) {
        const pull = 12.0 * dt;
        const inv = 1 / Math.max(0.05, dist);
        item.position.x += dx * inv * pull;
        item.position.y += dy * inv * pull;
        item.position.z += dz * inv * pull;
        if (dist < 0.75) {
          if (onPickup(item.stack)) {
            this.removeAt(i);
            continue;
          }
        }
      }

      // Bob & spin
      const bob = Math.sin(item.age * 3.5 + item.id) * 0.08;
      item.mesh.position.set(item.position.x, item.position.y + bob, item.position.z);
      item.mesh.rotation.y = item.age * 2.1 + item.id;
    }
  }

  private removeAt(index: number) {
    const item = this.items[index];
    this.scene.remove(item.mesh);
    (item.mesh.material as THREE.Material).dispose();
    this.items.splice(index, 1);
  }

  getCount(): number {
    return this.items.length;
  }

  dispose() {
    while (this.items.length > 0) this.removeAt(0);
    this.blockGeo.dispose();
    this.itemGeo.dispose();
  }
}
