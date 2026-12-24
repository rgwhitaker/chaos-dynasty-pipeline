import { createHash } from "node:crypto";
import {
  type BoardOwner,
  type BoardPriority,
  type BoardStatus,
  type ParsedTask,
  TASK_KEY_REGEX,
} from "./types";
import { KEY_ALIASES, resolveKeyAlias } from "./keyAliases";

export interface ParseTaskBoardOptions {
  aliases?: Readonly<Record<string, string>>;
}

export interface ParseTaskBoardResult {
  tasks: ParsedTask[];
  warnings: string[];
}

const EXPLICIT_KEY_REGEX = /\b(DBM|DBA|DBD)[- ]?(\d{1,4})\b/i;

export function buildSlugTaskKey(title: string): string {
  const words = title
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (words.length === 0) {
    return "BRD-TASK";
  }

  const segments: string[] = [];
  if (words.length <= 3) {
    for (const w of words) {
      segments.push(w.slice(0, 16));
    }
  } else {
    segments.push(words[0].slice(0, 16));
    segments.push(words[1].slice(0, 16));
    segments.push(words.slice(2).join("").slice(0, 16));
  }

  let candidate = "BRD-" + segments.join("-");
  if (candidate.length > 40) {
    const trimmedSegments = [...segments];
    while (candidate.length > 40 && trimmedSegments.length > 1) {
      const last = trimmedSegments[trimmedSegments.length - 1];
      const excess = candidate.length - 40;
      if (last.length > excess + 1) {
        trimmedSegments[trimmedSegments.length - 1] = last.slice(0, last.length - excess);
      } else {
        trimmedSegments.pop();
      }
      candidate = "BRD-" + trimmedSegments.join("-");
    }
    if (candidate.length > 40) {
      candidate = candidate.slice(0, 40);
    }
  }

  return TASK_KEY_REGEX.test(candidate) ? candidate : "BRD-TASK";
}

export function deriveTaskKey(
  title: string,
  aliases: Readonly<Record<string, string>> = KEY_ALIASES,
): string {
  const explicitMatch = title.match(EXPLICIT_KEY_REGEX);
  if (explicitMatch) {
    const normalized = `${explicitMatch[1].toUpperCase()}-${explicitMatch[2]}`;
    if (TASK_KEY_REGEX.test(normalized)) {
      return normalized;
    }
  }

  const aliased = resolveKeyAlias(title, aliases);
  if (aliased && TASK_KEY_REGEX.test(aliased)) {
    return aliased;
  }

  return buildSlugTaskKey(title);
}

export function mapBoardStatus(
  rawStatus: string,
  notes: string,
): {
  status: BoardStatus;
  isBlocked: boolean;
  blockedReason: string | null;
  notes: string;
  warning?: string;
} {
  const trimmed = rawStatus.trim();
  const lower = trimmed.toLowerCase();

  if (lower.startsWith("done")) {
    return { status: "done", isBlocked: false, blockedReason: null, notes };
  }
  if (lower === "in review") {
    return { status: "in_review", isBlocked: false, blockedReason: null, notes };
  }
  if (
    lower === "in progress" ||
    lower === "spec merging" ||
    lower === "spec ready" ||
    lower === "building"
  ) {
    return { status: "in_progress", isBlocked: false, blockedReason: null, notes };
  }
  if (lower.startsWith("waiting")) {
    return { status: "waiting_on_rob", isBlocked: false, blockedReason: null, notes };
  }
  if (lower === "queued" || lower === "not started") {
    return { status: "backlog", isBlocked: false, blockedReason: null, notes };
  }
  if (lower.startsWith("blocked")) {
    return {
      status: "backlog",
      isBlocked: true,
      blockedReason: notes ? notes.slice(0, 400) : "Blocked",
      notes,
    };
  }
  if (lower === "deferred") {
    const prefixed = notes.toLowerCase().startsWith("deferred:")
      ? notes
      : notes
        ? `Deferred: ${notes}`
        : "Deferred:";
    return {
      status: "backlog",
      isBlocked: false,
      blockedReason: null,
      notes: prefixed,
    };
  }

  return {
    status: "backlog",
    isBlocked: false,
    blockedReason: null,
    notes,
    warning: `Unknown board status "${trimmed}", mapped to backlog`,
  };
}

export function mapBoardPriority(rawPriority: string | undefined): BoardPriority {
  const lower = (rawPriority ?? "").trim().toLowerCase();
  if (lower === "p0") return "p0";
  if (lower === "p1") return "p1";
  if (lower === "p2") return "p2";
  if (lower === "p3") return "p3";
  return "p3";
}

function normalizeOwnerToken(token: string): BoardOwner | null {
  const lower = token.trim().toLowerCase();
  if (lower === "architect") return "architect";
  if (lower === "developer") return "developer";
  if (lower === "manager") return "manager";
  if (lower === "rob") return "rob";
  return null;
}

