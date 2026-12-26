"use client";

/* eslint-disable @next/next/no-img-element */
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import type { CoachAvatarGeneration } from "@/lib/coaches/types";

export interface CoachAvatarStudioProps {
  coachSlug: string;
  coachName: string;
  schoolName: string;
  currentAvatarUrl: string | null;
  initialRateLimit: {
    dailyUsed: number;
    dailyLimit: number;
    monthlyUsed: number;
    monthlyLimit: number;
  };
  initialGeneration: CoachAvatarGeneration | null;
}

export function CoachAvatarStudio({
  coachSlug,
  coachName,
  schoolName,
  currentAvatarUrl,
  initialRateLimit,
  initialGeneration,
}: CoachAvatarStudioProps) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [open, setOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [busy, setBusy] = useState<"idle" | "generating" | "selecting" | "reverting">("idle");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [generation, setGeneration] = useState<CoachAvatarGeneration | null>(initialGeneration);
  const [rateLimit, setRateLimit] = useState(initialRateLimit);

  const dailyRemaining = Math.max(0, rateLimit.dailyLimit - rateLimit.dailyUsed);

  async function handleGenerate() {
    if (!selectedFile) {
      setError("Choose a JPEG, PNG, or WebP portrait photo first.");
      return;
    }
    setBusy("generating");
    setError(null);
    setNotice(null);

    try {
      const form = new FormData();
      form.append("photo", selectedFile);
      const res = await fetch(`/api/coaches/${encodeURIComponent(coachSlug)}/avatar`, {
        method: "POST",
        body: form,
      });
      const json = (await res.json()) as {
        error?: string;
        generation?: CoachAvatarGeneration;
        rateLimit?: {
          dailyUsed: number;
          dailyLimit: number;
          monthlyUsed: number;
          monthlyLimit: number;
        };
      };
      if (!res.ok) {
        setError(json.error ?? "Could not generate avatar options.");
        return;
      }
      if (json.generation) {
        setGeneration(json.generation);
      }
      if (json.rateLimit) {
        setRateLimit(json.rateLimit);
      }
      setNotice("Pick your favorite portrait below, or upload again to regenerate.");
    } catch {
      setError("Network error while generating coach avatars. Try again.");
    } finally {
      setBusy("idle");
    }
  }

  async function handleSelect(optionIndex: number) {
    if (!generation) return;
    setBusy("selecting");
    setError(null);
    setNotice(null);

    try {
      const res = await fetch(`/api/coaches/${encodeURIComponent(coachSlug)}/avatar/select`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ generationId: generation.id, optionIndex }),
      });
      const json = (await res.json()) as { error?: string; avatarUrl?: string };
      if (!res.ok) {
        setError(json.error ?? "Could not save chosen avatar.");
        return;
      }
      setGeneration(null);
      setSelectedFile(null);
      setNotice("Coach avatar updated and source photo removed.");
      setOpen(false);
      router.refresh();
    } catch {
      setError("Network error while saving avatar.");
    } finally {
      setBusy("idle");
    }
  }

  async function handleRevert() {
    setBusy("reverting");
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/coaches/${encodeURIComponent(coachSlug)}/avatar`, {
        method: "DELETE",
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(json.error ?? "Could not revert avatar.");
        return;
      }
      setGeneration(null);
      setNotice("Reverted to initials avatar.");
      setOpen(false);
      router.refresh();
    } catch {
      setError("Network error while reverting avatar.");
    } finally {
      setBusy("idle");
    }
  }

  return (
    <div className="flex flex-col items-start gap-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="rounded-lg border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-3.5 py-2 text-xs font-bold uppercase tracking-wider text-[var(--accent-primary)] transition hover:opacity-90"
      >
        {open ? "Close Avatar Studio" : currentAvatarUrl ? "Edit Coach Avatar" : "Generate AI Coach Avatar"}
      </button>

      {open ? (
        <div className="cd-card mt-2 w-full max-w-2xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-black uppercase tracking-wide text-[var(--text-primary)]">
                AI Coach Avatar Studio
              </h2>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                Upload a clear headshot of {coachName}. Grok will generate 3 stylized {schoolName} broadcast portraits. Your source photo stays private and is deleted once you pick an avatar.
              </p>
            </div>
            <span className="rounded-full border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-secondary)]">
              {dailyRemaining} of {rateLimit.dailyLimit} runs left today
            </span>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => {
                setSelectedFile(e.target.files?.[0] ?? null);
                setError(null);
              }}
              className="block max-w-xs text-xs text-[var(--text-secondary)] file:mr-3 file:rounded-md file:border file:border-[var(--border-main)] file:bg-[var(--bg-elevated)] file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-[var(--text-primary)]"
            />
            <button
              type="button"
              disabled={busy !== "idle" || !selectedFile || dailyRemaining === 0}
              onClick={handleGenerate}
              className="rounded-lg bg-[var(--accent-primary)] px-4 py-2 text-xs font-bold uppercase tracking-wider text-black transition disabled:opacity-50"
            >
              {busy === "generating" ? "Generating 3 Options..." : generation ? "Regenerate" : "Generate Options"}
            </button>
            {currentAvatarUrl ? (
              <button
                type="button"
                disabled={busy !== "idle"}
                onClick={handleRevert}
                className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-2 text-xs font-semibold text-[var(--text-secondary)] transition hover:text-[var(--text-primary)] disabled:opacity-50"
              >
                {busy === "reverting" ? "Reverting..." : "Revert to Initials"}
              </button>
            ) : null}
          </div>

          <p className="mt-2 text-[11px] text-[var(--text-muted)]">
            Accepted formats: JPEG, PNG, or WebP up to 5 MB. Monthly cap: {rateLimit.monthlyUsed}/{rateLimit.monthlyLimit}.
          </p>

          {error ? (
            <div className="mt-3 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-400">
              {error}
            </div>
          ) : null}

          {notice ? (
            <div className="mt-3 rounded-lg border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-3 py-2 text-xs font-medium text-[var(--accent-primary)]">
              {notice}
            </div>
          ) : null}

          {generation && generation.options.length > 0 ? (
            <div className="mt-4">
              <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Choose Your Broadcast Portrait
              </div>
              <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-3">
                {generation.options.map((opt) => (
                  <div
                    key={opt.index}
                    className="cd-elevated flex flex-col items-center gap-2 rounded-xl p-3"
                  >
                    <img
                      src={opt.publicUrl}
                      alt={`${coachName} ${opt.variantLabel} avatar option`}
                      className="aspect-square w-full rounded-lg object-cover border border-[var(--border-main)]"
                    />
                    <div className="text-xs font-bold text-[var(--text-primary)]">
                      {opt.variantLabel}
                    </div>
                    <button
                      type="button"
                      disabled={busy !== "idle"}
                      onClick={() => handleSelect(opt.index)}
                      className="w-full rounded-lg border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-3 py-1.5 text-xs font-bold text-[var(--accent-primary)] transition hover:opacity-90 disabled:opacity-50"
                    >
                      {busy === "selecting" ? "Saving..." : "Use This Avatar"}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
