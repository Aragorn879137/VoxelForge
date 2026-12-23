import * as THREE from 'three';
import { BlockId } from '../voxel/blocks';
import { getProceduralAtlas } from '../voxel/atlas';
import { CHUNK_HEIGHT, CHUNK_SIZE, blockIndex, chunkKey, worldToChunk, worldToLocal } from '../voxel/constants';
import { MeshBuffers } from '../voxel/mesher';
import { TerrainGenerator } from './terrain';
import type { WorkerRequest, WorkerResponse } from '../workers/chunkWorker';

interface LoadedChunk {
  cx: number;
  cz: number;
  blocks: Uint8Array;
  opaqueMesh: THREE.Mesh | null;
  translucentMesh: THREE.Mesh | null;
}

export interface VoxelShaderUniforms {
  uAtlas: { value: THREE.Texture };
  uSunLevel: { value: number };
  uDayColor: { value: THREE.Color };
  uNightColor: { value: THREE.Color };
  uFogColor: { value: THREE.Color };
  uFogNear: { value: number };
  uFogFar: { value: number };
  uTime: { value: number };
}

function createVoxelMaterial(uniforms: VoxelShaderUniforms, translucent: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    transparent: translucent,
    depthWrite: !translucent,
    side: translucent ? THREE.DoubleSide : THREE.FrontSide,
    vertexShader: /* glsl */ `
      attribute vec2 aTile;
      attribute vec3 color;

      varying vec2 vUv;
      varying vec2 vTile;
      varying vec3 vLight;
      varying float vFogDepth;

      void main() {
        vUv = uv;
        vTile = aTile;
        vLight = color;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vFogDepth = -mvPosition.z;
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uAtlas;
      uniform float uSunLevel;
      uniform vec3 uDayColor;
      uniform vec3 uNightColor;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;

      varying vec2 vUv;
      varying vec2 vTile;
      varying vec3 vLight;
      varying float vFogDepth;

      void main() {
        vec2 localUv = fract(vUv) * 0.996 + 0.002;
        vec2 atlasUv = vTile + localUv * (1.0 / 16.0);
        vec4 texColor = texture2D(uAtlas, atlasUv);
        if (texColor.a < 0.08) discard;

        float aoShade = vLight.r;
        float skyFactor = vLight.g;
        float blkFactor = vLight.b;

        vec3 skyTint = mix(uNightColor, uDayColor, uSunLevel);
        vec3 skyLight = skyTint * (0.14 + 0.86 * uSunLevel) * skyFactor;
        vec3 torchLight = vec3(1.0, 0.78, 0.44) * (blkFactor * blkFactor * 0.9 + blkFactor * 0.28);
        vec3 ambientFloor = vec3(0.055, 0.065, 0.095);
        vec3 totalLight = min(vec3(1.15), max(ambientFloor, skyLight + torchLight)) * aoShade;

        vec3 finalRgb = texColor.rgb * totalLight;

        float fogFactor = smoothstep(uFogNear, uFogFar, vFogDepth);
        finalRgb = mix(finalRgb, uFogColor, fogFactor);

        gl_FragColor = vec4(finalRgb, texColor.a);
      }
    `,
  });
}

