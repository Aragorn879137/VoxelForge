import { createItemStack, ItemStack, TOOL_TIERS } from './items';

export interface CraftingRecipe {
  id: string;
  name: string;
  shaped: boolean;
  width: number;  // 1..3 for shaped
  height: number; // 1..3 for shaped
  /** For shaped: row-major width*height array of itemId or 'tag:planks' or null. For shapeless: flat list of required ingredients. */
  ingredients: (string | null)[];
  outputItemId: string;
  outputCount: number;
  category: 'basic' | 'tools' | 'blocks' | 'upgrades';
}

const PLANKS_TAG = 'tag:planks';

export function matchesIngredient(required: string | null, actual: string | null): boolean {
  if (required === null) return actual === null;
  if (actual === null) return false;
  if (required === PLANKS_TAG) {
    return actual === 'block:oak_planks' || actual === 'block:birch_planks';
  }
  return required === actual;
}

export const RECIPES: CraftingRecipe[] = [
  // Basic 2x2 recipes
  {
    id: 'oak_planks',
    name: 'Oak Planks',
    shaped: false,
    width: 1,
    height: 1,
    ingredients: ['block:oak_log'],
    outputItemId: 'block:oak_planks',
    outputCount: 4,
    category: 'basic',
  },
  {
    id: 'birch_planks',
    name: 'Birch Planks',
    shaped: false,
    width: 1,
    height: 1,
    ingredients: ['block:birch_log'],
    outputItemId: 'block:birch_planks',
    outputCount: 4,
    category: 'basic',
  },
  {
    id: 'sticks',
    name: 'Sticks',
    shaped: true,
    width: 1,
    height: 2,
    ingredients: [PLANKS_TAG, PLANKS_TAG],
    outputItemId: 'item:stick',
    outputCount: 4,
    category: 'basic',
  },
  {
    id: 'crafting_table',
    name: 'Crafting Table',
    shaped: true,
    width: 2,
    height: 2,
    ingredients: [PLANKS_TAG, PLANKS_TAG, PLANKS_TAG, PLANKS_TAG],
    outputItemId: 'block:crafting_table',
    outputCount: 1,
    category: 'basic',
  },
  {
    id: 'torches',
    name: 'Torches',
    shaped: true,
    width: 1,
    height: 2,
    ingredients: ['item:coal', 'item:stick'],
    outputItemId: 'block:torch',
    outputCount: 4,
    category: 'basic',
  },
  // 3x3 workstations & blocks
  {
    id: 'furnace',
    name: 'Furnace',
    shaped: true,
    width: 3,
    height: 3,
    ingredients: [
      'block:cobblestone', 'block:cobblestone', 'block:cobblestone',
      'block:cobblestone', null,                'block:cobblestone',
      'block:cobblestone', 'block:cobblestone', 'block:cobblestone',
    ],
    outputItemId: 'block:furnace',
    outputCount: 1,
    category: 'basic',
  },
  {
    id: 'netherite_ingot',
    name: 'Netherite Ingot',
    shaped: true,
    width: 2,
    height: 2,
    ingredients: ['item:diamond', 'item:gold_ingot', 'item:gold_ingot', 'item:iron_ingot'],
    outputItemId: 'item:netherite_ingot',
    outputCount: 1,
    category: 'upgrades',
  },
  {
    id: 'netherite_block',
    name: 'Netherite Block',
    shaped: true,
    width: 3,
    height: 3,
    ingredients: Array(9).fill('item:netherite_ingot'),
    outputItemId: 'block:netherite_block',
    outputCount: 1,
    category: 'blocks',
  },
  {
    id: 'netherite_from_block',
    name: 'Netherite Ingots (from Block)',
    shaped: false,
    width: 1,
    height: 1,
    ingredients: ['block:netherite_block'],
    outputItemId: 'item:netherite_ingot',
    outputCount: 9,
    category: 'blocks',
  },
];

// Generate all tool recipes for Wood, Stone, Copper, Iron, Gold, Diamond
for (const spec of TOOL_TIERS) {
  if (spec.key === 'netherite') continue;
  const mat = spec.key === 'wood' ? PLANKS_TAG : spec.ingredient;
  RECIPES.push(
    {
      id: `${spec.key}_pickaxe`,
      name: `${spec.label} Pickaxe`,
      shaped: true,
      width: 3,
      height: 3,
      ingredients: [
        mat,  mat,          mat,
        null, 'item:stick', null,
        null, 'item:stick', null,
      ],
      outputItemId: `tool:${spec.key}_pickaxe`,
      outputCount: 1,
      category: 'tools',
    },
    {
      id: `${spec.key}_axe`,
      name: `${spec.label} Axe`,
      shaped: true,
      width: 2,
      height: 3,
      ingredients: [
        mat,  mat,
        mat,  'item:stick',
        null, 'item:stick',
      ],
      outputItemId: `tool:${spec.key}_axe`,
      outputCount: 1,
      category: 'tools',
    },
    {
      id: `${spec.key}_shovel`,
      name: `${spec.label} Shovel`,
      shaped: true,
      width: 1,
      height: 3,
      ingredients: [mat, 'item:stick', 'item:stick'],
      outputItemId: `tool:${spec.key}_shovel`,
      outputCount: 1,
      category: 'tools',
    },
    {
      id: `${spec.key}_sword`,
      name: `${spec.label} Sword`,
      shaped: true,
      width: 1,
      height: 3,
      ingredients: [mat, mat, 'item:stick'],
      outputItemId: `tool:${spec.key}_sword`,
      outputCount: 1,
      category: 'tools',
    },
  );
}

