import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";
import {
  emptyBlitzMemory,
  selectBoundedMemory,
  type MemoryExtractionPayload,
  type RawStoredEpisodeMemory,
  type RawStoredHostTake,
  type RawStoredNarrative,
} from "@/lib/blitzRoom/memory";
import type { BlitzMemory, BlitzMemoryVinnyLedger, BlitzSpeaker } from "@/lib/blitzRoom/types";
import { planHostTakeCarryover, planNarrativeCarryover } from "@/lib/season/rollover";

export interface BlitzMemoryStore {
  loadBoundedMemory(input: {
    dynastyId: string;
    seasonYear: number;
    priorityCoaches: ReadonlySet<string>;
    vinnyLedger: BlitzMemoryVinnyLedger;
  }): Promise<BlitzMemory>;
  persistExtraction(input: {
    episodeId: string;
    dynastyId: string;
    seasonYear: number;
    stageIndex: number;
    weekIndex: number;
    extraction: MemoryExtractionPayload;
  }): Promise<void>;
  applySeasonRolloverCarryover(input: {
    dynastyId: string;
    fromSeasonYear: number;
    toSeasonYear: number;
  }): Promise<{ carriedNarratives: number; retiredNarratives: number; retiredTakes: number }>;
}

class InMemoryBlitzMemoryStore implements BlitzMemoryStore {
  private episodes: Array<RawStoredEpisodeMemory & { episodeId: string; dynastyId: string; seasonYear: number }> = [];
  private narratives: Array<RawStoredNarrative & { dynastyId: string; seasonYear: number }> = [];
  private takes: Array<RawStoredHostTake & { dynastyId: string; seasonYear: number }> = [];

  async loadBoundedMemory(input: {
    dynastyId: string;
    seasonYear: number;
    priorityCoaches: ReadonlySet<string>;
    vinnyLedger: BlitzMemoryVinnyLedger;
  }): Promise<BlitzMemory> {
    const eps = this.episodes.filter(
      (e) => e.dynastyId === input.dynastyId && e.seasonYear === input.seasonYear,
    );
    const nars = this.narratives.filter(
      (n) => n.dynastyId === input.dynastyId && n.seasonYear === input.seasonYear,
    );
    const takes = this.takes.filter(
      (t) => t.dynastyId === input.dynastyId && t.seasonYear === input.seasonYear,
    );
    return selectBoundedMemory({
      episodes: eps,
      narratives: nars,
      hostTakes: takes,
      vinnyLedger: input.vinnyLedger,
      priorityCoaches: input.priorityCoaches,
      recentEpisodeOrderCutoff: Math.max(0, eps.length - 2),
    });
  }

