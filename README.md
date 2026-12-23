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
- `bot/dynastyStatus.ts` – read-only Dynasty API member snapshots and status-button handling
- `bot/config.ts` / `bot/logger.ts` – env configuration/validation and structured logging
- `bot/commands/` – slash command modules (`/status`, `/newspaper`, `/register`, `/edit-team`, `/unlink`, `/delete-team`, `/ping`, `/process-video`, `/process-screenshot`, `/sync-onedrive`, `/import-from-onedrive`)
- `bot/store/` – Dynasty member links + season calendar + newspaper, box score, extracted-data, and bot-state stores
- `bot/newspaper.ts` – Weekly Newspaper orchestration (generate → store → post)
- `bot/boxScore.ts` – `/process-video` orchestration (download → frame extract → vision → store)
- `bot/onedrive/monitor.ts` – OneDrive screenshot monitoring orchestration + background poller (delta poll → infer → vision → store)
- `bot/scheduler.ts` / `bot/statusDashboard.ts` – periodic refresh of the persistent Dynasty API dashboard (`STATUS_CHANNEL_ID`)
- `bot/dynastyWeekSync.ts` – map API period changes to the season calendar and announce new weeks
- `bot/rosterTalent.ts` / `lib/roster/talent.ts` – cached roster talent comparisons (`getRosterTalentReport()`) and the aggregation behind them
- `bot/rosterTalentChat.ts` / `bot/rosterAnalysis.ts` – roster questions in chat and the automatic Preseason / Week 0 report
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
- When `DISCORD_COMMISSIONER_ROLE_ID` is set, enable the privileged **Server
  Members Intent** in the Discord Developer Portal before starting the bot.
  The bot uses it to DM every human member of that role.
- Because all startup logic lives in `bot/start.ts`, the bot can later be run as
  a **separate process/service** on Railway (its own start command calling
  `startBot()`), independent of the Next.js server.

## Dynasty member status and season calendar

The core weekly coordination flow lives in `bot/`:

