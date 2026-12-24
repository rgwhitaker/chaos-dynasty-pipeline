"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  BOARD_COLUMNS,
  BOARD_OWNERS,
  BOARD_PRIORITIES,
  OWNER_LABELS,
  PRIORITY_LABELS,
  type BoardOwner,
  type BoardPriority,
  type BoardStatus,
  type EngineeringTask,
} from "@/lib/adminBoard/types";

export interface CardFormValues {
  title: string;
  taskKey: string;
  status: BoardStatus;
  priority: BoardPriority;
  owner: BoardOwner;
  ownerLabel: string;
  category: string;
  notes: string;
  isBlocked: boolean;
  blockedReason: string;
}

export interface CardDrawerProps {
  open: boolean;
  mode: "create" | "edit";
  task: EngineeringTask | null;
  defaultStatus?: BoardStatus;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (values: CardFormValues) => Promise<void>;
  onArchive?: (task: EngineeringTask) => Promise<void>;
}

const EMPTY_VALUES: CardFormValues = {
  title: "",
  taskKey: "",
  status: "backlog",
  priority: "p2",
  owner: "developer",
  ownerLabel: "",
  category: "",
  notes: "",
  isBlocked: false,
  blockedReason: "",
};

export function CardDrawer({
  open,
  mode,
  task,
  defaultStatus = "backlog",
  saving,
  error,
  onClose,
  onSave,
  onArchive,
}: CardDrawerProps) {
  const [values, setValues] = useState<CardFormValues>(EMPTY_VALUES);
  const [confirmArchive, setConfirmArchive] = useState(false);

  useEffect(() => {
    if (!open) return;
    setConfirmArchive(false);
    if (mode === "edit" && task) {
      setValues({
        title: task.title,
        taskKey: task.taskKey,
        status: task.status,
        priority: task.priority,
        owner: task.owner,
        ownerLabel: task.ownerLabel ?? "",
        category: task.category ?? "",
        notes: task.notes,
        isBlocked: task.isBlocked,
        blockedReason: task.blockedReason ?? "",
      });
    } else {
      setValues({
        ...EMPTY_VALUES,
        status: defaultStatus,
      });
    }
  }, [open, mode, task, defaultStatus]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !saving) {
        onClose();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, saving, onClose]);

  if (!open) return null;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!values.title.trim() || saving) return;
    await onSave(values);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-end bg-black/60 backdrop-blur-xs sm:items-stretch"
      role="dialog"
      aria-modal="true"
      aria-labelledby="card-drawer-title"
    >
      <div
        className="fixed inset-0"
        onClick={() => {
          if (!saving) onClose();
        }}
        aria-hidden="true"
      />
      <div className="relative z-10 flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-2xl border border-[var(--border-main)] bg-[var(--bg-surface)] sm:max-h-screen sm:max-w-lg sm:rounded-none sm:border-y-0 sm:border-r-0">
        <div className="flex items-center justify-between border-b border-[var(--border-main)] px-5 py-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--text-muted)]">
              {mode === "create" ? "New Card" : task?.taskKey ?? "Edit Card"}
            </p>
            <h2
              id="card-drawer-title"
              className="font-display text-xl font-bold tracking-wide text-[var(--text-primary)]"
            >
              {mode === "create" ? "Add Engineering Card" : "Edit Engineering Card"}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="cursor-pointer rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            Close
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <div>
            <label
              htmlFor="card-title"
              className="block text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]"
            >
              Title
            </label>
            <input
              id="card-title"
              type="text"
              required
              maxLength={200}
              value={values.title}
              onChange={(e) => setValues((prev) => ({ ...prev, title: e.target.value }))}
              className="mt-1 w-full rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
              placeholder="Short, clear task title"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="card-key"
                className="block text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]"
              >
                Task Key {mode === "create" ? "(optional)" : ""}
              </label>
              <input
                id="card-key"
                type="text"
                maxLength={40}
                value={values.taskKey}
                onChange={(e) =>
                  setValues((prev) => ({ ...prev, taskKey: e.target.value.toUpperCase() }))
                }
                className="font-mono-tabular mt-1 w-full rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
                placeholder="Auto-generated if blank"
              />
            </div>

            <div>
              <label
                htmlFor="card-status"
                className="block text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]"
              >
                Column
              </label>
              <select
                id="card-status"
                value={values.status}
                onChange={(e) =>
                  setValues((prev) => ({ ...prev, status: e.target.value as BoardStatus }))
                }
                className="mt-1 w-full rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
              >
                {BOARD_COLUMNS.map((col) => (
                  <option key={col.status} value={col.status}>
                    {col.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label
                htmlFor="card-priority"
                className="block text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]"
              >
                Priority
              </label>
              <select
                id="card-priority"
                value={values.priority}
                onChange={(e) =>
                  setValues((prev) => ({ ...prev, priority: e.target.value as BoardPriority }))
                }
                className="mt-1 w-full rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
              >
                {BOARD_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {PRIORITY_LABELS[p]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="card-owner"
                className="block text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]"
              >
                Owner
              </label>
              <select
                id="card-owner"
                value={values.owner}
                onChange={(e) =>
                  setValues((prev) => ({ ...prev, owner: e.target.value as BoardOwner }))
                }
                className="mt-1 w-full rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
              >
                {BOARD_OWNERS.map((owner) => (
                  <option key={owner} value={owner}>
                    {OWNER_LABELS[owner]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="card-category"
                className="block text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]"
              >
                Category
              </label>
              <input
                id="card-category"
                type="text"
                maxLength={40}
                value={values.category}
                onChange={(e) => setValues((prev) => ({ ...prev, category: e.target.value }))}
                className="mt-1 w-full rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
                placeholder="website, discord..."
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="card-owner-label"
              className="block text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]"
            >
              Owner Handoff Label (optional)
            </label>
            <input
              id="card-owner-label"
              type="text"
              maxLength={80}
              value={values.ownerLabel}
              onChange={(e) => setValues((prev) => ({ ...prev, ownerLabel: e.target.value }))}
              className="mt-1 w-full rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
              placeholder="For example: Developer to Architect"
            />
          </div>

          <div>
            <label
              htmlFor="card-notes"
              className="block text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]"
            >
              Notes
            </label>
            <textarea
              id="card-notes"
              rows={5}
              maxLength={4000}
              value={values.notes}
              onChange={(e) => setValues((prev) => ({ ...prev, notes: e.target.value }))}
              className="mt-1 w-full rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
              placeholder="Context, acceptance criteria, or next step"
            />
          </div>

          <div className="rounded-xl border border-[var(--border-main)] bg-[var(--bg-row-alt)] p-3">
            <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
              <input
                type="checkbox"
                checked={values.isBlocked}
                onChange={(e) =>
                  setValues((prev) => ({
                    ...prev,
                    isBlocked: e.target.checked,
                    blockedReason: e.target.checked ? prev.blockedReason : "",
                  }))
                }
                className="h-4 w-4 accent-[var(--accent-primary)]"
              />
              Mark card as Blocked
            </label>
            {values.isBlocked ? (
              <input
                type="text"
                maxLength={400}
                value={values.blockedReason}
                onChange={(e) =>
                  setValues((prev) => ({ ...prev, blockedReason: e.target.value }))
                }
                className="mt-2 w-full rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
                placeholder="What is blocking this card?"
              />
            ) : null}
          </div>

          {values.status === "active_kickoff" && mode === "create" ? (
            <p className="rounded-lg border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-3 py-2 text-xs text-[var(--accent-primary)]">
              Creating this card in Active (Kick Off) will send one signed kickoff webhook to wake the engineering team.
            </p>
          ) : null}

          {error ? (
            <p
              role="alert"
              className="rounded-lg border border-[var(--status-not)]/40 bg-[var(--status-not-bg)] px-3 py-2 text-xs font-medium text-[var(--status-not)]"
            >
              {error}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-main)] pt-4">
            {mode === "edit" && task && onArchive ? (
              confirmArchive ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => onArchive(task)}
                    className="cursor-pointer rounded-lg bg-[var(--status-not)] px-3 py-1.5 text-xs font-bold text-white hover:opacity-90"
                  >
                    Confirm Archive
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => setConfirmArchive(false)}
                    className="cursor-pointer rounded-lg border border-[var(--border-main)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)]"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setConfirmArchive(true)}
                  className="cursor-pointer rounded-lg border border-[var(--status-not)]/40 bg-[var(--status-not-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--status-not)] hover:opacity-90"
                >
                  Archive
                </button>
              )
            ) : (
              <div />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={saving}
                className="cursor-pointer rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3.5 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || !values.title.trim()}
                className="cursor-pointer rounded-lg bg-[var(--accent-primary)] px-4 py-2 text-xs font-bold text-[var(--accent-ink)] hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {saving ? "Saving..." : mode === "create" ? "Create Card" : "Save Changes"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
