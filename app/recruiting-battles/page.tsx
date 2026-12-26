import { RecruitingBattlesClient } from "@/components/RecruitingBattlesClient";
import { SiteNav } from "@/components/SiteNav";
import { loadRecruitingBattlesData } from "@/lib/recruitingBattles/load";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Recruiting Battles | Chaos Dynasty",
};

export default async function RecruitingBattlesPage() {
  const data = await loadRecruitingBattlesData();
  const { counts } = data.result;

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SiteNav weekLabel={data.nav.weekLabel} syncKind={data.nav.syncKind} />

      <main className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 py-6 sm:px-8">
        <div className="flex flex-col gap-1.5">
          <div className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-[var(--accent-primary)]">
            {data.nav.leagueName} · Season {data.nav.seasonYear} · {data.nav.weekLabel}
          </div>
          <h1 className="font-display text-4xl font-black uppercase leading-none tracking-wide text-[var(--text-primary)]">
            Recruiting Battles
          </h1>
          <p className="max-w-2xl text-sm text-[var(--text-secondary)]">
            Recruits that two or more Chaos coaches are chasing, who leads, and who gained ground this week.
          </p>
        </div>

        {data.synced ? (
          <>
            <div className="grid grid-cols-3 gap-2 sm:max-w-lg">
              {[
                { label: "Battles", value: counts.total },
                { label: "Flips", value: counts.flips },
                { label: "New battles", value: counts.newBattles },
              ].map((s) => (
                <div key={s.label} className="cd-card p-3 text-center">
                  <div className="font-display text-2xl font-black text-[var(--text-primary)]">{s.value}</div>
                  <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--text-muted)]">{s.label}</div>
                </div>
              ))}
            </div>
            <RecruitingBattlesClient
              battles={data.result.battles}
              coaches={data.coaches}
              hasPreviousWeek={data.previousWeekAvailable}
              battleOfTheWeek={data.result.battleOfTheWeek}
            />
          </>
        ) : (
          <section className="cd-card p-8 text-center text-sm text-[var(--text-secondary)]">
            Recruiting battles show up after the next weekly sync.
          </section>
        )}
      </main>
    </div>
  );
}