- `bot/commands/` – slash commands built with `SlashCommandBuilder`:
  - `/status` – show a card-style image of the current Dynasty API members and their readiness, with refresh and page controls.
  - `/matchups [week] [force]` – post user-vs-user weekly matchup previews, records, rankings, team ratings, key roster stars, projected scores, win probabilities, and Grok Imagine hype posters. Available to every member.
  - `/newspaper [week]` – manually (re)generate and post the Weekly Newspaper. Restricted to commissioners. Defaults to the most recently completed week; pass `week` to target the current or any specific week.
  - `/register <user> <member> [coach_name] [transfer_history]` – link a Discord user to a Dynasty API member and optionally record their in-game coach name. Restricted to commissioners; autocomplete searches the current API members.
  - `/edit-team <team> [name] [abbreviation]` – rename a team and/or change its abbreviation. Restricted to commissioners. The `team` option has autocomplete; provide at least one of `name`/`abbreviation`.
  - `/unlink <user>` – remove a user's Dynasty member link and any legacy local team link. Restricted to commissioners.
  - `/delete-team <team> [force]` – permanently delete a team. Restricted to commissioners. The `team` option has autocomplete. As a safety check, deletion is refused while a user is still linked unless `force:true` is passed.
  - `/ping` – simple liveness check.
  - `/process-video <video> [week]` – extract structured game data (v1: a **Box Score**) from a recorded game video. See [Video processing](#video-processing-process-video) below.
  - `/process-screenshot <image> [type] [week]` – extract structured data from a single screenshot uploaded to Discord (manual fallback for the OneDrive monitor). See [OneDrive screenshot monitoring](#onedrive-screenshot-monitoring) below.
  - `/sync-onedrive [full]` – poll OneDrive for new screenshots now instead of waiting for the background monitor. Restricted to commissioners. Pass `full:true` to re-scan the whole monitored folder.
  - `/import-from-onedrive [path]` – re-scan a specific OneDrive folder (defaults to the monitored folder) and process every image under it. Restricted to commissioners.
- `bot/store/dynastyMemberLinks.ts` – persistent mapping between Discord users and Dynasty API members.
- `bot/store/readyStore.ts` – season calendar and legacy team storage; `getReadyStore()` selects the Supabase-backed store when credentials are present.
- `bot/store/supabaseReadyStore.ts` – persistent season calendar and team storage backed by Supabase.
- `lib/weekSchedule.ts` – the full ordered [season schedule](#season-schedule--deadlines) (week names + `isGameWeek` / `defaultDurationHours` metadata) plus deadline-calculation helpers shared by the store and commands.
- `lib/supabase/service.ts` – service-role Supabase client used by the bot (server-side only).
- `bot/ui/dynastyMembers.ts` and `bot/ui/dynastyStatusPoster.ts` – compose the paginated status message and PNG roster poster.
- `bot/config.ts` – reads league configuration from the environment.

### Configuration

| Variable | Purpose | Default |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL (enables persistence) | none |
| `SUPABASE_SERVICE_ROLE_KEY` | Service role key used by the bot (server-side only) | none |
| `LEAGUE_START_WEEK` | Temporary schedule index before the first API period is synchronized (0 = Preseason) | `0` |
| `LEAGUE_DYNASTY_ID` | Dynasty id the bot coordinates | `default` |
| `DYNASTY_API_KEY` | Read-only Dynasty API key for status, registration, and automatic week detection | required |
| `DISCORD_COMMISSIONER_ROLE_ID` | Commissioner command role and early-advance/failed-announcement DM recipients; requires Server Members Intent | none (Manage Server permission also permits commands) |
| `DISCORD_LEAGUE_ROLE_ID` | Role mentioned in public API-detected week announcements | Silent (no mention) |
| `DISCORD_TEAM_LINKS` | Legacy JSON team links used by the in-memory team-store fallback | none |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anon key (web app) | none |
| `XAI_API_KEY` | xAI Grok API key (required for bot chat and newspapers) | none |
| `XAI_MODEL_IMAGE` | Grok Imagine model for matchup and roster talent visuals | `grok-imagine-image` |
| `XAI_IMAGE_API_URL` | Grok Imagine image generations endpoint; overrides the endpoint derived from `XAI_API_BASE_URL` | `https://api.x.ai/v1/images/generations` |
| `NEWSPAPER_CHANNEL_ID` | Discord channel id the Weekly Newspaper is posted to | none |
| `NEWSPAPER_IMAGE_URL` | Optional image shown as the newspaper embed thumbnail | none |
| `STATUS_CHANNEL_ID` | Channel for the persistent status dashboard | none |
| `MATCHUP_CHANNEL_ID` | Main Discord channel for weekly matchup previews | Falls back to `ANNOUNCE_CHANNEL_ID`, never `STATUS_CHANNEL_ID` |
| `MATCHUP_PREVIEW_ENABLED` | Set `true` to automatically post previews when the Dynasty API week advances | `false` |
| `DISCORD_MESSAGE_LOGGING_ENABLED` | Set `true` to log chat from approved memory channels (requires the privileged **Message Content** intent enabled in the Developer Portal) | `false` |
| `DISCORD_MEMORY_CHANNEL_IDS` | Comma-separated channel IDs approved to share conversation, legacy roast, logged-chat, reported-score, and coach-history context with each other | none |
| `ANNOUNCE_CHANNEL_ID` | Channel for public API-detected week announcements | none; missing configuration counts as a delivery failure |
| `ROSTER_ANALYSIS_CHANNEL_ID` | Channel for the automatic Preseason / Week 0 [roster talent report](#roster-talent-comparisons) | none (report disabled) |
| `RECRUITING_NEWS_CHANNEL_ID` | Channel for automated recruiting highlights & commitment posters (falls back to `ROSTER_ANALYSIS_CHANNEL_ID`, then `STATUS_CHANNEL_ID`) | none (automated posts disabled; buttons & `@bot` still work) |
| `ELO_K_FACTOR` | How far one game can move an Elo rating; must be positive | `24` |
| `ELO_MOVEMENT_NOTES_ENABLED` | Post ranking movement in `ANNOUNCE_CHANNEL_ID` after each week of user games | `false` |

When `NEXT_PUBLIC_SUPABASE_URL` **and** `SUPABASE_SERVICE_ROLE_KEY` are set,
`getReadyStore()` uses the persistent `SupabaseReadyStore`. Otherwise it falls
back to the in-memory store (state resets on restart) so local development works
with no external dependencies.

`/status` and the persistent dashboard use the Dynasty API for member data and
in-game readiness. Discord ready declarations are shown separately and never
change or replace the in-game status.
Keep `DYNASTY_API_KEY` server-side. The dashboard refreshes every five minutes
and displays the API snapshot retrieval time, version, and period metadata.
`/register` links Discord accounts to API members using `league_id`, `user_id`,
and `team_key`.

Apply the [versioned database migrations](#versioned-migrations--railway)
before deploying the bot, including the migrations that create
`dynasty_member_links` and persist the last detected API period.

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
`dynasty_state` table (Supabase) or in memory for local development. Every five
minutes, the bot checks the Dynasty API period and maps its label to this
schedule. API labels `Wk 1` through `Wk 16` map to in-game `Week 0` through
`Week 15`. The first successful sync initializes the calendar silently; later
period changes update the calendar and announce the new week in
`ANNOUNCE_CHANNEL_ID`, mentioning `DISCORD_LEAGUE_ROLE_ID` (or posting silently when unset).
Deadlines use each schedule entry's default duration and render as native
Discord timestamps.

Failed week announcements are retried twice, approximately one minute apart.
After the third failure, the bot DMs each human member of the configured
commissioner role; failed DMs are retried without repeating successful ones.
The bot needs `DISCORD_GUILD_ID`, `DISCORD_COMMISSIONER_ROLE_ID`, Server Members
Intent, and permission to send those DMs. The queue survives restarts with
Supabase; the in-memory fallback does not. Delivery is at least once: a crash
after Discord accepts a message but before it is recorded can cause a duplicate.
Retries continue independently of the API poll.

Manual `/advance` and `/set-week` commands have been removed; the API is the
source of truth. If an API period label does not match the season schedule, the
bot logs a warning and leaves the calendar unchanged. `LEAGUE_START_WEEK` is
only a temporary starting value before the first successful API sync.

### Persistent Dynasty API status dashboard

When `STATUS_CHANNEL_ID` is set, the bot maintains one persistent message with
the current Dynasty API member snapshot. It edits that message in place,
reposting only if the stored message was deleted. `/status` shows the same data
ephemerally.

Each page posts a dark, card-style PNG roster directly as an image attachment,
with member cards arranged in two columns and compact, larger-text details for
Discord's inline preview. It shows the member's team and name,
role, `ready_to_advance`, `game_result`, opponent, recruiting
hours, and autopilot state. Supplied WebP team logos are rendered into the poster.
Text uses bundled Roboto glyph outlines, so rendering does not depend on
host-installed fonts. Discord links, member IDs, team keys, and per-member capture
lines are omitted for readability. The poster shows the API
snapshot retrieval time, data version, period metadata, and the next advance
deadline from the synchronized calendar. Poster timestamps use Eastern Time
(EST or EDT as appropriate). If the calendar does not match
the API period or cannot be read, the deadline is shown as unavailable. Page buttons and
**Refresh** operate directly on the API snapshot. Registered members can use
**Declare ready** and **Undo ready** from Discord; a declaration applies only to
the current API period and displays as `Discord ready`, not in-game `Ready`.

When every member game in the current game week is marked played by the API
(explicit byes are excluded), the bot announces an early deadline: 24 hours
after the bot recorded the week start, or immediately if that time has passed.
At least one member game must be present. The bot checks every five minutes and
uses the API's cached data, so detection may lag the actual game. After the
deadline it waits for a successful light or weekly API sync that began after
the deadline, confirms the same week and completed games, and DMs each human
member of the commissioner role to force the advance. The bot cannot advance
the game itself. Announcement failures and blocked DMs are logged and retried.
Set `ANNOUNCE_CHANNEL_ID`, `DISCORD_GUILD_ID`, and
`DISCORD_COMMISSIONER_ROLE_ID` for these notifications.

The dashboard refreshes on startup, after member registration changes, and every
five minutes. If the API is unavailable, the bot logs the error; it never
replaces API data with self-reported readiness.

### Weekly Matchup Previews

`/matchups [week] [force]` posts one preview per upcoming user-vs-user game.
Any member may request the normal preview; `force:true` reposts are limited to
commissioners or members with Manage Server permission.
The optional `week` is the displayed week number (for example, `0` for Week 0);
when omitted, previews use the current Dynasty API period.
The preview includes team records, polls, overall/offense/defense ratings,
points-per-game, recent form, key roster players and abilities, historical
head-to-head results when available, a simple projected score, and win
probability. Set `MATCHUP_CHANNEL_ID` for a dedicated channel; otherwise previews
fall back to `ANNOUNCE_CHANNEL_ID`, never the persistent dashboard channel.
Set `MATCHUP_CHANNEL_ID` explicitly if the main chat differs from announcements.
Posters use `grok-imagine-image`; the retired `grok-2-image-1212` setting is
upgraded with a warning. Failed image generation does not post a text-only preview
or mark it delivered, so it can be retried. After correcting the deployment
configuration, a commissioner can use `/matchups force:true` to repost an
already-recorded text-only preview with its poster (the old message is not deleted).
Set `MATCHUP_PREVIEW_ENABLED=true` to post
automatically after the Dynasty API detects a week advance.

The formula is deliberately documented in each embed:
`P(home)=1/(1+10^(-overall differential/400))`. The projected score combines
overall rating differential, the teams' offense/defense ratings, and PPG. It is
a lightweight projection, not a simulated game. Grok Imagine poster prompts use
only verified team, player, record, and ranking data returned by the Dynasty API.

**Chat with the bot**

Mention the bot in a public server channel to chat with the Chaos Commissioner,
a helpful, playful college football analyst. It knows the configured owner/team
roster, uses owner nicknames when discussing members, and can use the latest
Dynasty API member snapshot when available.
It is instructed to use context that helps answer the question, rather than bringing
up unrelated member status in matchup predictions.
Set `XAI_API_KEY`,
and ensure the bot can view and send messages
in the channel. This does not require
the privileged Message Content intent because Discord includes content for messages
that mention the app.

### Roster talent comparisons

**Ask in chat.** Mention the bot in a channel listed in
`DISCORD_MEMORY_CHANNEL_IDS`; it replies in that channel. There is no slash command.

- `@bot compare rosters` or `@bot talent breakdown` – every team
- `@bot who's deepest at WR?` or `@bot rank the offensive lines by strength` – one or more positions
- `@bot compare Iowa and Oregon rosters` or `@bot how does my roster stack up?` –
  selected teams ("my" needs a linked member)

The numbers are calculated from the Dynasty API, not written by Grok. The full
report is attached as a Markdown file. Ask for an image or graphic (for example,
`@bot compare rosters with a graphic`) to also get a Grok Imagine illustration.
Only the latest rosters are available, not past seasons.

**Week 0 deep dive.** Set `ROSTER_ANALYSIS_CHANNEL_ID` to post one report per
season when the Dynasty API reaches Preseason or Week 0, whichever the bot sees
first. It contains the overall ranking, position-group rankings, and every
team's breakdown; teams that don't fit in the Discord message are in the
attached file. A Grok Imagine image follows as a reply if it can be generated.

- The bot checks on each five-minute API poll. It waits up to 12 hours for every
  team's roster to be read in the new period, then posts and names any outdated teams.
- Failed posts are retried on the next poll. If the bot is first started during
  Preseason or Week 0, it posts then.
- Delivery is remembered in Supabase. With the in-memory fallback, a restart
  during these weeks can post the report again.

**How teams are measured.** Overall talent is the average rating of the best 22
players (1 QB, 1 RB, 3 WR, 1 TE, 5 OL, 4 DL, 3 LB, 4 DB). Position groups rank by
their starters' average; "deepest" ranks by the number of 85+, 80+, and 75+
players, with better players counting more. Reports also include dev-trait
counts and returning-talent notes from class year and career data.

**Reuse in other features.** Call `getRosterTalentReport()` from
`bot/rosterTalent.ts`. Results are cached for 10 minutes and concurrent callers
share one request; pass `{ cacheMaxAgeMs: 0 }` for fresh data.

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
to xAI when selected as context. The latest Dynasty API member snapshot may also
be supplied to chat, including the per-member capture time.

Members can use `/forget-me` and confirm privately to delete their own recorded
bot conversations, roasts directed at them, and logged messages. This does not
remove mentions or quotations of them in other people's messages, bot responses,
or Discord itself. At a new game release, a commissioner can run `/reset-memory`
and confirm privately to clear **all** bot memory, logged chat, pending score and
coach-history reports, confirmed PvP scores, and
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
Coach history does not change current Dynasty API member links. If the season's history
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

With `DISCORD_MESSAGE_LOGGING_ENABLED=true`, the bot also stores live non-bot guild
messages from approved memory channels in `discord_messages` for chat context
(30-day rolling window, auto-pruned). There is **no historical backfill**.

### Elo rankings

Every registered coach has an Elo rating based on user-vs-user games. It belongs
to the Discord member, carries over between seasons, and follows them between
schools. Mention the bot in an approved memory channel to ask about power
rankings, recent movement, or who is favored; it replies in the same channel.

**Formula.** Everyone starts at 1500. After each game:

```text
expected = 1 / (1 + 10 ^ ((opponent rating - own rating) / 400))
new rating = old rating + K * (result - expected)
```

`result` is 1 for a win, 0.5 for a tie, and 0 for a loss. With the default
K-factor of 24, evenly rated coaches move 12 points; an upset moves more and an
expected win moves less. Changing `ELO_K_FACTOR` recalculates every rating at the
next sync after a restart.

**Coach names.** `/register` can record a member's in-game coach name. Otherwise
the bot assumes their account name, or a coach name seen in league history, until
the member mentions it with one of these:

```text
@bot my coach name is Coach Smith
@bot confirm my coach name
```

**Backfill and live updates.** The first Dynasty API poll after deployment reads
every cached season plus all of `/history`. Championships where both teams had a
user count as PvP games, and one that is also in the schedule is counted once.
Later polls run every five minutes and read results again only when the API data
or member links change. Ratings are rebuilt in chronological order each time, so
corrections and late registrations are handled. An interrupted backfill resumes
at the next poll, and rankings stay unavailable until it finishes.

**Matching results to members.** Schedule games are matched by Dynasty member ID.
History entries are matched by coach name, then account name; the API gives only
the champion's coach name. Unmatched results are stored with a provisional
rating and move to the member when they register. The bot logs a coaching change
when a team's user changes or a champion's coach name differs from the confirmed
one. Credited results stay with the Discord member, so when someone else takes
over an account, `/unlink` the old member and `/register` the new one, who starts
at 1500. Changing a coach name keeps earlier results. If the original link or
name was simply wrong, have a commissioner run `/register` for the right member
with `transfer_history:true` to move the past results. Include `coach_name` to
also move history titles won under that name; if another member still holds the
name, they must change theirs first.

Matchup previews can call `getEloRankings()` and then
`getEloMatchup(rankings, discordUserOne, discordUserTwo)` from `bot/elo.ts` for
win probabilities. Data is stored in `elo_state`, `elo_coaches`, `elo_games`,
`elo_ratings`, and `elo_rating_history`.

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
adds game-week scheduling; `20261222000002_dynasty_member_links.sql` stores
Discord-to-member links; `20261222000003_api_week_detection.sql` tracks API
periods; and `20261222000004_api_week_index_alignment.sql` keeps the calendar
aligned when API week labels map differently from a previously stored period.
`20261222000005_api_readiness_and_advance.sql` adds ready declarations and
early-advance notifications; `20261222000006_week_announcement_retry.sql`
adds the durable week-announcement queue; `20261222000007_matchup_previews.sql`
and `20261222000008_matchup_preview_claims.sql` add matchup previews and claim
tracking; `20261222000009_elo_rankings.sql` adds coach mappings, rated games,
and Elo ratings; `20261223000010_bigint_member_user_id.sql` widens EA member
user IDs to `bigint`; `20261223000011_recruiting_news.sql` adds
`recruiting_news_state` for recruiting event deduplication and rank tracking;
and `20261223000012_newsletter_editions.sql` adds `newsletter_editions` and
lease RPCs for The Daily Drive weekly newsletter.
The baseline intentionally refuses to run on a database with existing
application objects so it cannot overwrite live functions or silently assume
its schema matches.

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

   Review the dry run first: the baseline should not be pending; later
   migrations should be pending only if they have not already been applied.
   These migrations are additive, so the old bot can keep running while the
   database is upgraded. Do not repair a version as applied unless it really
   has been applied.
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
run `npm run db:migrate -- --dry-run`, confirm all repository migrations are
pending, and then run `npm run db:migrate`. Do not repair the baseline on an
empty database.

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

### Test the Dynasty API status locally

1. Create a Discord application + bot, invite it to a test server with the `applications.commands` scope.
2. Copy env and fill in Discord values:

   ```bash
   cp .env.example .env.local
   ```

   Set at least `DISCORD_BOT_ENABLED=true`, `DISCORD_BOT_TOKEN`, `DISCORD_APPLICATION_ID`, and `DISCORD_GUILD_ID`.
3. Set `DYNASTY_API_KEY` in `.env.local` and apply the versioned Supabase
   migrations to persist Discord-to-member links and API-detected week state.
4. Start the app (this also starts the bot and registers the guild commands):

   ```bash
   npm run dev
   ```

5. In your server, try the flow:
   - `/status` – see the latest paginated member snapshot.
   - `/register user:@Alex member:<member>` – link a Discord user to an API member using autocomplete.
   - When the API reports a new week, the bot updates the calendar and announces it in `ANNOUNCE_CHANNEL_ID`.

> With Supabase configured, state persists across restarts. Without it, the
> in-memory fallback resets when the dev server restarts.

### Registering Discord users to Dynasty members

Commissioners link Discord accounts to current Dynasty API members with
`/register`. Only users with the commissioner role
(`DISCORD_COMMISSIONER_ROLE_ID`) or Manage Server permission can run it.

```text
/register user:@Alex member:<choose from autocomplete> coach_name:Coach Smith
```

- `coach_name` is optional; see [Elo rankings](#elo-rankings) for how members can
  set or confirm it themselves.

- Autocomplete searches the latest API member name, team name, and member ID.
- A Discord user can be relinked to another API member. A Dynasty member already
  linked to another Discord user cannot be claimed twice.
- Links are stored by `league_id`, API `user_id`, and `team_key` in
  `dynasty_member_links`; `/unlink` removes the API link.

Replies are ephemeral so registration actions stay out of the public channel.

### Weekly Newspaper

After a week ends, a commissioner generates a **Weekly Newspaper** for the week
that just ended and posts it to a dedicated Discord channel with `/newspaper`. It
uses the xAI **Grok** API to write an entertaining, chaos-flavored recap.

> A week change detected from the API does **not** generate a newspaper
> automatically. Run `/newspaper` manually so a slow or failed Grok call never
> blocks calendar synchronization.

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
- Set `NEWSPAPER_CHANNEL_ID` to the channel where The Daily Drive should be posted
  (falls back to `ANNOUNCE_CHANNEL_ID`). Set `NEWSPAPER_AUTO_POST=false` to disable
  automatic weekly editions, and optionally `NEWSPAPER_MAX_WAIT_POLLS` (default `6`).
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
  pass `force:true` to delete anyway. Deleting a team also removes its legacy
  local team history.

## Near-term roadmap

1. ✅ Dynasty API member snapshots in `/status` and the persistent dashboard
2. ✅ Discord-to-Dynasty member registration
3. ✅ Full custom season calendar synchronized from Dynasty API periods
4. ✅ Screenshot ingestion + OneDrive monitoring pipeline
5. ✅ AI dynasty newspaper generation and publishing (`/newspaper`)
6. ✅ Video → Box Score extraction (`/process-video`, ffmpeg + Grok Vision)
7. ✅ Elo rankings from user-vs-user results, available in bot chat
