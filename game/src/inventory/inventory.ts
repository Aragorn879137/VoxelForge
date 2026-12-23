import { createItemStack, getItemDef, ItemStack } from './items';
import { CraftingRecipe, matchCraftingGrid, matchesIngredient } from './recipes';
import { FurnaceState, getFuelDuration } from './furnace';

export interface SerializedInventory {
  slots: (ItemStack | null)[];
  armor: (ItemStack | null)[];
  offhand: ItemStack | null;
  selectedHotbar: number;
}

export type SlotLocation =
  | { kind: 'inv'; index: number }          // 0..8 = hotbar, 9..35 = main
  | { kind: 'craft'; index: number }        // 0..3 (2x2) or 0..8 (3x3)
  | { kind: 'craftOut' }
  | { kind: 'armor'; index: number }        // 0..3
  | { kind: 'offhand' }
  | { kind: 'furnace'; part: 'input' | 'fuel' | 'output' };

export class InventoryManager {
  /** 0..8 = hotbar, 9..35 = 27-slot main inventory */
  slots: (ItemStack | null)[] = new Array(36).fill(null);
  armor: (ItemStack | null)[] = new Array(4).fill(null);
  offhand: ItemStack | null = null;
  selectedHotbar = 0;

  cursor: ItemStack | null = null;
  craftGridSize: 2 | 3 = 2;
  craftGrid: (ItemStack | null)[] = new Array(9).fill(null);

  constructor() {
    this.giveStarterSurvivalKit();
  }

  giveStarterSurvivalKit() {
    this.slots.fill(null);
    this.slots[0] = createItemStack('tool:wood_pickaxe', 1);
    this.slots[1] = createItemStack('tool:wood_axe', 1);
    this.slots[2] = createItemStack('block:torch', 8);
    this.slots[3] = createItemStack('item:cooked_beef', 4);
  }

  giveCreativeHotbar() {
    this.slots[0] = createItemStack('block:grass', 64);
    this.slots[1] = createItemStack('block:stone', 64);
    this.slots[2] = createItemStack('block:oak_planks', 64);
    this.slots[3] = createItemStack('block:glass', 64);
    this.slots[4] = createItemStack('block:torch', 64);
    this.slots[5] = createItemStack('block:crafting_table', 64);
    this.slots[6] = createItemStack('block:furnace', 64);
    this.slots[7] = createItemStack('tool:diamond_pickaxe', 1);
    this.slots[8] = createItemStack('tool:diamond_sword', 1);
  }

  getHeldItem(): ItemStack | null {
    return this.slots[this.selectedHotbar];
  }

  setSelectedHotbar(idx: number) {
    this.selectedHotbar = ((idx % 9) + 9) % 9;
  }

  /**
   * Add item stack into hotbar/main inventory, stacking with existing items first.
   * Returns true if completely inserted.
   */
  addItem(stack: ItemStack): boolean {
    const def = getItemDef(stack.itemId);
    const maxStack = def?.maxStack ?? 64;
    let remaining = stack.count;

    // 1. Merge into existing partial stacks
    if (maxStack > 1) {
      for (let i = 0; i < 36 && remaining > 0; i++) {
        const cur = this.slots[i];
        if (cur && cur.itemId === stack.itemId && cur.count < maxStack) {
          const take = Math.min(remaining, maxStack - cur.count);
          cur.count += take;
          remaining -= take;
        }
      }
    }

    // 2. Place into empty slots
    for (let i = 0; i < 36 && remaining > 0; i++) {
      if (!this.slots[i]) {
        const put = Math.min(remaining, maxStack);
        this.slots[i] = {
          itemId: stack.itemId,
          count: put,
          durability: stack.durability ?? def?.maxDurability,
        };
        remaining -= put;
      }
    }

    stack.count = remaining;
    return remaining === 0;
  }

  consumeHeld(count = 1): boolean {
    const held = this.slots[this.selectedHotbar];
    if (!held || held.count < count) return false;
    held.count -= count;
    if (held.count <= 0) this.slots[this.selectedHotbar] = null;
    return true;
  }

