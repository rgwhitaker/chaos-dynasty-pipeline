import Link from "next/link";
import type { NewsletterEdition } from "@/bot/store/newsletterEditionStore";
import { apiPeriodToScheduleIndex, formatGranularWeekLabel } from "@/lib/season/labels";

const SECTION_ORDER = ["results", "standouts", "elo", "recruiting", "rumors", "records", "slate", "storylines"] as const;

const SECTION_LABELS: Record<string, string> = {
  results: "Results and Upsets",
  standouts: "Player Standouts",
  elo: "Elo Movers",
  recruiting: "Recruiting Trail",
  rumors: "Rumor Mill",
  records: "Record Book",
  slate: "Next Week's Slate",
  storylines: "Storylines",
};

export function dailyDriveEditionLabel(edition: NewsletterEdition): string {
  const fromPacket = edition.packet?.editionLabel?.trim();
  if (fromPacket) return fromPacket;
  const index = apiPeriodToScheduleIndex(edition.season, edition.periodText);
  if (index !== undefined) return formatGranularWeekLabel(index);
  return edition.periodText;
}

export function dailyDriveEditionPath(edition: Pick<NewsletterEdition, "season" | "periodId">): string {
  return `/newsletter/${edition.season}/${edition.periodId}`;
}

function clean(text: string): string {
  return text
    .replace(/\s*[\u2014\u2013]\s*/g, ": ")
    .replace(/\s*--\s*/g, ", ")
    .replace(/\bpc-sync-01\b/gi, "the league");
}

function Inline({ text }: { text: string }) {
  const parts = clean(text).split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g).filter(Boolean);
  return (
    <>
      {parts.map((part, i) => {
        if (part.startsWith("**") && part.endsWith("**")) {
          return (
            <strong key={i} className="font-semibold text-[var(--text-primary)]">
              {part.slice(2, -2)}
            </strong>
          );
        }
        if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
          return (
            <em key={i} className="text-[var(--text-secondary)]">
              {part.slice(1, -1)}
            </em>
          );
        }
        return <span key={i}>{part.replace(/^_+|_+$/g, "")}</span>;
      })}
    </>
  );
}

function SectionBody({ body }: { body: string }) {
  const lines = body.split("\n").map((l) => l.trim()).filter(Boolean);
  return (
    <div className="mt-3 flex flex-col gap-1.5 text-sm leading-relaxed text-[var(--text-secondary)] sm:text-[15px]">
      {lines.map((line, i) => {
        if (/^\*\*[^*]+\*\*$/.test(line) || /^#{1,3}\s/.test(line)) {
          if (i === 0) return null;
          return (
            <div key={i} className="mt-2 text-xs font-extrabold uppercase tracking-[0.12em] text-[var(--accent-secondary)]">
              <Inline text={line.replace(/^#{1,3}\s/, "")} />
            </div>
          );
        }
        const bullet = /^([-•*]|⭐)\s+/.exec(line);
        if (bullet) {
          return (
            <div key={i} className="flex gap-2">
              <span aria-hidden className="mt-[2px] text-[var(--accent-primary)]">
                {bullet[1] === "⭐" ? "★" : "•"}
              </span>
              <span className="min-w-0 break-words">
                <Inline text={line.slice(bullet[0].length)} />
              </span>
            </div>
          );
        }
        return (
          <p key={i} className="break-words">
            <Inline text={line} />
          </p>
        );
      })}
    </div>
  );
}

export function DailyDriveEditionArticle({
  edition,
  linkHeadline = false,
}: {
  edition: NewsletterEdition;
  linkHeadline?: boolean;
}) {
  const sections = edition.sections ?? {};
  const entries = SECTION_ORDER.filter((id) => typeof sections[id] === "string" && sections[id]!.trim().length > 0);
  const label = dailyDriveEditionLabel(edition);
  const kind = edition.editionKind === "season_preview" ? "Season Preview" : "Weekly Recap";
  const headline = edition.headline ?? edition.editorial?.headline ?? `The Daily Drive: ${label}`;
  const callouts = edition.editorial?.storylineCallouts ?? [];

  return (
    <article className="cd-card flex flex-col gap-5 p-4 sm:p-6">
      <header className="border-b border-[var(--border-main)] pb-4">
        <div className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-[var(--accent-secondary)]">
          Season {edition.season} · {label} · {kind}
          {edition.recap?.label ? ` · Recapping ${edition.recap.label}` : ""}
        </div>
        <h2
          style={{ fontFamily: "var(--font-serif), Fraunces, serif" }}
          className="mt-1 text-2xl font-bold leading-snug text-[var(--text-primary)] sm:text-3xl"
        >
          {linkHeadline ? (
            <Link href={dailyDriveEditionPath(edition)} className="hover:underline">
              {clean(headline)}
            </Link>
          ) : (
            clean(headline)
          )}
        </h2>
        {edition.editorial?.subhead ? (
          <p className="mt-2 text-base font-medium leading-relaxed text-[var(--text-secondary)]">
            {clean(edition.editorial.subhead)}
          </p>
        ) : null}
      </header>

      {entries.length > 0 ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {entries.map((id) => (
            <section key={id} className="cd-elevated rounded-xl p-4">
              <h3 className="font-display text-base font-extrabold uppercase tracking-wider text-[var(--accent-primary)] sm:text-lg">
                {SECTION_LABELS[id] ?? id}
              </h3>
              <SectionBody body={sections[id]!} />
            </section>
          ))}
        </div>
      ) : null}

      {callouts.length > 0 && !entries.includes("storylines") ? (
        <section className="cd-elevated rounded-xl p-4">
          <h3 className="font-display text-base font-extrabold uppercase tracking-wider text-[var(--accent-primary)]">
            Storylines to Watch
          </h3>
          <ul className="mt-2 flex flex-col gap-1.5 text-sm text-[var(--text-secondary)]">
            {callouts.map((c, i) => (
              <li key={i}>• {clean(c)}</li>
            ))}
          </ul>
        </section>
      ) : null}
    </article>
  );
}
