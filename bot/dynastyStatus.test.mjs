import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as discord from "discord.js";

function loadModule(path, dependencies) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, { console })(exports, (name) => {
    if (name in dependencies) return dependencies[name];
    throw new Error(`Unexpected dependency: ${name}`);
  });
  return exports;
}

function makeMember(index = 1) {
  return {
    user_id: 2000 + index,
    user_name: `Coach ${index}`,
    team_key: 100 + index,
    team_name: `Team ${index}`,
    role: "Commissioner",
    online: index % 2 === 0,
    ready_to_advance: index % 2 === 1,
    game_result: "W 35-14",
    opponent: "Opponent",
    recruiting_hours: 5,
    auto_pilot: "Off",
    captured_at: "2026-03-20T12:34:56.000Z",
  };
}

function makeResponse(data = [makeMember()]) {
  return {
    league_id: 123,
    data_version: 7,
    period: {
      id: 8,
      season: 2027,
      season_text: "2027 Wk 5",
      first_seen_at: "2026-03-19T12:00:00.000Z",
      last_seen_at: "2026-03-20T12:34:56.000Z",
    },
    data,
  };
}

function loadDynastyStatus({ apiKey = "test-key", response = makeResponse(), failure } = {}) {
  const calls = [];
  class MockDynastyClient {
    constructor(options) {
      calls.push({ options });
    }

    async listMembers(query, options) {
      calls.push({ query, options });
      if (failure) throw failure;
      return response;
    }
  }
  const links = [{
    discordUserId: "discord-1",
    leagueId: 123,
    memberUserId: response.data[0]?.user_id ?? 2001,
    teamKey: response.data[0]?.team_key ?? 101,
  }];
  const loadedModule = loadModule("./dynastyStatus.ts", {
    "cfb27-dynasty": { DynastyClient: MockDynastyClient },
    "@/bot/config": { getDynastyApiKey: () => apiKey },
    "@/bot/logger": { logError: () => {} },
    "@/bot/store/dynastyMemberLinks": {
      getDynastyMemberLinkStore: () => ({
        listForLeague: async (leagueId) => {
          assert.equal(leagueId, response.league_id);
          return links;
        },
      }),
    },
    "@/bot/dynastyWeekSync": {
      getApiPeriodDisplayName: (period) =>
        period.season_text === "2027 Wk 5" ? "Week 4" : period.season_text,
      syncDynastyWeekFromSnapshot: async () => {},
    },
    "@/bot/ui/dynastyMembers": {
      buildDynastyMembersMessage: (snapshot, page) => ({ snapshot, page }),
      getDynastyStatusPageFromCustomId: (id) => {
        const match = id.match(/^dynasty-status:(?:page|refresh):(\d+)$/);
        return match ? Number(match[1]) : undefined;
      },
    },
  });
  return { module: loadedModule, calls, links };
}

test("status snapshot comes directly from the API and includes persisted Discord links", async () => {
  const response = makeResponse();
  const { module, calls, links } = loadDynastyStatus({ response });
  const snapshot = await module.getDynastyStatusSnapshot();

  assert.equal(snapshot.response, response);
  assert.deepEqual(snapshot.links, links);
  assert.equal(snapshot.periodDisplayName, "Week 4");
  assert.equal(calls[0].options.apiKey, "test-key");
  assert.equal(calls[1].query, undefined);
});

test("status does not fall back when the key is missing or the API fails", async () => {
  const missingKey = loadDynastyStatus({ apiKey: "" });
  await assert.rejects(missingKey.module.getDynastyMembersResponse(), /DYNASTY_API_KEY/);

  const unavailable = loadDynastyStatus({ failure: new Error("offline") });
  await assert.rejects(unavailable.module.getDynastyMembersResponse(), /offline/);
});