  async persistExtraction(input: {
    episodeId: string;
    dynastyId: string;
    seasonYear: number;
    stageIndex: number;
    weekIndex: number;
    extraction: MemoryExtractionPayload;
  }): Promise<void> {
    const now = new Date().toISOString();
    this.episodes = this.episodes.filter((e) => e.episodeId !== input.episodeId);
    this.episodes.push({
      episodeId: input.episodeId,
      dynastyId: input.dynastyId,
      seasonYear: input.seasonYear,
      weekLabel: "Week " + input.weekIndex,
      mode: "regular",
      summaryBullets: input.extraction.summaryBullets,
      keyQuotes: input.extraction.keyQuotes,
      createdAt: now,
    });

    for (const nar of input.extraction.narratives) {
      const idx = this.narratives.findIndex(
        (n) =>
          n.dynastyId === input.dynastyId &&
          n.seasonYear === input.seasonYear &&
          (n.subjectCoach ?? "") === (nar.subjectCoach ?? "") &&
          n.type === nar.type &&
          n.title.toLowerCase() === nar.title.toLowerCase(),
      );
      const status =
        nar.action === "resolve"
          ? "resolved"
          : nar.action === "retire"
            ? "retired"
            : "active";
      if (idx >= 0) {
        this.narratives[idx] = { ...this.narratives[idx], detail: nar.detail, status, updatedAt: now };
      } else {
        this.narratives.push({
          id: "nar-" + this.narratives.length,
          dynastyId: input.dynastyId,
          seasonYear: input.seasonYear,
          type: nar.type,
          subjectCoach: nar.subjectCoach,
          subjectTeam: null,
          title: nar.title,
          detail: nar.detail,
          originWeekLabel: "Week " + input.weekIndex,
          status,
          updatedAt: now,
        });
      }
    }

    for (const take of input.extraction.hostTakes) {
      if (take.action === "resolve") {
        const match = this.takes.find(
          (t) =>
            t.dynastyId === input.dynastyId &&
            t.seasonYear === input.seasonYear &&
            t.speaker === take.speaker &&
            t.outcome === "open",
        );
        if (match) {
          match.outcome = take.outcome;
          match.receiptNote = take.receiptNote;
          continue;
        }
      }
      this.takes.push({
        id: "take-" + this.takes.length,
        dynastyId: input.dynastyId,
        seasonYear: input.seasonYear,
        speaker: take.speaker,
        subjectCoach: take.subjectCoach,
        stance: take.stance,
        outcome: take.outcome,
        receiptNote: take.receiptNote,
        episodeWeekLabel: "Week " + input.weekIndex,
        episodeIndexOrder: this.episodes.length,
        createdAt: now,
      });
    }
  }

  async applySeasonRolloverCarryover(input: {
    dynastyId: string;
    fromSeasonYear: number;
    toSeasonYear: number;
  }): Promise<{ carriedNarratives: number; retiredNarratives: number; retiredTakes: number }> {
    const now = new Date().toISOString();
    const outgoingEps = this.episodes
      .filter((e) => e.dynastyId === input.dynastyId && e.seasonYear === input.fromSeasonYear)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const outgoingNarratives = this.narratives.filter(
      (n) => n.dynastyId === input.dynastyId && n.seasonYear === input.fromSeasonYear,
    );

    const plan = planNarrativeCarryover(
      outgoingNarratives.map((n) => {
        const epIdx = outgoingEps.findIndex((ep) => ep.createdAt <= n.updatedAt);
        const episodesSinceLastReference = epIdx >= 0 ? epIdx : outgoingEps.length;
        return {
          id: n.id,
          type: n.type,
          status: n.status,
          subjectCoach: n.subjectCoach,
          subjectTeam: n.subjectTeam,
          title: n.title,
          detail: n.detail,
          originWeekLabel: n.originWeekLabel,
          episodesSinceLastReference,
        };
      }),
    );

    for (const retireId of plan.retireIds) {
      const target = this.narratives.find((n) => n.id === retireId);
      if (target) {
        target.status = "retired";
        target.updatedAt = now;
      }
    }

    let carriedNarratives = 0;
    for (const item of plan.carryOver) {
      const existsInNew = this.narratives.some(
        (n) =>
          n.dynastyId === input.dynastyId &&
          n.seasonYear === input.toSeasonYear &&
          n.type === item.type &&
          n.title.toLowerCase() === item.title.toLowerCase(),
      );
      if (!existsInNew) {
        this.narratives.push({
          id: "nar-" + this.narratives.length,
          dynastyId: input.dynastyId,
          seasonYear: input.toSeasonYear,
          type: item.type as RawStoredNarrative["type"],
          subjectCoach: item.subjectCoach,
          subjectTeam: item.subjectTeam ?? null,
          title: item.title,
          detail: item.detail,
          originWeekLabel: item.originWeekLabel ?? null,
          status: "active",
          updatedAt: now,
        });
        carriedNarratives++;
      }
    }

    const outgoingTakes = this.takes.filter(
      (t) => t.dynastyId === input.dynastyId && t.seasonYear === input.fromSeasonYear,
    );
    const takePlan = planHostTakeCarryover(
      outgoingTakes.map((t) => ({
        id: t.id,
        speaker: t.speaker,
        claim: t.stance,
        outcome: t.outcome as "open" | "hit" | "miss" | "push" | "retired",
        scope: "season",
      })),
    );
    for (const retireId of takePlan.retireIds) {
      const target = this.takes.find((t) => t.id === retireId);
      if (target && target.outcome === "open") {
        target.outcome = "pushed";
        target.receiptNote = target.receiptNote ?? "Retired at season rollover.";
      }
    }

    return {
      carriedNarratives,
      retiredNarratives: plan.retireIds.length,
      retiredTakes: takePlan.retireIds.length,
    };
  }
}

