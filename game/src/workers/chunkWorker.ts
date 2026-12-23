import { buildChunkMesh, ChunkNeighborhood, MeshBuffers } from '../voxel/mesher';
import { CHUNK_SIZE, blockIndex, chunkKey } from '../voxel/constants';
import { TerrainGenerator } from '../world/terrain';

export type WorkerRequest =
  | { type: 'init'; seed: string; smoothLighting: boolean }
  | { type: 'generate'; cx: number; cz: number; deltas?: [number, number][] }
  | { type: 'remesh'; cx: number; cz: number }
  | { type: 'setBlock'; cx: number; cz: number; lx: number; y: number; lz: number; blockId: number }
  | { type: 'setSmoothLighting'; smoothLighting: boolean }
  | { type: 'unload'; cx: number; cz: number };

export type WorkerResponse =
  | {
      type: 'chunkData';
      cx: number;
      cz: number;
      blocks: Uint8Array;
      opaque: MeshBuffers;
      translucent: MeshBuffers;
    }
  | {
      type: 'meshUpdate';
      cx: number;
      cz: number;
      opaque: MeshBuffers;
      translucent: MeshBuffers;
    };

let generator = new TerrainGenerator('voxelforge');
let smoothLighting = true;
const chunkCache = new Map<string, Uint8Array>();

function getNeighborhood(cx: number, cz: number): ChunkNeighborhood | null {
  const center = chunkCache.get(chunkKey(cx, cz));
  if (!center) return null;
  return {
    center,
    nx: chunkCache.get(chunkKey(cx - 1, cz)),
    px: chunkCache.get(chunkKey(cx + 1, cz)),
    nz: chunkCache.get(chunkKey(cx, cz - 1)),
    pz: chunkCache.get(chunkKey(cx, cz + 1)),
    nxnz: chunkCache.get(chunkKey(cx - 1, cz - 1)),
    pxnz: chunkCache.get(chunkKey(cx + 1, cz - 1)),
    nxpz: chunkCache.get(chunkKey(cx - 1, cz + 1)),
    pxpz: chunkCache.get(chunkKey(cx + 1, cz + 1)),
  };
}

function collectTransferables(opaque: MeshBuffers, translucent: MeshBuffers, extra?: ArrayBuffer): Transferable[] {
  const list: Transferable[] = [
    opaque.positions.buffer,
    opaque.normals.buffer,
    opaque.uvs.buffer,
    opaque.tiles.buffer,
    opaque.colors.buffer,
    opaque.indices.buffer,
    translucent.positions.buffer,
    translucent.normals.buffer,
    translucent.uvs.buffer,
    translucent.tiles.buffer,
    translucent.colors.buffer,
    translucent.indices.buffer,
  ];
  if (extra) list.push(extra);
  return list;
}

function sendMeshUpdate(cx: number, cz: number) {
  const nb = getNeighborhood(cx, cz);
  if (!nb) return;
  const result = buildChunkMesh(cx, cz, nb, smoothLighting);
  const msg: WorkerResponse = {
    type: 'meshUpdate',
    cx,
    cz,
    opaque: result.opaque,
    translucent: result.translucent,
  };
  self.postMessage(msg, collectTransferables(result.opaque, result.translucent));
}

self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data;
  switch (req.type) {
    case 'init': {
      generator = new TerrainGenerator(req.seed);
      smoothLighting = req.smoothLighting;
      chunkCache.clear();
      break;
    }
    case 'setSmoothLighting': {
      smoothLighting = req.smoothLighting;
      break;
    }
    case 'unload': {
      chunkCache.delete(chunkKey(req.cx, req.cz));
      break;
    }
    case 'generate': {
      const key = chunkKey(req.cx, req.cz);
      let blocks = chunkCache.get(key);
      if (!blocks) {
        const deltaMap = req.deltas ? new Map<number, number>(req.deltas) : undefined;
        blocks = generator.generateChunk(req.cx, req.cz, deltaMap);
        chunkCache.set(key, blocks);
      }
      const nb = getNeighborhood(req.cx, req.cz)!;
      const mesh = buildChunkMesh(req.cx, req.cz, nb, smoothLighting);
      // Copy blocks to transfer to main thread while keeping cached copy in worker for fast neighbor lookups
      const blocksCopy = new Uint8Array(blocks);
      const msg: WorkerResponse = {
        type: 'chunkData',
        cx: req.cx,
        cz: req.cz,
        blocks: blocksCopy,
        opaque: mesh.opaque,
        translucent: mesh.translucent,
      };
      self.postMessage(msg, collectTransferables(mesh.opaque, mesh.translucent, blocksCopy.buffer));

      // Remesh immediate orthogonal neighbors so cross-chunk faces cull cleanly
      if (nb.nx) sendMeshUpdate(req.cx - 1, req.cz);
      if (nb.px) sendMeshUpdate(req.cx + 1, req.cz);
      if (nb.nz) sendMeshUpdate(req.cx, req.cz - 1);
      if (nb.pz) sendMeshUpdate(req.cx, req.cz + 1);
      break;
    }
    case 'remesh': {
      sendMeshUpdate(req.cx, req.cz);
      break;
    }
    case 'setBlock': {
      const blocks = chunkCache.get(chunkKey(req.cx, req.cz));
      if (!blocks) return;
      blocks[blockIndex(req.lx, req.y, req.lz)] = req.blockId;
      sendMeshUpdate(req.cx, req.cz);
      // Remesh neighboring chunks if near border (for face culling, AO, and torch/furnace light bleed)
      if (req.lx <= 4) sendMeshUpdate(req.cx - 1, req.cz);
      if (req.lx >= CHUNK_SIZE - 5) sendMeshUpdate(req.cx + 1, req.cz);
      if (req.lz <= 4) sendMeshUpdate(req.cx, req.cz - 1);
      if (req.lz >= CHUNK_SIZE - 5) sendMeshUpdate(req.cx, req.cz + 1);
      break;
    }
  }
};
