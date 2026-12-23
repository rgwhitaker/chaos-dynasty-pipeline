import type { CommentaryPersonality } from "./personalities";

function stableHash(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export interface SelectPersonalityOptions {
  pool: readonly CommentaryPersonality[];
  recentIds?: readonly string[];
  usedIds?: ReadonlySet<string>;
  seed: string;
}

/**
 * Deterministic seeded selection that excludes the most recent personality used
 * across both Record Book and Blitz Room as well as any already used in the batch.
 */
export function selectPersonality(options: SelectPersonalityOptions): CommentaryPersonality {
  if (options.pool.length === 0) {
    throw new Error("selectPersonality requires a non-empty pool.");
  }

  const excluded = new Set<string>();
  const lastId = options.recentIds?.[0];
  if (lastId) excluded.add(lastId);
  if (options.usedIds) {
    for (const id of options.usedIds) excluded.add(id);
  }

  let eligible = options.pool.filter((p) => !excluded.has(p.id));
  if (eligible.length === 0 && lastId) {
    eligible = options.pool.filter((p) => p.id !== lastId);
  }
  if (eligible.length === 0) {
    eligible = [...options.pool];
  }

  const idx = stableHash(options.seed) % eligible.length;
  return eligible[idx];
}