class SupabaseBlitzMemoryStore implements BlitzMemoryStore {
  constructor(private readonly client: SupabaseClient) {}

  async loadBoundedMemory(input: {
    dynastyId: string;
    seasonYear: number;
    priorityCoaches: ReadonlySet<string>;
    vinnyLedger: BlitzMemoryVinnyLedger;
  }): Promise<BlitzMemory> {
    const [epRes, narRes, takeRes] = await Promise.all([
      this.client
        .from("dynasty_blitz_episode_memory")
        .select("episode_id, week_index, summary_bullets, key_quotes, created_at, dynasty_blitz_episodes(week_label, episode_type, status, is_dry_run)")
        .eq("dynasty_id", input.dynastyId)
        .eq("season_year", input.seasonYear)
        .order("created_at", { ascending: false })
        .limit(6),
      this.client
        .from("dynasty_blitz_narratives")
        .select("id, narrative_type, subject_coach_name, title, detail, status, updated_at")
        .eq("dynasty_id", input.dynastyId)
        .eq("season_year", input.seasonYear)
        .eq("status", "active")
        .order("updated_at", { ascending: false })
        .limit(20),
      this.client
        .from("dynasty_blitz_host_takes")
        .select("id, speaker, subject_coach_name, stance_text, outcome_status, receipt_note, created_at, dynasty_blitz_episodes(week_label)")
        .eq("dynasty_id", input.dynastyId)
        .eq("season_year", input.seasonYear)
        .order("created_at", { ascending: false })
        .limit(24),
    ]);

    const episodes: RawStoredEpisodeMemory[] = (epRes.data ?? [])
      .filter((row: Record<string, unknown>) => {
        const ep = row.dynasty_blitz_episodes as Record<string, unknown> | null;
        return !ep || (ep.status === "delivered" && !ep.is_dry_run);
      })
      .map((row: Record<string, unknown>) => {
        const ep = row.dynasty_blitz_episodes as Record<string, unknown> | null;
        return {
          weekLabel: String(ep?.week_label ?? "Week " + row.week_index),
          mode: (ep?.episode_type as RawStoredEpisodeMemory["mode"]) ?? "regular",
          summaryBullets: Array.isArray(row.summary_bullets) ? (row.summary_bullets as string[]) : [],
          keyQuotes: Array.isArray(row.key_quotes)
            ? (row.key_quotes as Array<{ speaker: BlitzSpeaker; quote: string }>)
            : [],
          createdAt: String(row.created_at),
        };
      });

    const narratives: RawStoredNarrative[] = (narRes.data ?? []).map((row: Record<string, unknown>) => ({
      id: String(row.id),
      type: row.narrative_type as RawStoredNarrative["type"],
      subjectCoach: row.subject_coach_name ? String(row.subject_coach_name) : null,
      subjectTeam: null,
      title: String(row.title),
      detail: String(row.detail),
      originWeekLabel: null,
      status: row.status as RawStoredNarrative["status"],
      updatedAt: String(row.updated_at),
    }));

    const hostTakes: RawStoredHostTake[] = (takeRes.data ?? []).map((row: Record<string, unknown>, idx: number) => {
      const ep = row.dynasty_blitz_episodes as Record<string, unknown> | null;
      return {
        id: String(row.id),
        speaker: row.speaker as BlitzSpeaker,
        subjectCoach: row.subject_coach_name ? String(row.subject_coach_name) : null,
        stance: String(row.stance_text),
        outcome: row.outcome_status as RawStoredHostTake["outcome"],
        receiptNote: row.receipt_note ? String(row.receipt_note) : null,
        episodeWeekLabel: String(ep?.week_label ?? ""),
        episodeIndexOrder: 100 - idx,
        createdAt: String(row.created_at),
      };
    });

    if (epRes.error && narRes.error && takeRes.error) {
      return emptyBlitzMemory();
    }

    return selectBoundedMemory({
      episodes,
      narratives,
      hostTakes,
      vinnyLedger: input.vinnyLedger,
      priorityCoaches: input.priorityCoaches,
      recentEpisodeOrderCutoff: 98,
    });
  }

