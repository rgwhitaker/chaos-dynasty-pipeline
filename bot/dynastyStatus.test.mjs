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

function loadDynastyMembersUi(posterCalls = []) {
  return loadModule("./ui/dynastyMembers.ts", {
    "discord.js": discord,
    "@/bot/logger": { logError: () => {}, logWarn: () => {} },
    "@/bot/ui/dynastyStatusPoster": {
      renderDynastyStatusPoster: async (input) => {
        posterCalls.push(input);
        return Buffer.from("poster-image");
      },
    },
  });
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
  const posterCalls = [];
  const ui = loadDynastyMembersUi(posterCalls);
  const message = await ui.buildDynastyMembersMessage({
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

  assert.equal(embed.image.url, "attachment://dynasty-status.png");
  assert.match(message.content, /\*\*Week 4 · EA League 123\*\*/);
  assert.match(message.content, /<@discord-1>/);
  assert.match(message.content, /Ready · Offline/);
  assert.equal(posterCalls[0].members.length, 1);
  assert.equal(posterCalls[0].members[0].teamName, "Team 1");
  assert.equal(posterCalls[0].members[0].userName, "Coach 1");
  assert.equal(posterCalls[0].members[0].gameResult, "W 35-14");
  assert.equal(message.files[0].name, "dynasty-status.png");
  for (const field of [
    "Team 1",
    "<@discord-1>",
    "W 35-14 vs Opponent",
  ]) {
    assert.ok(message.content.includes(field), `missing ${field}`);
  }
  assert.deepEqual(JSON.parse(JSON.stringify(message.allowedMentions)), { parse: [] });
});

test("status pagination includes every member and retains the selected page on refresh", async () => {
  const posterCalls = [];
  const ui = loadDynastyMembersUi(posterCalls);
  const response = makeResponse(Array.from({ length: 13 }, (_, i) => makeMember(i + 1)));
  const links = [];
  const snapshot = {
    response,
    links,
    pulledAt: "2026-03-20T12:35:00.000Z",
    periodDisplayName: "Week 4",
  };
  const firstPage = await ui.buildDynastyMembersMessage(snapshot, 0);
  const secondPage = await ui.buildDynastyMembersMessage(snapshot, 1);

  assert.equal(posterCalls[0].members.length, 12);
  assert.equal(posterCalls[1].members.length, 1);
  assert.match(firstPage.embeds[0].toJSON().footer.text, /PAGE 1 \/ 2/);
  assert.match(secondPage.embeds[0].toJSON().footer.text, /PAGE 2 \/ 2/);
  assert.match(firstPage.content, /Team 13/);
  assert.match(secondPage.content, /Team 12/);

  const buttons = secondPage.components[0].toJSON().components;
  assert.equal(buttons[0].custom_id, "dynasty-status:page:0");
  assert.equal(buttons[1].custom_id, "dynasty-status:page:2");
  assert.equal(buttons[2].custom_id, "dynasty-status:refresh:1");
  assert.equal(ui.getDynastyStatusPageFromCustomId(buttons[2].custom_id), 1);
});

test("status poster fits on one page and omits the pc-sync-01 member", async () => {
  const posterCalls = [];
  const ui = loadDynastyMembersUi(posterCalls);
  const data = Array.from({ length: 9 }, (_, i) => makeMember(i + 1));
  data[4].user_name = "pc-sync-01";
  const message = await ui.buildDynastyMembersMessage({
    response: makeResponse(data),
    periodDisplayName: "Week 4",
    pulledAt: "2026-03-20T12:35:00.000Z",
    links: [],
  });
  const embed = message.embeds[0].toJSON();

  assert.match(embed.footer.text, /PAGE 1 \/ 1/);
  assert.equal(posterCalls[0].members.length, 8);
  assert.ok(posterCalls[0].members.every((member) => member.userName !== "pc-sync-01"));
  assert.ok(!message.content.includes("pc-sync-01"));
});

test("status poster sorts ready members first and includes linked nicknames", async () => {
  const posterCalls = [];
  const ui = loadDynastyMembersUi(posterCalls);
  const response = makeResponse([makeMember(2), makeMember(1)]);
  const message = await ui.buildDynastyMembersMessage(
    {
      response,
      pulledAt: "2026-03-20T12:35:00.000Z",
      links: [{
        discordUserId: "discord-1",
        leagueId: 123,
        memberUserId: 2001,
        teamKey: 101,
      }],
      periodDisplayName: "Week 4",
    },
    0,
    {
      members: {
        cache: { get: () => undefined },
        fetch: async (id) => {
          assert.equal(id, "discord-1");
          return { displayName: "Derek 🏆🏆" };
        },
      },
    },
  );

  assert.equal(posterCalls[0].members[0].teamName, "Team 1");
  assert.equal(posterCalls[0].members[0].ready, true);
  assert.equal(posterCalls[0].members[0].discordName, "Derek 🏆🏆");
  assert.match(message.content, /<@discord-1>/);
});
