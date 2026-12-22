# Chaos Dynasty Pipeline

Chaos Dynasty Pipeline is a **Next.js 15 + TypeScript** application for managing College Football online dynasty leagues.

It combines:
- a web dashboard for commissioners and league members,
- a Discord bot (running inside the same app runtime),
- a screenshot-driven data pipeline,
- Grok (xAI) integrations for OCR/vision and narrative generation.

## Tech stack

- Next.js 15 (App Router) + TypeScript
- discord.js v14
- Supabase (Postgres + Storage)
- Tailwind CSS + shadcn/ui foundations
- xAI Grok API

## Project structure

- `app/` – App Router UI and pages
- `bot/` – Discord bot client and interaction handlers
- `bot/start.ts` – bot startup entry point (config validation, login, graceful shutdown)
- `bot/client.ts` – Discord client factory, command registration, gateway lifecycle logging
- `bot/dynastyStatus.ts` – read-only in-game readiness from the Dynasty API, with Discord-backed fallback
- `bot/config.ts` / `bot/logger.ts` – env configuration/validation and structured logging
- `bot/commands/` – slash command modules (`/ready`, `/status`, `/advance`, `/set-week`, `/set-game`, `/remind`, `/newspaper`, `/register`, `/set-ready`, `/set-emoji`, `/edit-team`, `/unlink`, `/delete-team`, `/ping`, `/process-video`, `/process-screenshot`, `/sync-onedrive`, `/import-from-onedrive`)
- `bot/store/` – ready-to-advance state store + weekly newspaper store + box score store + extracted-data store + bot-state store (Supabase-backed, with an in-memory fallback)
- `bot/newspaper.ts` – Weekly Newspaper orchestration (generate → store → post)
- `bot/boxScore.ts` – `/process-video` orchestration (download → frame extract → vision → store)
- `bot/onedrive/monitor.ts` – OneDrive screenshot monitoring orchestration + background poller (delta poll → infer → vision → store)
- `bot/scheduler.ts` / `bot/reminders.ts` / `bot/statusDashboard.ts` – recurring 12h reminders and the persistent status dashboard (`STATUS_CHANNEL_ID`)
- `bot/ui/` – Discord message/embed + button builders
- `lib/types/` – Core domain types
- `lib/supabase/` – Supabase SSR/browser clients + service-role client (`service.ts`)
- `lib/grok/` – Grok API client scaffolding + Weekly Newspaper generation (`newspaper.ts`) + Box Score vision extraction (`boxScore.ts`) + general screenshot extraction (`screenshot.ts`)
- `lib/onedrive/` – Microsoft Graph client (`client.ts`) + folder/type inference (`pathParser.ts`)
- `lib/video/` – ffmpeg-based video frame extraction (`frames.ts`)
- `components/ui/` – shadcn-style reusable UI components
- `supabase/` – SQL schema (`schema.sql`) and seed data (`seed.sql`)

## Environment setup

1. Copy the example env file:

```bash
cp .env.example .env.local
```

2. Fill in Supabase, Discord, and xAI values.

## Run locally

```bash
npm install
npm run dev
```

Then open `http://localhost:3000`.

## Discord bot startup behavior

- The bot is initialized from `instrumentation.ts`, which delegates to
  `bot/start.ts` (the single startup entry point). `bot/start.ts` validates
  configuration, logs the client in, registers commands, and wires up graceful
  shutdown handlers (SIGINT/SIGTERM) so the bot disconnects cleanly on deploys.
- Set `DISCORD_BOT_ENABLED=true` and provide `DISCORD_BOT_TOKEN` to enable login.
  Startup is a safe no-op (with a log line) when disabled or misconfigured, so it
  never crashes the Next.js host process.
- On startup the bot registers its slash commands **guild-scoped** using
  `DISCORD_APPLICATION_ID` + `DISCORD_GUILD_ID` (guild commands update instantly,
  which is ideal for local testing). See `registerGuildCommands` in
  `bot/client.ts` for how to switch to global commands later.
- Gateway lifecycle events (errors, warnings, disconnects, reconnects, resumes)
  and REST rate limits are logged with clear `[Bot]` / `[Warn]` / `[Error]`
  prefixes (see `bot/logger.ts`).
- Because all startup logic lives in `bot/start.ts`, the bot can later be run as
  a **separate process/service** on Railway (its own start command calling
  `startBot()`), independent of the Next.js server.

## Ready-to-Advance system

The core weekly coordination flow lives in `bot/`:

