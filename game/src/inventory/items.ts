import { BlockId, BLOCK_DEFS, ToolCategory } from '../voxel/blocks';

export interface ItemDef {
  id: string;
  name: string;
  maxStack: number;
  blockId?: BlockId;
  toolCategory?: ToolCategory;
  toolTier?: number; // 1=wood, 2=stone, 3=copper, 4=iron, 5=gold, 6=diamond, 7=netherite
  miningSpeed?: number;
  maxDurability?: number;
  attackDamage?: number;
  foodRestore?: number;
  fuelSeconds?: number;
  category: 'building' | 'ores' | 'tools' | 'materials' | 'food' | 'utility';
}

export interface ItemStack {
  itemId: string;
  count: number;
  durability?: number;
}

const ITEMS: Record<string, ItemDef> = {};

function register(def: ItemDef) {
  ITEMS[def.id] = def;
}

// ---------- Placeable Blocks ----------
const PLACEABLE_BLOCKS: Array<[string, BlockId, ItemDef['category'], number?]> = [
  ['block:grass', BlockId.GRASS, 'building'],
  ['block:dirt', BlockId.DIRT, 'building'],
  ['block:stone', BlockId.STONE, 'building'],
  ['block:cobblestone', BlockId.COBBLESTONE, 'building'],
  ['block:sand', BlockId.SAND, 'building'],
  ['block:gravel', BlockId.GRAVEL, 'building'],
  ['block:oak_log', BlockId.OAK_LOG, 'building', 15],
  ['block:birch_log', BlockId.BIRCH_LOG, 'building', 15],
  ['block:oak_planks', BlockId.OAK_PLANKS, 'building', 15],
  ['block:birch_planks', BlockId.BIRCH_PLANKS, 'building', 15],
  ['block:oak_leaves', BlockId.OAK_LEAVES, 'building'],
  ['block:birch_leaves', BlockId.BIRCH_LEAVES, 'building'],
  ['block:snow_grass', BlockId.SNOW_GRASS, 'building'],
  ['block:snow_block', BlockId.SNOW_BLOCK, 'building'],
  ['block:wool', BlockId.WOOL, 'building', 5],
  ['block:glass', BlockId.GLASS, 'building'],
  ['block:coal_ore', BlockId.COAL_ORE, 'ores'],
  ['block:copper_ore', BlockId.COPPER_ORE, 'ores'],
  ['block:iron_ore', BlockId.IRON_ORE, 'ores'],
  ['block:gold_ore', BlockId.GOLD_ORE, 'ores'],
  ['block:diamond_ore', BlockId.DIAMOND_ORE, 'ores'],
  ['block:netherite_block', BlockId.NETHERITE_BLOCK, 'building'],
  ['block:torch', BlockId.TORCH, 'utility'],
  ['block:crafting_table', BlockId.CRAFTING_TABLE, 'utility', 15],
  ['block:furnace', BlockId.FURNACE_IDLE, 'utility'],
];

for (const [id, blockId, category, fuelSeconds] of PLACEABLE_BLOCKS) {
  const bdef = BLOCK_DEFS[blockId];
  register({
    id,
    name: bdef.name,
    maxStack: 64,
    blockId,
    fuelSeconds,
    category,
  });
}

// ---------- Materials & Ores ----------
register({ id: 'item:stick', name: 'Stick', maxStack: 64, fuelSeconds: 5, category: 'materials' });
register({ id: 'item:coal', name: 'Coal', maxStack: 64, fuelSeconds: 80, category: 'ores' });
register({ id: 'item:raw_copper', name: 'Raw Copper', maxStack: 64, category: 'ores' });
register({ id: 'item:raw_iron', name: 'Raw Iron', maxStack: 64, category: 'ores' });
register({ id: 'item:raw_gold', name: 'Raw Gold', maxStack: 64, category: 'ores' });
register({ id: 'item:copper_ingot', name: 'Copper Ingot', maxStack: 64, category: 'ores' });
register({ id: 'item:iron_ingot', name: 'Iron Ingot', maxStack: 64, category: 'ores' });
register({ id: 'item:gold_ingot', name: 'Gold Ingot', maxStack: 64, category: 'ores' });
register({ id: 'item:diamond', name: 'Diamond', maxStack: 64, category: 'ores' });
register({ id: 'item:netherite_ingot', name: 'Netherite Ingot', maxStack: 64, category: 'ores' });
register({ id: 'item:leather', name: 'Leather', maxStack: 64, category: 'materials' });

// ---------- Food ----------
register({ id: 'item:raw_beef', name: 'Raw Beef', maxStack: 64, foodRestore: 3, category: 'food' });
register({ id: 'item:cooked_beef', name: 'Cooked Steak', maxStack: 64, foodRestore: 8, category: 'food' });
register({ id: 'item:raw_pork', name: 'Raw Porkchop', maxStack: 64, foodRestore: 3, category: 'food' });
register({ id: 'item:cooked_pork', name: 'Cooked Porkchop', maxStack: 64, foodRestore: 8, category: 'food' });

