"use client";

import { useEffect, useRef, useState } from "react";
import {
  BOARD_COLUMNS,
  OWNER_LABELS,
  PRIORITY_LABELS,
  type BoardStatus,
  type EngineeringTask,
} from "@/lib/adminBoard/types";
import { formatEtTimestamp } from "@/lib/adminBoard/format";

export interface BoardCardProps {
  task: EngineeringTask;
  index: number;
  columnLength: number;
  isDragging: boolean;
  dropIndicator: "before" | "after" | null;
  onDragStart: (task: EngineeringTask) => void;
  onDragOverCard: (task: EngineeringTask, position: "before" | "after") => void;
  onDropOnCard: (task: EngineeringTask, position: "before" | "after") => void;
  onDragEnd: () => void;
  onEdit: (task: EngineeringTask) => void;
  onMoveToColumn: (task: EngineeringTask, targetStatus: BoardStatus) => void;
  onMoveInColumn: (task: EngineeringTask, direction: "up" | "down" | "top") => void;
  onRetryKickoff: (task: EngineeringTask, mode: "retry" | "retrigger") => void;
  onArchive: (task: EngineeringTask) => void;
}

function priorityClasses(priority: EngineeringTask["priority"]): string {
  switch (priority) {
    case "p0":
      return "border-[var(--status-not)]/50 bg-[var(--status-not-bg)] text-[var(--status-not)]";
    case "p1":
      return "border-[var(--accent-stroke)] bg-[var(--accent-tint)] text-[var(--accent-primary)]";
    case "p2":
      return "border-[var(--accent-secondary)]/40 bg-[var(--accent-secondary-bg)] text-[var(--accent-secondary)]";
    default:
      return "border-[var(--border-main)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]";
  }
}

function kickoffChip(task: EngineeringTask): {
  label: string;
  tone: string;
  canRetry: boolean;
} | null {
  if (!task.kickoffWebhookStatus && !task.kickedOffAt) return null;
  switch (task.kickoffWebhookStatus) {
    case "delivered":
      return {
        label: "Kickoff sent",
        tone: "border-[var(--status-ready)]/40 bg-[var(--status-ready-bg)] text-[var(--status-ready)]",
        canRetry: false,
      };
    case "failed":
      return {
        label: task.kickoffWebhookError
          ? `Kickoff failed (${task.kickoffWebhookError})`
          : "Kickoff failed",
        tone: "border-[var(--status-not)]/40 bg-[var(--status-not-bg)] text-[var(--status-not)]",
        canRetry: true,
      };
    case "not_configured":
      return {
        label: "Kickoff not configured",
        tone: "border-[var(--status-discord)]/40 bg-[var(--status-discord-bg)] text-[var(--status-discord)]",
        canRetry: true,
      };
    case "pending":
      return {
        label: "Kickoff pending",
        tone: "border-[var(--accent-secondary)]/40 bg-[var(--accent-secondary-bg)] text-[var(--accent-secondary)]",
        canRetry: false,
      };
    default:
      return null;
  }
}

