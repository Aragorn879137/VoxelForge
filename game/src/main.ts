import * as THREE from 'three';
import './ui/styles.css';
import {
  AUTOSAVE_INTERVAL_MS,
  DEFAULT_SETTINGS,
  Difficulty,
  GameMode,
  GameSettings,
  REACH_DISTANCE,
} from './voxel/constants';
import { BlockId, BLOCK_DEFS, getBlockDef } from './voxel/blocks';
import { raycastVoxels, RaycastHit } from './voxel/raycast';
import { ChunkManager } from './world/chunkManager';
import { SkySystem } from './world/sky';
import { PlayerController, PlayerInputState } from './player/player';
import { computeMiningStats, createItemStack, getItemDef } from './inventory/items';
import { InventoryManager } from './inventory/inventory';
import { FurnaceManager } from './inventory/furnace';
import { DroppedItemManager } from './entities/droppedItems';
import { MobManager } from './entities/mobs';
import { SoundEngine } from './audio/soundEngine';
import {
  deleteWorld,
  listWorlds,
  loadSettings,
  loadWorld,
  quitToDesktop,
  saveSettings,
  saveWorld,
  setHostFullscreen,
  WorldSaveData,
  WorldSummary,
} from './save/storage';
import { UiManager } from './ui/uiManager';

interface ActiveSession {
  meta: WorldSummary;
  spawn: { x: number; y: number; z: number };
  chunks: ChunkManager;
  sky: SkySystem;
  player: PlayerController;
  inventory: InventoryManager;
  furnaces: FurnaceManager;
  drops: DroppedItemManager;
  mobs: MobManager;
  lastAutosaveMs: number;
}

class VoxelForgeApp {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private sound = new SoundEngine();
  private settings: GameSettings = { ...DEFAULT_SETTINGS };
  private ui: UiManager;

  // Title Screen 3D voxel background
  private menuScene: THREE.Scene;
  private menuCamera: THREE.PerspectiveCamera;
  private menuChunks: ChunkManager | null = null;
  private menuSky: SkySystem | null = null;
  private menuAngle = 0;

  // Active gameplay session
  private session: ActiveSession | null = null;

  // Input state
  private input: PlayerInputState = {
    forward: false,
    backward: false,
    left: false,
    right: false,
    jump: false,
    sprint: false,
    sneak: false,
  };
  private leftMouseDown = false;
  private rightMouseDown = false;
  private rightPlaceCooldown = 0;
  private attackCooldown = 0;

  // Mining state
  private miningTargetKey = '';
  private miningProgress = 0;
  private currentHit: RaycastHit | null = null;
  private crackleTimer = 0;

  // Timing & FPS counter
  private lastFrameTime = performance.now();
  private fpsFrames = 0;
  private fpsAccum = 0;
  private currentFps = 60;

  constructor() {
    this.canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(this.settings.fov, window.innerWidth / window.innerHeight, 0.08, 420);
    this.scene.add(this.camera);

    this.menuScene = new THREE.Scene();
    this.menuCamera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.1, 320);

    const uiRoot = document.getElementById('ui-root')!;
    this.ui = new UiManager(uiRoot, this.settings, {
      onPlayWorld: (id) => this.openExistingWorld(id),
      onCreateWorld: (name, seed, mode, diff) => this.createAndStartWorld(name, seed, mode, diff),
      onDeleteWorld: (id) => this.removeWorld(id),
      onSettingsChanged: (s) => this.applySettings(s),
      onToggleFullscreen: (fs) => setHostFullscreen(fs),
      onQuitToDesktop: () => this.handleQuitToDesktop(),
      onResumeGame: () => this.resumeGameplay(),
      onToggleGameMode: () => this.toggleGameMode(),
      onSaveNow: () => this.saveActiveWorld(true),
      onSaveAndQuitToTitle: () => this.saveAndReturnToTitle(),
      onRespawn: () => this.respawnPlayer(),
      onCommand: (cmd) => this.executeCommand(cmd),
      onUiClick: () => this.sound.playUiClick(),
      onInventoryClosed: () => this.closeContainerAndResume(),
    });