// ---------- 7 Tool Tiers x 4 Tool Types ----------
export interface ToolTierSpec {
  key: 'wood' | 'stone' | 'copper' | 'iron' | 'gold' | 'diamond' | 'netherite';
  label: string;
  tier: number;
  speed: number;
  durability: number;
  swordDamage: number;
  ingredient: string;
}

export const TOOL_TIERS: ToolTierSpec[] = [
  { key: 'wood', label: 'Wooden', tier: 1, speed: 2.2, durability: 59, swordDamage: 4, ingredient: 'block:oak_planks' },
  { key: 'stone', label: 'Stone', tier: 2, speed: 4.0, durability: 131, swordDamage: 5, ingredient: 'block:cobblestone' },
  { key: 'copper', label: 'Copper', tier: 3, speed: 5.0, durability: 190, swordDamage: 5.5, ingredient: 'item:copper_ingot' },
  { key: 'iron', label: 'Iron', tier: 4, speed: 6.2, durability: 250, swordDamage: 6, ingredient: 'item:iron_ingot' },
  { key: 'gold', label: 'Golden', tier: 5, speed: 10.5, durability: 48, swordDamage: 5, ingredient: 'item:gold_ingot' },
  { key: 'diamond', label: 'Diamond', tier: 6, speed: 8.5, durability: 1561, swordDamage: 7, ingredient: 'item:diamond' },
  { key: 'netherite', label: 'Netherite', tier: 7, speed: 10.2, durability: 2031, swordDamage: 8, ingredient: 'item:netherite_ingot' },
];

for (const spec of TOOL_TIERS) {
  register({
    id: `tool:${spec.key}_pickaxe`,
    name: `${spec.label} Pickaxe`,
    maxStack: 1,
    toolCategory: 'pickaxe',
    toolTier: spec.tier,
    miningSpeed: spec.speed,
    maxDurability: spec.durability,
    attackDamage: Math.max(2, spec.swordDamage - 2),
    category: 'tools',
  });
  register({
    id: `tool:${spec.key}_axe`,
    name: `${spec.label} Axe`,
    maxStack: 1,
    toolCategory: 'axe',
    toolTier: spec.tier,
    miningSpeed: spec.speed,
    maxDurability: spec.durability,
    attackDamage: spec.swordDamage + 1,
    category: 'tools',
  });
  register({
    id: `tool:${spec.key}_shovel`,
    name: `${spec.label} Shovel`,
    maxStack: 1,
    toolCategory: 'shovel',
    toolTier: spec.tier,
    miningSpeed: spec.speed,
    maxDurability: spec.durability,
    attackDamage: Math.max(2, spec.swordDamage - 2.5),
    category: 'tools',
  });
  register({
    id: `tool:${spec.key}_sword`,
    name: `${spec.label} Sword`,
    maxStack: 1,
    toolCategory: 'sword',
    toolTier: spec.tier,
    miningSpeed: 1.5,
    maxDurability: spec.durability,
    attackDamage: spec.swordDamage,
    category: 'tools',
  });
}

export function getItemDef(itemId: string): ItemDef | undefined {
  return ITEMS[itemId];
}

export function getAllItems(): ItemDef[] {
  return Object.values(ITEMS);
}

export function createItemStack(itemId: string, count = 1): ItemStack {
  const def = ITEMS[itemId];
  return {
    itemId,
    count: Math.min(count, def?.maxStack ?? 64),
    durability: def?.maxDurability,
  };
}

/**
 * Compute mining duration in seconds and whether the held item can harvest the block's drop.
 */
export function computeMiningStats(
  blockId: BlockId,
  held: ItemStack | null,
): { duration: number; canHarvest: boolean } {
  const bdef = BLOCK_DEFS[blockId];
  if (!bdef || bdef.hardness < 0) {
    return { duration: Infinity, canHarvest: false };
  }
  if (bdef.hardness === 0) {
    return { duration: 0.05, canHarvest: true };
  }

  const itemDef = held ? getItemDef(held.itemId) : undefined;
  const toolCat = itemDef?.toolCategory ?? 'none';
  const toolTier = itemDef?.toolTier ?? 0;
  const isPreferred = bdef.preferredTool !== 'none' && toolCat === bdef.preferredTool;
  const meetsTier = toolTier >= bdef.minTier;

  const canHarvest = !bdef.requiresCorrectTool || (isPreferred && meetsTier);

  let speedMult = 1.0;
  if (isPreferred && itemDef?.miningSpeed) {
    speedMult = itemDef.miningSpeed;
  }
  // Mining stone/ores with wrong tool or insufficient tier takes 3.2x longer
  const penalty = bdef.requiresCorrectTool && !canHarvest ? 3.2 : 1.0;
  const duration = Math.max(0.08, (bdef.hardness * penalty) / speedMult);
  return { duration, canHarvest };
}
