import { isBlockSolid, BlockId } from './blocks';

export interface RaycastHit {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  blockId: BlockId;
  distance: number;
}

/**
 * Fast 3D DDA voxel raycast from origin along unit direction up to maxDist.
 */
export function raycastVoxels(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDist: number,
  getBlock: (x: number, y: number, z: number) => BlockId,
  includeNonSolidSelectable = true,
): RaycastHit | null {
  let vx = Math.floor(ox);
  let vy = Math.floor(oy);
  let vz = Math.floor(oz);

  const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
  const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0;
  const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;

  const tDeltaX = dx !== 0 ? Math.abs(1 / dx) : Infinity;
  const tDeltaY = dy !== 0 ? Math.abs(1 / dy) : Infinity;
  const tDeltaZ = dz !== 0 ? Math.abs(1 / dz) : Infinity;

  let tMaxX = dx > 0 ? (vx + 1 - ox) * tDeltaX : dx < 0 ? (ox - vx) * tDeltaX : Infinity;
  let tMaxY = dy > 0 ? (vy + 1 - oy) * tDeltaY : dy < 0 ? (oy - vy) * tDeltaY : Infinity;
  let tMaxZ = dz > 0 ? (vz + 1 - oz) * tDeltaZ : dz < 0 ? (oz - vz) * tDeltaZ : Infinity;

  let nx = 0;
  let ny = 0;
  let nz = 0;
  let dist = 0;

  for (let i = 0; i < 128 && dist <= maxDist; i++) {
    const id = getBlock(vx, vy, vz);
    const selectable =
      id !== BlockId.AIR &&
      id !== BlockId.WATER &&
      (isBlockSolid(id) || (includeNonSolidSelectable && id === BlockId.TORCH));

    if (selectable) {
      return { x: vx, y: vy, z: vz, nx, ny, nz, blockId: id, distance: dist };
    }

    if (tMaxX < tMaxY && tMaxX < tMaxZ) {
      dist = tMaxX;
      vx += stepX;
      tMaxX += tDeltaX;
      nx = -stepX;
      ny = 0;
      nz = 0;
    } else if (tMaxY < tMaxZ) {
      dist = tMaxY;
      vy += stepY;
      tMaxY += tDeltaY;
      nx = 0;
      ny = -stepY;
      nz = 0;
    } else {
      dist = tMaxZ;
      vz += stepZ;
      tMaxZ += tDeltaZ;
      nx = 0;
      ny = 0;
      nz = -stepZ;
    }
  }

  return null;
}
