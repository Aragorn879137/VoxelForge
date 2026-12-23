import { createItemStack, getItemDef, ItemStack } from './items';

export const SMELTING_RECIPES: Record<string, string> = {
  'item:raw_copper': 'item:copper_ingot',
  'item:raw_iron': 'item:iron_ingot',
  'item:raw_gold': 'item:gold_ingot',
  'block:copper_ore': 'item:copper_ingot',
  'block:iron_ore': 'item:iron_ingot',
  'block:gold_ore': 'item:gold_ingot',
  'block:sand': 'block:glass',
  'block:cobblestone': 'block:stone',
  'item:raw_beef': 'item:cooked_beef',
  'item:raw_pork': 'item:cooked_pork',
  'block:oak_log': 'item:coal',
  'block:birch_log': 'item:coal',
};

export const COOK_TIME_SECONDS = 8.0;

export interface FurnaceState {
  key: string;
  x: number;
  y: number;
  z: number;
  input: ItemStack | null;
  fuel: ItemStack | null;
  output: ItemStack | null;
  burnTime: number;
  burnTotal: number;
  cookTime: number;
  cookTotal: number;
}

export function furnaceKey(x: number, y: number, z: number): string {
  return `${x},${y},${z}`;
}

export function getSmeltResult(inputItemId: string): string | null {
  return SMELTING_RECIPES[inputItemId] ?? null;
}

export function getFuelDuration(itemId: string): number {
  return getItemDef(itemId)?.fuelSeconds ?? 0;
}

export class FurnaceManager {
  private furnaces = new Map<string, FurnaceState>();

  getOrCreate(x: number, y: number, z: number): FurnaceState {
    const key = furnaceKey(x, y, z);
    let f = this.furnaces.get(key);
    if (!f) {
      f = {
        key,
        x,
        y,
        z,
        input: null,
        fuel: null,
        output: null,
        burnTime: 0,
        burnTotal: 0,
        cookTime: 0,
        cookTotal: COOK_TIME_SECONDS,
      };
      this.furnaces.set(key, f);
    }
    return f;
  }

  get(x: number, y: number, z: number): FurnaceState | undefined {
    return this.furnaces.get(furnaceKey(x, y, z));
  }

  remove(x: number, y: number, z: number): ItemStack[] {
    const key = furnaceKey(x, y, z);
    const f = this.furnaces.get(key);
    if (!f) return [];
    const drops: ItemStack[] = [];
    if (f.input) drops.push(f.input);
    if (f.fuel) drops.push(f.fuel);
    if (f.output) drops.push(f.output);
    this.furnaces.delete(key);
    return drops;
  }

  canSmelt(f: FurnaceState): boolean {
    if (!f.input || f.input.count <= 0) return false;
    const outId = getSmeltResult(f.input.itemId);
    if (!outId) return false;
    if (!f.output) return true;
    const maxStack = getItemDef(outId)?.maxStack ?? 64;
    return f.output.itemId === outId && f.output.count < maxStack;
  }

  /**
   * Advance all active furnaces by dt seconds. Invokes onLitChanged when a furnace toggles between idle and lit.
   */
  update(dt: number, onLitChanged?: (x: number, y: number, z: number, lit: boolean) => void) {
    for (const f of this.furnaces.values()) {
      const wasLit = f.burnTime > 0;

      if (f.burnTime > 0) {
        f.burnTime = Math.max(0, f.burnTime - dt);
      }

      const smeltable = this.canSmelt(f);

      // Consume next fuel item if needed and smeltable
      if (f.burnTime <= 0 && smeltable && f.fuel && f.fuel.count > 0) {
        const dur = getFuelDuration(f.fuel.itemId);
        if (dur > 0) {
          f.burnTime = dur;
          f.burnTotal = dur;
          f.fuel.count -= 1;
          if (f.fuel.count <= 0) f.fuel = null;
        }
      }

      if (f.burnTime > 0 && smeltable && f.input) {
        f.cookTime += dt;
        if (f.cookTime >= f.cookTotal) {
          f.cookTime = 0;
          const resultId = getSmeltResult(f.input.itemId)!;
          if (!f.output) {
            f.output = createItemStack(resultId, 1);
          } else {
            f.output.count += 1;
          }
          f.input.count -= 1;
          if (f.input.count <= 0) f.input = null;
        }
      } else {
        // Cool down cook progress if unlit or input removed
        f.cookTime = Math.max(0, f.cookTime - dt * 2);
      }

      const isLit = f.burnTime > 0;
      if (wasLit !== isLit) {
        onLitChanged?.(f.x, f.y, f.z, isLit);
      }
    }
  }

  hasAnyLit(): boolean {
    for (const f of this.furnaces.values()) {
      if (f.burnTime > 0) return true;
    }
    return false;
  }

  serialize(): FurnaceState[] {
    return Array.from(this.furnaces.values()).map((f) => ({
      ...f,
      input: f.input ? { ...f.input } : null,
      fuel: f.fuel ? { ...f.fuel } : null,
      output: f.output ? { ...f.output } : null,
    }));
  }

  deserialize(list: FurnaceState[]) {
    this.furnaces.clear();
    for (const f of list) {
      this.furnaces.set(f.key, {
        ...f,
        input: f.input ? { ...f.input } : null,
        fuel: f.fuel ? { ...f.fuel } : null,
        output: f.output ? { ...f.output } : null,
      });
    }
  }
}