- `bot/commands/` – slash commands built with `SlashCommandBuilder`:
  - `/ready [ready:true|false]` – mark **your** team ready (or not ready) for the current week. Only users linked to a team may use it.
  - `/status` – show the current week and which teams are ready / not ready; reads in-game readiness from the Dynasty API when configured.
  - `/advance [deadline_hours]` – advance to the next week in the [season schedule](#season-schedule--deadlines). **Open to any user.** Advancing always proceeds after confirmation, regardless of readiness. It sets the next deadline (48h for game weeks, 24h otherwise, unless overridden), announces the week, and refreshes the dashboard. The Weekly Newspaper is **not** generated automatically — run `/newspaper` for that.
  - `/set-week <week> [deadline_hours]` – jump the dynasty to any week in the schedule (e.g. skip ahead to `Bowl Week 1` or reset to `Preseason`). Restricted to commissioners. The `week` option has autocomplete over the full schedule; the deadline is recalculated from the target week's default duration unless `deadline_hours` overrides it.
  - **Manage Teams → Manage Games** – privately select a team, then choose **Bye**, **CPU**, or **PvP / Member** and its opponent using buttons; changes save immediately and the panel stays open. Member matchups are reciprocal, and changing a matchup resets readiness for affected teams. Clear an existing member matchup before assigning that opponent elsewhere. Commissioners can also use `/set-game <team> <opponent>` for an individual assignment.
  - `/remind` – send the not-ready reminder (roasts included) **right now** instead of waiting for the next scheduled 12h reminder. Restricted to commissioners. Skips silently when every linked team is ready; when a reminder is posted, the next automatic reminder is rescheduled a full interval out so the league isn't double-pinged.
  - `/newspaper [week]` – manually (re)generate and post the Weekly Newspaper. Restricted to commissioners. Defaults to the most recently completed week; pass `week` to target the current or any specific week.
  - `/register <user> <team>` – link a Discord user to a team, creating the team if it doesn't exist yet. Restricted to commissioners (configured role or Manage Server permission). The `team` option has autocomplete that searches existing teams by name or abbreviation.
  - `/set-ready <user> <ready>` – set another user's team ready status for the current week, even if they never marked ready themselves. Restricted to commissioners (configured role or Manage Server permission). Returns a clear error if the target user isn't linked to a team, and shows an updated ready summary.
  - `/set-emoji <team> [emoji]` – set (or clear) the emoji shown next to a team's name in `/status` and other messages. Restricted to commissioners. The `team` option has autocomplete; leave `emoji` empty to remove a team's emoji.
  - `/edit-team <team> [name] [abbreviation]` – rename a team and/or change its abbreviation. Restricted to commissioners. The `team` option has autocomplete; provide at least one of `name`/`abbreviation`.
  - `/unlink <user>` – remove a user's link to their current team (without deleting the team). Restricted to commissioners.
  - `/delete-team <team> [force]` – permanently delete a team. Restricted to commissioners. The `team` option has autocomplete. As a safety check, deletion is refused while a user is still linked unless `force:true` is passed.
  - `/ping` – simple liveness check.
  - `/process-video <video> [week]` – extract structured game data (v1: a **Box Score**) from a recorded game video. See [Video processing](#video-processing-process-video) below.
  - `/process-screenshot <image> [type] [week]` – extract structured data from a single screenshot uploaded to Discord (manual fallback for the OneDrive monitor). See [OneDrive screenshot monitoring](#onedrive-screenshot-monitoring) below.
  - `/sync-onedrive [full]` – poll OneDrive for new screenshots now instead of waiting for the background monitor. Restricted to commissioners. Pass `full:true` to re-scan the whole monitored folder.
  - `/import-from-onedrive [path]` – re-scan a specific OneDrive folder (defaults to the monitored folder) and process every image under it. Restricted to commissioners.
- `bot/store/readyStore.ts` – the `ReadyStore` interface plus the in-memory implementation (`InMemoryReadyStore`) used as a local-dev fallback. `getReadyStore()` selects the Supabase-backed store when credentials are present.
- `bot/store/supabaseReadyStore.ts` – `SupabaseReadyStore`, the persistent implementation of `ReadyStore` backed by Supabase (`teams`, `dynasty_state`, `team_ready_states`).
- `lib/weekSchedule.ts` – the full ordered [season schedule](#season-schedule--deadlines) (week names + `isGameWeek` / `defaultDurationHours` metadata) plus deadline-calculation helpers shared by the store and commands.
- `lib/supabase/service.ts` – service-role Supabase client used by the bot (server-side only).
- `bot/ui/readyMessage.ts` – builds the status embed and the reusable **Mark Ready / Mark Not Ready / Refresh** button row (shared by `/status` and the persistent dashboard).
- `bot/config.ts` – reads league configuration from the environment.

### Configuration

| Variable | Purpose | Default |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL (enables persistence) | none |
| `SUPABASE_SERVICE_ROLE_KEY` | Service role key used by the bot (server-side only) | none |
| `LEAGUE_START_WEEK` | Schedule index a fresh dynasty starts on (0 = Preseason) | `0` |
| `LEAGUE_ADVANCE_THRESHOLD` | Ready-team threshold for non-game weeks; early game-week eligibility always requires all scheduled players | `ALL` |
| `LEAGUE_DYNASTY_ID` | Dynasty id the bot coordinates | `default` |
| `DYNASTY_API_KEY` | Read-only Dynasty API key for actual in-game readiness in `/status` and the dashboard | none (uses Discord readiness) |
| `DISCORD_COMMISSIONER_ROLE_ID` | Role pinged when a game week is ready for force advance after 24 hours; also pinged when all teams are ready during non-game weeks | none (Manage Server permission still permits commissioner commands) |
| `DISCORD_LEAGUE_ROLE_ID` | Role mass-tagged in the public advance announcement | `@everyone` |
| `DISCORD_TEAM_LINKS` | JSON linking Discord users to seeded teams (**in-memory fallback only**) | none |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anon key (web app) | none |
| `XAI_API_KEY` | xAI Grok API key (required for bot chat, roast generation, and newspapers) | none |
| `NEWSPAPER_CHANNEL_ID` | Discord channel id the Weekly Newspaper is posted to | none |
| `NEWSPAPER_IMAGE_URL` | Optional image shown as the newspaper embed thumbnail | none |
| `STATUS_CHANNEL_ID` | Channel for the persistent status dashboard | none |
| `REMINDER_CHANNEL_ID` | Channel for the recurring "not ready" reminders (falls back to `ANNOUNCE_CHANNEL_ID`, then `STATUS_CHANNEL_ID`) | none |
| `DISCORD_MESSAGE_LOGGING_ENABLED` | Set `true` to log chat from approved memory channels (requires the privileged **Message Content** intent enabled in the Developer Portal) | `false` |
| `DISCORD_MEMORY_CHANNEL_IDS` | Comma-separated channel IDs approved to share conversation, legacy roast, logged-chat, reported-score, and coach-history context with each other | none |
| `ANNOUNCE_CHANNEL_ID` | Channel for week and early-advance announcements; early-advance notifications fall back to `STATUS_CHANNEL_ID` | channel the advance was triggered from |

When `NEXT_PUBLIC_SUPABASE_URL` **and** `SUPABASE_SERVICE_ROLE_KEY` are set,
`getReadyStore()` uses the persistent `SupabaseReadyStore`. Otherwise it falls
back to the in-memory store (state resets on restart) so local development works
with no external dependencies.

When `DYNASTY_API_KEY` is set, `/status` and the persistent dashboard read each
team's in-game `ready_to_advance` status from the Dynasty API. Keep the key
server-side; the bot falls back to Discord readiness if the API is unavailable
or its team names do not map one-to-one to configured teams. The dashboard
refreshes API status every five minutes. Discord readiness commands remain
available as a fallback and do not write to the read-only API. API-backed status
views only offer refresh; mark-ready controls remain on Discord-backed views.
Week advancement and its automation are still Discord-backed while the API
integration is being verified.

Apply the [versioned database migrations](#versioned-migrations--railway)
before deploying the bot. Existing weeks do not have a reliably recorded start
time, so early advance remains disabled for the current cycle. The next
`/advance` records a start time; alternatively, `/set-week` starts a new cycle
immediately and resets that week's readiness and deadline.

### Season schedule & deadlines

The dynasty runs on a fixed, ordered **season schedule** defined in
[`lib/weekSchedule.ts`](lib/weekSchedule.ts). Each week carries metadata used to
drive deadlines:

- `is_game_week` (`isGameWeek` in code) – `true` for weeks where games are played.
- `default_duration_hours` (`defaultDurationHours` in code) – the default deadline
  window: **48h** for game weeks, **24h** for non-game weeks.

The full schedule, in order, is:

| # | Week | Game week? | Default deadline |
| --- | --- | --- | --- |
| 0 | Preseason | no | 24h |
| 1–16 | Week 0 … Week 15 | yes | 48h |
| 17 | Conference Championships | yes | 48h |
| 18–20 | Bowl Week 1 … Bowl Week 3 | yes | 48h |
| 21 | National Championship | yes | 48h |
| 22 | End of Season Recap | no | 24h |
| 23 | Players Leaving | no | 24h |
| 24–27 | Offseason Recruiting Week 1 … 4 | no | 24h |
| 28 | National Signing Day | no | 24h |
| 29 | Training Results | no | 24h |
| 30 | Offseason | no | 24h |

The **current week and its deadline** are stored per dynasty in the
`dynasty_state` table (Supabase) or in memory for local dev. A week's position in
the schedule (its 0-based index above) is the stable identifier used for
readiness, so changing weeks automatically starts every team as NOT ready.

**Deadline calculation & overrides**

- On `/advance`, the bot looks at the **next** week and sets its deadline to
  `now + default_duration_hours` (48h if the next week is a game week, otherwise
  24h). Pass `deadline_hours:<n>` to override — e.g. `/advance deadline_hours:24`
  forces a 24h window even on a game week.
- `/set-week week:<name>` jumps straight to any week and recalculates its deadline
  from that week's default duration; `deadline_hours:<n>` overrides it the same
  way.
- The new week and its deadline are announced publicly in the announce channel,
  mass-tagging the whole league (the configured `DISCORD_LEAGUE_ROLE_ID`, or
  `@everyone`). Deadlines render as native Discord timestamps, so every member
  sees them in their own timezone with a relative "in N hours" hint.
- `/status`, `/ready`, and `/set-ready` all show the current week name and its
  deadline in the ready-check embed.

**Optional early game-week advance**

- Set every team's assignment with **Manage Teams → Manage Games** or
  `/set-game`. Incomplete or absent schedules retain the original deadline,
  normally 48 hours. Bye teams should still mark ready, but do not block early
  advance; both members in a head-to-head game do.
- When every scheduled player is ready, the league is notified of the earlier
  advance time: 24 hours after the week started, or immediately if that time
  has passed. A manually set deadline earlier than this is never extended.
  Once 24 hours have elapsed, the bot pings `DISCORD_COMMISSIONER_ROLE_ID` to
  force the advance in-game. It does not advance the game or run `/advance`.
- If readiness or the schedule invalidates an announced early advance, the
  original deadline is restored and announced. Game assignments reset with
  each new cycle. The bot schedules a check at the 24-hour boundary, with
  minute-by-minute and startup checks as a fallback; notification state persists
  with Supabase.

**Validation**

- `/advance` refuses to move past the last week of the schedule (Offseason) and
  explains that there is nowhere left to advance to.
- `/set-week` rejects any week name that isn't in the schedule (use the
  autocomplete suggestions to pick a valid week).

> `LEAGUE_START_WEEK` is interpreted as a 0-based index into this schedule and
> defaults to `0` (Preseason). It only sets the week a **fresh** dynasty starts
> on; after that, the current week is persisted.

### Recurring reminders & persistent status dashboard

When `STATUS_CHANNEL_ID` is set to a channel the bot can post in, two background
features come online (both driven by `bot/scheduler.ts`, which starts once the
gateway connection is ready):

**Recurring reminders (every 12 hours, anchored on the last advance)**

- Reminders post to `REMINDER_CHANNEL_ID` when set, so you can keep them in a
  dedicated channel separate from the status dashboard. When
  `REMINDER_CHANNEL_ID` is unset they fall back to `ANNOUNCE_CHANNEL_ID` (same
  channel as week-advance announcements), then `STATUS_CHANNEL_ID`; when none
  are set, reminders are skipped.
- The first reminder for a week fires **12 hours after the week was advanced**
  (`/advance` or the dashboard **Advance Week** button), not on a fixed global
  clock. After that, reminders **recur every 12 hours** until the next advance.
- Commissioners can also fire a reminder **on demand** with `/remind` — handy
  for nudging the league ad hoc (or testing the roast flow) without waiting for
  the window. A sent `/remind` updates `last_reminder_at`, so the next automatic
  reminder is pushed out a full 12 hours.
- It never spams: if every linked team is already ready, the reminder is skipped
  entirely. All linked, not-ready owners are pinged (including teams on a bye)
  via scoped `allowedMentions`.
- Each reminder includes a **Mark Ready** button. It marks the clicking user's
  linked team ready, updates the dashboard, and confirms privately without
  changing the shared reminder. Buttons from an earlier cycle are rejected.
- The cadence is **resilient across restarts**. Both the last advance time and
  the last reminder time are persisted in the `bot_state` table
  (`last_advance_at` / `last_reminder_at`), and a lightweight scheduler tick
  (every 30 minutes) compares against them — so a redeploy in the middle of the
  window resumes the schedule instead of resetting it. On a brand-new dynasty
  (no advance yet) the first run only records a baseline, so a fresh deploy never
  immediately pings everyone. (With the in-memory fallback — no Supabase — the
  cadence resets on restart.)

**Persistent status dashboard**

- The bot maintains **one fixed message** in `STATUS_CHANNEL_ID` that acts as a
  live dashboard, editing that same message in place instead of reposting.
- It shows the current **week name**, the **time remaining** until the deadline
  (as a native Discord timestamp, so the countdown updates on its own in every
  viewer's client), and the **ready vs. not-ready** teams with ✅ / ⛔ markers.
- The dashboard carries the same interactive **Mark Ready / Mark Not Ready /
  Refresh** buttons as `/status`, so members can check in without running a
  command. **Refresh** re-renders the message for anyone; the **Mark Ready /
  Mark Not Ready** buttons only work for users linked to a team (others get an
  ephemeral note asking a commissioner to link them). Each click updates the
  ready status in the database, edits the dashboard in place, and sends the
  clicker an ephemeral confirmation. The button handlers live on the client's
  global interaction listener, so they keep working across bot restarts with no
  re-registration.
- **Manage Teams** opens a private panel for commissioners (configured role or
  Manage Server permission). Each team's emoji button toggles its readiness:
  red means not ready, green means ready. Teams without an emoji use their
  abbreviation or name instead. The panel supports multiple pages and refreshes
  if the cycle or a team's readiness has changed since it was opened. Changes
  update the existing dashboard without posting a new readiness message.
  **Manage Games** opens a button-based matchup editor in the same private panel.
- A separate green **Advance Week** button gives everyone a one-click way
  to advance without typing `/advance`:
  - It is **open to everyone** — any member can click it to advance the week.
    (The `/advance` slash command is also open to any user.)
  - Clicking it opens an **ephemeral confirmation** with **Confirm Advance /
    Cancel** buttons, so an accidental click can't roll the week forward.
  - On **Confirm**, it runs the exact same logic as `/advance` (roll to the next
    week, recalculate the deadline, reset readiness, and refresh this dashboard).
    Advancing does **not** require any team to be ready. The clicker gets a short
    ephemeral receipt; the announcement itself is posted publicly in the announce
    channel, mass-tagging the whole league.
  - Like the other buttons, its handler is dispatched from the client's global
    interaction listener, so it survives bot restarts with no re-registration.
- The message id is stored in `bot_state` (`status_message_id`), so the same
  message is re-edited across restarts. If it is deleted, the bot notices and
  reposts a fresh one on the next update.
- The dashboard refreshes automatically whenever someone uses `/ready`,
  `/set-ready`, or the ready buttons (on `/status` or the dashboard itself);
  when the week advances (`/advance` or the dashboard **Advance Week** button)
  or is set (`/set-week`); when a reminder runs; and on startup.

The moment **every** team is marked ready — via `/ready`, the ready buttons, or
`/set-ready` — the bot pings the commissioner role
(`DISCORD_COMMISSIONER_ROLE_ID`) in the announce channel (`ANNOUNCE_CHANNEL_ID`,
falling back to `STATUS_CHANNEL_ID`) so they know to jump into the video game and
advance the week, even if nobody has run `/advance`. This is handy when a manager
only sets their status in the bot without logging into the game. The ping fires
**once per week** (tracked in `bot_state.all_ready_notified_week`); if a team then
un-readies, the marker resets so reaching an all-ready state again pings once
more. It is skipped when no commissioner role or announce/status channel is
configured.

When `STATUS_CHANNEL_ID` is **unset**, the dashboard is not maintained. Reminders
post to `REMINDER_CHANNEL_ID` if it is set; when both are unset, the recurring
reminders are skipped (a warning is logged) — everything else works as before.

**Chat with the bot**

Mention the bot in a public server channel to chat with the Chaos Commissioner,
a helpful, playful college football analyst. It knows the configured owner/team
roster, uses owner nicknames when discussing members, knows current readiness,
and can respond to playful follow-ups with friendly banter.
It is instructed to use context that helps answer the question, rather than bringing
up unrelated readiness in matchup predictions.
Set `XAI_API_KEY`,
and ensure the bot can view and send messages
in the channel. This does not require
the privileged Message Content intent because Discord includes content for messages
that mention the app.

**Shared memory**

Apply the [database migrations](#versioned-migrations--railway) before deploying;
they create the private memory, score, and coach-history tables and their functions. Configure
`DISCORD_MEMORY_CHANNEL_IDS` with comma-separated channel IDs. Chat in
one approved channel can use bot conversations, posted roasts, and logged chat
from **all** approved channels in the same guild. Only approve channels whose
audiences are allowed to share their contents; do not include private channels
unless that sharing is intended. Outside approved channels the bot does not
save or retrieve shared memory. An empty list disables shared memory.

Bot conversations and legacy posted roasts are retained for up to 365 days and pruned
while memory is enabled (at startup and on scheduler ticks); relevant recent
records are selected rather than the entire history being sent to Grok. They
survive restarts with Supabase; the in-memory fallback does not. They are sent
to xAI when selected as context. Readiness is also supplied to chat; historical
reminder counts are no longer used.

Members can use `/forget-me` and confirm privately to delete their own recorded
bot conversations, roasts directed at them, and logged messages. This does not
remove mentions or quotations of them in other people's messages, bot responses,
or Discord itself. At a new game release, a commissioner can run `/reset-memory`
and confirm privately to clear **all** bot memory, logged chat, and reminder
counts, pending score and coach-history reports, confirmed PvP scores, and
confirmed coach history. `/forget-me` also removes the member's pending reports,
but keeps confirmed scores and coach history. The reset is
manual, not tied to a calendar date, and does not erase
messages already posted in Discord. Both commands require command registration
on bot startup. Memory operations are serialized within one bot process; run a
single bot instance when using these deletion controls.

**Reported PvP scores**

First, you can teach the bot who coached each program in a past season. In an
approved memory channel, mention it with, for example: `@Chaos Dynasty Bot In
2032, Rob coached Michigan and Jpatt coached Indiana`. It displays the season's
assignments for the reporter to confirm. Add or correct assignments by sending
another season report; existing assignments are shown before confirmation.
Known nicknames and aliases refer to the same coach, including in saved history.
Each coach and program can appear once per season. If two coaches swapped
programs, provide both corrections together. Reports expire after 24 hours.
Coach history does not change current readiness teams. If the season's history
changes while a score confirmation is pending, submit that score again.

In an approved memory channel, mention the bot with a completed result, for
example: `@Chaos Dynasty Bot Rob beat Jpatt at home 38-7 in Week 2 2032`.
Phrasings such as `Al beat Jpatt 38 to 16. Al was at home` are supported too.
The bot understands the advance schedule's Week 0–15, Conference Championships,
Bowl Weeks 1–3, and National Championship. A named postseason game or round
such as `Big10 Championship`, `Fiesta Bowl`, or `playoff semifinal` can also be used instead of a week.
It is recorded under that name, not assigned to a Bowl Week; use the same name
when reporting it again, since a named game and a numbered week are not
automatically recognized as the same matchup. If both are given, the stated
week is used. The bot asks for any missing season year, week or postseason game,
teams, or scores; mention it again to supply or correct details. For each coach, a confirmed season assignment
takes priority; otherwise the bot defaults to the team currently linked to their
Discord account. It shows when it uses current-team defaults, so check them for
historical games. If a current team conflicts with a confirmed assignment or a
coach cannot be matched, provide and confirm the missing season assignments,
then repeat the score report. Confirmed scores retain their coach names even if
current registrations change. Home team is optional. Only the reporter
can confirm or cancel the displayed result. If it conflicts with a recorded
matchup, the bot shows both scores and requires a separate replacement
confirmation. Pending reports expire after 24 hours.

Confirmed member-reported results can be used as context for later chats in
approved channels in the same guild, alongside season coach history,
and may be sent to xAI for those responses. Chat receives the complete
accessible score ledger and season coach history, with precomputed coach and
head-to-head records; conversation and message history remain selective. Ask `rank each member by winning
percentage`, `winning percentage for each team`, `wins and losses between Rob
and Jpatt`, or `print all logged games` for results calculated from the complete
accessible ledger. Team standings group results by program; member standings
and head-to-head records group by coach. Unknown coaches are reported rather
than guessed. Long tables are sent as a text attachment. For other questions, the
chat model can analyze and calculate statistics from the complete accessible ledger,
honoring requested filters and explaining the scope, game count, and formula.
For example, `What is Al's average win differential?` uses his wins only; average
point differential uses signed margins across all qualifying games. These
AI-calculated statistics are not independently verified by the deterministic
standings code. Missing coach attribution is disclosed rather than guessed.
If the full league data exceeds the model's context
limit, the request may fail rather than use a partial score history. These
records are separate from video-derived box scores. Supabase preserves
them across restarts; the in-memory fallback does not. After applying the
updated schema, deploy and restart the bot.

**NSFW reminder roasts**

When `XAI_API_KEY` is set, reminders in the final 12 hours before a cycle deadline
can append a "Roast corner" with generic Grok-written banter (`lib/grok/roasts.ts`).
The prompt contains no names, teams, user IDs, scores, chat, or reminder counts.
Players may have finished their game and simply forgotten to mark ready. Normal
reminder mentions and timing are unchanged. The bot keeps a short, unassociated
in-memory list of successfully posted lines to discourage repetition; it resets on
restart and does not record who was tagged. Existing reminder counts remain in the
database for legacy reset cleanup but are no longer updated or used. If Grok fails,
times out, or returns nothing usable, the plain reminder is posted unchanged.

With `DISCORD_MESSAGE_LOGGING_ENABLED=true`, the bot also stores live non-bot guild
messages from approved memory channels in `discord_messages` for chat context
(30-day rolling window, auto-pruned). There is **no historical backfill**.

### Supabase setup

1. Create a Supabase project and copy its URL, anon key, and **service role**
   key into `.env.local`:

   ```bash
   NEXT_PUBLIC_SUPABASE_URL=https://your-project-ref.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=your-public-anon-key
   SUPABASE_SERVICE_ROLE_KEY=your-service-role-key
   ```

   > The service role key bypasses row level security. Keep it server-side only —
   > never expose it to the browser or commit it.

2. Create the tables by following [Versioned migrations & Railway](#versioned-migrations--railway).
   On a new empty database, both migrations run normally. The existing
   [`supabase/schema.sql`](supabase/schema.sql) is a schema reference, not the
   deployment mechanism.

3. Seed initial teams by running [`supabase/seed.sql`](supabase/seed.sql) the
   same way. It inserts starter teams and opens the dynasty on Preseason. To link
   a Discord account to a team, set that team's `discord_user_id` (enable
   Developer Mode → right-click a user → **Copy User ID**), e.g.:

   ```sql
   update public.teams set discord_user_id = 'YOUR_USER_ID' where id = 'team-thunder';
   ```

The seed inserts example teams. Review it before running it; production
migrations do not automatically run seed data.

### Versioned migrations & Railway

[`supabase/migrations/`](supabase/migrations/) contains ordered, immutable
Supabase CLI migrations. `20261222000000_baseline.sql` snapshots the schema
that existed before migration tracking; `20261222000001_game_week_schedule.sql`
adds game-week scheduling. The baseline intentionally refuses to run on a
database with existing application objects so it cannot overwrite live
functions or silently assume its schema matches.

**One-time setup for an existing production database (before merging):**

1. Back up the database and compare its tables, columns, indexes, functions,
   grants, and RLS settings with the baseline migration. Investigate and
   reconcile any differences first; do not mark the baseline applied unless it
   actually represents the production schema. The CLI's
   `supabase db dump --schema public --remote=<project-ref>` can help inspect
   the schema; keep any dump private. Check the existing migration history too.
   If it contains versions not represented in this repository, stop and
   reconcile that history instead of repairing it blindly.
2. Install dependencies with `npm install`. Set `SUPABASE_PROJECT_REF` to the
   target project's 20-letter reference and `SUPABASE_ACCESS_TOKEN` to a
   suitably scoped Supabase access token in your local shell. Never commit or
   paste the token into chat. In PowerShell, inspect the remote history:

   ```powershell
   npm.cmd exec -- supabase migration list "--remote=$env:SUPABASE_PROJECT_REF"
   ```

3. Only after verifying the baseline, record **only** that version as already
   applied. This changes migration history, not the application schema:

   ```powershell
   npm.cmd exec -- supabase migration repair 20261222000000 --status applied --yes "--remote=$env:SUPABASE_PROJECT_REF"
   npm.cmd run db:migrate -- --dry-run
   npm.cmd run db:migrate
   ```

   Review the dry run first: for this rollout, the game-week migration should be
   pending and the baseline should not. The migration is additive, so the old
   bot can keep running while the database is upgraded. Do not repair the
   game-week version as applied unless it really has been applied.
4. Add `SUPABASE_PROJECT_REF` and `SUPABASE_ACCESS_TOKEN` to the Railway
   service's variables. Use a scoped token with the Supabase permissions needed
   to access the project and apply database migrations; it is a server-side
   secret, distinct from the service-role API key. The CLI uses a temporary
   database login; no database URL needs to be passed on the command line.
   Configure each Railway environment with its own intended Supabase project;
   never give previews the production reference and token.
5. Merge and let Railway deploy the new code. Then, before merging further
   changes, set the service's **Pre-deploy Command** to `npm run db:migrate`
   and redeploy once to verify it succeeds. This ordering avoids trying to run
   a command that the currently deployed old revision does not yet contain.
   Configure a reasonable pre-deploy timeout, for example 300 seconds.

For a **new, empty database**, set the same project reference and access token,
run `npm run db:migrate -- --dry-run`, confirm both migrations are pending, and
then run `npm run db:migrate`. Do not repair the baseline on an empty database.

After setup, Railway runs the command after the build and before starting the
new deployment. A nonzero exit blocks deployment; inspect the deployment logs
and fix the migration or credentials rather than bypassing the check. The
command explicitly targets the configured project, skips vault changes, and
does not run seed data. Migrations run in a separate pre-deploy container; its
filesystem changes do not persist.

For future schema changes, add a new timestamped migration with
`npm exec -- supabase migration new <description>`, test it on a separate
database, and commit it without modifying already-applied migrations. Update
`schema.sql` as a reference. Use backward-compatible changes while the previous
deployment is still running, and coordinate so only one service or operator
pushes migrations to a database at a time. Never use `db reset` or
`migration repair` as a routine production deployment step.

To test the baseline and game-week migration without connecting to a server, set
`TEST_POSTGRES_BIN` to a PostgreSQL installation's `bin` directory and run
`node --test scripts/migrations.test.mjs`. The test creates and removes an
isolated temporary database using PostgreSQL's single-user mode; without that
variable, the test is skipped.

### Test the ready system locally

1. Create a Discord application + bot, invite it to a test server with the `applications.commands` scope.
2. Copy env and fill in Discord values:

   ```bash
   cp .env.example .env.local
   ```

   Set at least `DISCORD_BOT_ENABLED=true`, `DISCORD_BOT_TOKEN`, `DISCORD_APPLICATION_ID`, and `DISCORD_GUILD_ID`.
3. Link your Discord account to a team so you can mark ready:
   - **With Supabase:** set the team's `discord_user_id` (see step 3 of *Supabase setup* above).
   - **Without Supabase (in-memory):** find your user id (enable Developer Mode → right-click your name → Copy User ID) and set:

     ```bash
     DISCORD_TEAM_LINKS=[{"discordUserId":"YOUR_USER_ID","teamId":"team-thunder"}]
     ```

   Optionally lower the bar for a solo test with `LEAGUE_ADVANCE_THRESHOLD=1`.
4. Start the app (this also starts the bot and registers the guild commands):

   ```bash
   npm run dev
   ```

5. In your server, try the flow:
   - `/status` – see the current week (Preseason on a fresh dynasty) with all teams NOT ready.
   - `/ready` – mark your team ready; the status message updates. Or click the **Mark Ready** button.
   - `/advance` – confirm the prompt to advance the week at any time (readiness is not required; anyone can force it through). Ready statuses reset for the new week, its deadline is announced with a league-wide tag, and — if everyone was ready — the commissioners get a heads-up.

> With Supabase configured, state persists across restarts. Without it, the
> in-memory fallback resets when the dev server restarts.

### Registering users to teams

Commissioners link Discord users to teams with `/register` instead of editing
`discord_user_id` by hand. Only users with the commissioner role
(`DISCORD_COMMISSIONER_ROLE_ID`) or the Manage Server permission can run it.

```text
/register user:@Alex team:Oregon State Beavers
```

- **Existing team:** matched case-insensitively by name **or** abbreviation, so
  `/register user:@Alex team:ORST` links to the same "Oregon State Beavers" team.
  Start typing in the `team` field to pick from autocomplete suggestions
  (existing teams matching what you've typed, up to 25 results).
- **New team:** if no team matches, one is created automatically. A short
  abbreviation is generated from the name when an obvious one isn't provided
  (initials for multi-word names, e.g. "Oregon State Beavers" → `OSB`; the first
  few letters for single-word names, e.g. "Liberty" → `LIBE`).
- **Re-assigning a user:** if the user was already linked to a different team,
  they are removed from it first so each user is only ever on one team. The reply
  notes the move, e.g. *"Registered @Alex to **Liberty Flames** (moved from
  **Oregon State Beavers**)."*
- **Edge cases:** a user already on the requested team gets a friendly no-op
  message, and team names longer than 100 characters are rejected.

Replies are ephemeral so registration actions stay out of the public channel.

### Team emojis

Give each team an emoji that shows up next to its name in `/status` and the other
ready-check messages. Commissioners set it with `/set-emoji`:

```text
/set-emoji team:Oregon State Beavers emoji:🦫
```

- **Team selection** uses autocomplete (search existing teams by name or
  abbreviation).
- **Emoji** may be a standard Unicode emoji or a Discord custom emoji. Custom
  emojis only render in embeds when the bot shares a server that has them, so
  prefer Unicode emojis for cross-server reliability.
- **Removing an emoji:** run `/set-emoji` for the team and leave the `emoji`
  option empty.

The `emoji` value is stored on the `teams` table (`emoji` column). The baseline
migration includes this column.

### Weekly Newspaper

After a week ends, a commissioner generates a **Weekly Newspaper** for the week
that just ended and posts it to a dedicated Discord channel with `/newspaper`. It
uses the xAI **Grok** API to write an entertaining, chaos-flavored recap.

> The newspaper is **not** generated automatically on `/advance` — it is a
> manual, commissioner-triggered command (`/newspaper`) so a slow or failed Grok
> call never blocks the core advance flow.

Each newspaper includes:

- a catchy **headline** for the week,
- a short **overall summary**,
- **highlights / storylines** from the week, and
- a **Chaos Power Poll** ranking the teams (when team data is available).

The result is rendered as a rich Discord **embed** (title, summary description,
highlight and power-poll fields, footer with the model used) and is also stored
in Supabase for history.

### How it works

- `lib/grok/newspaper.ts` – builds the prompt from the current league/team data,
  calls Grok, and parses the JSON response into structured `NewspaperContent`
  (headline, summary, highlights, power poll). Parsing is defensive: it strips
  stray Markdown code fences, drops malformed power-poll rows, and throws a clear
  error if the headline/summary are missing.
- `bot/store/newspaperStore.ts` – persists newspapers to the `newspapers` table
  (`SupabaseNewspaperStore`) with an in-memory fallback (`InMemoryNewspaperStore`)
  for local development, selected by `getNewspaperStore()`.
- `bot/ui/newspaperMessage.ts` – builds the Discord embed.
- `bot/newspaper.ts` – orchestration: generate → store → post to the channel in
  `NEWSPAPER_CHANNEL_ID`. Posting is best-effort — a missing or invalid channel is
  logged as a warning and never breaks the `/newspaper` flow.

### Configuration

- Set `XAI_API_KEY` so the bot can call Grok (`XAI_MODEL_TEXT` selects the model,
  default `grok-3-latest`).
- Set `NEWSPAPER_CHANNEL_ID` to the channel where newspapers should be posted.
  When unset, the newspaper is still generated and stored, but not posted.
- Optionally set `NEWSPAPER_IMAGE_URL` (e.g. your dynasty logo) to show a
  thumbnail on the embed.

Run [`supabase/schema.sql`](supabase/schema.sql) to create the `newspapers`
table (it is idempotent, so re-running it on an existing database just adds the
new table).

### Manual generation

Commissioners generate and post (or re-post) a newspaper at any time with
`/newspaper`:

```text
/newspaper                 # most recently completed week
/newspaper week:5          # a specific week
```

Each run stores a new row (the latest `generated_at` for a week wins), so it is
safe to regenerate if you tweak prompts or want a fresh take.

## Video processing (`/process-video`)

Turn a recorded game video (e.g. an Xbox clip) into structured game data. v1
focuses on the **Box Score** screen.

```text
/process-video video:<attach an MP4/MOV> week:5
```

- Attach the recording to the `video` option. `week` is optional and just tags
  the stored result.
- The reply is deferred (processing takes a few seconds), then updated with a
  **Box Score** embed summarizing what was extracted.

### What it extracts

For each team (home and away) the pipeline tries to read:

- **Team name** and **final score**
- **Quarter-by-quarter scores** (when visible)
- **Headline team stats** (e.g. total yards, turnovers, passing/rushing yards)
  when clearly legible

Only values that are actually readable in the frames are recorded — anything the
model can't see is simply left out rather than guessed.

### How it works

1. **Download** – the attachment is downloaded to a temp file (rejected if it is
   empty or larger than 100 MB).
2. **Frame extraction** (`lib/video/frames.ts`) – ffmpeg samples evenly spaced
   frames (about one every 3 seconds, capped at 8) so vision usage stays bounded.
3. **Vision** (`lib/grok/boxScore.ts`) – the frames are sent to the Grok vision
   model with a prompt that asks for a strict Box Score JSON object. Parsing is
   defensive (strips code fences, coerces types, drops malformed fields).
4. **Store** (`bot/store/boxScoreStore.ts`) – the result is saved to the
   `box_scores` table (JSONB `data` plus a few promoted columns) with an
   in-memory fallback for local development.
5. **Reply** (`bot/ui/boxScoreMessage.ts`) – a summary embed is posted back.

Orchestration lives in `bot/boxScore.ts`; all temp files are cleaned up even on
failure, and errors (bad video, vision failure, oversized upload) surface as
clear ⚠️ messages.

### Configuration

- Set `XAI_API_KEY` (and optionally `XAI_MODEL_VISION`, default
  `grok-2-vision-latest`) so the bot can call Grok Vision.
- **ffmpeg / ffprobe** are provided by the `ffmpeg-static` / `ffprobe-static`
  packages, so no system install is required. To use a system build instead
  (e.g. on a host that ships its own), set `FFMPEG_PATH` and `FFPROBE_PATH`.
- Run [`supabase/schema.sql`](supabase/schema.sql) to create the `box_scores`
  table (idempotent — re-running just adds the new table).

## OneDrive screenshot monitoring

Xbox auto-uploads screenshots to OneDrive. When configured, the bot polls a
monitored OneDrive folder in the background, extracts structured data from new
screenshots with Grok Vision, and stores it in the `extracted_data` table — so
you can drop screenshots into the right folders and the data lands in Supabase
without running any Discord command.

### Folder structure & inference

The bot infers the **week** and **data type** from each screenshot's path
(relative to the monitored root), for example:

```text
2026 Week 2/Box Scores/final.png   → week = "Week 2", type = box-score
2026 Heisman Race/candidate.png    → type = heisman
2026 Week 0/Player Stats/x.jpeg    → week = "Week 0", type = player-stats
```

- **Week** — read from a `Week N` folder segment and mapped to the schedule
  index in `lib/weekSchedule.ts`.
- **Data type** — matched from known subfolder names (`Box Scores`,
  `Player Stats`, `Heisman`, `Standings`, …), falling back to the filename.
  Matching is case/punctuation-insensitive, and unrecognized screenshots are
  stored as `unknown` with a generic extraction. Adding a new type is just a
  keyword entry in `lib/onedrive/pathParser.ts` plus a prompt in
  `lib/grok/screenshot.ts`.

Initial dedicated prompts ship for **box score** and **heisman**; other types
use a generic extractor.

### How it works

1. **Poll** (`lib/onedrive/client.ts`) — the Microsoft Graph **Delta API** is
   polled on a schedule (default every 3 minutes). The delta link is persisted
   in `bot_state.onedrive_delta_link` so each poll only fetches changes and the
   cadence survives restarts. (Delta polling is intentionally the v1 approach;
   webhooks/subscriptions can be added later without touching the pipeline.)
2. **Detect** — new `.png/.jpg/.jpeg` files under the monitored folder are found.
3. **Infer** (`lib/onedrive/pathParser.ts`) — week + data type from the path.
4. **Vision** (`lib/grok/screenshot.ts`) — the image is sent to Grok Vision with
   a type-specific prompt; the response is parsed defensively into JSON.
5. **Store** (`bot/store/extractedDataStore.ts`) — the result is saved to
   `extracted_data` (JSONB `data` + `data_type`, `week`, `source_path`), with an
   in-memory fallback for local development. `source_path` is unique per dynasty,
   so a file is never processed twice.
6. **Notify** — a short "imported N screenshot(s)" summary is optionally posted
   to `ONEDRIVE_NOTIFY_CHANNEL_ID` (falls back to `STATUS_CHANNEL_ID`).

Processing is best-effort per file: one failure is logged (with the `[Bot]` /
`[Error]` prefixes) and the batch continues so a single bad screenshot never
stalls the pipeline. If `ONEDRIVE_PROCESSED_PATH` is set, processed files are
moved there for a clean audit trail.

### Manual commands

- `/process-screenshot image:<attach a PNG/JPG> [type] [week]` — process a single
  screenshot uploaded straight to Discord (manual fallback). Type/week are
  inferred from the filename when omitted. Available to everyone.
- `/sync-onedrive [full:true]` — poll OneDrive now instead of waiting for the
  next background tick. `full:true` ignores the delta link and re-scans the whole
  monitored folder. Commissioners only.
- `/import-from-onedrive [path]` — re-scan a specific folder (defaults to the
  monitored folder) and process every image under it; useful for back-filling.
  Commissioners only.

### Configuration

- Set the Azure AD app-only credentials `ONEDRIVE_CLIENT_ID`,
  `ONEDRIVE_CLIENT_SECRET`, `ONEDRIVE_TENANT_ID`, and the folder to watch
  `ONEDRIVE_MONITORED_PATH`. Optional: `ONEDRIVE_DRIVE_ID` (target a specific
  drive for app-only access), `ONEDRIVE_PROCESSED_PATH`,
  `ONEDRIVE_POLL_INTERVAL_MINUTES` (default 3, min 1),
  `ONEDRIVE_MONITOR_ENABLED` (set `false` to keep credentials but disable the
  background poller), and `ONEDRIVE_NOTIFY_CHANNEL_ID`.
- Set `XAI_API_KEY` so the bot can call Grok Vision.
- Run [`supabase/schema.sql`](supabase/schema.sql) to create the `extracted_data`
  table and add the `bot_state.onedrive_delta_link` column (idempotent).

## Managing teams and links

Commissioners have a few more tools for keeping the roster tidy. All are
restricted to the commissioner role (`DISCORD_COMMISSIONER_ROLE_ID`) or the
Manage Server permission, reply ephemerally, and use autocomplete for team
selection where relevant.

- `/edit-team team:<team> [name:<new name>] [abbreviation:<ABBR>]` – rename a
  team and/or change its abbreviation. Provide at least one field to change.
- `/unlink user:@Alex` – remove a user's link to their current team without
  deleting the team. Returns a friendly no-op message if the user isn't linked.
- `/delete-team team:<team> [force:true]` – permanently delete a team. If a user
  is still linked, the command refuses and suggests running `/unlink` first;
  pass `force:true` to delete anyway. Deleting a team also removes its readiness
  history.

## Near-term roadmap

1. ✅ Interactive ready-status command flow (in-memory)
2. ✅ Move ready/week state persistence to Supabase
3. ✅ Full custom season schedule + commissioner deadline controls (`/advance` overrides, `/set-week`)
4. ✅ Screenshot ingestion + OneDrive monitoring pipeline (`/process-screenshot`, `/sync-onedrive`, `/import-from-onedrive`, background poller)
5. ✅ AI dynasty newspaper generation and publishing (`/newspaper`)
6. ✅ Video → Box Score extraction (`/process-video`, ffmpeg + Grok Vision)
7. ✅ Recurring deadline reminders + a persistent status dashboard (Phase 2, `STATUS_CHANNEL_ID`)
