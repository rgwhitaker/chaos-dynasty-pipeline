import type { Client } from "discord.js";
import { fetchSendableTextChannel } from "@/bot/channels";
import {
  getOnedriveConfig,
  getOnedriveNotifyChannelId,
  isOnedriveConfigured,
  type OnedriveConfig,
} from "@/bot/config";
import { logBot, logError, logWarn } from "@/bot/logger";
import { getBotStateStore } from "@/bot/store/botStateStore";
import { getExtractedDataStore } from "@/bot/store/extractedDataStore";
import { generateScreenshotData } from "@/lib/grok/screenshot";
import {
  downloadItemAsDataUrl,
  fetchDelta,
  itemRelativePath,
  listChildrenRecursive,
  moveItem,
  OnedriveHttpError,
  type DriveItem,
} from "@/lib/onedrive/client";
import { inferScreenshotMeta, isSupportedImage } from "@/lib/onedrive/pathParser";
import type { ExtractedDataRecord, ScreenshotDataType } from "@/lib/types";

const MAX_ITEM_FAILURE_ATTEMPTS = 3;

/** Outcome of a single sync/import run. */
export interface OnedriveSyncResult {
  /** False when OneDrive isn't configured (nothing was attempted). */
  configured: boolean;
  /** Number of screenshots successfully processed and stored. */
  processed: number;
  /** Number of image files skipped because they were already processed. */
  skipped: number;
  /** Number of image files that errored during processing. */
  failed: number;
  /** The stored records for processed screenshots (for building a reply/summary). */
  records: ExtractedDataRecord[];
}

interface ProcessItemsInternalResult {
  result: OnedriveSyncResult;
  failedItemIds: string[];
}

const globalForMonitor = globalThis as typeof globalThis & {
  onedriveMonitorStarted?: boolean;
  onedriveMonitorTimer?: ReturnType<typeof setInterval>;
  onedriveMonitorRunning?: boolean;
  onedriveSyncChain?: Promise<void>;
  onedriveItemFailures?: Map<string, number>;
};

function itemFailures(): Map<string, number> {
  if (!globalForMonitor.onedriveItemFailures) {
    globalForMonitor.onedriveItemFailures = new Map();
  }
  return globalForMonitor.onedriveItemFailures;
}

/**
 * Serialize all OneDrive sync and import operations through one promise chain
 * so the background poller, `/sync-onedrive`, and `/import-from-onedrive`
 * never overlap. A failed run does not break the chain for subsequent callers.
 */
