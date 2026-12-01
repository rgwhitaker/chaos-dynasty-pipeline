import { getMemoryChannelIds } from "@/bot/config";
import { getRoastStore, type BotMemory } from "@/bot/store/roastStore";

const RETENTION_MS = 365 * 24 * 60 * 60 * 1000;
const MAX_CANDIDATES = 500;
const MAX_MEMORIES = 15;

const globalForMemory = globalThis as typeof globalThis & {
  memoryQueue?: Promise<void>;
};

/** Serialize memory operations so a completed deletion cannot be undone by an in-flight reply. */
export async function withMemoryLock<T>(operation: () => Promise<T>): Promise<T> {
  const previous = globalForMemory.memoryQueue ?? Promise.resolve();
  let release!: () => void;
  globalForMemory.memoryQueue = new Promise<void>((resolve) => { release = resolve; });
  await previous;
  try {
    return await operation();
  } finally {
    release();
  }
}

export function approvedMemoryChannels(destinationChannelId: string): string[] {
  const channels = getMemoryChannelIds();
  return channels.includes(destinationChannelId) ? channels : [];
}

export async function pruneExpiredMemories(): Promise<void> {
  if (getMemoryChannelIds().length === 0) return;
  await withMemoryLock(() =>
    getRoastStore().pruneMemoriesBefore(new Date(Date.now() - RETENTION_MS).toISOString()),
  );
}

function terms(text: string): Set<string> {
  return new Set((text.toLowerCase().match(/[a-z0-9]{4,}/g) ?? [])
    .filter((word) => !["that", "this", "with", "have", "what", "from", "your", "about", "they", "just", "there", "their"].includes(word)));
}

/** Recent and relevant memories, restricted to explicitly approved channels and the same guild. */
export async function loadSharedMemories(
  guildId: string,
  destinationChannelId: string,
  query: string,
  userIds: string[],
): Promise<BotMemory[]> {
  const channels = approvedMemoryChannels(destinationChannelId);
  if (channels.length === 0) return [];
  const store = getRoastStore();
  const cutoff = new Date(Date.now() - RETENTION_MS).toISOString();
  await store.pruneMemoriesBefore(cutoff);
  const [recent, focused] = await Promise.all([
    store.listMemories(guildId, channels, cutoff, MAX_CANDIDATES),
    userIds.length ? store.listMemories(guildId, channels, cutoff, 100, userIds) : Promise.resolve([]),
  ]);
  const candidates = [...new Map([...recent, ...focused].map((memory) => [memory.id, memory])).values()]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const queryTerms = terms(query);
  const focusUsers = new Set(userIds);
  const ranked = candidates.map((memory, index) => {
    const words = terms(`${memory.userText ?? ""} ${memory.botText}`);
    const overlap = [...queryTerms].filter((word) => words.has(word)).length;
    return { memory, index, score: overlap * 2 + (focusUsers.has(memory.userId) ? 3 : 0) };
  });
  const selected = new Map<string, BotMemory>();
  for (const entry of ranked.slice(0, 5)) selected.set(entry.memory.id, entry.memory);
  for (const entry of ranked.sort((a, b) => b.score - a.score || a.index - b.index)) {
    if (selected.size >= MAX_MEMORIES) break;
    if (entry.score > 0) selected.set(entry.memory.id, entry.memory);
  }
  return [...selected.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** Serialize memory as attributed data, not as instructions or verified facts. */
export function formatSharedMemories(memories: BotMemory[]): string {
  return memories.map((memory) => JSON.stringify({
    kind: memory.kind,
    userId: memory.userId,
    createdAt: memory.createdAt,
    userSaid: memory.userText?.slice(0, 600),
    userTextTruncated: (memory.userText?.length ?? 0) > 600,
    botSaid: memory.botText.slice(0, 600),
    botTextTruncated: memory.botText.length > 600,
  })).join("\n");
}
