import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

export const HOUR = 3600000;
export const START = "2027-01-06T17:00:00.000Z";
export const at = (i, start = START) => new Date(Date.parse(start) + i * HOUR).toISOString();
export const HOME = "111111111111111111";
export const AWAY = "222222222222222222";
export const OUTSIDER = "333333333333333333";
export const COMMISSIONER = "444444444444444444";
export const MANAGER = "555555555555555555";
export const UNKNOWN = "666666666666666666";

const timeValue = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}T/.test(v) ? Date.parse(v) : v;
function equal(a, b) {
  if (a === null || a === undefined || b === null || b === undefined) return false;
  return timeValue(a) === timeValue(b);
}

function condition(row, column, op, value) {
  const actual = row[column] ?? null;
  if (op === "is") return value === null || value === "null" ? actual === null : actual === value;
  if (op === "eq") return equal(row[column], value);
  if (op === "neq") return !equal(row[column], value);
  if (op === "in") return value.some((v) => equal(row[column], v));
  if (actual === null) return false;
  if (op === "lt") return timeValue(actual) < timeValue(value);
  if (op === "lte") return timeValue(actual) <= timeValue(value);
  if (op === "gt") return timeValue(actual) > timeValue(value);
  throw new Error("Unsupported operator " + op);
}

/* An in memory adapter for the query builder calls made by the real store. */
export function fakeDatabase() {
  const db = {
    pvp_game_schedules: [],
    pvp_scheduler_settings: [{
      dynasty_id: "default",
      enabled: true,
      skip_period_key: "5659488:2026:5009",
      skip_season_year: 2026,
      skip_week_index: 6,
    }],
    coach_timezones: [],
    coaches: [],
    coach_tenures: [],
  };
  const sql = readFileSync(new URL("../../supabase/migrations/20261230000040_pvp_game_scheduler.sql", import.meta.url), "utf8");
  const columns = {};
  for (const m of sql.matchAll(/create table if not exists public\.(\w+) \(([\s\S]*?)\n\);/g)) {
    columns[m[1]] = new Set([...m[2].matchAll(/^\s{2}(\w+) (?:text|bigint|integer|smallint|timestamptz|jsonb|boolean)\b/gm)].map((c) => c[1]));
  }
  let queries = 0;
  function defaults(table) {
    if (table !== "pvp_game_schedules") return {};
    return {
      dynasty_id: "default",
      status: "requested",
      close_reason: null,
      home_discord_user_id: null,
      away_discord_user_id: null,
      home_availability_mask: null,
      away_availability_mask: null,
      home_submitted_at: null,
      away_submitted_at: null,
      scheduled_at: null,
      backup_at: null,
      near_misses: null,
      home_request_claimed_at: null,
      home_request_sent_at: null,
      home_request_attempts: 0,
      home_request_failed: false,
      away_request_claimed_at: null,
      away_request_sent_at: null,
      away_request_attempts: 0,
      away_request_failed: false,
      result_version: 0,
      notified_version: 0,
      notify_claimed_at: null,
      notify_not_before: null,
      previous_scheduled_at: null,
      reschedule_count: 0,
      announced_status: null,
      announced_scheduled_at: null,
      announced_backup_at: null,
      last_editor_discord_user_id: null,
      home_result_notified_version: 0,
      away_result_notified_version: 0,
      home_result_attempts: 0,
      away_result_attempts: 0,
      home_result_failed: false,
      away_result_failed: false,
      lobby_message_id: null,
      commissioner_alert_version: 0,
      home_reminder_claimed_at: null,
      home_reminder_sent_at: null,
      home_reminder_attempts: 0,
      home_reminder_failed: false,
      away_reminder_claimed_at: null,
      away_reminder_sent_at: null,
      away_reminder_attempts: 0,
      away_reminder_failed: false,
      deadline_risk: false,
      reset_count: 0,
      created_at: START,
      updated_at: START,
    };
  }
  return {
    db,
    get queries() { return queries; },
    from(table) {
      assert.ok(db[table], "unknown table " + table);
      let mode = "select";
      let payload;
      let options = {};
      let limit = Infinity;
      let ordering = null;
      let single = false;
      const filters = [];
      const add = (column, op, value) => {
        if (columns[table]) assert.ok(columns[table].has(column), table + " missing column " + column);
        filters.push((r) => condition(r, column, op, value));
        return q;
      };
      const q = {
        select() { return q; },
        eq(c, v) { return add(c, "eq", v); },
        neq(c, v) { return add(c, "neq", v); },
        is(c, v) { return add(c, "is", v); },
        in(c, v) { return add(c, "in", v); },
        lt(c, v) { return add(c, "lt", v); },
        gt(c, v) { return add(c, "gt", v); },
        or(expression) {
          const parts = expression.split(",").map((p) => p.split("."));
          filters.push((r) => parts.some(([c, op, ...rest]) => {
            let value = rest.join(".");
            if (op === "not") {
              const [actualOp, ...remaining] = rest;
              return !condition(r, c, actualOp, remaining.join("."));
            }
            return condition(r, c, op, value);
          }));
          return q;
        },
        order(c, o) { ordering = { c, ascending: o?.ascending !== false }; return q; },
        limit(n) { limit = n; return q; },
        maybeSingle() { single = true; return q; },
        update(p) { mode = "update"; payload = structuredClone(p); return q; },
        delete() { mode = "delete"; return q; },
        upsert(p, o = {}) { mode = "upsert"; payload = structuredClone(p); options = o; return q; },
        then(resolve, reject) {
          return Promise.resolve().then(() => {
            queries++;
            if (columns[table] && payload) {
              for (const key of Object.keys(payload)) assert.ok(columns[table].has(key), table + " missing column " + key);
            }
            let result = db[table].filter((r) => filters.every((f) => f(r)));
            if (mode === "update") {
              for (const r of result) {
                const next = { ...r, ...payload };
                if (table === "pvp_game_schedules") {
                  assert.ok(next.status !== "scheduled" || next.scheduled_at);
                  assert.ok(next.status !== "closed" || next.close_reason);
                }
                Object.assign(r, structuredClone(payload));
              }
            } else if (mode === "delete") {
              db[table] = db[table].filter((r) => !result.includes(r));
            } else if (mode === "upsert") {
              const key = options.onConflict;
              const existing = db[table].find((r) => r[key] === payload[key]);
              if (existing) {
                if (!options.ignoreDuplicates) Object.assign(existing, payload);
              } else {
                db[table].push({ ...defaults(table), ...payload });
              }
              result = [];
            }
            if (ordering) {
              const { c, ascending } = ordering;
              result.sort((a, b) => (a[c] < b[c] ? -1 : a[c] > b[c] ? 1 : 0) * (ascending ? 1 : -1));
            }
            result = structuredClone(result.slice(0, limit));
            return { data: single ? result[0] ?? null : result, error: null };
          }).then(resolve, reject);
        },
      };
      return q;
    },
  };
}