function runWithOnedriveLock<T>(task: () => Promise<T>): Promise<T> {
  const previous = globalForMonitor.onedriveSyncChain ?? Promise.resolve();
  const next = previous.catch(() => {}).then(task);
  globalForMonitor.onedriveSyncChain = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

/** Whether a drive item is a live (non-deleted) supported image file. */
function isProcessableImage(item: DriveItem): boolean {
  return Boolean(item.file && !item.deleted && isSupportedImage(item.name));
}

async function processImageItem(
  config: OnedriveConfig,
  item: DriveItem,
): Promise<ExtractedDataRecord | undefined> {
  const monitoredPath = config.monitoredPath ?? "";
  const relativePath = itemRelativePath(item, monitoredPath);
  const sourcePath = monitoredPath ? `${monitoredPath}/${relativePath}` : relativePath;

  const store = getExtractedDataStore();
  if (await store.hasProcessedPath(sourcePath)) {
    logBot(`OneDrive: skipping already-processed screenshot "${sourcePath}".`);
    return undefined;
  }

  const { weekNumber, dataType } = inferScreenshotMeta(relativePath);
  logBot(
    `OneDrive: processing "${sourcePath}" (type=${dataType}` +
      `${weekNumber !== undefined ? `, week=${weekNumber}` : ""}).`,
  );

  const dataUrl = await downloadItemAsDataUrl(config, item);
  const { data, model } = await generateScreenshotData(dataUrl, dataType);

  const record = await store.saveExtractedData({
    dataType,
    weekNumber,
    data,
    model,
    sourcePath,
    sourceName: item.name,
  });

  if (config.processedPath) {
    try {
      await moveItem(config, item, config.processedPath);
    } catch (error) {
      logWarn(`OneDrive: could not move "${sourcePath}" to processed folder.`);
      logError("OneDrive move failed", error);
    }
  }

  return record;
}

async function processItems(
  config: OnedriveConfig,
  items: DriveItem[],
  options: { trackPoisonFailures?: boolean } = {},
): Promise<ProcessItemsInternalResult> {
  const result: OnedriveSyncResult = {
    configured: true,
    processed: 0,
    skipped: 0,
    failed: 0,
    records: [],
  };
  const failedItemIds: string[] = [];
  const failures = itemFailures();

  for (const item of items) {
    if (!isProcessableImage(item)) {
      continue;
    }
    try {
      const record = await processImageItem(config, item);
      failures.delete(item.id);
      if (record) {
        result.processed += 1;
        result.records.push(record);
      } else {
        result.skipped += 1;
      }
    } catch (error) {
      logError(`OneDrive: failed to process "${item.name}"`, error);
      if (options.trackPoisonFailures) {
        const attempts = (failures.get(item.id) ?? 0) + 1;
        if (attempts >= MAX_ITEM_FAILURE_ATTEMPTS) {
          failures.delete(item.id);
          logError(
            `OneDrive: giving up on "${item.name}" after ${MAX_ITEM_FAILURE_ATTEMPTS} attempts; re-run /sync-onedrive full:true to retry.`,
            error,
          );
          continue;
        }
        failures.set(item.id, attempts);
      }
      result.failed += 1;
      failedItemIds.push(item.id);
    }
  }

  return { result, failedItemIds };
}

/**
 * Poll OneDrive for new screenshots via the Delta API and process them.
 * Serialized with `importFromOnedrivePath` via `onedriveSyncChain`.
 */
export function syncOnedrive(
  options: { full?: boolean } = {},
): Promise<OnedriveSyncResult> {
  return runWithOnedriveLock(async () => {
    const config = getOnedriveConfig();
    if (!isOnedriveConfigured(config)) {
      logWarn(
        "OneDrive is not configured (need ONEDRIVE_CLIENT_ID/SECRET/TENANT_ID + ONEDRIVE_MONITORED_PATH); skipping sync.",
      );
      return { configured: false, processed: 0, skipped: 0, failed: 0, records: [] };
    }

    const stateStore = getBotStateStore();
    const storedDeltaLink = options.full
      ? undefined
      : await stateStore.getOnedriveDeltaLink();

    let delta;
    try {
      delta = await fetchDelta(config, storedDeltaLink);
    } catch (error) {
      if (
        storedDeltaLink &&
        error instanceof OnedriveHttpError &&
        error.status === 410
      ) {
        await stateStore.setOnedriveDeltaLink(null);
        logBot("OneDrive delta token expired; starting a fresh delta scan.");
        delta = await fetchDelta(config, undefined);
      } else {
        throw error;
      }
    }

    const { result, failedItemIds } = await processItems(config, delta.items, {
      trackPoisonFailures: true,
    });

    if (result.failed === 0 && failedItemIds.length === 0) {
      await stateStore.setOnedriveDeltaLink(delta.deltaLink);
      itemFailures().clear();
    } else {
      logWarn(
        `OneDrive: holding delta link because ${result.failed} item(s) failed and will be retried on the next sync.`,
      );
    }

    logBot(
      `OneDrive sync complete: ${result.processed} processed, ` +
        `${result.skipped} skipped, ${result.failed} failed.`,
    );
    return result;
  });
}

/**
 * Re-scan a specific folder (relative to the drive root) and process every image
 * under it, ignoring the delta token. Serialized with `syncOnedrive`.
 */
export function importFromOnedrivePath(
  folderPath: string,
): Promise<OnedriveSyncResult> {
  return runWithOnedriveLock(async () => {
    const config = getOnedriveConfig();
    if (!isOnedriveConfigured(config)) {
      logWarn("OneDrive is not configured; skipping import.");
      return { configured: false, processed: 0, skipped: 0, failed: 0, records: [] };
    }

    const target = folderPath.trim().replace(/^\/+|\/+$/g, "") || config.monitoredPath!;
    logBot(`OneDrive: importing all screenshots under "${target}"...`);
    const items = await listChildrenRecursive(config, target);
    const { result } = await processItems(config, items);
    return result;
  });
}

export async function processScreenshotFromUrl(input: {
  imageUrl: string;
  sourcePath: string;
  sourceName?: string;
  weekNumber?: number;
  dataType?: ScreenshotDataType;
}): Promise<ExtractedDataRecord> {
  const inferred = inferScreenshotMeta(input.sourcePath);
  const dataType = input.dataType ?? inferred.dataType;
  const weekNumber = input.weekNumber ?? inferred.weekNumber;

  const { data, model } = await generateScreenshotData(input.imageUrl, dataType);

  return getExtractedDataStore().saveExtractedData({
    dataType,
    weekNumber,
    data,
    model,
    sourcePath: input.sourcePath,
    sourceName: input.sourceName,
  });
}

export async function notifyOnedriveResult(
  client: Client,
  result: OnedriveSyncResult,
): Promise<void> {
  if (result.processed === 0) {
    return;
  }

  const channelId = getOnedriveNotifyChannelId();
  if (!channelId) {
    return;
  }

  try {
    const channel = await fetchSendableTextChannel(client, channelId);
    if (!channel) {
      logWarn(`OneDrive notify channel ${channelId} is not a sendable text channel.`);
      return;
    }

    const byType = new Map<ScreenshotDataType, number>();
    for (const record of result.records) {
      byType.set(record.dataType, (byType.get(record.dataType) ?? 0) + 1);
    }
    const breakdown = Array.from(byType.entries())
      .map(([type, count]) => `${count}× ${type}`)
      .join(", ");

    await channel.send({
      content:
        `📥 Imported **${result.processed}** screenshot(s) from OneDrive` +
        (breakdown ? ` (${breakdown}).` : "."),
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    logError("Failed to post OneDrive import summary", error);
  }
}

async function runMonitorTick(client: Client): Promise<void> {
  if (globalForMonitor.onedriveMonitorRunning) {
    logBot("OneDrive: previous poll still running; skipping this tick.");
    return;
  }
  globalForMonitor.onedriveMonitorRunning = true;
  try {
    const result = await syncOnedrive();
    await notifyOnedriveResult(client, result);
  } finally {
    globalForMonitor.onedriveMonitorRunning = false;
  }
}

export function startOnedriveMonitor(client: Client): void {
  if (globalForMonitor.onedriveMonitorStarted) {
    return;
  }

  const config = getOnedriveConfig();
  if (!isOnedriveConfigured(config)) {
    logBot("OneDrive monitor not started (not configured).");
    return;
  }

  globalForMonitor.onedriveMonitorStarted = true;
  logBot(
    `Starting OneDrive monitor for "${config.monitoredPath}" ` +
      `(polling every ${Math.round(config.pollIntervalMs / 1000)}s).`,
  );

  void runMonitorTick(client).catch((error) =>
    logError("Initial OneDrive poll failed", error),
  );

  const timer = setInterval(() => {
    void runMonitorTick(client).catch((error) =>
      logError("OneDrive poll failed", error),
    );
  }, config.pollIntervalMs);

  timer.unref?.();
  globalForMonitor.onedriveMonitorTimer = timer;
}

export function stopOnedriveMonitor(): void {
  if (globalForMonitor.onedriveMonitorTimer) {
    clearInterval(globalForMonitor.onedriveMonitorTimer);
    globalForMonitor.onedriveMonitorTimer = undefined;
  }
  globalForMonitor.onedriveMonitorStarted = false;
}