function buffersToGeometry(buf: MeshBuffers): THREE.BufferGeometry | null {
  if (buf.indices.length === 0) return null;
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(buf.positions, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(buf.normals, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(buf.uvs, 2));
  geom.setAttribute('aTile', new THREE.BufferAttribute(buf.tiles, 2));
  geom.setAttribute('color', new THREE.BufferAttribute(buf.colors, 3));
  geom.setIndex(new THREE.BufferAttribute(buf.indices, 1));
  geom.computeBoundingSphere();
  return geom;
}

export class ChunkManager {
  readonly scene: THREE.Scene;
  readonly seed: string;
  readonly generator: TerrainGenerator;
  readonly group = new THREE.Group();

  private chunks = new Map<string, LoadedChunk>();
  private pending = new Set<string>();
  private deltas = new Map<string, Map<number, number>>();
  private worker: Worker;

  readonly uniforms: VoxelShaderUniforms;
  readonly opaqueMaterial: THREE.ShaderMaterial;
  readonly translucentMaterial: THREE.ShaderMaterial;

  private smoothLighting: boolean;
  private renderDistance: number;
  private lastCenterCx = Number.NaN;
  private lastCenterCz = Number.NaN;
  private streamQueue: [number, number][] = [];

  constructor(
    scene: THREE.Scene,
    seed: string,
    renderDistance: number,
    smoothLighting: boolean,
    initialDeltas?: Record<string, [number, number][]>,
  ) {
    this.scene = scene;
    this.seed = seed;
    this.renderDistance = renderDistance;
    this.smoothLighting = smoothLighting;
    this.generator = new TerrainGenerator(seed);

    if (initialDeltas) {
      for (const [k, entries] of Object.entries(initialDeltas)) {
        this.deltas.set(k, new Map(entries));
      }
    }

    const atlas = getProceduralAtlas();
    this.uniforms = {
      uAtlas: { value: atlas.texture },
      uSunLevel: { value: 1.0 },
      uDayColor: { value: new THREE.Color(0xffffff) },
      uNightColor: { value: new THREE.Color(0x3a4a7a) },
      uFogColor: { value: new THREE.Color(0x8ec5ff) },
      uFogNear: { value: (renderDistance - 2.5) * CHUNK_SIZE },
      uFogFar: { value: (renderDistance - 0.3) * CHUNK_SIZE },
      uTime: { value: 0 },
    };

    this.opaqueMaterial = createVoxelMaterial(this.uniforms, false);
    this.translucentMaterial = createVoxelMaterial(this.uniforms, true);
    this.scene.add(this.group);

    this.worker = new Worker(new URL('../workers/chunkWorker.ts', import.meta.url), {
      type: 'module',
    });
    this.worker.onmessage = (ev: MessageEvent<WorkerResponse>) => this.handleWorkerMessage(ev.data);
    this.postWorker({ type: 'init', seed, smoothLighting });
  }

  private postWorker(req: WorkerRequest) {
    this.worker.postMessage(req);
  }

  private handleWorkerMessage(msg: WorkerResponse) {
    const key = chunkKey(msg.cx, msg.cz);
    if (msg.type === 'chunkData') {
      this.pending.delete(key);
      // Skip if player moved out of range while chunk was generating
      if (
        !Number.isNaN(this.lastCenterCx) &&
        (Math.abs(msg.cx - this.lastCenterCx) > this.renderDistance + 2 ||
          Math.abs(msg.cz - this.lastCenterCz) > this.renderDistance + 2)
      ) {
        this.postWorker({ type: 'unload', cx: msg.cx, cz: msg.cz });
        return;
      }

      let chunk = this.chunks.get(key);
      if (!chunk) {
        chunk = {
          cx: msg.cx,
          cz: msg.cz,
          blocks: msg.blocks,
          opaqueMesh: null,
          translucentMesh: null,
        };
        this.chunks.set(key, chunk);
      } else {
        chunk.blocks = msg.blocks;
      }
      this.applyMeshes(chunk, msg.opaque, msg.translucent);
    } else if (msg.type === 'meshUpdate') {
      const chunk = this.chunks.get(key);
      if (!chunk) return;
      this.applyMeshes(chunk, msg.opaque, msg.translucent);
    }
  }

  private applyMeshes(chunk: LoadedChunk, opaqueBuf: MeshBuffers, transBuf: MeshBuffers) {
    if (chunk.opaqueMesh) {
      this.group.remove(chunk.opaqueMesh);
      chunk.opaqueMesh.geometry.dispose();
      chunk.opaqueMesh = null;
    }
    if (chunk.translucentMesh) {
      this.group.remove(chunk.translucentMesh);
      chunk.translucentMesh.geometry.dispose();
      chunk.translucentMesh = null;
    }

    const wx = chunk.cx * CHUNK_SIZE;
    const wz = chunk.cz * CHUNK_SIZE;

    const opaqueGeom = buffersToGeometry(opaqueBuf);
    if (opaqueGeom) {
      const mesh = new THREE.Mesh(opaqueGeom, this.opaqueMaterial);
      mesh.position.set(wx, 0, wz);
      mesh.frustumCulled = true;
      this.group.add(mesh);
      chunk.opaqueMesh = mesh;
    }

    const transGeom = buffersToGeometry(transBuf);
    if (transGeom) {
      const mesh = new THREE.Mesh(transGeom, this.translucentMaterial);
      mesh.position.set(wx, 0, wz);
      mesh.renderOrder = 2;
      mesh.frustumCulled = true;
      this.group.add(mesh);
      chunk.translucentMesh = mesh;
    }
  }

  setRenderDistance(rd: number) {
    const clamped = Math.max(4, Math.min(14, Math.round(rd)));
    if (clamped === this.renderDistance) return;
    this.renderDistance = clamped;
    this.uniforms.uFogNear.value = Math.max(24, (clamped - 2.4) * CHUNK_SIZE);
    this.uniforms.uFogFar.value = Math.max(48, (clamped - 0.3) * CHUNK_SIZE);
    this.lastCenterCx = Number.NaN;
  }

  setSmoothLighting(enabled: boolean) {
    if (enabled === this.smoothLighting) return;
    this.smoothLighting = enabled;
    this.postWorker({ type: 'setSmoothLighting', smoothLighting: enabled });
    for (const chunk of this.chunks.values()) {
      this.postWorker({ type: 'remesh', cx: chunk.cx, cz: chunk.cz });
    }
  }

  updateStreaming(playerX: number, playerZ: number, maxDispatchPerFrame = 3) {
    const pcx = worldToChunk(Math.floor(playerX));
    const pcz = worldToChunk(Math.floor(playerZ));

    if (pcx !== this.lastCenterCx || pcz !== this.lastCenterCz) {
      this.lastCenterCx = pcx;
      this.lastCenterCz = pcz;

      const rd = this.renderDistance;
      // Unload distant chunks
      for (const [key, chunk] of this.chunks.entries()) {
        const dx = chunk.cx - pcx;
        const dz = chunk.cz - pcz;
        if (dx * dx + dz * dz > (rd + 1.5) * (rd + 1.5)) {
          if (chunk.opaqueMesh) {
            this.group.remove(chunk.opaqueMesh);
            chunk.opaqueMesh.geometry.dispose();
          }
          if (chunk.translucentMesh) {
            this.group.remove(chunk.translucentMesh);
            chunk.translucentMesh.geometry.dispose();
          }
          this.chunks.delete(key);
          this.postWorker({ type: 'unload', cx: chunk.cx, cz: chunk.cz });
        }
      }

      // Queue missing chunks sorted nearest-first
      const needed: [number, number, number][] = [];
      for (let dz = -rd; dz <= rd; dz++) {
        for (let dx = -rd; dx <= rd; dx++) {
          const d2 = dx * dx + dz * dz;
          if (d2 > (rd + 0.5) * (rd + 0.5)) continue;
          const cx = pcx + dx;
          const cz = pcz + dz;
          const key = chunkKey(cx, cz);
          if (!this.chunks.has(key) && !this.pending.has(key)) {
            needed.push([cx, cz, d2]);
          }
        }
      }
      needed.sort((a, b) => a[2] - b[2]);
      this.streamQueue = needed.map(([cx, cz]) => [cx, cz]);
    }

    // Dispatch a few chunks per frame so worker stays responsive without flooding
    let dispatched = 0;
    while (dispatched < maxDispatchPerFrame && this.streamQueue.length > 0 && this.pending.size < 8) {
      const [cx, cz] = this.streamQueue.shift()!;
      const key = chunkKey(cx, cz);
      if (this.chunks.has(key) || this.pending.has(key)) continue;
      this.pending.add(key);
      const deltaMap = this.deltas.get(key);
      const deltaArr = deltaMap ? Array.from(deltaMap.entries()) : undefined;
      this.postWorker({ type: 'generate', cx, cz, deltas: deltaArr });
      dispatched++;
    }
  }

  getBlock(wx: number, wy: number, wz: number): BlockId {
    if (wy < 0 || wy >= CHUNK_HEIGHT) return BlockId.AIR;
    const cx = worldToChunk(wx);
    const cz = worldToChunk(wz);
    const chunk = this.chunks.get(chunkKey(cx, cz));
    if (!chunk) return BlockId.AIR;
    const lx = worldToLocal(wx);
    const lz = worldToLocal(wz);
    return chunk.blocks[blockIndex(lx, wy, lz)] as BlockId;
  }

  isChunkLoaded(wx: number, wz: number): boolean {
    return this.chunks.has(chunkKey(worldToChunk(wx), worldToChunk(wz)));
  }

  setBlock(wx: number, wy: number, wz: number, blockId: BlockId, recordDelta = true): boolean {
    if (wy < 1 || wy >= CHUNK_HEIGHT - 1) return false;
    const cx = worldToChunk(wx);
    const cz = worldToChunk(wz);
    const key = chunkKey(cx, cz);
    const chunk = this.chunks.get(key);
    if (!chunk) return false;

    const lx = worldToLocal(wx);
    const lz = worldToLocal(wz);
    const idx = blockIndex(lx, wy, lz);
    if (chunk.blocks[idx] === blockId) return false;

    chunk.blocks[idx] = blockId;

    if (recordDelta) {
      let map = this.deltas.get(key);
      if (!map) {
        map = new Map();
        this.deltas.set(key, map);
      }
      map.set(idx, blockId);
    }

    this.postWorker({ type: 'setBlock', cx, cz, lx, y: wy, lz, blockId });
    return true;
  }

  getLoadedChunkCount(): number {
    return this.chunks.size;
  }

  getPendingChunkCount(): number {
    return this.pending.size + this.streamQueue.length;
  }

  serializeDeltas(): Record<string, [number, number][]> {
    const out: Record<string, [number, number][]> = {};
    for (const [k, map] of this.deltas.entries()) {
      if (map.size > 0) {
        out[k] = Array.from(map.entries());
      }
    }
    return out;
  }

  dispose() {
    this.worker.terminate();
    for (const chunk of this.chunks.values()) {
      if (chunk.opaqueMesh) {
        this.group.remove(chunk.opaqueMesh);
        chunk.opaqueMesh.geometry.dispose();
      }
      if (chunk.translucentMesh) {
        this.group.remove(chunk.translucentMesh);
        chunk.translucentMesh.geometry.dispose();
      }
    }
    this.chunks.clear();
    this.scene.remove(this.group);
    this.opaqueMaterial.dispose();
    this.translucentMaterial.dispose();
  }
}