import { createTsLoader } from "../season/testLoader.mjs";

export function fixture() {
  const database = fakeDatabase();
  const f = {
    database,
    db: database.db,
    now: Date.parse(START),
    season: 2026,
    weekIndex: 7,
    early: undefined,
    earlyAnnounced: false,
    dms: [],
    lobby: [],
    edits: [],
    dmErrors: new Map(),
    lobbyErrors: 0,
    played: false,
  };
  f.members = {
    league_id: 5659488,
    period: { season: 2026, id: 5010, season_text: "REG Wk 7" },
    data: [
      { user_id: 1, user_name: "gamer1", team_key: 10, team_name: "Ohio State" },
      { user_id: 2, user_name: "gamer2", team_key: 20, team_name: "Alabama" },
      { user_id: 3, user_name: "pc-sync-01", team_key: 30, team_name: "Sync Team" },
      { user_id: 4, user_name: "gamer4", team_key: 40, team_name: "Miami" },
    ],
  };
  f.links = [
    { discordUserId: HOME, leagueId: 5659488, memberUserId: 1, teamKey: 10, displayName: "Rob" },
    { discordUserId: AWAY, leagueId: 5659488, memberUserId: 2, teamKey: 20, displayName: "Al" },
  ];
  f.game = (overrides = {}) => {
    const members = f.members.data;
    return {
      key: 1001,
      season: f.season,
      kind: "user_vs_user",
      played: false,
      week: f.weekIndex,
      displayed_week: "Week " + (f.weekIndex - 1),
      home: { user_id: 1, user_name: members[0].user_name, team: "Ohio State" },
      away: { user_id: 2, user_name: members[1].user_name, team: "Alabama" },
      ...overrides,
    };
  };
  f.schedule = { league_id: 5659488, season: 2026, data: [] };
  f.setPeriod = (index, season = f.season) => {
    f.weekIndex = index;
    f.season = season;
    const id = season === 2026 ? 5003 + index : 6000 + index + (season - 2027) * 100;
    f.members.period = { season, id, season_text: "REG Wk " + index };
    f.schedule.season = season;
    f.week = {
      isGameWeek: true,
      apiPeriodKey: "5659488:" + season + ":" + id,
      advancedAt: new Date(f.now).toISOString(),
      deadline: undefined,
      overrideActive: false,
      overridePaused: false,
      overrideDeadlineSet: false,
    };
  };
  f.setPeriod(7);
  f.schedule.data.push(f.game());

  const commissioners = new Map([[COMMISSIONER, { id: COMMISSIONER, user: { bot: false } }]]);
  f.client = {
    isReady: () => true,
    users: {
      fetch: async (id) => ({
        send: async (payload) => {
          const errors = f.dmErrors.get(id);
          if (errors && errors.length) {
            const error = errors.shift();
            if (error) throw error;
          }
          f.dms.push({ id, ...payload });
          return { id: String(f.dms.length) };
        },
      }),
    },
    channels: {
      fetch: async () => ({
        isTextBased: () => true,
        send: async (payload) => {
          if (f.lobbyErrors > 0) {
            f.lobbyErrors -= 1;
            throw new Error("Network failure");
          }
          const message = { id: "lobby" + (f.lobby.length + 1), ...payload };
          f.lobby.push(message);
          return message;
        },
        messages: {
          edit: async (id, payload) => { f.edits.push({ id, ...payload }); },
        },
      }),
    },
    guilds: {
      fetch: async () => ({
        members: { fetch: async () => {} },
        roles: {
          fetch: async (id) => id === "role1" ? { members: commissioners } : null,
        },
      }),
    },
  };

  const quiet = { logBot() {}, logWarn() {}, logError() {}, logCommand() {} };
  f.mocks = {
    "@/bot/logger": quiet,
    "@/bot/dynastyStatus": { getDynastyApiClient: () => ({
      listSchedule: async () => structuredClone(f.schedule),
      getGame: async () => ({ data: { played: f.played } }),
    }) },
    "@/bot/store/readyStore": { getReadyStore: () => ({ getWeekState: async () => structuredClone(f.week) }) },
    "@/bot/store/dynastyMemberLinks": { getDynastyMemberLinkStore: () => ({ listForLeague: async () => f.links }) },
    "@/bot/store/dynastyAdvanceStore": { getDynastyAdvanceStore: () => ({
      getDeadline: async () => f.early,
      notificationSent: async () => f.earlyAnnounced,
    }) },
    "@/bot/config": {
      getAnnounceChannelId: () => "lobby",
      getGuildId: () => "guild",
      getLeagueConfig: () => ({ dynastyId: "default", commissionerRoleId: "role1" }),
    },
    "@/lib/supabase/service": {
      getSupabaseServiceClient: () => database,
      hasSupabaseServiceCredentials: () => true,
    },
    "@/lib/auth/webSession": {
      resolveViewerCoach: async (uid) => ({
        signedIn: true,
        discordUserId: uid,
        teamKey: 10,
        displayName: "Viewer",
        isCommissioner: uid === COMMISSIONER,
      }),
      getWebSession: async () => ({
        signedIn: Boolean(f.viewer),
        discordUserId: f.viewer ?? null,
        displayName: "Viewer",
      }),
    },
  };
  
  f.restart = () => {
    const loader = createTsLoader(f.mocks);
    f.load = loader.load;
    const context = loader.load("lib/pvpScheduler/context.ts");
    f.ctx = context.getPvpContext(f.client);
    f.ctx.now = () => f.now;
    f.mocks["@/lib/pvpScheduler/context"] = { ...context, getPvpContext: () => f.ctx };
    f.bot = loader.load("bot/pvpScheduler.ts");
    f.service = loader.load("lib/pvpScheduler/service.ts");
    f.view = loader.load("lib/pvpScheduler/view.ts");
    f.deps = {
      ctx: f.ctx,
      listSchedule: async (season) => {
        const copy = structuredClone(f.schedule);
        if (season !== copy.season) {
          copy.season = season;
          copy.data = [];
        }
        return copy;
      },
      listLinks: async () => f.links,
    };
  };
  f.restart();

  f.tick = () => f.bot.processPvpSchedulerTick(f.client, { response: f.members, links: f.links }, f.deps);
  f.fast = () => f.bot.processPvpSchedulerFastTick(f.client, f.deps);
  f.row = (key = 1001) => f.db.pvp_game_schedules.find((r) => r.game_key === key);
  f.submit = (who, indexes, timeZone) => f.service.submitAvailability(f.ctx, {
    gameKey: 1001,
    discordUserId: who,
    blocks: indexes.map((i) => at(i, f.row().grid_start_at)),
    timeZone: timeZone ?? "America/New_York",
  });
  f.dmsTo = (id, pattern) => f.dms.filter((d) => d.id === id && (!pattern || pattern.test(d.content)));
  return f;
}

export function withCleanEnv(t) {
  const names = [
    "PVP_SCHEDULER_ENABLED", "PVP_SCHEDULER_SKIP_PERIOD_KEY",
    "DISCORD_CLIENT_ID", "DISCORD_CLIENT_SECRET", "DISCORD_OAUTH_REDIRECT_URI",
    "DISCORD_SESSION_SECRET", "DISCORD_BOT_TOKEN", "DISCORD_GUILD_ID",
    "DISCORD_COMMISSIONER_ROLE_ID",
  ];
  const previous = Object.fromEntries(names.map((n) => [n, process.env[n]]));
  delete process.env.PVP_SCHEDULER_ENABLED;
  delete process.env.PVP_SCHEDULER_SKIP_PERIOD_KEY;
  t.after(() => {
    for (const n of names) {
      if (previous[n] === undefined) delete process.env[n];
      else process.env[n] = previous[n];
    }
  });
}

export function discordError(code) {
  return Object.assign(new Error("Discord error " + code), { code });
}