  async persistExtraction(input: {
    episodeId: string;
    dynastyId: string;
    seasonYear: number;
    stageIndex: number;
    weekIndex: number;
    extraction: MemoryExtractionPayload;
  }): Promise<void> {
    await this.client.from("dynasty_blitz_episode_memory").upsert(
      {
        episode_id: input.episodeId,
        dynasty_id: input.dynastyId,
        season_year: input.seasonYear,
        stage_index: input.stageIndex,
        week_index: input.weekIndex,
        summary_bullets: input.extraction.summaryBullets,
        key_quotes: input.extraction.keyQuotes,
      },
      { onConflict: "episode_id" },
    );

    for (const nar of input.extraction.narratives) {
      const status =
        nar.action === "resolve"
          ? "resolved"
          : nar.action === "retire"
            ? "retired"
            : "active";
      const existing = await this.client
        .from("dynasty_blitz_narratives")
        .select("id")
        .eq("dynasty_id", input.dynastyId)
        .eq("season_year", input.seasonYear)
        .eq("narrative_type", nar.type)
        .ilike("title", nar.title)
        .maybeSingle();

      if (existing.data?.id) {
        await this.client
          .from("dynasty_blitz_narratives")
          .update({
            detail: nar.detail,
            status,
            last_referenced_episode_id: input.episodeId,
            updated_at: new Date().toISOString(),
          })
          .eq("id", existing.data.id);
      } else {
        await this.client.from("dynasty_blitz_narratives").insert({
          dynasty_id: input.dynastyId,
          season_year: input.seasonYear,
          subject_coach_name: nar.subjectCoach,
          narrative_type: nar.type,
          title: nar.title,
          detail: nar.detail,
          origin_episode_id: input.episodeId,
          last_referenced_episode_id: input.episodeId,
          status,
        });
      }
    }

    for (const take of input.extraction.hostTakes) {
      if (take.action === "resolve") {
        const existing = await this.client
          .from("dynasty_blitz_host_takes")
          .select("id")
          .eq("dynasty_id", input.dynastyId)
          .eq("season_year", input.seasonYear)
          .eq("speaker", take.speaker)
          .eq("outcome_status", "open")
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (existing.data?.id) {
          await this.client
            .from("dynasty_blitz_host_takes")
            .update({
              outcome_status: take.outcome,
              receipt_note: take.receiptNote,
              resolved_episode_id: input.episodeId,
            })
            .eq("id", existing.data.id);
          continue;
        }
      }
      await this.client.from("dynasty_blitz_host_takes").insert({
        dynasty_id: input.dynastyId,
        season_year: input.seasonYear,
        episode_id: input.episodeId,
        speaker: take.speaker,
        subject_coach_name: take.subjectCoach,
        stance_text: take.stance,
        outcome_status: take.outcome,
        receipt_note: take.receiptNote,
      });
    }


    await this.client
      .from("dynasty_blitz_episodes")
      .update({ memory_extracted_at: new Date().toISOString() })
      .eq("id", input.episodeId);
  }

