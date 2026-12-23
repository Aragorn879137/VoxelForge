import { Difficulty, GameMode, GameSettings } from '../voxel/constants';
import { getItemIconUrl } from '../voxel/atlas';
import { createItemStack, getAllItems, getItemDef, ItemStack } from '../inventory/items';
import { InventoryManager, SlotLocation } from '../inventory/inventory';
import { canCraftRecipe, RECIPES } from '../inventory/recipes';
import { FurnaceState } from '../inventory/furnace';
import { WorldSummary } from '../save/storage';

export type UiScreen =
  | 'title'
  | 'worlds'
  | 'create_world'
  | 'settings'
  | 'playing'
  | 'inventory'
  | 'crafting'
  | 'furnace'
  | 'pause'
  | 'dead';

export interface HudState {
  health: number;
  maxHealth: number;
  hunger: number;
  maxHunger: number;
  gameMode: GameMode;
  flying: boolean;
  eyesInWater: boolean;
  hurtFlash: boolean;
  fps: number;
  x: number;
  y: number;
  z: number;
  biome: string;
  facing: string;
  loadedChunks: number;
  mobCount: number;
  dropCount: number;
  timeOfDay: number;
  seed: string;
  shadersEnabled: boolean;
  nearestVillageText: string;
}

export interface UiCallbacks {
  onPlayWorld: (worldId: string) => void;
  onCreateWorld: (name: string, seed: string, gameMode: GameMode, difficulty: Difficulty) => void;
  onDeleteWorld: (worldId: string) => void;
  onSettingsChanged: (settings: GameSettings) => void;
  onToggleFullscreen: (fullscreen: boolean) => void;
  onQuitToDesktop: () => void;
  onResumeGame: () => void;
  onToggleGameMode: () => void;
  onSaveNow: () => void;
  onSaveAndQuitToTitle: () => void;
  onRespawn: () => void;
  onCommand: (cmd: string) => void;
  onUiClick: () => void;
  onInventoryClosed: () => void;
}

const HEART_FULL = `<svg class="bar-icon" viewBox="0 0 9 9"><path fill="#1a0b0b" d="M1 1h2v1h1v1h1V2h1V1h2v1h1v3H8v1H7v1H6v1H5v1H4V8H3V7H2V6H1V5H0V2h1z"/><path fill="#e32b2b" d="M1 2h2v1h1v1h1V3h1V2h2v3H7v1H6v1H5v1H4V7H3V6H2V5H1z"/><rect x="2" y="2" width="1" height="1" fill="#ff9e9e"/></svg>`;
const HEART_HALF = `<svg class="bar-icon" viewBox="0 0 9 9"><path fill="#1a0b0b" d="M1 1h2v1h1v1h1V2h1V1h2v1h1v3H8v1H7v1H6v1H5v1H4V8H3V7H2V6H1V5H0V2h1z"/><path fill="#3a2b2b" d="M1 2h2v1h1v1h1V3h1V2h2v3H7v1H6v1H5v1H4V7H3V6H2V5H1z"/><path fill="#e32b2b" d="M1 2h2v1h1v5H4V7H3V6H2V5H1z"/></svg>`;
const HEART_EMPTY = `<svg class="bar-icon" viewBox="0 0 9 9"><path fill="#1a0b0b" d="M1 1h2v1h1v1h1V2h1V1h2v1h1v3H8v1H7v1H6v1H5v1H4V8H3V7H2V6H1V5H0V2h1z"/><path fill="#3a2b2b" d="M1 2h2v1h1v1h1V3h1V2h2v3H7v1H6v1H5v1H4V7H3V6H2V5H1z"/></svg>`;

const FOOD_FULL = `<svg class="bar-icon" viewBox="0 0 9 9"><path fill="#1f1208" d="M4 1h3v1h1v3H7v1H5v1H4v1H1V6h1V5h1V4h1z"/><path fill="#c47431" d="M4 2h3v3H5v1H4V4h1V3H4z"/><rect x="2" y="6" width="2" height="1" fill="#e6dcc6"/></svg>`;
const FOOD_HALF = `<svg class="bar-icon" viewBox="0 0 9 9"><path fill="#1f1208" d="M4 1h3v1h1v3H7v1H5v1H4v1H1V6h1V5h1V4h1z"/><path fill="#3b2b1d" d="M4 2h3v3H5v1H4V4h1V3H4z"/><path fill="#c47431" d="M4 2h1v4H4z"/><rect x="2" y="6" width="2" height="1" fill="#e6dcc6"/></svg>`;
const FOOD_EMPTY = `<svg class="bar-icon" viewBox="0 0 9 9"><path fill="#1f1208" d="M4 1h3v1h1v3H7v1H5v1H4v1H1V6h1V5h1V4h1z"/><path fill="#3b2b1d" d="M4 2h3v3H5v1H4V4h1V3H4z"/></svg>`;

export class UiManager {
  private root: HTMLElement;
  screen: UiScreen = 'title';
  private settingsReturnScreen: UiScreen = 'title';
  f3Visible = false;
  chatOpen = false;
  recipeBookOpen = true;
  creativeSearch = '';

  private worlds: WorldSummary[] = [];
  private settings: GameSettings;
  private inventory: InventoryManager | null = null;
  private activeFurnace: FurnaceState | null = null;
  private toastText = '';
  private toastTimer = 0;
  private chatLog: { text: string; expiresAt: number }[] = [];

  private mouseX = 0;
  private mouseY = 0;
  private hoveredItem: ItemStack | null = null;
  private isDraggingRight = false;
  private draggedSlots = new Set<string>();

  // Persistent HUD nodes for zero-allocation 60-144 FPS HUD updates
  private hudWrap: HTMLDivElement;
  private modalWrap: HTMLDivElement;
  private cursorEl: HTMLDivElement;
  private tooltipEl: HTMLDivElement;
  private f3El: HTMLDivElement;
  private toastEl: HTMLDivElement;
  private chatEl: HTMLDivElement;

