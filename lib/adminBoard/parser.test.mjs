import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const parser = createTsLoader().load("lib/adminBoard/parser.ts");
const SEP = ":" + "-".repeat(3);

const REAL_BOARD_FIXTURE = `# Chaos Dynasty Engineering Task Board

## Shipped Today

| Item | Owner | Status | Notes |
| ${SEP} | ${SEP} | ${SEP} | ${SEP} |
| Shared Season Context Service | Architect, Developer, Manager | Done (Live in Prod) | Migrations applied. |
| Week 0 Chaos Blitz Room v3 Overhaul | Manager | Done (Live) | Episode live on site. |

## Active Work (In Progress / In Review)

| Priority | Item | Owner | Status | Next Step |
| ${SEP} | ${SEP} | ${SEP} | ${SEP} | ${SEP} |
| P1 | Instant Fresh Read, Weekly Sync Gate, Organic 24 to 48h Pacing & Leaner Discord (Option B) | Developer -> Architect | In Review | Architect reviewing worktree. |
| P1 | Blitz Room Permanent Scouting, Agenda & Speed Is King Overhaul | Architect -> Developer | Spec Merging | Developer building overhaul. |
| P2 | Website Home Dashboard (/) X-Post Feed | Developer | In Progress | Developer building feed. |

## Waiting on Rob

| Item | Owner | Status | What Is Needed |
| ${SEP} | ${SEP} | ${SEP} | ${SEP} |
| Email to Preston Choate (On-Demand Light Sync Endpoint) | Rob | Waiting to Send | Editable draft card ready. |
| Stale GitHub Branch Cleanup (5 branches) | Rob | Waiting on Go-Ahead | 5 stale branches ready to delete. |

## Queued / Backlog

| Priority | Item | Owner | Status | Notes |
| ${SEP} | ${SEP} | ${SEP} | ${SEP} | ${SEP} |
| P3 | Log Chaos Blitz Room TTS Spend in Project Fund Ledger | Manager | Queued | Update ledger after regen. |
| P3 | Flip SEASON_CONTEXT_READS_ENABLED to true on Railway | Manager | Queued | Enable after confirming clean reads. |
| Backlog | Multi-Season History & Analytics Pages | Architect, Developer | Not Started | Builds on Shared Season Context Service. |
| Backlog | Vinny's Betting Board Website Page | Architect, Developer | Not Started | Dedicated sportsbook page. |
| Backlog | Optional Discord Web Login & Commissioner Web Controls | Architect, Developer | Not Started | Web-based commissioner tools. |
| Blocked | Chaos Dynasty Rumor Mill | Architect, Developer | Blocked (External) | Waiting on Preston Choate to expose deal-breaker fields. |
| Deferred | Development Trait Reveals (P1F1) | Developer | Deferred | Deferred per Rob. |
`;

test("8. parses real four-section board fixture into 14 tasks with zero cards in active_kickoff", () => {
  const { tasks, warnings } = parser.parseTaskBoardMarkdown(REAL_BOARD_FIXTURE);
  assert.equal(tasks.length, 14);
  assert.equal(warnings.length, 0);
  assert.equal(tasks.filter((t) => t.status === "active_kickoff").length, 0);
  assert.equal(tasks.filter((t) => t.status === "done").length, 2);
  assert.equal(tasks.filter((t) => t.status === "in_review").length, 1);
  assert.equal(tasks.filter((t) => t.status === "in_progress").length, 2);
  assert.equal(tasks.filter((t) => t.status === "waiting_on_rob").length, 2);
  assert.equal(tasks.filter((t) => t.status === "backlog").length, 7);
});