    this.bindEvents();
    this.bootstrap();
  }

  private async bootstrap() {
    this.settings = await loadSettings();
    this.sound.applySettings(this.settings);
    this.ui.setSettings(this.settings);
    this.camera.fov = this.settings.fov;
    this.camera.updateProjectionMatrix();

    await this.refreshWorldList();
    this.initTitleBackdrop();
    this.exposeDebugHandle();

    requestAnimationFrame((t) => this.loop(t));
  }

  private initTitleBackdrop() {
    if (this.menuChunks) return;
    this.menuSky = new SkySystem(this.menuScene);
    this.menuSky.timeOfDay = 0.24;
    this.menuSky.setShadersEnabled(this.settings.shadersEnabled);
    this.menuChunks = new ChunkManager(
      this.menuScene,
      'voxelforge-title-2026',
      5,
      true,
      undefined,
      this.settings.shadersEnabled,
    );
    this.menuChunks.updateStreaming(0, 0, 12);
  }

  private disposeTitleBackdrop() {
    if (this.menuChunks) {
      this.menuChunks.dispose();
      this.menuChunks = null;
    }
    if (this.menuSky) {
      this.menuSky.dispose();
      this.menuSky = null;
    }
  }

  private async refreshWorldList() {
    const worlds = await listWorlds();
    this.ui.setWorlds(worlds);
  }

  private applySettings(s: GameSettings) {
    this.settings = { ...s };
    this.sound.applySettings(s);
    this.camera.fov = s.fov;
    this.camera.updateProjectionMatrix();
    if (this.menuChunks) this.menuChunks.setShadersEnabled(s.shadersEnabled);
    if (this.menuSky) this.menuSky.setShadersEnabled(s.shadersEnabled);
    if (this.session) {
      this.session.chunks.setRenderDistance(s.renderDistance);
      this.session.chunks.setSmoothLighting(s.smoothLighting);
      this.session.chunks.setShadersEnabled(s.shadersEnabled);
      this.session.sky.setShadersEnabled(s.shadersEnabled);
      this.session.meta.difficulty = s.difficulty;
    }
    saveSettings(this.settings);
  }

  private async createAndStartWorld(name: string, seed: string, gameMode: GameMode, difficulty: Difficulty) {
    const id = `world_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const now = Date.now();
    const meta: WorldSummary = {
      id,
      name,
      seed,
      gameMode,
      difficulty,
      createdAt: now,
      updatedAt: now,
    };
    this.settings.difficulty = difficulty;
    this.ui.setSettings(this.settings);
    this.startSession(meta);
    await this.saveActiveWorld(false);
    await this.refreshWorldList();
  }

  private async openExistingWorld(worldId: string) {
    const data = await loadWorld(worldId);
    if (!data) {
      this.ui.showToast('Failed to load world');
      return;
    }
    this.settings.difficulty = data.meta.difficulty;
    this.ui.setSettings(this.settings);
    this.startSession(data.meta, data);
  }

  private async removeWorld(worldId: string) {
    await deleteWorld(worldId);
    await this.refreshWorldList();
    this.ui.showToast('World deleted');
  }

  private startSession(meta: WorldSummary, saved?: WorldSaveData) {
    this.disposeSession();
    this.disposeTitleBackdrop();

    const chunks = new ChunkManager(
      this.scene,
      meta.seed,
      this.settings.renderDistance,
      this.settings.smoothLighting,
      saved?.deltas,
      this.settings.shadersEnabled,
    );
    const sky = new SkySystem(this.scene);
    sky.timeOfDay = saved?.timeOfDay ?? 0.22;
    sky.setShadersEnabled(this.settings.shadersEnabled);

    const player = new PlayerController(this.scene, this.camera);
    const spawn = saved?.spawn ?? chunks.generator.findSafeSpawn();

    if (saved?.player) {
      player.deserialize(saved.player);
    } else {
      player.position.set(spawn.x, spawn.y, spawn.z);
      player.setGameMode(meta.gameMode);
    }

    const inventory = new InventoryManager();
    if (saved?.inventory) {
      inventory.deserialize(saved.inventory);
    } else if (meta.gameMode === 'creative') {
      inventory.giveCreativeHotbar();
    } else {
      inventory.giveStarterSurvivalKit();
    }

    const furnaces = new FurnaceManager();
    if (saved?.furnaces) {
      furnaces.deserialize(saved.furnaces);
    }

    const drops = new DroppedItemManager(this.scene);
    const mobs = new MobManager(this.scene);

    player.onFootstep = (blockId) => this.sound.playFootstep(getBlockDef(blockId).soundGroup);
    player.onSplash = () => this.sound.playSplash();
    player.onHurt = () => this.sound.playHurt();
    player.onDeath = () => {
      this.exitPointerLock();
      this.ui.setScreen('dead');
    };

    mobs.onMobDrop = (stack, x, y, z) => drops.spawn(stack, x, y, z);
    mobs.onMobHurt = () => this.sound.playHurt();
    mobs.onPlayerAttacked = (dmg) => player.damage(dmg);

    this.session = {
      meta,
      spawn,
      chunks,
      sky,
      player,
      inventory,
      furnaces,
      drops,
      mobs,
      lastAutosaveMs: performance.now(),
    };

    // Stream immediate spawn chunks promptly & sync 3D held item in hand
    chunks.updateStreaming(player.position.x, player.position.z, 12);
    this.ui.bindInventory(inventory);
    this.ui.creativeCatalogVisible = player.gameMode === 'creative';
    this.syncViewmodel();
    this.ui.setScreen('playing');
    this.requestPointerLock();
  }

  private disposeSession() {
    if (!this.session) return;
    this.session.chunks.dispose();
    this.session.sky.dispose();
    this.session.player.dispose();
    this.session.drops.dispose();
    this.session.mobs.dispose();
    this.session = null;
    this.ui.bindInventory(null);
    this.resetInput();
  }

  private async saveActiveWorld(showToast: boolean) {
    const s = this.session;
    if (!s) return;
    s.meta.gameMode = s.player.gameMode;
    s.meta.difficulty = this.settings.difficulty;
    const payload: WorldSaveData = {
      version: 1,
      meta: { ...s.meta, updatedAt: Date.now() },
      timeOfDay: s.sky.timeOfDay,
      spawn: s.spawn,
      player: s.player.serialize(),
      inventory: s.inventory.serialize(),
      furnaces: s.furnaces.serialize(),
      deltas: s.chunks.serializeDeltas(),
    };
    await saveWorld(payload);
    s.lastAutosaveMs = performance.now();
    if (showToast) this.ui.showToast('World saved');
  }

  private async saveAndReturnToTitle() {
    await this.saveActiveWorld(false);
    this.exitPointerLock();
    this.disposeSession();
    await this.refreshWorldList();
    this.initTitleBackdrop();
    this.ui.setScreen('title');
  }

  private async handleQuitToDesktop() {
    if (this.session) {
      await this.saveActiveWorld(false);
    }
    quitToDesktop();
  }

  private resumeGameplay() {
    if (!this.session) return;
    this.ui.setScreen('playing');
    this.requestPointerLock();
  }

  private closeContainerAndResume() {
    if (!this.session) return;
    const leftover = this.session.inventory.returnCraftingToInventory();
    for (const item of leftover) {
      const p = this.session.player.position;
      this.session.drops.spawn(item, p.x, p.y + 1.2, p.z);
    }
    this.syncViewmodel();
    this.ui.setScreen('playing');
    this.requestPointerLock();
  }

  private toggleGameMode() {
    const s = this.session;
    if (!s) return;
    const next: GameMode = s.player.gameMode === 'survival' ? 'creative' : 'survival';
    s.player.setGameMode(next);
    this.ui.creativeCatalogVisible = next === 'creative';
    this.ui.addChatMessage(`Game mode set to ${next.toUpperCase()}`);
    this.ui.showToast(`Mode: ${next.toUpperCase()}`);
  }

  private respawnPlayer() {
    const s = this.session;
    if (!s) return;
    s.player.respawn(s.spawn);
    this.ui.setScreen('playing');
    this.requestPointerLock();
  }

  private executeCommand(raw: string) {
    const s = this.session;
    if (!s) return;
    if (!raw.startsWith('/')) {
      this.ui.addChatMessage(`<Player> ${raw}`);
      return;
    }
    const parts = raw.slice(1).trim().split(/\s+/);
    const cmd = parts[0]?.toLowerCase();
    if (cmd === 'gamemode' || cmd === 'gm') {
      const target = parts[1]?.toLowerCase();
      if (target === 'creative' || target === 'c' || target === '1') {
        s.player.setGameMode('creative');
        this.ui.creativeCatalogVisible = true;
        this.ui.addChatMessage('Game mode set to CREATIVE');
      } else if (target === 'survival' || target === 's' || target === '0') {
        s.player.setGameMode('survival');
        this.ui.creativeCatalogVisible = false;
        this.ui.addChatMessage('Game mode set to SURVIVAL');
      } else {
        this.ui.addChatMessage('Usage: /gamemode <survival|creative>');
      }
    } else if (cmd === 'time') {
      const val = parts[2]?.toLowerCase() ?? parts[1]?.toLowerCase();
      if (val === 'day' || val === 'noon') {
        s.sky.timeOfDay = 0.25;
        this.ui.addChatMessage('Time set to day');
      } else if (val === 'night' || val === 'midnight') {
        s.sky.timeOfDay = 0.75;
        this.ui.addChatMessage('Time set to night');
      } else if (val === 'dawn') {
        s.sky.timeOfDay = 0.02;
        this.ui.addChatMessage('Time set to dawn');
      } else {
        this.ui.addChatMessage('Usage: /time set <day|night|dawn>');
      }
    } else if (cmd === 'locate' && parts[1]?.toLowerCase() === 'village') {
      const v = s.chunks.generator.getNearestVillage(s.player.position.x, s.player.position.z, 5);
      if (v) {
        const dist = Math.round(Math.hypot(v.cx - s.player.position.x, v.cz - s.player.position.z));
        this.ui.addChatMessage(`Nearest ${v.wood} village at X:${v.cx} Y:${v.cy + 1} Z:${v.cz} (${dist} blocks away). Use /tp village to travel.`);
      } else {
        this.ui.addChatMessage('No village found nearby.');
      }
    } else if (cmd === 'tp' && parts[1]?.toLowerCase() === 'village') {
      const v = s.chunks.generator.getNearestVillage(s.player.position.x, s.player.position.z, 5);
      if (v) {
        s.player.position.set(v.cx + 3.5, v.cy + 2.0, v.cz + 3.5);
        s.player.velocity.set(0, 0, 0);
        this.ui.addChatMessage(`Teleported to village at ${v.cx}, ${v.cy + 2}, ${v.cz}`);
      } else {
        this.ui.addChatMessage('No village found nearby.');
      }
    } else if (cmd === 'tp' && parts.length >= 4) {
      const x = Number(parts[1]);
      const y = Number(parts[2]);
      const z = Number(parts[3]);
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
        s.player.position.set(x, y, z);
        s.player.velocity.set(0, 0, 0);
        this.ui.addChatMessage(`Teleported to ${x}, ${y}, ${z}`);
      }
    } else if (cmd === 'give' && parts[1]) {
      const itemId = parts[1];
      const count = Math.max(1, Math.min(64, Number(parts[2] ?? 1) || 1));
      if (getItemDef(itemId)) {
        s.inventory.addItem(createItemStack(itemId, count));
        this.syncViewmodel();
        this.ui.addChatMessage(`Gave ${count} × ${getItemDef(itemId)!.name}`);
      } else {
        this.ui.addChatMessage(`Unknown item ID: ${itemId}`);
      }
    } else if (cmd === 'seed') {
      this.ui.addChatMessage(`World Seed: ${s.meta.seed}`);
    } else {
      this.ui.addChatMessage('Commands: /locate village, /tp village, /gamemode <survival|creative>, /time set <day|night>, /tp <x> <y> <z>, /give <id> [n], /seed');
    }
  }

  private requestPointerLock() {
    if (document.pointerLockElement !== this.canvas) {
      this.canvas.requestPointerLock?.();
    }
  }

  private exitPointerLock() {
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }
  }

  private resetInput() {
    this.input.forward = false;
    this.input.backward = false;
    this.input.left = false;
    this.input.right = false;
    this.input.jump = false;
    this.input.sprint = false;
    this.input.sneak = false;
    this.leftMouseDown = false;
    this.rightMouseDown = false;
    this.miningProgress = 0;
    this.miningTargetKey = '';
  }

  private bindEvents() {
    window.addEventListener('resize', () => {
      this.renderer.setSize(window.innerWidth, window.innerHeight);
      const aspect = window.innerWidth / Math.max(1, window.innerHeight);
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
      this.menuCamera.aspect = aspect;
      this.menuCamera.updateProjectionMatrix();
    });

    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    this.canvas.addEventListener('mousedown', (e) => {
      if (!this.session || this.ui.isBlockingGameplay()) return;
      if (document.pointerLockElement !== this.canvas) {
        this.requestPointerLock();
        return;
      }
      if (e.button === 0) {
        this.leftMouseDown = true;
        this.handlePrimaryClick();
      } else if (e.button === 2) {
        this.rightMouseDown = true;
        this.handleSecondaryClick();
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) {
        this.leftMouseDown = false;
        this.miningProgress = 0;
        this.miningTargetKey = '';
        this.session?.player.setCrackOverlay(0, 0, 0, 0);
      } else if (e.button === 2) {
        this.rightMouseDown = false;
      }
    });

    window.addEventListener('mousemove', (e) => {
      if (!this.session || this.ui.isBlockingGameplay()) return;
      if (document.pointerLockElement !== this.canvas) return;
      const sens = 0.0022 * this.settings.mouseSensitivity;
      this.session.player.yaw -= e.movementX * sens;
      this.session.player.pitch = Math.max(
        -Math.PI / 2 + 0.01,
        Math.min(Math.PI / 2 - 0.01, this.session.player.pitch - e.movementY * sens),
      );
    });

    window.addEventListener('wheel', (e) => {
      if (!this.session || this.ui.isBlockingGameplay()) return;
      const delta = e.deltaY > 0 ? 1 : -1;
      this.session.inventory.setSelectedHotbar(this.session.inventory.selectedHotbar + delta);
      this.syncViewmodel();
    });

    document.addEventListener('pointerlockchange', () => {
      if (!this.session) return;
      if (document.pointerLockElement !== this.canvas && this.ui.screen === 'playing' && !this.ui.chatOpen) {
        this.resetInput();
        this.ui.setScreen('pause');
      }
    });

    window.addEventListener('keydown', (e) => {
      // Fullscreen toggle (F11 or Alt+Enter)
      if (e.code === 'F11' || (e.altKey && e.code === 'Enter')) {
        e.preventDefault();
        this.settings.fullscreen = !this.settings.fullscreen;
        setHostFullscreen(this.settings.fullscreen);
        saveSettings(this.settings);
        return;
      }

      if (!this.session) return;

      if (e.code === 'F3') {
        e.preventDefault();
        this.ui.f3Visible = !this.ui.f3Visible;
        return;
      }

      if (e.code === 'F4') {
        e.preventDefault();
        this.settings.shadersEnabled = !this.settings.shadersEnabled;
        this.ui.setSettings(this.settings);
        this.applySettings(this.settings);
        this.ui.showToast(`Shaders: ${this.settings.shadersEnabled ? 'ON' : 'OFF'}`);
        return;
      }

      if (e.code === 'Escape') {
        if (this.ui.chatOpen) {
          this.ui.closeChat();
          return;
        }
        if (this.ui.screen === 'inventory' || this.ui.screen === 'crafting' || this.ui.screen === 'furnace') {
          this.closeContainerAndResume();
          return;
        }
        if (this.ui.screen === 'pause') {
          this.resumeGameplay();
          return;
        }
        if (this.ui.screen === 'playing') {
          this.exitPointerLock();
          this.resetInput();
          this.ui.setScreen('pause');
          return;
        }
      }

      if (this.ui.chatOpen) return;

      if (e.code === 'KeyE') {
        e.preventDefault();
        if (this.ui.screen === 'playing') {
          this.resetInput();
          this.exitPointerLock();
          this.session.inventory.setCraftGridSize(2);
          this.ui.creativeCatalogVisible = this.session.player.gameMode === 'creative';
          this.ui.setScreen('inventory');
        } else if (this.ui.screen === 'inventory' || this.ui.screen === 'crafting' || this.ui.screen === 'furnace') {
          this.closeContainerAndResume();
        }
        return;
      }

      if (this.ui.screen !== 'playing') return;

      if (e.code === 'KeyT' || e.key === '/') {
        e.preventDefault();
        this.resetInput();
        this.exitPointerLock();
        this.ui.openChat(e.key === '/' ? '/' : '');
        return;
      }

      if (e.code === 'KeyQ') {
        const dropped = this.session.inventory.dropOneHeld();
        if (dropped) {
          const eye = this.session.player.getEyePosition();
          const dir = this.session.player.getLookDirection();
          this.session.drops.spawn(
            dropped,
            eye.x + dir.x * 0.7,
            eye.y - 0.25,
            eye.z + dir.z * 0.7,
            dir.x * 5.2,
            2.4,
            dir.z * 5.2,
            0.55,
          );
          this.session.player.triggerSwing();
          this.syncViewmodel();
        }
        return;
      }

      // Hotbar 1-9
      if (e.code.startsWith('Digit')) {
        const num = Number(e.code.slice(5));
        if (num >= 1 && num <= 9) {
          this.session.inventory.setSelectedHotbar(num - 1);
          this.syncViewmodel();
          return;
        }
      }

      switch (e.code) {
        case 'KeyW':
          this.input.forward = true;
          break;
        case 'KeyS':
          this.input.backward = true;
          break;
        case 'KeyA':
          this.input.left = true;
          break;
        case 'KeyD':
          this.input.right = true;
          break;
        case 'Space':
          e.preventDefault();
          if (!e.repeat) {
            this.session.player.handleSpaceTap(performance.now());
          }
          this.input.jump = true;
          break;
        case 'ControlLeft':
        case 'ControlRight':
          this.input.sprint = true;
          break;
        case 'ShiftLeft':
        case 'ShiftRight':
          this.input.sneak = true;
          break;
      }
    });

    window.addEventListener('keyup', (e) => {
      switch (e.code) {
        case 'KeyW':
          this.input.forward = false;
          break;
        case 'KeyS':
          this.input.backward = false;
          break;
        case 'KeyA':
          this.input.left = false;
          break;
        case 'KeyD':
          this.input.right = false;
          break;
        case 'Space':
          this.input.jump = false;
          break;
        case 'ControlLeft':
        case 'ControlRight':
          this.input.sprint = false;
          break;
        case 'ShiftLeft':
        case 'ShiftRight':
          this.input.sneak = false;
          break;
      }
    });
  }

  private syncViewmodel() {
    const s = this.session;
    if (!s) return;
    s.player.setHeldItem(s.inventory.getHeldItem());
  }

  private handlePrimaryClick() {
    const s = this.session;
    if (!s) return;
    s.player.triggerSwing();

    // 1. Check mob attack first
    if (this.attackCooldown <= 0) {
      const held = s.inventory.getHeldItem();
      const dmg = (held ? getItemDef(held.itemId)?.attackDamage : undefined) ?? 2;
      const eye = s.player.getEyePosition();
      const dir = s.player.getLookDirection();
      if (s.mobs.tryAttackMob(eye, dir, 4.2, dmg)) {
        this.attackCooldown = 0.35;
        if (s.player.gameMode === 'survival') s.inventory.damageHeldTool(1);
        return;
      }
    }

    // 2. Instant break in Creative mode
    if (s.player.gameMode === 'creative' && this.currentHit) {
      this.breakBlockAt(this.currentHit.x, this.currentHit.y, this.currentHit.z, false);
    }
  }

  private handleSecondaryClick() {
    const s = this.session;
    if (!s) return;
    const hit = this.currentHit;

    // 1. Interact with Crafting Table or Furnace (unless sneaking to place blocks on it)
    if (hit && !s.player.sneaking) {
      const def = getBlockDef(hit.blockId);
      if (def.interactable === 'crafting') {
        this.resetInput();
        this.exitPointerLock();
        s.inventory.setCraftGridSize(3);
        this.ui.creativeCatalogVisible = false;
        this.ui.setScreen('crafting');
        return;
      }
      if (def.interactable === 'furnace') {
        this.resetInput();
        this.exitPointerLock();
        const f = s.furnaces.getOrCreate(hit.x, hit.y, hit.z);
        this.ui.creativeCatalogVisible = false;
        this.ui.setScreen('furnace', f);
        return;
      }
    }

    const held = s.inventory.getHeldItem();
    if (!held) return;
    const itemDef = getItemDef(held.itemId);
    if (!itemDef) return;

    // 2. Eat food if holding food
    if (itemDef.foodRestore && s.player.eatFood(itemDef.foodRestore)) {
      s.inventory.consumeHeld(1);
      s.player.triggerSwing();
      this.sound.playPickup();
      this.syncViewmodel();
      return;
    }

    // 3. Place block
    if (hit && itemDef.blockId !== undefined && itemDef.blockId !== BlockId.AIR) {
      const px = hit.x + hit.nx;
      const py = hit.y + hit.ny;
      const pz = hit.z + hit.nz;
      const existing = s.chunks.getBlock(px, py, pz);
      if (!getBlockDef(existing).replaceable) return;

      const placeDef = getBlockDef(itemDef.blockId);
      if (placeDef.solid && s.player.intersectsBlock(px, py, pz)) return;

      if (s.chunks.setBlock(px, py, pz, itemDef.blockId, true)) {
        if (s.player.gameMode === 'survival') {
          s.inventory.consumeHeld(1);
        }
        s.player.triggerSwing();
        this.sound.playBlockPlace(placeDef.soundGroup);
        this.rightPlaceCooldown = 0.2;
        this.syncViewmodel();
      }
    }
  }

  private breakBlockAt(x: number, y: number, z: number, dropLoot: boolean) {
    const s = this.session;
    if (!s) return;
    const id = s.chunks.getBlock(x, y, z);
    const def = BLOCK_DEFS[id];
    if (!def || id === BlockId.AIR) return;
    if (def.hardness < 0 && s.player.gameMode !== 'creative') return;

    if (s.chunks.setBlock(x, y, z, BlockId.AIR, true)) {
      this.sound.playBlockBreak(def.soundGroup);
      // Drop furnace contents if breaking a furnace
      if (id === BlockId.FURNACE_IDLE || id === BlockId.FURNACE_LIT) {
        const contents = s.furnaces.remove(x, y, z);
        for (const item of contents) {
          s.drops.spawn(item, x + 0.5, y + 0.5, z + 0.5);
        }
      }
      if (dropLoot) {
        const held = s.inventory.getHeldItem();
        const { canHarvest } = computeMiningStats(id, held);
        if (canHarvest && def.dropItem && def.dropCount > 0) {
          s.drops.spawn(createItemStack(def.dropItem, def.dropCount), x + 0.5, y + 0.5, z + 0.5);
        }
        s.inventory.damageHeldTool(1);
      }
      this.miningProgress = 0;
      this.miningTargetKey = '';
      s.player.setCrackOverlay(0, 0, 0, 0);
      this.syncViewmodel();
    }
  }

  private updateGameplay(dt: number) {
    const s = this.session!;
    const blocked = this.ui.isBlockingGameplay();

    // Always keep chunk streaming, sky, and furnaces alive when not paused
    if (this.ui.screen !== 'pause' && this.ui.screen !== 'settings' && this.ui.screen !== 'dead') {
      s.chunks.updateStreaming(s.player.position.x, s.player.position.z, 3);
      s.sky.update(dt, s.player.position, s.chunks.uniforms);

      // Advance furnaces & toggle lit/idle block visuals + voxel light!
      s.furnaces.update(dt, (fx, fy, fz, lit) => {
        const cur = s.chunks.getBlock(fx, fy, fz);
        if (cur === BlockId.FURNACE_IDLE || cur === BlockId.FURNACE_LIT) {
          s.chunks.setBlock(fx, fy, fz, lit ? BlockId.FURNACE_LIT : BlockId.FURNACE_IDLE, true);
        }
      });

      if (s.furnaces.hasAnyLit()) {
        this.crackleTimer -= dt;
        if (this.crackleTimer <= 0) {
          this.crackleTimer = 0.6 + Math.random() * 0.9;
          this.sound.playFurnaceCrackle();
        }
      }

      const activeInput: PlayerInputState = blocked
        ? { forward: false, backward: false, left: false, right: false, jump: false, sprint: false, sneak: false }
        : this.input;

      // Wait until the player's chunk is loaded before applying gravity so player never falls into unloaded air
      if (s.chunks.isChunkLoaded(Math.floor(s.player.position.x), Math.floor(s.player.position.z))) {
        s.player.update(dt, activeInput, (x, y, z) => s.chunks.getBlock(x, y, z));
      }

      s.drops.update(
        dt,
        s.player.position,
        (x, y, z) => s.chunks.getBlock(x, y, z),
        (stack) => {
          const ok = s.inventory.addItem(stack);
          if (ok) {
            this.sound.playPickup();
            this.syncViewmodel();
          }
          return ok;
        },
      );

      const nearestVillage = s.chunks.generator.getNearestVillage(s.player.position.x, s.player.position.z, 2);

      s.mobs.update(
        dt,
        s.player.position,
        s.sky.isNight(),
        this.settings.difficulty,
        (x, y, z) => s.chunks.getBlock(x, y, z),
        (x, z) => s.chunks.isChunkLoaded(x, z),
        nearestVillage,
      );
    }

    // Raycast & Mining
    if (!blocked) {
      if (this.attackCooldown > 0) this.attackCooldown -= dt;
      if (this.rightPlaceCooldown > 0) this.rightPlaceCooldown -= dt;

      const eye = s.player.getEyePosition();
      const dir = s.player.getLookDirection();
      const hit = raycastVoxels(
        eye.x,
        eye.y,
        eye.z,
        dir.x,
        dir.y,
        dir.z,
        REACH_DISTANCE,
        (x, y, z) => s.chunks.getBlock(x, y, z),
      );
      this.currentHit = hit;

      if (hit) {
        s.player.selectionBox.visible = true;
        s.player.selectionBox.position.set(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
      } else {
        s.player.selectionBox.visible = false;
      }

      if (this.rightMouseDown && this.rightPlaceCooldown <= 0) {
        this.handleSecondaryClick();
      }

      // Continuous Survival mining with 10-stage crack overlay
      if (this.leftMouseDown && hit) {
        const key = `${hit.x},${hit.y},${hit.z}`;
        if (s.player.gameMode === 'creative') {
          this.miningProgress += dt;
          if (this.miningProgress >= 0.16) {
            this.miningProgress = 0;
            this.breakBlockAt(hit.x, hit.y, hit.z, false);
          }
        } else {
          if (key !== this.miningTargetKey) {
            this.miningTargetKey = key;
            this.miningProgress = 0;
          }
          const { duration } = computeMiningStats(hit.blockId, s.inventory.getHeldItem());
          if (Number.isFinite(duration)) {
            this.miningProgress += dt / duration;
            s.player.setCrackOverlay(hit.x, hit.y, hit.z, this.miningProgress);
            if (Math.floor(this.miningProgress * 5) !== Math.floor((this.miningProgress - dt / duration) * 5)) {
              s.player.triggerSwing();
            }
            if (this.miningProgress >= 1.0) {
              this.breakBlockAt(hit.x, hit.y, hit.z, true);
            }
          } else {
            s.player.setCrackOverlay(0, 0, 0, 0);
          }
        }
      } else {
        this.miningProgress = 0;
        this.miningTargetKey = '';
        s.player.setCrackOverlay(0, 0, 0, 0);
      }
    } else {
      s.player.selectionBox.visible = false;
      s.player.setCrackOverlay(0, 0, 0, 0);
    }

    // 30-second Delta Auto-Save
    if (performance.now() - s.lastAutosaveMs >= AUTOSAVE_INTERVAL_MS) {
      s.lastAutosaveMs = performance.now();
      this.saveActiveWorld(true);
    }

    // Compute compass facing + biome + nearest village for F3 HUD
    const yawNorm = (((-s.player.yaw * 180) / Math.PI) % 360 + 360) % 360;
    const facing = yawNorm < 45 || yawNorm >= 315 ? 'North (-Z)' : yawNorm < 135 ? 'East (+X)' : yawNorm < 225 ? 'South (+Z)' : 'West (-X)';
    const col = s.chunks.generator.sampleColumn(Math.floor(s.player.position.x), Math.floor(s.player.position.z));
    const vNear = s.chunks.generator.getNearestVillage(s.player.position.x, s.player.position.z, 3);
    const nearestVillageText = vNear
      ? `Village: ${vNear.cx},${vNear.cz} (${Math.round(Math.hypot(vNear.cx - s.player.position.x, vNear.cz - s.player.position.z))}m)`
      : 'Village: none nearby';

    this.ui.updateTick(dt, {
      health: s.player.health,
      maxHealth: s.player.maxHealth,
      hunger: s.player.hunger,
      maxHunger: s.player.maxHunger,
      gameMode: s.player.gameMode,
      flying: s.player.flying,
      eyesInWater: s.player.eyesInWater,
      hurtFlash: s.player.hurtFlashTimer > 0,
      fps: this.currentFps,
      x: s.player.position.x,
      y: s.player.position.y,
      z: s.player.position.z,
      biome: col.biome,
      facing,
      loadedChunks: s.chunks.getLoadedChunkCount(),
      mobCount: s.mobs.getCount(),
      dropCount: s.drops.getCount(),
      timeOfDay: s.sky.timeOfDay,
      seed: s.meta.seed,
      shadersEnabled: this.settings.shadersEnabled,
      nearestVillageText,
    });
  }

  private loop(now: number) {
    requestAnimationFrame((t) => this.loop(t));
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;

    this.fpsFrames++;
    this.fpsAccum += dt;
    if (this.fpsAccum >= 0.5) {
      this.currentFps = Math.round(this.fpsFrames / this.fpsAccum);
      this.fpsFrames = 0;
      this.fpsAccum = 0;
    }

    if (this.session) {
      this.updateGameplay(dt);
      this.renderer.render(this.scene, this.camera);
    } else {
      // Animate live 3D voxel landscape behind Title / World Manager screens
      this.menuAngle += dt * 0.08;
      const rx = Math.cos(this.menuAngle) * 32;
      const rz = Math.sin(this.menuAngle) * 32;
      this.menuCamera.position.set(rx, 76, rz);
      this.menuCamera.lookAt(0, 52, 0);
      if (this.menuChunks && this.menuSky) {
        this.menuChunks.updateStreaming(0, 0, 2);
        this.menuSky.update(dt * 0.35, this.menuCamera.position, this.menuChunks.uniforms);
      }
      this.ui.updateTick(dt);
      this.renderer.render(this.menuScene, this.menuCamera);
    }
  }

  private exposeDebugHandle() {
    (window as unknown as Record<string, unknown>).__VOXELFORGE__ = {
      getApp: () => this,
      getFps: () => this.currentFps,
      getSession: () => this.session,
      getUi: () => this.ui,
      createAndStartWorld: (name: string, seed: string, mode: GameMode, diff: Difficulty) =>
        this.createAndStartWorld(name, seed, mode, diff),
      openExistingWorld: (id: string) => this.openExistingWorld(id),
      saveNow: () => this.saveActiveWorld(false),
    };
  }
}

new VoxelForgeApp();