  damageHeldTool(amount = 1): boolean {
    const held = this.slots[this.selectedHotbar];
    if (!held || held.durability === undefined) return false;
    held.durability -= amount;
    if (held.durability <= 0) {
      this.slots[this.selectedHotbar] = null;
      return true; // tool broke
    }
    return false;
  }

  dropOneHeld(): ItemStack | null {
    const held = this.slots[this.selectedHotbar];
    if (!held) return null;
    const dropped: ItemStack = { itemId: held.itemId, count: 1, durability: held.durability };
    held.count -= 1;
    if (held.count <= 0) this.slots[this.selectedHotbar] = null;
    return dropped;
  }

  setCraftGridSize(size: 2 | 3) {
    this.returnCraftingToInventory();
    this.craftGridSize = size;
  }

  returnCraftingToInventory(): ItemStack[] {
    const leftover: ItemStack[] = [];
    for (let i = 0; i < this.craftGrid.length; i++) {
      const s = this.craftGrid[i];
      if (s) {
        if (!this.addItem(s)) leftover.push(s);
        this.craftGrid[i] = null;
      }
    }
    if (this.cursor) {
      if (!this.addItem(this.cursor)) leftover.push(this.cursor);
      this.cursor = null;
    }
    return leftover;
  }

  getCraftingResult(): { recipe: CraftingRecipe; output: ItemStack } | null {
    const activeSlice = this.craftGrid.slice(0, this.craftGridSize * this.craftGridSize);
    return matchCraftingGrid(activeSlice, this.craftGridSize);
  }

  private getSlot(loc: SlotLocation, furnace?: FurnaceState | null): ItemStack | null {
    switch (loc.kind) {
      case 'inv':
        return this.slots[loc.index];
      case 'craft':
        return this.craftGrid[loc.index];
      case 'craftOut':
        return this.getCraftingResult()?.output ?? null;
      case 'armor':
        return this.armor[loc.index];
      case 'offhand':
        return this.offhand;
      case 'furnace':
        return furnace ? furnace[loc.part] : null;
    }
  }

  private setSlot(loc: SlotLocation, stack: ItemStack | null, furnace?: FurnaceState | null) {
    switch (loc.kind) {
      case 'inv':
        this.slots[loc.index] = stack;
        break;
      case 'craft':
        this.craftGrid[loc.index] = stack;
        break;
      case 'armor':
        this.armor[loc.index] = stack;
        break;
      case 'offhand':
        this.offhand = stack;
        break;
      case 'furnace':
        if (furnace) furnace[loc.part] = stack;
        break;
    }
  }

  private consumeCraftIngredientsOnce() {
    const n = this.craftGridSize * this.craftGridSize;
    for (let i = 0; i < n; i++) {
      const s = this.craftGrid[i];
      if (s) {
        s.count -= 1;
        if (s.count <= 0) this.craftGrid[i] = null;
      }
    }
  }

  private moveStackIntoRange(stack: ItemStack, startIdx: number, endIdxExclusive: number): boolean {
    const maxStack = getItemDef(stack.itemId)?.maxStack ?? 64;
    if (maxStack > 1) {
      for (let i = startIdx; i < endIdxExclusive && stack.count > 0; i++) {
        const target = this.slots[i];
        if (target && target.itemId === stack.itemId && target.count < maxStack) {
          const take = Math.min(stack.count, maxStack - target.count);
          target.count += take;
          stack.count -= take;
        }
      }
    }
    for (let i = startIdx; i < endIdxExclusive && stack.count > 0; i++) {
      if (!this.slots[i]) {
        const put = Math.min(stack.count, maxStack);
        this.slots[i] = { ...stack, count: put };
        stack.count -= put;
      }
    }
    return stack.count === 0;
  }