  constructor(
    root: HTMLElement,
    settings: GameSettings,
    private cb: UiCallbacks,
  ) {
    this.root = root;
    this.settings = { ...settings };

    this.hudWrap = document.createElement('div');
    this.modalWrap = document.createElement('div');
    this.f3El = document.createElement('div');
    this.f3El.className = 'f3-overlay';
    this.f3El.style.display = 'none';

    this.toastEl = document.createElement('div');
    this.toastEl.className = 'toast-banner';
    this.toastEl.style.display = 'none';

    this.chatEl = document.createElement('div');
    this.chatEl.className = 'chat-box';

    this.cursorEl = document.createElement('div');
    this.cursorEl.className = 'cursor-stack';
    this.cursorEl.style.display = 'none';

    this.tooltipEl = document.createElement('div');
    this.tooltipEl.className = 'item-tooltip';
    this.tooltipEl.style.display = 'none';

    this.root.append(
      this.hudWrap,
      this.f3El,
      this.toastEl,
      this.chatEl,
      this.modalWrap,
      this.cursorEl,
      this.tooltipEl,
    );

    window.addEventListener('mousemove', (e) => {
      this.mouseX = e.clientX;
      this.mouseY = e.clientY;
      this.positionCursorAndTooltip();
    });

    window.addEventListener('mouseup', () => {
      this.isDraggingRight = false;
      this.draggedSlots.clear();
    });

    this.renderModal();
  }

  setWorlds(worlds: WorldSummary[]) {
    this.worlds = worlds;
    if (this.screen === 'worlds') this.renderModal();
  }

  setSettings(settings: GameSettings) {
    this.settings = { ...settings };
  }

  bindInventory(inv: InventoryManager | null) {
    this.inventory = inv;
  }

  showToast(text: string, duration = 2.4) {
    this.toastText = text;
    this.toastTimer = duration;
    this.toastEl.textContent = text;
    this.toastEl.style.display = 'block';
  }

  addChatMessage(text: string) {
    this.chatLog.push({ text, expiresAt: performance.now() + 9000 });
    if (this.chatLog.length > 8) this.chatLog.shift();
    this.renderChat();
  }

  openChat(initialText = '') {
    if (this.screen !== 'playing') return;
    this.chatOpen = true;
    this.renderChat(initialText);
  }

  closeChat() {
    this.chatOpen = false;
    this.renderChat();
  }