test("member cards retain status details and Discord linkage without IDs or capture lines", async () => {
  const ui = loadModule("./ui/dynastyMembers.ts", {
    "discord.js": discord,
  });
  const message = ui.buildDynastyMembersMessage({
    response: makeResponse(),
    periodDisplayName: "Week 4",
    pulledAt: "2026-03-20T12:35:00.000Z",
    links: [{
      discordUserId: "discord-1",
      leagueId: 123,
      memberUserId: 2001,
      teamKey: 101,
    }],
  });
  const embed = message.embeds[0].toJSON();

  assert.equal(embed.title, "Week 4");
  assert.match(embed.description, /API v7/);
  assert.match(embed.description, /\*\*Week 4\*\*/);
  assert.match(embed.description, /Period observed/);
  assert.match(embed.description, /Snapshot pulled/);
  assert.equal(embed.fields.length, 1);
  assert.match(embed.fields[0].name, /Team 1 · Coach 1/);
  for (const field of [
    "**Commissioner**",
    "⚫ Offline",
    "🟢 Ready to advance",
    "**Game:** W 35-14",
    "**Opponent:** Opponent",
    "**Recruiting:** 5 hrs",
    "**Autopilot:** Off",
    "**Discord:** <@discord-1>",
  ]) {
    assert.ok(embed.fields[0].value.includes(field), `missing ${field}`);
  }
  assert.ok(!embed.fields[0].value.includes("2001"));
  assert.ok(!embed.fields[0].value.includes("Team key"));
  assert.ok(!embed.fields[0].value.includes("Captured:"));
  assert.deepEqual(JSON.parse(JSON.stringify(message.allowedMentions)), { parse: [] });
});

test("status pagination includes every member and retains the selected page on refresh", async () => {
  const ui = loadModule("./ui/dynastyMembers.ts", {
    "discord.js": discord,
  });
  const response = makeResponse(Array.from({ length: 13 }, (_, i) => makeMember(i + 1)));
  const links = [];
  const snapshot = {
    response,
    links,
    pulledAt: "2026-03-20T12:35:00.000Z",
    periodDisplayName: "Week 4",
  };
  const firstPage = ui.buildDynastyMembersMessage(snapshot, 0);
  const secondPage = ui.buildDynastyMembersMessage(snapshot, 1);

  const firstPageFields = firstPage.embeds[0].toJSON().fields;
  assert.equal(firstPageFields.filter((field) => field.name !== "\u200b").length, 12);
  assert.equal(firstPageFields.length, 17);
  assert.ok(firstPageFields.filter((field) => field.name !== "\u200b").every((field) => field.inline));
  assert.equal(secondPage.embeds[0].toJSON().fields.length, 1);
  assert.ok(firstPageFields.some((field) => field.name.includes("Team 13")));
  assert.match(secondPage.embeds[0].toJSON().fields[0].name, /Team 12/);

  const buttons = secondPage.components[0].toJSON().components;
  assert.equal(buttons[0].custom_id, "dynasty-status:page:0");
  assert.equal(buttons[1].custom_id, "dynasty-status:page:2");
  assert.equal(buttons[2].custom_id, "dynasty-status:refresh:1");
  assert.equal(ui.getDynastyStatusPageFromCustomId(buttons[2].custom_id), 1);
});

test("status fits on one page in two columns and omits the pc-sync-01 member", async () => {
  const ui = loadModule("./ui/dynastyMembers.ts", {
    "discord.js": discord,
  });
  const data = Array.from({ length: 9 }, (_, i) => makeMember(i + 1));
  data[4].user_name = "pc-sync-01";
  const message = ui.buildDynastyMembersMessage({
    response: makeResponse(data),
    periodDisplayName: "Week 4",
    pulledAt: "2026-03-20T12:35:00.000Z",
    links: [],
  });
  const embed = message.embeds[0].toJSON();
  const memberFields = embed.fields.filter((field) => field.name !== "\u200b");

  assert.match(embed.footer.text, /PAGE 1 \/ 1/);
  assert.match(embed.description, /\*\*8 members\*\*/);
  assert.equal(memberFields.length, 8);
  assert.ok(memberFields.every((field) => field.inline));
  assert.ok(memberFields.every((field) => !field.name.includes("pc-sync-01")));
  assert.equal(embed.fields.filter((field) => field.name === "\u200b").length, 3);
});

test("status uses matching server emojis and sorts ready members first", async () => {
  const ui = loadModule("./ui/dynastyMembers.ts", {
    "discord.js": discord,
  });
  const response = makeResponse([makeMember(2), makeMember(1)]);
  const message = ui.buildDynastyMembersMessage(
    {
      response,
      pulledAt: "2026-03-20T12:35:00.000Z",
      links: [],
      periodDisplayName: "Week 4",
    },
    0,
    [
      { name: "team-2", toString: () => "<:team_2:987654321>" },
      { name: "team-1", toString: () => "<:team_1:123456789>" },
    ],
  );
  const fields = message.embeds[0].toJSON().fields;

  assert.match(fields[0].name, /<:team_1:123456789> Team 1/);
  assert.match(fields[0].value, /🟢 Ready to advance/);
  assert.match(fields[1].name, /<:team_2:987654321> Team 2/);
  assert.match(fields[1].value, /🔴 Not ready to advance/);
});