// Netherite tool upgrades: Diamond Tool + Netherite Ingot (shapeless, works in 2x2 or 3x3!)
for (const kind of ['pickaxe', 'axe', 'shovel', 'sword'] as const) {
  RECIPES.push({
    id: `netherite_${kind}_upgrade`,
    name: `Netherite ${kind[0].toUpperCase() + kind.slice(1)}`,
    shaped: false,
    width: 2,
    height: 1,
    ingredients: [`tool:diamond_${kind}`, 'item:netherite_ingot'],
    outputItemId: `tool:netherite_${kind}`,
    outputCount: 1,
    category: 'upgrades',
  });
}

/**
 * Match a 2x2 (gridSize=2) or 3x3 (gridSize=3) crafting grid against all recipes.
 */
export function matchCraftingGrid(
  grid: (ItemStack | null)[],
  gridSize: 2 | 3,
): { recipe: CraftingRecipe; output: ItemStack } | null {
  // Trim bounding box of non-empty slots
  let minR: number = gridSize;
  let maxR = -1;
  let minC: number = gridSize;
  let maxC = -1;
  const flatItems: string[] = [];

  for (let r = 0; r < gridSize; r++) {
    for (let c = 0; c < gridSize; c++) {
      const slot = grid[r * gridSize + c];
      if (slot && slot.count > 0) {
        if (r < minR) minR = r;
        if (r > maxR) maxR = r;
        if (c < minC) minC = c;
        if (c > maxC) maxC = c;
        flatItems.push(slot.itemId);
      }
    }
  }

  if (flatItems.length === 0) return null;
  const boxW = maxC - minC + 1;
  const boxH = maxR - minR + 1;

  for (const recipe of RECIPES) {
    if (!recipe.shaped) {
      if (flatItems.length !== recipe.ingredients.length) continue;
      const used = new Array<boolean>(flatItems.length).fill(false);
      let ok = true;
      for (const req of recipe.ingredients) {
        let found = false;
        for (let i = 0; i < flatItems.length; i++) {
          if (!used[i] && matchesIngredient(req, flatItems[i])) {
            used[i] = true;
            found = true;
            break;
          }
        }
        if (!found) {
          ok = false;
          break;
        }
      }
      if (ok) {
        return { recipe, output: createItemStack(recipe.outputItemId, recipe.outputCount) };
      }
    } else {
      if (boxW !== recipe.width || boxH !== recipe.height) continue;

      // Match normal and horizontally mirrored shaped patterns (e.g. left/right handed axe)
      for (const mirror of [false, true]) {
        let ok = true;
        for (let r = 0; r < boxH && ok; r++) {
          for (let c = 0; c < boxW; c++) {
            const actual = grid[(minR + r) * gridSize + (minC + c)]?.itemId ?? null;
            const rc = mirror ? boxW - 1 - c : c;
            const req = recipe.ingredients[r * recipe.width + rc];
            if (!matchesIngredient(req, actual)) {
              ok = false;
              break;
            }
          }
        }
        if (ok) {
          return { recipe, output: createItemStack(recipe.outputItemId, recipe.outputCount) };
        }
      }
    }
  }

  return null;
}

/**
 * Check if a recipe fits inside gridSize and the player's available inventory counts satisfy it.
 */
export function canCraftRecipe(
  recipe: CraftingRecipe,
  gridSize: 2 | 3,
  inventorySlots: (ItemStack | null)[],
): boolean {
  if (recipe.shaped) {
    if (recipe.width > gridSize || recipe.height > gridSize) return false;
  } else {
    if (recipe.ingredients.length > gridSize * gridSize) return false;
  }

  const counts = new Map<string, number>();
  for (const s of inventorySlots) {
    if (s && s.count > 0) {
      counts.set(s.itemId, (counts.get(s.itemId) ?? 0) + s.count);
    }
  }

  for (const req of recipe.ingredients) {
    if (!req) continue;
    if (req === PLANKS_TAG) {
      const oak = counts.get('block:oak_planks') ?? 0;
      const birch = counts.get('block:birch_planks') ?? 0;
      if (oak > 0) {
        counts.set('block:oak_planks', oak - 1);
      } else if (birch > 0) {
        counts.set('block:birch_planks', birch - 1);
      } else {
        return false;
      }
    } else {
      const have = counts.get(req) ?? 0;
      if (have <= 0) return false;
      counts.set(req, have - 1);
    }
  }
  return true;
}