  private renderChat(initialInput?: string) {
    const now = performance.now();
    const visible = this.chatLog.filter((m) => this.chatOpen || m.expiresAt > now);
    this.chatEl.innerHTML = '';

    if (visible.length > 0) {
      const list = document.createElement('div');
      list.className = 'chat-messages';
      for (const line of visible) {
        const div = document.createElement('div');
        div.className = 'chat-line';
        div.textContent = line.text;
        list.appendChild(div);
      }
      this.chatEl.appendChild(list);
    }

    if (this.chatOpen) {
      const wrap = document.createElement('div');
      wrap.className = 'chat-input-wrap';
      const input = document.createElement('input');
      input.className = 'chat-input';
      input.type = 'text';
      input.placeholder = 'Type a command (/locate village, /gamemode creative, /time set day)...';
      input.value = initialInput ?? '';
      input.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          const val = input.value.trim();
          this.closeChat();
          if (val) this.cb.onCommand(val);
        } else if (e.key === 'Escape') {
          this.closeChat();
        }
      });
      wrap.appendChild(input);
      this.chatEl.appendChild(wrap);
      setTimeout(() => input.focus(), 0);
    }
  }

  setScreen(screen: UiScreen, furnace: FurnaceState | null = null) {
    if (screen === 'settings') {
      this.settingsReturnScreen = this.screen === 'pause' ? 'pause' : 'title';
    }
    this.screen = screen;
    this.activeFurnace = furnace;
    this.hoveredItem = null;
    this.updateTooltip();
    this.updateCursorVisual();

    if (screen === 'playing') {
      this.modalWrap.innerHTML = '';
    } else {
      this.renderModal();
    }
  }

  isBlockingGameplay(): boolean {
    return this.screen !== 'playing' || this.chatOpen;
  }

  updateTick(dt: number, hud?: HudState) {
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) {
        this.toastEl.style.display = 'none';
      }
    }

    if (this.screen === 'playing' || this.screen === 'inventory' || this.screen === 'crafting' || this.screen === 'furnace' || this.screen === 'pause') {
      if (hud) this.renderHud(hud);
      if (this.screen === 'furnace') this.updateFurnaceMeters();
    } else {
      this.hudWrap.innerHTML = '';
      this.f3El.style.display = 'none';
    }
  }

  private renderHud(hud: HudState) {
    // F3 debug overlay
    if (this.f3Visible) {
      this.f3El.style.display = 'block';
      const cx = Math.floor(hud.x / 16);
      const cz = Math.floor(hud.z / 16);
      const hours = Math.floor(((hud.timeOfDay * 24) + 6) % 24);
      const mins = Math.floor((((hud.timeOfDay * 24) + 6) % 1) * 60);
      const clock = `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
      this.f3El.textContent =
        `VoxelForge 1.0  |  ${hud.fps} FPS  |  Shaders: ${hud.shadersEnabled ? 'ON' : 'OFF'} (F4)\n` +
        `XYZ: ${hud.x.toFixed(2)} / ${hud.y.toFixed(2)} / ${hud.z.toFixed(2)}\n` +
        `Chunk: ${cx}, ${cz}  |  Loaded: ${hud.loadedChunks}\n` +
        `Biome: ${hud.biome}  |  Facing: ${hud.facing}\n` +
        `Mode: ${hud.gameMode}${hud.flying ? ' (Flying)' : ''}  |  Time: ${clock}\n` +
        `Mobs: ${hud.mobCount}  |  Drops: ${hud.dropCount}  |  ${hud.nearestVillageText}\n` +
        `Seed: ${hud.seed}`;
    } else {
      this.f3El.style.display = 'none';
    }

    // Build HUD markup
    const inv = this.inventory;
    if (!inv) return;

    const held = inv.getHeldItem();
    const heldName = held ? getItemDef(held.itemId)?.name ?? '' : '';

    let statusHtml = '';
    if (hud.gameMode === 'survival') {
      let hearts = '';
      for (let i = 0; i < 10; i++) {
        const hp = hud.health - i * 2;
        hearts += hp >= 2 ? HEART_FULL : hp === 1 ? HEART_HALF : HEART_EMPTY;
      }
      let foods = '';
      for (let i = 0; i < 10; i++) {
        const fg = hud.hunger - i * 2;
        foods += fg >= 2 ? FOOD_FULL : fg === 1 ? FOOD_HALF : FOOD_EMPTY;
      }
      statusHtml = `<div class="status-bars"><div class="bar-row">${hearts}</div><div class="bar-row">${foods}</div></div>`;
    }

    let hotbarSlots = '';
    for (let i = 0; i < 9; i++) {
      const s = inv.slots[i];
      const sel = i === inv.selectedHotbar ? ' selected' : '';
      hotbarSlots += `<div class="inv-slot${sel}">${this.renderSlotInnerHtml(s)}</div>`;
    }

    this.hudWrap.innerHTML =
      (hud.eyesInWater ? `<div class="underwater-tint"></div>` : '') +
      (hud.hurtFlash ? `<div class="hurt-vignette"></div>` : '') +
      (this.screen === 'playing' ? `<div class="crosshair"></div>` : '') +
      `<div class="hud-bottom">
        <div class="held-item-label">${heldName}${hud.flying ? ' [FLY]' : ''}</div>
        ${statusHtml}
        <div class="hotbar">${hotbarSlots}</div>
      </div>`;
  }

  private renderSlotInnerHtml(stack: ItemStack | null, placeholder?: string): string {
    if (!stack || stack.count <= 0) {
      return placeholder ? `<span class="slot-placeholder">${placeholder}</span>` : '';
    }
    const def = getItemDef(stack.itemId);
    const url = getItemIconUrl(stack.itemId, def?.blockId);
    const countHtml = stack.count > 1 ? `<span class="slot-count">${stack.count}</span>` : '';
    let durHtml = '';
    if (stack.durability !== undefined && def?.maxDurability && stack.durability < def.maxDurability) {
      const pct = Math.max(0, Math.min(100, (stack.durability / def.maxDurability) * 100));
      const color = pct > 55 ? '#48e650' : pct > 25 ? '#f0c430' : '#e33b3b';
      durHtml = `<div class="slot-durability-track"><div class="slot-durability-fill" style="width:${pct}%;background:${color}"></div></div>`;
    }
    return `<img class="slot-icon" src="${url}" draggable="false" />${countHtml}${durHtml}`;
  }

  private positionCursorAndTooltip() {
    if (this.cursorEl.style.display !== 'none') {
      this.cursorEl.style.left = `${this.mouseX}px`;
      this.cursorEl.style.top = `${this.mouseY}px`;
    }
    if (this.tooltipEl.style.display !== 'none') {
      const tx = Math.min(window.innerWidth - 250, this.mouseX + 14);
      const ty = Math.min(window.innerHeight - 90, this.mouseY - 12);
      this.tooltipEl.style.left = `${tx}px`;
      this.tooltipEl.style.top = `${ty}px`;
    }
  }

  private updateCursorVisual() {
    const cur = this.inventory?.cursor ?? null;
    if (!cur || (this.screen !== 'inventory' && this.screen !== 'crafting' && this.screen !== 'furnace')) {
      this.cursorEl.style.display = 'none';
      return;
    }
    this.cursorEl.innerHTML = this.renderSlotInnerHtml(cur);
    this.cursorEl.style.display = 'flex';
    this.positionCursorAndTooltip();
  }

  private updateTooltip() {
    if (!this.hoveredItem || (this.screen !== 'inventory' && this.screen !== 'crafting' && this.screen !== 'furnace')) {
      this.tooltipEl.style.display = 'none';
      return;
    }
    const def = getItemDef(this.hoveredItem.itemId);
    if (!def) {
      this.tooltipEl.style.display = 'none';
      return;
    }
    const lines: string[] = [`<div class="tooltip-title">${def.name}</div>`];
    if (def.toolCategory && def.toolTier) {
      lines.push(`<div class="tooltip-sub">Tier ${def.toolTier} ${def.toolCategory} • Speed ${def.miningSpeed}x</div>`);
      if (def.attackDamage) lines.push(`<div class="tooltip-sub">Attack Damage: ${def.attackDamage}</div>`);
    }
    if (this.hoveredItem.durability !== undefined && def.maxDurability) {
      lines.push(`<div class="tooltip-sub">Durability: ${this.hoveredItem.durability} / ${def.maxDurability}</div>`);
    }
    if (def.foodRestore) {
      lines.push(`<div class="tooltip-sub">Restores +${def.foodRestore} Hunger (Right-click to eat)</div>`);
    }
    if (def.fuelSeconds) {
      lines.push(`<div class="tooltip-sub">Furnace Fuel: ${def.fuelSeconds}s</div>`);
    }
    this.tooltipEl.innerHTML = lines.join('');
    this.tooltipEl.style.display = 'block';
    this.positionCursorAndTooltip();
  }

  private updateFurnaceMeters() {
    const f = this.activeFurnace;
    if (!f) return;
    const flameEl = this.modalWrap.querySelector<HTMLElement>('[data-furnace-flame]');
    const arrowEl = this.modalWrap.querySelector<HTMLElement>('[data-furnace-arrow]');
    if (flameEl) {
      const pct = f.burnTotal > 0 ? Math.min(100, (f.burnTime / f.burnTotal) * 100) : 0;
      flameEl.style.height = `${pct}%`;
    }
    if (arrowEl) {
      const pct = f.cookTotal > 0 ? Math.min(100, (f.cookTime / f.cookTotal) * 100) : 0;
      arrowEl.style.width = `${pct}%`;
    }
    // Re-sync furnace slots if smelting finished an item
    const inSlot = this.modalWrap.querySelector<HTMLElement>('[data-slot-key="furnace:input"]');
    const fuelSlot = this.modalWrap.querySelector<HTMLElement>('[data-slot-key="furnace:fuel"]');
    const outSlot = this.modalWrap.querySelector<HTMLElement>('[data-slot-key="furnace:output"]');
    if (inSlot) inSlot.innerHTML = this.renderSlotInnerHtml(f.input, 'ORE');
    if (fuelSlot) fuelSlot.innerHTML = this.renderSlotInnerHtml(f.fuel, 'FUEL');
    if (outSlot) outSlot.innerHTML = this.renderSlotInnerHtml(f.output, 'OUT');
  }

  renderModal() {
    this.modalWrap.innerHTML = '';
    if (this.screen === 'title') this.renderTitle();
    else if (this.screen === 'worlds') this.renderWorldList();
    else if (this.screen === 'create_world') this.renderCreateWorld();
    else if (this.screen === 'settings') this.renderSettings();
    else if (this.screen === 'pause') this.renderPause();
    else if (this.screen === 'dead') this.renderDeath();
    else if (this.screen === 'inventory' || this.screen === 'crafting' || this.screen === 'furnace') {
      this.renderContainerScreen();
    }
  }

  private renderTitle() {
    const wrap = document.createElement('div');
    wrap.className = 'screen-overlay';
    wrap.innerHTML = `
      <div class="title-banner">
        <h1 class="title-logo">VOXELFORGE</h1>
        <div class="title-subtitle">Offline 3D Voxel Sandbox Edition</div>
      </div>
      <div class="menu-stack">
        <button class="vf-btn primary" data-act="singleplayer">Singleplayer</button>
        <button class="vf-btn" data-act="settings">Settings</button>
        <button class="vf-btn danger" data-act="quit">Quit to Desktop</button>
      </div>
    `;
    wrap.querySelector('[data-act="singleplayer"]')!.addEventListener('click', () => {
      this.cb.onUiClick();
      this.setScreen('worlds');
    });
    wrap.querySelector('[data-act="settings"]')!.addEventListener('click', () => {
      this.cb.onUiClick();
      this.setScreen('settings');
    });
    wrap.querySelector('[data-act="quit"]')!.addEventListener('click', () => {
      this.cb.onUiClick();
      this.cb.onQuitToDesktop();
    });
    this.modalWrap.appendChild(wrap);
  }

  private renderWorldList() {
    const wrap = document.createElement('div');
    wrap.className = 'screen-overlay solid-dim';

    const rowsHtml =
      this.worlds.length === 0
        ? `<div style="padding:28px;text-align:center;color:#9aa6ba">No worlds yet. Create a new voxel world to begin!</div>`
        : this.worlds
            .map((w) => {
              const dt = new Date(w.updatedAt).toLocaleString();
              return `
                <div class="world-row">
                  <div class="world-row-info">
                    <div class="world-row-name">${this.escapeHtml(w.name)}</div>
                    <div class="world-row-meta">${w.gameMode.toUpperCase()} • ${w.difficulty.toUpperCase()} • Seed: ${this.escapeHtml(w.seed)} • ${dt}</div>
                  </div>
                  <div class="world-row-actions">
                    <button class="vf-btn primary small" data-play="${w.id}">Play</button>
                    <button class="vf-btn danger small" data-del="${w.id}">Delete</button>
                  </div>
                </div>
              `;
            })
            .join('');

    wrap.innerHTML = `
      <div class="vf-modal">
        <h2>Select World</h2>
        <div class="world-list">${rowsHtml}</div>
        <div class="modal-footer">
          <button class="vf-btn" data-act="back">Back</button>
          <button class="vf-btn primary" data-act="new">Create New World</button>
        </div>
      </div>
    `;

    wrap.querySelector('[data-act="back"]')!.addEventListener('click', () => {
      this.cb.onUiClick();
      this.setScreen('title');
    });
    wrap.querySelector('[data-act="new"]')!.addEventListener('click', () => {
      this.cb.onUiClick();
      this.setScreen('create_world');
    });
    wrap.querySelectorAll<HTMLButtonElement>('[data-play]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.cb.onUiClick();
        this.cb.onPlayWorld(btn.dataset.play!);
      });
    });
    wrap.querySelectorAll<HTMLButtonElement>('[data-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.cb.onUiClick();
        this.cb.onDeleteWorld(btn.dataset.del!);
      });
    });
    this.modalWrap.appendChild(wrap);
  }

  private renderCreateWorld() {
    const wrap = document.createElement('div');
    wrap.className = 'screen-overlay solid-dim';
    const randomSeed = String(Math.floor(100000 + Math.random() * 899999));

    wrap.innerHTML = `
      <div class="vf-modal">
        <h2>Create New World</h2>
        <div class="form-grid">
          <div class="form-field full">
            <label for="wf-name">World Name</label>
            <input id="wf-name" class="vf-input" type="text" value="New World" maxlength="40" />
          </div>
          <div class="form-field full">
            <label for="wf-seed">World Seed (leave blank for random)</label>
            <input id="wf-seed" class="vf-input" type="text" placeholder="${randomSeed}" maxlength="48" />
          </div>
          <div class="form-field">
            <label for="wf-mode">Game Mode</label>
            <select id="wf-mode" class="vf-select">
              <option value="survival" selected>Survival</option>
              <option value="creative">Creative</option>
            </select>
          </div>
          <div class="form-field">
            <label for="wf-diff">Difficulty</label>
            <select id="wf-diff" class="vf-select">
              <option value="peaceful" selected>Peaceful (Default)</option>
              <option value="easy">Easy</option>
              <option value="normal">Normal</option>
            </select>
          </div>
        </div>
        <div class="modal-footer">
          <button class="vf-btn" data-act="cancel">Cancel</button>
          <button class="vf-btn primary" data-act="create">Create &amp; Play</button>
        </div>
      </div>
    `;

    wrap.querySelector('[data-act="cancel"]')!.addEventListener('click', () => {
      this.cb.onUiClick();
      this.setScreen('worlds');
    });
    wrap.querySelector('[data-act="create"]')!.addEventListener('click', () => {
      this.cb.onUiClick();
      const name = (wrap.querySelector('#wf-name') as HTMLInputElement).value.trim() || 'New World';
      const seedRaw = (wrap.querySelector('#wf-seed') as HTMLInputElement).value.trim();
      const seed = seedRaw || randomSeed;
      const mode = (wrap.querySelector('#wf-mode') as HTMLSelectElement).value as GameMode;
      const diff = (wrap.querySelector('#wf-diff') as HTMLSelectElement).value as Difficulty;
      this.cb.onCreateWorld(name, seed, mode, diff);
    });
    this.modalWrap.appendChild(wrap);
  }

  private renderSettings() {
    const s = this.settings;
    const wrap = document.createElement('div');
    wrap.className = 'screen-overlay solid-dim';

    wrap.innerHTML = `
      <div class="vf-modal">
        <h2>Settings</h2>
        <div class="settings-grid">
          <div class="setting-item">
            <div class="setting-header"><span>Render Distance</span><span class="setting-value" id="val-rd">${s.renderDistance} chunks</span></div>
            <input type="range" id="set-rd" min="4" max="14" step="1" value="${s.renderDistance}" />
          </div>
          <div class="setting-item">
            <div class="setting-header"><span>Field of View (FOV)</span><span class="setting-value" id="val-fov">${s.fov}°</span></div>
            <input type="range" id="set-fov" min="60" max="110" step="1" value="${s.fov}" />
          </div>
          <div class="setting-item">
            <div class="setting-header"><span>Mouse Sensitivity</span><span class="setting-value" id="val-sens">${s.mouseSensitivity.toFixed(2)}x</span></div>
            <input type="range" id="set-sens" min="0.2" max="2.5" step="0.05" value="${s.mouseSensitivity}" />
          </div>
          <div class="setting-item">
            <div class="setting-header"><span>Difficulty</span></div>
            <select id="set-diff" class="vf-select">
              <option value="peaceful" ${s.difficulty === 'peaceful' ? 'selected' : ''}>Peaceful</option>
              <option value="easy" ${s.difficulty === 'easy' ? 'selected' : ''}>Easy</option>
              <option value="normal" ${s.difficulty === 'normal' ? 'selected' : ''}>Normal</option>
            </select>
          </div>
          <div class="setting-item">
            <div class="setting-header"><span>Master Volume</span><span class="setting-value" id="val-mvol">${Math.round(s.masterVolume * 100)}%</span></div>
            <input type="range" id="set-mvol" min="0" max="1" step="0.05" value="${s.masterVolume}" />
          </div>
          <div class="setting-item">
            <div class="setting-header"><span>SFX Volume</span><span class="setting-value" id="val-svol">${Math.round(s.sfxVolume * 100)}%</span></div>
            <input type="range" id="set-svol" min="0" max="1" step="0.05" value="${s.sfxVolume}" />
          </div>
          <div class="setting-item">
            <div class="setting-header"><span>Video Lighting &amp; Shaders</span></div>
            <div style="display:flex;gap:8px">
              <button class="vf-btn small" id="set-ao">AO: ${s.smoothLighting ? 'ON' : 'OFF'}</button>
              <button class="vf-btn small${s.shadersEnabled ? ' primary' : ''}" id="set-shaders">Shaders: ${s.shadersEnabled ? 'ON' : 'OFF'}</button>
            </div>
          </div>
          <div class="setting-item">
            <div class="setting-header"><span>Audio &amp; Display</span></div>
            <div style="display:flex;gap:8px">
              <button class="vf-btn small" id="set-mute">${s.muted ? 'Unmute' : 'Mute Audio'}</button>
              <button class="vf-btn small" id="set-fs">${s.fullscreen ? 'Windowed' : 'Fullscreen'}</button>
            </div>
          </div>
        </div>
        <div class="modal-footer">
          <button class="vf-btn primary" data-act="done">Done</button>
        </div>
      </div>
    `;

    const emit = () => this.cb.onSettingsChanged({ ...this.settings });

    const rdEl = wrap.querySelector('#set-rd') as HTMLInputElement;
    rdEl.addEventListener('input', () => {
      this.settings.renderDistance = Number(rdEl.value);
      wrap.querySelector('#val-rd')!.textContent = `${this.settings.renderDistance} chunks`;
      emit();
    });

    const fovEl = wrap.querySelector('#set-fov') as HTMLInputElement;
    fovEl.addEventListener('input', () => {
      this.settings.fov = Number(fovEl.value);
      wrap.querySelector('#val-fov')!.textContent = `${this.settings.fov}°`;
      emit();
    });

    const sensEl = wrap.querySelector('#set-sens') as HTMLInputElement;
    sensEl.addEventListener('input', () => {
      this.settings.mouseSensitivity = Number(sensEl.value);
      wrap.querySelector('#val-sens')!.textContent = `${this.settings.mouseSensitivity.toFixed(2)}x`;
      emit();
    });

    const diffEl = wrap.querySelector('#set-diff') as HTMLSelectElement;
    diffEl.addEventListener('change', () => {
      this.settings.difficulty = diffEl.value as Difficulty;
      emit();
    });

    const mvolEl = wrap.querySelector('#set-mvol') as HTMLInputElement;
    mvolEl.addEventListener('input', () => {
      this.settings.masterVolume = Number(mvolEl.value);
      wrap.querySelector('#val-mvol')!.textContent = `${Math.round(this.settings.masterVolume * 100)}%`;
      emit();
    });

    const svolEl = wrap.querySelector('#set-svol') as HTMLInputElement;
    svolEl.addEventListener('input', () => {
      this.settings.sfxVolume = Number(svolEl.value);
      wrap.querySelector('#val-svol')!.textContent = `${Math.round(this.settings.sfxVolume * 100)}%`;
      emit();
    });

    const aoBtn = wrap.querySelector('#set-ao') as HTMLButtonElement;
    aoBtn.addEventListener('click', () => {
      this.cb.onUiClick();
      this.settings.smoothLighting = !this.settings.smoothLighting;
      aoBtn.textContent = `AO: ${this.settings.smoothLighting ? 'ON' : 'OFF'}`;
      emit();
    });

    const shaderBtn = wrap.querySelector('#set-shaders') as HTMLButtonElement;
    shaderBtn.addEventListener('click', () => {
      this.cb.onUiClick();
      this.settings.shadersEnabled = !this.settings.shadersEnabled;
      shaderBtn.textContent = `Shaders: ${this.settings.shadersEnabled ? 'ON' : 'OFF'}`;
      shaderBtn.classList.toggle('primary', this.settings.shadersEnabled);
      emit();
    });

    const muteBtn = wrap.querySelector('#set-mute') as HTMLButtonElement;
    muteBtn.addEventListener('click', () => {
      this.settings.muted = !this.settings.muted;
      muteBtn.textContent = this.settings.muted ? 'Unmute' : 'Mute Audio';
      emit();
    });

    const fsBtn = wrap.querySelector('#set-fs') as HTMLButtonElement;
    fsBtn.addEventListener('click', () => {
      this.cb.onUiClick();
      this.settings.fullscreen = !this.settings.fullscreen;
      fsBtn.textContent = this.settings.fullscreen ? 'Windowed' : 'Fullscreen';
      this.cb.onToggleFullscreen(this.settings.fullscreen);
      emit();
    });

    wrap.querySelector('[data-act="done"]')!.addEventListener('click', () => {
      this.cb.onUiClick();
      this.setScreen(this.settingsReturnScreen);
    });

    this.modalWrap.appendChild(wrap);
  }

  private renderPause() {
    const wrap = document.createElement('div');
    wrap.className = 'screen-overlay solid-dim';
    wrap.innerHTML = `
      <div class="title-banner">
        <h2 style="font-size:32px;margin:0;text-shadow:0 3px 8px rgba(0,0,0,0.8)">Game Paused</h2>
      </div>
      <div class="menu-stack">
        <button class="vf-btn primary" data-act="resume">Back to Game</button>
        <button class="vf-btn" data-act="mode">Toggle Survival / Creative</button>
        <button class="vf-btn" data-act="settings">Settings</button>
        <button class="vf-btn" data-act="save">Save World Now</button>
        <button class="vf-btn" data-act="title">Save &amp; Quit to Title</button>
        <button class="vf-btn danger" data-act="quit">Quit to Desktop</button>
      </div>
    `;
    wrap.querySelector('[data-act="resume"]')!.addEventListener('click', () => {
      this.cb.onUiClick();
      this.cb.onResumeGame();
    });
    wrap.querySelector('[data-act="mode"]')!.addEventListener('click', () => {
      this.cb.onUiClick();
      this.cb.onToggleGameMode();
    });
    wrap.querySelector('[data-act="settings"]')!.addEventListener('click', () => {
      this.cb.onUiClick();
      this.setScreen('settings');
    });
    wrap.querySelector('[data-act="save"]')!.addEventListener('click', () => {
      this.cb.onUiClick();
      this.cb.onSaveNow();
    });
    wrap.querySelector('[data-act="title"]')!.addEventListener('click', () => {
      this.cb.onUiClick();
      this.cb.onSaveAndQuitToTitle();
    });
    wrap.querySelector('[data-act="quit"]')!.addEventListener('click', () => {
      this.cb.onUiClick();
      this.cb.onQuitToDesktop();
    });
    this.modalWrap.appendChild(wrap);
  }

  private renderDeath() {
    const wrap = document.createElement('div');
    wrap.className = 'screen-overlay solid-dim';
    wrap.style.background = 'rgba(110, 12, 12, 0.58)';
    wrap.innerHTML = `
      <div class="title-banner">
        <h2 style="font-size:44px;margin:0;color:#ffdede;text-shadow:0 4px 10px rgba(0,0,0,0.85)">You Died!</h2>
      </div>
      <div class="menu-stack">
        <button class="vf-btn primary" data-act="respawn">Respawn</button>
        <button class="vf-btn" data-act="title">Save &amp; Quit to Title</button>
      </div>
    `;
    wrap.querySelector('[data-act="respawn"]')!.addEventListener('click', () => {
      this.cb.onUiClick();
      this.cb.onRespawn();
    });
    wrap.querySelector('[data-act="title"]')!.addEventListener('click', () => {
      this.cb.onUiClick();
      this.cb.onSaveAndQuitToTitle();
    });
    this.modalWrap.appendChild(wrap);
  }

  private createSlotEl(
    loc: SlotLocation,
    stack: ItemStack | null,
    placeholder?: string,
    slotKey?: string,
  ): HTMLDivElement {
    const el = document.createElement('div');
    el.className = 'inv-slot';
    if (slotKey) el.dataset.slotKey = slotKey;
    el.innerHTML = this.renderSlotInnerHtml(stack, placeholder);

    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      if (!this.inventory) return;
      const btn = e.button === 2 ? 2 : 0;
      if (btn === 2 && this.inventory.cursor) {
        this.isDraggingRight = true;
        this.draggedSlots.clear();
        if (slotKey) this.draggedSlots.add(slotKey);
      }
      this.inventory.handleSlotClick(loc, btn, e.shiftKey, this.activeFurnace);
      this.cb.onUiClick();
      this.renderContainerScreen();
    });

    el.addEventListener('mouseenter', () => {
      if (this.isDraggingRight && this.inventory?.cursor && slotKey && !this.draggedSlots.has(slotKey)) {
        this.draggedSlots.add(slotKey);
        this.inventory.handleSlotClick(loc, 2, false, this.activeFurnace);
        this.renderContainerScreen();
        return;
      }
      this.hoveredItem = stack;
      this.updateTooltip();
    });
    el.addEventListener('mouseleave', () => {
      this.hoveredItem = null;
      this.updateTooltip();
    });
    return el;
  }

  private renderContainerScreen() {
    const inv = this.inventory;
    if (!inv) return;

    this.modalWrap.innerHTML = '';
    const backdrop = document.createElement('div');
    backdrop.className = 'inv-backdrop';
    backdrop.addEventListener('contextmenu', (e) => e.preventDefault());

    // 1. Optional Collapsible Recipe Book sidebar (for Inventory & Crafting Table)
    if ((this.screen === 'inventory' || this.screen === 'crafting') && this.recipeBookOpen) {
      const book = document.createElement('div');
      book.className = 'recipe-book';
      const title = document.createElement('div');
      title.className = 'mc-window-header';
      title.innerHTML = `<span>Recipe Book</span>`;
      book.appendChild(title);

      const list = document.createElement('div');
      list.className = 'recipe-list';
      const gridSize = inv.craftGridSize;
      const craftableFirst = [...RECIPES]
        .filter((r) => (r.shaped ? r.width <= gridSize && r.height <= gridSize : r.ingredients.length <= gridSize * gridSize))
        .sort((a, b) => {
          const ca = canCraftRecipe(a, gridSize, inv.slots) ? 1 : 0;
          const cb = canCraftRecipe(b, gridSize, inv.slots) ? 1 : 0;
          return cb - ca;
        });

      for (const rec of craftableFirst) {
        const ok = canCraftRecipe(rec, gridSize, inv.slots);
        const def = getItemDef(rec.outputItemId);
        const entry = document.createElement('div');
        entry.className = `recipe-entry${ok ? ' craftable' : ''}`;
        entry.innerHTML = `<img class="slot-icon" style="width:24px;height:24px" src="${getItemIconUrl(rec.outputItemId, def?.blockId)}" /><span>${rec.name}${rec.outputCount > 1 ? ` ×${rec.outputCount}` : ''}</span>`;
        entry.title = ok ? 'Click to fill crafting grid' : 'Missing ingredients';
        entry.addEventListener('click', () => {
          if (inv.autoFillRecipe(rec)) {
            this.cb.onUiClick();
            this.renderContainerScreen();
          }
        });
        list.appendChild(entry);
      }
      book.appendChild(list);
      backdrop.appendChild(book);
    }

    // 2. Main Classic Window
    const win = document.createElement('div');
    win.className = 'mc-window';

    const header = document.createElement('div');
    header.className = 'mc-window-header';
    const titleLabel =
      this.screen === 'crafting'
        ? 'Crafting Table (3×3)'
        : this.screen === 'furnace'
          ? 'Furnace'
          : 'Inventory';
    header.innerHTML = `<span>${titleLabel}</span>`;

    const hdrActions = document.createElement('div');
    hdrActions.style.display = 'flex';
    hdrActions.style.gap = '6px';
    if (this.screen === 'inventory' || this.screen === 'crafting') {
      const bookBtn = document.createElement('button');
      bookBtn.className = 'vf-btn small';
      bookBtn.textContent = this.recipeBookOpen ? 'Hide Recipes' : 'Recipe Book';
      bookBtn.addEventListener('click', () => {
        this.recipeBookOpen = !this.recipeBookOpen;
        this.renderContainerScreen();
      });
      hdrActions.appendChild(bookBtn);
    }
    const closeBtn = document.createElement('button');
    closeBtn.className = 'vf-btn small';
    closeBtn.textContent = 'Close (E)';
    closeBtn.addEventListener('click', () => this.cb.onInventoryClosed());
    hdrActions.appendChild(closeBtn);
    header.appendChild(hdrActions);
    win.appendChild(header);

    // Top workstation / paperdoll region
    if (this.screen === 'inventory') {
      const topRow = document.createElement('div');
      topRow.className = 'inv-top-row';

      // Armor + Player Preview + Off-hand
      const paperdoll = document.createElement('div');
      paperdoll.className = 'player-paperdoll';

      const armorCol = document.createElement('div');
      armorCol.className = 'armor-col';
      const armorNames = ['HELM', 'CHST', 'LEGS', 'BOOT'];
      for (let i = 0; i < 4; i++) {
        armorCol.appendChild(this.createSlotEl({ kind: 'armor', index: i }, inv.armor[i], armorNames[i], `armor:${i}`));
      }
      paperdoll.appendChild(armorCol);

      const preview = document.createElement('div');
      preview.className = 'player-preview-box';
      preview.innerHTML = `
        <div style="width:24px;height:24px;background:#d7a882;border:2px solid #3c2a1e"></div>
        <div style="width:30px;height:36px;background:#2f7c8a;border:2px solid #163d44"></div>
        <div style="width:26px;height:34px;background:#3a447c;border:2px solid #1c2240"></div>
      `;
      paperdoll.appendChild(preview);

      const offWrap = document.createElement('div');
      offWrap.style.alignSelf = 'flex-end';
      offWrap.appendChild(this.createSlotEl({ kind: 'offhand' }, inv.offhand, 'OFF', 'offhand'));
      paperdoll.appendChild(offWrap);
      topRow.appendChild(paperdoll);

      // 2x2 Crafting Grid
      const craftSec = document.createElement('div');
      craftSec.className = 'crafting-section';
      const grid2 = document.createElement('div');
      grid2.className = 'craft-grid-2';
      for (let i = 0; i < 4; i++) {
        grid2.appendChild(this.createSlotEl({ kind: 'craft', index: i }, inv.craftGrid[i], undefined, `craft:${i}`));
      }
      const arrow = document.createElement('div');
      arrow.className = 'craft-arrow';
      arrow.textContent = '→';
      const outMatch = inv.getCraftingResult();
      const outEl = this.createSlotEl({ kind: 'craftOut' }, outMatch?.output ?? null, undefined, 'craftOut');
      craftSec.append(grid2, arrow, outEl);
      topRow.appendChild(craftSec);

      win.appendChild(topRow);
    } else if (this.screen === 'crafting') {
      const craftSec = document.createElement('div');
      craftSec.className = 'crafting-section';
      craftSec.style.justifyContent = 'center';
      craftSec.style.padding = '6px 0';
      const grid3 = document.createElement('div');
      grid3.className = 'craft-grid-3';
      for (let i = 0; i < 9; i++) {
        grid3.appendChild(this.createSlotEl({ kind: 'craft', index: i }, inv.craftGrid[i], undefined, `craft:${i}`));
      }
      const arrow = document.createElement('div');
      arrow.className = 'craft-arrow';
      arrow.textContent = '→';
      const outMatch = inv.getCraftingResult();
      const outEl = this.createSlotEl({ kind: 'craftOut' }, outMatch?.output ?? null, undefined, 'craftOut');
      craftSec.append(grid3, arrow, outEl);
      win.appendChild(craftSec);
    } else if (this.screen === 'furnace' && this.activeFurnace) {
      const f = this.activeFurnace;
      const layout = document.createElement('div');
      layout.className = 'furnace-layout';

      const left = document.createElement('div');
      left.className = 'furnace-left';
      left.appendChild(this.createSlotEl({ kind: 'furnace', part: 'input' }, f.input, 'ORE', 'furnace:input'));

      const flameBox = document.createElement('div');
      flameBox.className = 'furnace-flame-box';
      const flameFill = document.createElement('div');
      flameFill.className = 'furnace-flame-fill';
      flameFill.setAttribute('data-furnace-flame', '1');
      flameFill.style.height = `${f.burnTotal > 0 ? Math.min(100, (f.burnTime / f.burnTotal) * 100) : 0}%`;
      flameBox.appendChild(flameFill);
      left.appendChild(flameBox);

      left.appendChild(this.createSlotEl({ kind: 'furnace', part: 'fuel' }, f.fuel, 'FUEL', 'furnace:fuel'));

      const arrowTrack = document.createElement('div');
      arrowTrack.className = 'furnace-arrow-track';
      const arrowFill = document.createElement('div');
      arrowFill.className = 'furnace-arrow-fill';
      arrowFill.setAttribute('data-furnace-arrow', '1');
      arrowFill.style.width = `${f.cookTotal > 0 ? Math.min(100, (f.cookTime / f.cookTotal) * 100) : 0}%`;
      arrowTrack.appendChild(arrowFill);

      const outSlot = this.createSlotEl({ kind: 'furnace', part: 'output' }, f.output, 'OUT', 'furnace:output');

      layout.append(left, arrowTrack, outSlot);
      win.appendChild(layout);
    }

    // 27-slot Main Inventory (indices 9..35)
    const mainGrid = document.createElement('div');
    mainGrid.className = 'inv-grid-9';
    for (let i = 9; i < 36; i++) {
      mainGrid.appendChild(this.createSlotEl({ kind: 'inv', index: i }, inv.slots[i], undefined, `inv:${i}`));
    }
    win.appendChild(mainGrid);

    const div = document.createElement('div');
    div.className = 'inv-divider';
    win.appendChild(div);

    // 9-slot Hotbar (indices 0..8)
    const hotGrid = document.createElement('div');
    hotGrid.className = 'inv-grid-9';
    for (let i = 0; i < 9; i++) {
      hotGrid.appendChild(this.createSlotEl({ kind: 'inv', index: i }, inv.slots[i], undefined, `inv:${i}`));
    }
    win.appendChild(hotGrid);

    backdrop.appendChild(win);

    // 3. Searchable Creative Block & Item Catalog when opened in Inventory screen
    if (this.screen === 'inventory' && this.creativeCatalogVisible) {
      const cat = document.createElement('div');
      cat.className = 'creative-catalog';
      const hdr = document.createElement('div');
      hdr.className = 'mc-window-header';
      hdr.innerHTML = `<span>Creative Catalog</span>`;
      cat.appendChild(hdr);

      const search = document.createElement('input');
      search.className = 'vf-input';
      search.style.padding = '6px 8px';
      search.placeholder = 'Search blocks & items...';
      search.value = this.creativeSearch;
      search.addEventListener('keydown', (e) => e.stopPropagation());
      search.addEventListener('input', () => {
        this.creativeSearch = search.value;
        this.populateCreativeGrid(cgrid);
      });
      cat.appendChild(search);

      const cgrid = document.createElement('div');
      cgrid.className = 'creative-grid';
      this.populateCreativeGrid(cgrid);
      cat.appendChild(cgrid);
      backdrop.appendChild(cat);
    }

    this.modalWrap.appendChild(backdrop);
    this.updateCursorVisual();
  }

  creativeCatalogVisible = false;

  private populateCreativeGrid(gridEl: HTMLElement) {
    gridEl.innerHTML = '';
    const q = this.creativeSearch.trim().toLowerCase();
    const all = getAllItems().filter((item) => !q || item.name.toLowerCase().includes(q) || item.id.toLowerCase().includes(q));
    for (const def of all) {
      const slot = document.createElement('div');
      slot.className = 'inv-slot';
      const sample = createItemStack(def.id, 1);
      slot.innerHTML = this.renderSlotInnerHtml(sample);
      slot.addEventListener('mousedown', (e) => {
        e.preventDefault();
        if (!this.inventory) return;
        const count = e.shiftKey ? def.maxStack : e.button === 2 ? 1 : def.maxStack;
        this.inventory.cursor = createItemStack(def.id, count);
        this.cb.onUiClick();
        this.updateCursorVisual();
      });
      slot.addEventListener('mouseenter', () => {
        this.hoveredItem = sample;
        this.updateTooltip();
      });
      slot.addEventListener('mouseleave', () => {
        this.hoveredItem = null;
        this.updateTooltip();
      });
      gridEl.appendChild(slot);
    }
  }

  private escapeHtml(str: string): string {
    return str.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));
  }
}
