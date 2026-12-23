export const CHUNK_SIZE = 16;
export const CHUNK_HEIGHT = 128;
export const CHUNK_VOLUME = CHUNK_SIZE * CHUNK_HEIGHT * CHUNK_SIZE;
export const SEA_LEVEL = 42;

export const PLAYER_WIDTH = 0.6;
export const PLAYER_HEIGHT = 1.8;
export const PLAYER_EYE_HEIGHT = 1.62;
export const PLAYER_SNEAK_EYE_HEIGHT = 1.38;
export const REACH_DISTANCE = 5.0;

export const GRAVITY = 28.0;
export const JUMP_VELOCITY = 9.2;
export const WALK_SPEED = 4.6;
export const SPRINT_SPEED = 6.6;
export const SNEAK_SPEED = 2.1;
export const FLY_SPEED = 11.0;
export const FLY_SPRINT_SPEED = 18.0;
export const WATER_GRAVITY = 5.5;
export const SWIM_UP_VELOCITY = 4.8;

export const AUTOSAVE_INTERVAL_MS = 30_000;
export const DAY_LENGTH_SECONDS = 600; // 10 minutes per full day/night cycle

export type GameMode = 'survival' | 'creative';
export type Difficulty = 'peaceful' | 'easy' | 'normal';

export interface GameSettings {
  renderDistance: number;
  fov: number;
  mouseSensitivity: number;
  smoothLighting: boolean;
  shadersEnabled: boolean;
  difficulty: Difficulty;
  masterVolume: number;
  sfxVolume: number;
  muted: boolean;
  fullscreen: boolean;
}

export const DEFAULT_SETTINGS: GameSettings = {
  renderDistance: 6,
  fov: 75,
  mouseSensitivity: 1.0,
  smoothLighting: true,
  shadersEnabled: false,
  difficulty: 'peaceful',
  masterVolume: 0.7,
  sfxVolume: 0.85,
  muted: false,
  fullscreen: false,
};

export function chunkKey(cx: number, cz: number): string {
  return `${cx},${cz}`;
}

export function blockIndex(lx: number, y: number, lz: number): number {
  return (y * CHUNK_SIZE + lz) * CHUNK_SIZE + lx;
}

export function worldToChunk(v: number): number {
  return Math.floor(v / CHUNK_SIZE);
}

export function worldToLocal(v: number): number {
  return ((v % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
}