export function mapBoardOwner(rawOwner: string | undefined): {
  owner: BoardOwner;
  ownerLabel: string | null;
} {
  const trimmed = (rawOwner ?? "").trim();
  if (!trimmed) {
    return { owner: "manager", ownerLabel: null };
  }

  const arrowParts = trimmed.split(/\s*(?:->|\u2192)\s*/);
  if (arrowParts.length > 1) {
    const target = arrowParts[arrowParts.length - 1];
    const owner = normalizeOwnerToken(target) ?? "manager";
    const cleanLabel = arrowParts.map((part) => part.trim()).filter(Boolean).join(" to ");
    return { owner, ownerLabel: cleanLabel.slice(0, 80) };
  }

  const commaParts = trimmed.split(/\s*,\s*/).filter(Boolean);
  if (commaParts.length > 1) {
    const owner = normalizeOwnerToken(commaParts[0]) ?? "manager";
    return { owner, ownerLabel: commaParts.join(", ").slice(0, 80) };
  }

  const direct = normalizeOwnerToken(trimmed);
  if (direct) {
    return { owner: direct, ownerLabel: null };
  }

  return { owner: "manager", ownerLabel: trimmed.slice(0, 80) };
}

export function deriveCategory(title: string, notes: string): string | null {
  const text = `${title} ${notes}`.toLowerCase();
  if (text.includes("blitz room") || text.includes("tts") || text.includes("podcast")) {
    return "blitz_room";
  }
  if (text.includes("website") || text.includes("dashboard") || text.includes("page") || text.includes("login")) {
    return "website";
  }
  if (text.includes("discord")) {
    return "discord";
  }
  if (text.includes("season context") || text.includes("sync") || text.includes("api") || text.includes("rumor")) {
    return "data";
  }
  if (text.includes("branch") || text.includes("railway") || text.includes("ledger") || text.includes("email")) {
    return "ops";
  }
  return null;
}

export function computeTaskSourceHash(input: {
  title: string;
  status: BoardStatus;
  priority: BoardPriority;
  owner: BoardOwner;
  notes: string;
}): string {
  const norm = (value: string) => value.trim().replace(/\s+/g, " ");
  const payload = JSON.stringify({
    title: norm(input.title),
    status: input.status,
    priority: input.priority,
    owner: input.owner,
    notes: norm(input.notes),
  });
  return createHash("sha256").update(payload, "utf8").digest("hex");
}

function splitMarkdownTableRow(line: string): string[] {
  const trimmed = line.trim();
  const stripped = trimmed.replace(/^\|/, "").replace(/\|$/, "");
  return stripped.split("|").map((cell) => cell.trim());
}

function isSeparatorRow(cells: string[]): boolean {
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell.replace(/\s+/g, "")));
}

function cleanCellText(value: string): string {
  return value.replace(/`/g, "").replace(/\s+/g, " ").trim();
}

export function parseTaskBoardMarkdown(
  markdown: string,
  options: ParseTaskBoardOptions = {},
): ParseTaskBoardResult {
  const aliases = options.aliases ?? KEY_ALIASES;
  const lines = markdown.split(/\r?\n/);
  const warnings: string[] = [];
  const tasks: ParsedTask[] = [];
  const seenKeys = new Set<string>();
  const columnCounts = new Map<BoardStatus, number>();

  let currentHeaders: string[] | null = null;
  let expectingSeparator = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();

    if (line.startsWith("## ")) {
      currentHeaders = null;
      expectingSeparator = false;
      continue;
    }

    if (!line.startsWith("|")) {
      currentHeaders = null;
      expectingSeparator = false;
      continue;
    }

    const cells = splitMarkdownTableRow(line);
    if (!currentHeaders) {
      currentHeaders = cells.map((h) => h.toLowerCase());
      expectingSeparator = true;
      continue;
    }

    if (expectingSeparator) {
      expectingSeparator = false;
      if (isSeparatorRow(cells)) {
        continue;
      }
    }

    const rowMap: Record<string, string> = {};
    for (let i = 0; i < currentHeaders.length; i += 1) {
      rowMap[currentHeaders[i]] = cells[i] ?? "";
    }

    const title = cleanCellText(rowMap["item"] ?? "");
    if (!title) {
      continue;
    }

    const rawNotes = cleanCellText(
      rowMap["notes"] ?? rowMap["next step"] ?? rowMap["what is needed"] ?? "",
    );
    const rawStatus = cleanCellText(rowMap["status"] ?? "");
    const rawPriority = cleanCellText(rowMap["priority"] ?? "");
    const rawOwner = cleanCellText(rowMap["owner"] ?? "");

    const statusMapped = mapBoardStatus(rawStatus, rawNotes);
    if (statusMapped.warning) {
      warnings.push(`${title}: ${statusMapped.warning}`);
    }

    const priority = mapBoardPriority(rawPriority);
    const { owner, ownerLabel } = mapBoardOwner(rawOwner);
    const taskKey = deriveTaskKey(title, aliases);

    if (seenKeys.has(taskKey)) {
      warnings.push(`Duplicate task key "${taskKey}" for "${title}", skipping duplicate row`);
      continue;
    }
    seenKeys.add(taskKey);

    const nextIndex = (columnCounts.get(statusMapped.status) ?? 0) + 1;
    columnCounts.set(statusMapped.status, nextIndex);

    const category = deriveCategory(title, statusMapped.notes);
    const sourceHash = computeTaskSourceHash({
      title,
      status: statusMapped.status,
      priority,
      owner,
      notes: statusMapped.notes,
    });

    tasks.push({
      taskKey,
      title: title.slice(0, 200),
      status: statusMapped.status,
      priority,
      owner,
      ownerLabel,
      category,
      notes: statusMapped.notes.slice(0, 4000),
      isBlocked: statusMapped.isBlocked,
      blockedReason: statusMapped.blockedReason,
      sortOrder: nextIndex * 1000,
      sourceHash,
    });
  }

  return { tasks, warnings };
}