export function BoardCard({
  task,
  index,
  columnLength,
  isDragging,
  dropIndicator,
  onDragStart,
  onDragOverCard,
  onDropOnCard,
  onDragEnd,
  onEdit,
  onMoveToColumn,
  onMoveInColumn,
  onRetryKickoff,
  onArchive,
}: BoardCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    function handleOutside(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    }
    function handleKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [menuOpen]);

  const chip = kickoffChip(task);
  const showExpandButton = task.notes.length > 140;

  return (
    <article
      draggable
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", task.id);
        onDragStart(task);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
        const rect = e.currentTarget.getBoundingClientRect();
        const position = e.clientY < rect.top + rect.height / 2 ? "before" : "after";
        onDragOverCard(task, position);
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        const rect = e.currentTarget.getBoundingClientRect();
        const position = e.clientY < rect.top + rect.height / 2 ? "before" : "after";
        onDropOnCard(task, position);
      }}
      onDragEnd={onDragEnd}
      className={`relative rounded-xl border border-[var(--border-main)] bg-[var(--bg-surface)] p-3.5 transition ${
        isDragging ? "opacity-45" : "hover:border-[var(--accent-stroke)]"
      }`}
    >
      {dropIndicator === "before" ? (
        <div className="pointer-events-none absolute -top-1.5 right-2 left-2 h-1 rounded-full bg-[var(--accent-primary)]" />
      ) : null}
      {dropIndicator === "after" ? (
        <div className="pointer-events-none absolute right-2 -bottom-1.5 left-2 h-1 rounded-full bg-[var(--accent-primary)]" />
      ) : null}

      <div className="flex items-start justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono-tabular rounded border border-[var(--border-main)] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--text-secondary)]">
            {task.taskKey}
          </span>
          <span
            className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${priorityClasses(
              task.priority,
            )}`}
          >
            {PRIORITY_LABELS[task.priority]}
          </span>
          <span
            title={task.ownerLabel ?? OWNER_LABELS[task.owner]}
            className="rounded-full border border-[var(--border-main)] bg-[var(--bg-row-alt)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]"
          >
            {OWNER_LABELS[task.owner]}
          </span>
        </div>

        <div className="relative" ref={menuRef}>
          <button
            type="button"
            aria-label={`Actions for ${task.taskKey}`}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((prev) => !prev)}
            className="cursor-pointer rounded-md p-1 text-[var(--text-muted)] transition hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <circle cx="12" cy="5" r="2" />
              <circle cx="12" cy="12" r="2" />
              <circle cx="12" cy="19" r="2" />
            </svg>
          </button>

          {menuOpen ? (
            <div
              role="menu"
              className="absolute right-0 z-30 mt-1 w-48 rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] p-1.5 text-xs shadow-xl"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onEdit(task);
                }}
                className="block w-full cursor-pointer rounded-lg px-2.5 py-1.5 text-left font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface)]"
              >
                Edit card
              </button>

              {index > 0 ? (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onMoveInColumn(task, "top");
                    }}
                    className="block w-full cursor-pointer rounded-lg px-2.5 py-1.5 text-left text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                  >
                    Move to top
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onMoveInColumn(task, "up");
                    }}
                    className="block w-full cursor-pointer rounded-lg px-2.5 py-1.5 text-left text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                  >
                    Move up
                  </button>
                </>
              ) : null}

              {index < columnLength - 1 ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    onMoveInColumn(task, "down");
                  }}
                  className="block w-full cursor-pointer rounded-lg px-2.5 py-1.5 text-left text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                >
                  Move down
                </button>
              ) : null}

              <div className="my-1 border-t border-[var(--border-main)]" />
              <p className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Move to
              </p>
              {BOARD_COLUMNS.filter((col) => col.status !== task.status).map((col) => (
                <button
                  key={col.status}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    onMoveToColumn(task, col.status);
                  }}
                  className="block w-full cursor-pointer rounded-lg px-2.5 py-1.5 text-left text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                >
                  {col.label}
                </button>
              ))}

              {task.status === "active_kickoff" ? (
                <>
                  <div className="my-1 border-t border-[var(--border-main)]" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onRetryKickoff(task, "retrigger");
                    }}
                    className="block w-full cursor-pointer rounded-lg px-2.5 py-1.5 text-left font-medium text-[var(--accent-primary)] hover:bg-[var(--bg-surface)]"
                  >
                    Re-trigger Kickoff
                  </button>
                </>
              ) : null}

              <div className="my-1 border-t border-[var(--border-main)]" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onArchive(task);
                }}
                className="block w-full cursor-pointer rounded-lg px-2.5 py-1.5 text-left font-medium text-[var(--status-not)] hover:bg-[var(--status-not-bg)]"
              >
                Archive card
              </button>
            </div>
          ) : null}
        </div>
      </div>

      <button
        type="button"
        onClick={() => onEdit(task)}
        className="mt-2 block w-full cursor-pointer text-left text-sm font-semibold leading-snug text-[var(--text-primary)] hover:text-[var(--accent-primary)]"
      >
        {task.title}
      </button>

      {task.notes ? (
        <div className="mt-2">
          <p
            className={`text-xs leading-relaxed text-[var(--text-secondary)] ${
              expanded ? "" : "line-clamp-3"
            }`}
          >
            {task.notes}
          </p>
          {showExpandButton ? (
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              className="mt-1 cursor-pointer text-[11px] font-semibold text-[var(--accent-secondary)] hover:underline"
            >
              {expanded ? "Show less" : "Expand"}
            </button>
          ) : null}
        </div>
      ) : null}

      {task.isBlocked ? (
        <div className="mt-2.5 rounded-lg border border-[var(--status-not)]/40 bg-[var(--status-not-bg)] px-2.5 py-1.5 text-[11px] text-[var(--status-not)]">
          <span className="font-bold uppercase tracking-wider">Blocked</span>
          {task.blockedReason ? <span className="ml-1.5">{task.blockedReason}</span> : null}
        </div>
      ) : null}

      {chip ? (
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${chip.tone}`}>
            {chip.label}
          </span>
          {chip.canRetry && task.status === "active_kickoff" ? (
            <button
              type="button"
              onClick={() => onRetryKickoff(task, "retry")}
              className="cursor-pointer rounded-md border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[10px] font-bold text-[var(--text-primary)] hover:border-[var(--accent-primary)]"
            >
              Retry
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="mt-3 flex items-center justify-between border-t border-[var(--border-main)]/60 pt-2 text-[10px] text-[var(--text-muted)]">
        <span>Updated {formatEtTimestamp(task.updatedAt)}</span>
        {task.category ? (
          <span className="uppercase tracking-wider">{task.category.replace("_", " ")}</span>
        ) : null}
      </div>
    </article>
  );
}