  /**
   * Authentic Minecraft-style slot click interaction:
   * - Left-click (button 0): pick up, place all, stack same items, or swap.
   * - Right-click (button 2): split stack in half (when cursor empty) or place single item (when holding stack).
   * - Shift-click: quick-transfer between hotbar, inventory, crafting grid, and furnace.
   */
  handleSlotClick(
    loc: SlotLocation,
    button: 0 | 2,
    shiftKey: boolean,
    furnace?: FurnaceState | null,
  ) {
    // 1. Crafting output slot
    if (loc.kind === 'craftOut') {
      const match = this.getCraftingResult();
      if (!match) return;
      const outDef = getItemDef(match.output.itemId);
      const maxStack = outDef?.maxStack ?? 64;

      if (shiftKey) {
        // Craft as many times as possible directly into inventory
        let safety = 64;
        while (safety-- > 0) {
          const curMatch = this.getCraftingResult();
          if (!curMatch) break;
          const crafted = createItemStack(curMatch.output.itemId, curMatch.output.count);
          // Dry-check space by attempting insert
          const copy = { ...crafted };
          if (!this.addItem(copy)) {
            break;
          }
          this.consumeCraftIngredientsOnce();
        }
        return;
      }

      if (!this.cursor) {
        this.cursor = createItemStack(match.output.itemId, match.output.count);
        this.consumeCraftIngredientsOnce();
      } else if (
        this.cursor.itemId === match.output.itemId &&
        this.cursor.count + match.output.count <= maxStack
      ) {
        this.cursor.count += match.output.count;
        this.consumeCraftIngredientsOnce();
      }
      return;
    }

    // 2. Shift-click quick-transfer
    if (shiftKey) {
      const slot = this.getSlot(loc, furnace);
      if (!slot) return;

      if (loc.kind === 'furnace') {
        if (this.addItem(slot)) {
          this.setSlot(loc, null, furnace);
        }
        return;
      }

      if (loc.kind === 'craft' || loc.kind === 'armor' || loc.kind === 'offhand') {
        if (this.addItem(slot)) {
          this.setSlot(loc, null, furnace);
        }
        return;
      }

      if (loc.kind === 'inv') {
        // If furnace UI is open, shift-click moves fuel to fuel slot or smeltable to input slot
        if (furnace) {
          const isFuel = getFuelDuration(slot.itemId) > 0;
          const targetPart: 'fuel' | 'input' = isFuel && (!furnace.fuel || furnace.fuel.itemId === slot.itemId) ? 'fuel' : 'input';
          const fSlot = furnace[targetPart];
          const maxStack = getItemDef(slot.itemId)?.maxStack ?? 64;
          if (!fSlot) {
            furnace[targetPart] = { ...slot };
            this.slots[loc.index] = null;
            return;
          } else if (fSlot.itemId === slot.itemId && fSlot.count < maxStack) {
            const take = Math.min(slot.count, maxStack - fSlot.count);
            fSlot.count += take;
            slot.count -= take;
            if (slot.count <= 0) this.slots[loc.index] = null;
            return;
          }
        }
        // Otherwise transfer between hotbar (0..8) and main inventory (9..35)
        if (loc.index < 9) {
          if (this.moveStackIntoRange(slot, 9, 36)) {
            this.slots[loc.index] = null;
          }
        } else {
          if (this.moveStackIntoRange(slot, 0, 9)) {
            this.slots[loc.index] = null;
          }
        }
        return;
      }
    }

    // 3. Furnace output is take-only
    if (loc.kind === 'furnace' && loc.part === 'output') {
      const out = furnace?.output ?? null;
      if (!out) return;
      const maxStack = getItemDef(out.itemId)?.maxStack ?? 64;
      if (!this.cursor) {
        this.cursor = out;
        furnace!.output = null;
      } else if (this.cursor.itemId === out.itemId && this.cursor.count + out.count <= maxStack) {
        this.cursor.count += out.count;
        furnace!.output = null;
      }
      return;
    }

    const current = this.getSlot(loc, furnace);

    // 4. Right-click: split stack in half or place 1 item
    if (button === 2) {
      if (!this.cursor) {
        if (!current) return;
        const takeCount = Math.ceil(current.count / 2);
        this.cursor = { ...current, count: takeCount };
        current.count -= takeCount;
        if (current.count <= 0) this.setSlot(loc, null, furnace);
      } else {
        const maxStack = getItemDef(this.cursor.itemId)?.maxStack ?? 64;
        if (!current) {
          this.setSlot(loc, { ...this.cursor, count: 1 }, furnace);
          this.cursor.count -= 1;
          if (this.cursor.count <= 0) this.cursor = null;
        } else if (current.itemId === this.cursor.itemId && current.count < maxStack) {
          current.count += 1;
          this.cursor.count -= 1;
          if (this.cursor.count <= 0) this.cursor = null;
        }
      }
      return;
    }

    // 5. Left-click: pick up, place, merge, or swap
    if (!this.cursor) {
      if (!current) return;
      this.cursor = current;
      this.setSlot(loc, null, furnace);
    } else if (!current) {
      this.setSlot(loc, this.cursor, furnace);
      this.cursor = null;
    } else if (current.itemId === this.cursor.itemId) {
      const maxStack = getItemDef(current.itemId)?.maxStack ?? 64;
      if (maxStack > 1 && current.count < maxStack) {
        const take = Math.min(this.cursor.count, maxStack - current.count);
        current.count += take;
        this.cursor.count -= take;
        if (this.cursor.count <= 0) this.cursor = null;
      } else {
        // Swap
        this.setSlot(loc, this.cursor, furnace);
        this.cursor = current;
      }
    } else {
      // Swap different items
      this.setSlot(loc, this.cursor, furnace);
      this.cursor = current;
    }
  }

