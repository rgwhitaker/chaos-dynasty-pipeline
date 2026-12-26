import Link from "next/link";
import type { XpostFeedData } from "@/lib/website/xpostFeed";

/**
 * Home Dashboard X-post feed card. Uses the shared design tokens so it renders
 * correctly in Dark Mode (Broadcast Gold) and Light Mode (Editorial Almanac).
 */
export function XpostFeed({ feed }: { feed: XpostFeedData }) {
  const showScopeNav = feed.seasonOptions.length > 1 || feed.allTimeSelected;

  return (
    <section className="cd-card flex flex-col overflow-hidden" aria-labelledby="xpost-feed-heading">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 pb-3 pt-4">
        <div className="flex items-center gap-2.5">
          <span className="h-[18px] w-[3px] rounded-sm bg-[var(--accent-primary)]" />
          <h2
            id="xpost-feed-heading"
            className="font-display text-[21px] font-extrabold uppercase tracking-wider text-[var(--text-primary)]"
          >
            Chaos Dynasty X-Posts
          </h2>
        </div>
        <span className="font-mono-tabular text-[11px] font-semibold uppercase text-[var(--accent-secondary)]">
          {feed.scopeLabel} · {feed.items.length} {feed.items.length === 1 ? "Post" : "Posts"}
        </span>
      </div>

      {showScopeNav ? (
        <nav
          aria-label="X-post season filter"
          className="flex flex-wrap items-center gap-1.5 border-t border-[var(--border-main)] px-4 py-2.5"
        >
          {feed.seasonOptions.map((option) => (
            <Link
              key={option.seasonYear}
              href={option.href}
              aria-current={option.selected ? "page" : undefined}
              className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition ${
                option.selected
                  ? "border-[var(--accent-stroke)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
                  : "border-[var(--border-main)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--accent-stroke)] hover:text-[var(--text-primary)]"
              }`}
            >
              {option.label}
            </Link>
          ))}
          <Link
            href={feed.allTimeHref}
            aria-current={feed.allTimeSelected ? "page" : undefined}
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition ${
              feed.allTimeSelected
                ? "border-[var(--accent-stroke)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
                : "border-[var(--border-main)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--accent-stroke)] hover:text-[var(--text-primary)]"
            }`}
          >
            All Time
          </Link>
        </nav>
      ) : null}

      {feed.items.length === 0 ? (
        <div className="border-t border-[var(--border-main)] px-6 py-10 text-center">
          <div className="text-[14px] font-bold text-[var(--text-primary)]">{feed.emptyTitle}</div>
          <div className="mx-auto mt-1 max-w-md text-[12px] leading-relaxed text-[var(--text-muted)]">
            {feed.emptyDetail}
          </div>
        </div>
      ) : (
        <ul className="grid grid-cols-1 border-t border-[var(--border-main)] md:grid-cols-2">
          {feed.items.map((item) => (
            <li
              key={item.id}
              className="flex gap-3 border-b border-[var(--border-main)] px-4 py-3.5 md:odd:border-r"
            >
              <span
                aria-hidden="true"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--medallion-border)] bg-[var(--medallion-bg)] text-[12px] font-extrabold text-[var(--accent-primary)]"
              >
                {item.monogram}
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                  <span className="text-[13.5px] font-bold text-[var(--text-primary)]">{item.personaName}</span>
                  <span className="text-[12px] text-[var(--text-muted)]">{item.personaHandle}</span>
                  <span className="text-[11px] text-[var(--text-muted)]">·</span>
                  {item.postedAt ? (
                    <time dateTime={item.postedAt} className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                      {item.postedAtText}
                    </time>
                  ) : (
                    <span className="text-[11px] text-[var(--text-muted)]">{item.postedAtText}</span>
                  )}
                </div>
                <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-[var(--text-secondary)]">
                  {item.text}
                </p>
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px] font-semibold">
                  {item.href ? (
                    <Link
                      href={item.href}
                      className="rounded-full bg-[var(--accent-secondary-bg)] px-2 py-0.5 uppercase tracking-wider text-[var(--accent-secondary)] transition hover:underline"
                    >
                      {item.sourceLabel}
                    </Link>
                  ) : (
                    <span className="rounded-full bg-[var(--accent-secondary-bg)] px-2 py-0.5 uppercase tracking-wider text-[var(--accent-secondary)]">
                      {item.sourceLabel}
                    </span>
                  )}
                  <span className="rounded-full border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[var(--text-secondary)]">
                    {item.contextLabel}
                  </span>
                  {item.gameContext ? (
                    <span className="rounded-full border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[var(--text-secondary)]">
                      {item.gameContext}
                    </span>
                  ) : null}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