  async applySeasonRolloverCarryover(input: {
    dynastyId: string;
    fromSeasonYear: number;
    toSeasonYear: number;
  }): Promise<{ carriedNarratives: number; retiredNarratives: number; retiredTakes: number }> {
    const [epsRes, narsRes, takesRes] = await Promise.all([
      this.client
        .from("dynasty_blitz_episodes")
        .select("id")
        .eq("dynasty_id", input.dynastyId)
        .eq("season_year", input.fromSeasonYear)
        .eq("status", "delivered")
        .eq("is_dry_run", false)
        .order("delivered_at", { ascending: false })
        .limit(12),
      this.client
        .from("dynasty_blitz_narratives")
        .select("id, narrative_type, subject_coach_name, title, detail, status, last_referenced_episode_id")
        .eq("dynasty_id", input.dynastyId)
        .eq("season_year", input.fromSeasonYear)
        .eq("status", "active"),
      this.client
        .from("dynasty_blitz_host_takes")
        .select("id, speaker, stance_text, outcome_status")
        .eq("dynasty_id", input.dynastyId)
        .eq("season_year", input.fromSeasonYear)
        .eq("outcome_status", "open"),
    ]);

    const epIds = (epsRes.data ?? []).map((r: Record<string, unknown>) => String(r.id));
    const plan = planNarrativeCarryover(
      (narsRes.data ?? []).map((row: Record<string, unknown>) => {
        const refId = row.last_referenced_episode_id ? String(row.last_referenced_episode_id) : "";
        const refIdx = refId ? epIds.indexOf(refId) : -1;
        return {
          id: String(row.id),
          type: String(row.narrative_type),
          status: String(row.status) as "active" | "resolved" | "retired",
          subjectCoach: row.subject_coach_name ? String(row.subject_coach_name) : null,
          title: String(row.title),
          detail: String(row.detail),
          episodesSinceLastReference: refIdx >= 0 ? refIdx : epIds.length,
        };
      }),
    );

    if (plan.retireIds.length > 0) {
      await this.client
        .from("dynasty_blitz_narratives")
        .update({ status: "retired", updated_at: new Date().toISOString() })
        .in("id", plan.retireIds);
    }

    let carriedNarratives = 0;
    for (const item of plan.carryOver) {
      const existing = await this.client
        .from("dynasty_blitz_narratives")
        .select("id")
        .eq("dynasty_id", input.dynastyId)
        .eq("season_year", input.toSeasonYear)
        .eq("narrative_type", item.type)
        .ilike("title", item.title)
        .limit(1)
        .maybeSingle();
      if (existing.data?.id) {
        continue;
      }
      const inserted = await this.client.from("dynasty_blitz_narratives").insert({
        dynasty_id: input.dynastyId,
        season_year: input.toSeasonYear,
        subject_coach_name: item.subjectCoach,
        narrative_type: item.type,
        title: item.title,
        detail: item.detail,
        status: "active",
      });
      if (!inserted.error) {
        carriedNarratives++;
      }
    }

    const takePlan = planHostTakeCarryover(
      (takesRes.data ?? []).map((row: Record<string, unknown>) => ({
        id: String(row.id),
        speaker: String(row.speaker),
        claim: String(row.stance_text),
        outcome: "open" as const,
        scope: "season" as const,
      })),
    );

    if (takePlan.retireIds.length > 0) {
      await this.client
        .from("dynasty_blitz_host_takes")
        .update({
          outcome_status: "pushed",
          receipt_note: "Retired at season rollover.",
        })
        .in("id", takePlan.retireIds)
        .eq("outcome_status", "open");
    }

    return {
      carriedNarratives,
      retiredNarratives: plan.retireIds.length,
      retiredTakes: takePlan.retireIds.length,
    };
  }
}

let cachedStore: BlitzMemoryStore | undefined;

export function getBlitzMemoryStore(): BlitzMemoryStore {
  if (!cachedStore) {
    cachedStore = hasSupabaseServiceCredentials()
      ? new SupabaseBlitzMemoryStore(getSupabaseServiceClient())
      : new InMemoryBlitzMemoryStore();
  }
  return cachedStore;
}

export function createInMemoryBlitzMemoryStore(): BlitzMemoryStore {
  return new InMemoryBlitzMemoryStore();
}