test("9. status mapping covers all board statuses including blocked, deferred, and unknown warning", () => {
  assert.equal(parser.mapBoardStatus("Done (Live in Prod)", "ok").status, "done");
  assert.equal(parser.mapBoardStatus("In Review", "ok").status, "in_review");
  assert.equal(parser.mapBoardStatus("Spec Merging", "ok").status, "in_progress");
  assert.equal(parser.mapBoardStatus("Waiting on Go-Ahead", "ok").status, "waiting_on_rob");

  const blocked = parser.mapBoardStatus("Blocked (External)", "Waiting on API");
  assert.equal(blocked.status, "backlog");
  assert.equal(blocked.isBlocked, true);
  assert.equal(blocked.blockedReason, "Waiting on API");

  const deferred = parser.mapBoardStatus("Deferred", "Later");
  assert.equal(deferred.status, "backlog");
  assert.equal(deferred.notes, "Deferred: Later");

  const unknown = parser.mapBoardStatus("Mystery State", "hmm");
  assert.equal(unknown.status, "backlog");
  assert.ok(unknown.warning);
});

test("10. priority mapping maps P0-P3 and maps Backlog/Blocked/Deferred/missing to p3", () => {
  assert.equal(parser.mapBoardPriority("P0"), "p0");
  assert.equal(parser.mapBoardPriority("P1"), "p1");
  assert.equal(parser.mapBoardPriority("p2"), "p2");
  assert.equal(parser.mapBoardPriority("P3"), "p3");
  assert.equal(parser.mapBoardPriority("Backlog"), "p3");
  assert.equal(parser.mapBoardPriority("Blocked"), "p3");
  assert.equal(parser.mapBoardPriority("Deferred"), "p3");
  assert.equal(parser.mapBoardPriority(undefined), "p3");
});

test("11. owner mapping handles plain, handoff arrows, and comma lists", () => {
  assert.deepEqual(parser.mapBoardOwner("Developer"), { owner: "developer", ownerLabel: null });
  assert.deepEqual(parser.mapBoardOwner("Developer -> Architect"), {
    owner: "architect",
    ownerLabel: "Developer to Architect",
  });
  assert.deepEqual(parser.mapBoardOwner("Architect, Developer, Manager"), {
    owner: "architect",
    ownerLabel: "Architect, Developer, Manager",
  });
});

test("12. key rules handle explicit DBM keys, slug fallback, alias override, and duplicate warning", () => {
  assert.equal(parser.deriveTaskKey("Ship DBM-35 pacing"), "DBM-35");
  assert.equal(parser.deriveTaskKey("Ship dbm 42 feature"), "DBM-42");
  assert.equal(
    parser.deriveTaskKey("Custom Title", { "custom title": "DBA-9" }),
    "DBA-9",
  );
  const slug = parser.deriveTaskKey("Week 0 Chaos Blitz Room v3 Overhaul", {});
  assert.match(slug, /^[A-Z][A-Z0-9]{1,11}(-[A-Z0-9]{1,16}){0,3}$/);
  assert.ok(slug.startsWith("BRD-"));

  const dupMd = `## Queued / Backlog
| Priority | Item | Owner | Status | Notes |
| ${SEP} | ${SEP} | ${SEP} | ${SEP} | ${SEP} |
| P1 | Build DBM-99 first | Developer | Queued | A |
| P1 | Build DBM-99 second | Developer | Queued | B |
`;
  const dupRes = parser.parseTaskBoardMarkdown(dupMd);
  assert.equal(dupRes.tasks.length, 1);
  assert.equal(dupRes.warnings.length, 1);
});

test("13. source_hash is stable across whitespace changes and changes when notes change", () => {
  const h1 = parser.computeTaskSourceHash({
    title: "Test   Card",
    status: "backlog",
    priority: "p2",
    owner: "developer",
    notes: "Hello   world",
  });
  const h2 = parser.computeTaskSourceHash({
    title: "  Test Card ",
    status: "backlog",
    priority: "p2",
    owner: "developer",
    notes: "Hello world",
  });
  const h3 = parser.computeTaskSourceHash({
    title: "Test Card",
    status: "backlog",
    priority: "p2",
    owner: "developer",
    notes: "Hello world updated",
  });
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
});