  /**
   * Auto-populate the active 2x2 or 3x3 crafting grid from the Recipe Book using player inventory.
   */
  autoFillRecipe(recipe: CraftingRecipe): boolean {
    if (recipe.shaped && (recipe.width > this.craftGridSize || recipe.height > this.craftGridSize)) {
      return false;
    }
    if (!recipe.shaped && recipe.ingredients.length > this.craftGridSize * this.craftGridSize) {
      return false;
    }

    this.returnCraftingToInventory();

    const pullOneMatching = (req: string): ItemStack | null => {
      for (let i = 0; i < 36; i++) {
        const s = this.slots[i];
        if (s && s.count > 0 && matchesIngredient(req, s.itemId)) {
          const taken: ItemStack = { itemId: s.itemId, count: 1, durability: s.durability };
          s.count -= 1;
          if (s.count <= 0) this.slots[i] = null;
          return taken;
        }
      }
      return null;
    };

    if (recipe.shaped) {
      for (let r = 0; r < recipe.height; r++) {
        for (let c = 0; c < recipe.width; c++) {
          const req = recipe.ingredients[r * recipe.width + c];
          if (!req) continue;
          const pulled = pullOneMatching(req);
          if (!pulled) {
            this.returnCraftingToInventory();
            return false;
          }
          this.craftGrid[r * this.craftGridSize + c] = pulled;
        }
      }
    } else {
      for (let i = 0; i < recipe.ingredients.length; i++) {
        const req = recipe.ingredients[i];
        if (!req) continue;
        const pulled = pullOneMatching(req);
        if (!pulled) {
          this.returnCraftingToInventory();
          return false;
        }
        this.craftGrid[i] = pulled;
      }
    }
    return true;
  }

  serialize(): SerializedInventory {
    return {
      slots: this.slots.map((s) => (s ? { ...s } : null)),
      armor: this.armor.map((s) => (s ? { ...s } : null)),
      offhand: this.offhand ? { ...this.offhand } : null,
      selectedHotbar: this.selectedHotbar,
    };
  }

  deserialize(data: SerializedInventory) {
    this.slots = new Array(36).fill(null);
    for (let i = 0; i < Math.min(36, data.slots?.length ?? 0); i++) {
      this.slots[i] = data.slots[i] ? { ...data.slots[i]! } : null;
    }
    this.armor = new Array(4).fill(null);
    for (let i = 0; i < Math.min(4, data.armor?.length ?? 0); i++) {
      this.armor[i] = data.armor[i] ? { ...data.armor[i]! } : null;
    }
    this.offhand = data.offhand ? { ...data.offhand } : null;
    this.selectedHotbar = data.selectedHotbar ?? 0;
    this.cursor = null;
    this.craftGrid.fill(null);
  }
}
