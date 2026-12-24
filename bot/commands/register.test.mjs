import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as discord from "discord.js";

function loadRegisterCommand(response, savedLinks = [], registerEloCoach = undefined) {
  const source = readFileSync(new URL("./register.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  const calls = { links: [], elo: [], dashboardUpdates: 0 };
  const store = {
    findByMember: async (leagueId, memberUserId) =>
      savedLinks.find((link) => link.leagueId === leagueId && link.memberUserId === memberUserId),
    link: async (link) => calls.links.push(link),
  };
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, { console })(exports, (name) => {
    if (name === "discord.js") return discord;
    if (name === "@/bot/commands/types") return {};
    if (name === "@/bot/dynastyStatus") {
      return { getDynastyMembersResponse: async () => response };
    }
    if (name === "@/bot/config") return { getLeagueConfig: () => ({}) };
    if (name === "@/bot/coachRegistration") return { parseCoachName: (value) => value };
    if (name === "@/bot/elo") {
      return { registerEloCoach: registerEloCoach ?? (async (options) => {
        calls.elo.push(options);
        return { result: "saved", coach: { coachName: options.coachName, confirmed: options.confirm } };
      }) };
    }
    if (name === "@/bot/permissions") return { isCommissioner: () => true };
    if (name === "@/bot/logger") return { logError: () => {} };
    if (name === "@/bot/statusDashboard") {
      return { updateStatusDashboard: async () => { calls.dashboardUpdates++; } };
    }
    if (name === "@/bot/store/dynastyMemberLinks") {
      return { getDynastyMemberLinkStore: () => store };
    }
    if (name === "@/lib/dynasty/coachName") {
      const cnSource = readFileSync(new URL("../../lib/dynasty/coachName.ts", import.meta.url), "utf8");
      const cnCompiled = ts.transpileModule(cnSource, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
      }).outputText;
      const cnExports = {};
      vm.runInNewContext(`(function(exports, require) {${cnCompiled}\n})`, { console })(cnExports, () => {
        throw new Error("Unexpected dependency in coachName");
      });
      return cnExports;
    }
    throw new Error(`Unexpected dependency: ${name}`);
  });
  return { command: exports.registerCommand, calls };
}

const member = {
  user_id: 2001,
  user_name: "Coach One",
  team_key: 101,
  team_name: "Team One",
};
const response = { league_id: 123, data: [member] };

test("register links the selected current API member to the Discord user", async () => {
  const { command, calls } = loadRegisterCommand(response);
  const replies = [];
  const interaction = {
    options: {
      getUser: () => ({ id: "discord-1", toString: () => "<@discord-1>" }),
      getString: (name) => name === "member" ? "2001" : name === "coach_name" ? "Smith" : null,
      getBoolean: () => null,
    },
    deferReply: async () => {},
    editReply: async (reply) => replies.push(reply),
    client: {},
  };

  await command.execute(interaction);

  assert.deepEqual(JSON.parse(JSON.stringify(calls.links)), [{
    discordUserId: "discord-1",
    leagueId: 123,
    memberUserId: 2001,
    teamKey: 101,
  }]);
  assert.equal(calls.dashboardUpdates, 1);
  assert.match(replies[0].content, /Team One \(Coach One\)/);
  assert.match(replies[0].content, /In-game coach name: \*\*Smith\*\*/);
  assert.equal(calls.elo[0].discordUserId, "discord-1");
  assert.equal(calls.elo[0].coachName, "Smith");
  assert.equal(calls.elo[0].transferFromMemberId, undefined);
});

test("register keeps the member link when the Elo mapping fails", async () => {
  const { command, calls } = loadRegisterCommand(response, [], async () => { throw new Error("offline"); });
  const replies = [];
  await command.execute({
    options: {
      getUser: () => ({ id: "discord-1", toString: () => "<@discord-1>" }),
      getString: (name) => name === "member" ? "2001" : null,
      getBoolean: () => null,
    },
    deferReply: async () => {},
    editReply: async (reply) => replies.push(reply),
    client: {},
  });
  assert.equal(calls.links.length, 1);
  assert.match(replies[0].content, /The link was saved, but the coach name could not be updated/);
});

test("register autocomplete searches API team names and user names", async () => {
  const { command } = loadRegisterCommand({
    league_id: 123,
    data: [member, { ...member, user_id: 2002, user_name: "Coach Two", team_name: "Team Two" }],
  });
  let choices;
  const interaction = {
    options: {
      getFocused: () => ({ name: "member", value: "Team Two" }),
    },
    respond: async (value) => { choices = value; },
  };

  await command.autocomplete(interaction);

  assert.deepEqual(
    JSON.parse(JSON.stringify(choices)),
    [{ name: "Team Two (Coach Two, 2002)", value: "2002" }],
  );
});

const syncAccount = { user_id: 2009, user_name: "PC-Sync-01", team_key: 109, team_name: "Sync Team" };

test("register autocomplete omits the pc-sync-01 sync account", async () => {
  const { command } = loadRegisterCommand({ league_id: 123, data: [member, syncAccount] });
  const results = [];
  for (const value of ["", "sync", "PC-Sync"]) {
    await command.autocomplete({
      options: { getFocused: () => ({ name: "member", value }) },
      respond: async (choices) => results.push(JSON.parse(JSON.stringify(choices))),
    });
  }
  assert.deepEqual(results[0], [{ name: "Team One (Coach One, 2001)", value: "2001" }]);
  assert.deepEqual(results[1], []);
  assert.deepEqual(results[2], []);
});

test("register rejects the pc-sync-01 sync account without linking it", async () => {
  const { command, calls } = loadRegisterCommand({ league_id: 123, data: [member, syncAccount] });
  const replies = [];
  await command.execute({
    options: {
      getUser: () => ({ id: "discord-1", toString: () => "<@discord-1>" }),
      getString: (name) => name === "member" ? "2009" : null,
      getBoolean: () => null,
    },
    deferReply: async () => {},
    editReply: async (reply) => replies.push(reply),
    client: {},
  });
  assert.equal(calls.links.length, 0);
  assert.equal(calls.elo.length, 0);
  assert.equal(calls.dashboardUpdates, 0);
  assert.match(replies[0].content, /sync account/);
});

test("register supports 64-bit Dynasty member user IDs in autocomplete and execute", async () => {
  const bigMember = {
    user_id: 1005453896963,
    user_name: "vAutoBoard",
    team_key: 145,
    team_name: "Clemson",
  };
  const { command, calls } = loadRegisterCommand({ league_id: 123, data: [member, bigMember] });
  let choices;
  await command.autocomplete({
    options: { getFocused: () => ({ name: "member", value: "Clemson" }) },
    respond: async (value) => { choices = value; },
  });
  assert.deepEqual(JSON.parse(JSON.stringify(choices)), [
    { name: "Clemson (vAutoBoard, 1005453896963)", value: "1005453896963" },
  ]);

  const replies = [];
  await command.execute({
    options: {
      getUser: () => ({ id: "discord-tony", toString: () => "<@discord-tony>" }),
      getString: (name) => name === "member" ? "1005453896963" : null,
      getBoolean: () => null,
    },
    deferReply: async () => {},
    editReply: async (reply) => replies.push(reply),
    client: {},
  });
  assert.equal(calls.links.length, 1);
  assert.equal(calls.links[0].memberUserId, 1005453896963);
  assert.equal(calls.links[0].teamKey, 145);
});

test("register command exposes optional display_name option with max length 32", () => {
  const { command } = loadRegisterCommand(response);
  const json = command.data.toJSON();
  const opt = json.options.find((o) => o.name === "display_name");
  assert.ok(opt, "display_name option should exist");
  assert.equal(opt.required, false);
  assert.equal(opt.max_length, 32);
});

test("register display_name sets normalized name, preserves when omitted, clears with '-', and rejects invalid", async () => {
  // Valid normalized name
  const { command: cmd1, calls: calls1 } = loadRegisterCommand(response);
  const replies1 = [];
  await cmd1.execute({
    options: {
      getUser: () => ({ id: "discord-1", toString: () => "<@discord-1>" }),
      getString: (name) => name === "member" ? "2001" : name === "display_name" ? "  Rob  " : null,
      getBoolean: () => null,
    },
    deferReply: async () => {},
    editReply: async (reply) => replies1.push(reply),
    client: {},
  });
  assert.equal(calls1.links[0].displayName, "Rob");
  assert.match(replies1[0].content, /Shown as \*\*Rob\*\* on cards, newsletters, and recaps\./);
  assert.match(replies1[0].content, /Team One \(Coach One\)/);

  // Clear with '-'
  const { command: cmd2, calls: calls2 } = loadRegisterCommand(response, [
    { discordUserId: "discord-1", leagueId: 123, memberUserId: 2001, teamKey: 101, displayName: "Rob" },
  ]);
  const replies2 = [];
  await cmd2.execute({
    options: {
      getUser: () => ({ id: "discord-1", toString: () => "<@discord-1>" }),
      getString: (name) => name === "member" ? "2001" : name === "display_name" ? "-" : null,
      getBoolean: () => null,
    },
    deferReply: async () => {},
    editReply: async (reply) => replies2.push(reply),
    client: {},
  });
  assert.equal(calls2.links[0].displayName, null);
  assert.match(replies2[0].content, /Preferred display name cleared; shown as \*\*Coach One\*\*/);

  // Omitted preserves and echoes existing stored name
  const { command: cmd3, calls: calls3 } = loadRegisterCommand(response, [
    { discordUserId: "discord-1", leagueId: 123, memberUserId: 2001, teamKey: 101, displayName: "Rob" },
  ]);
  const replies3 = [];
  await cmd3.execute({
    options: {
      getUser: () => ({ id: "discord-1", toString: () => "<@discord-1>" }),
      getString: (name) => name === "member" ? "2001" : null,
      getBoolean: () => null,
    },
    deferReply: async () => {},
    editReply: async (reply) => replies3.push(reply),
    client: {},
  });
  assert.equal("displayName" in calls3.links[0], false);
  assert.match(replies3[0].content, /Shown as \*\*Rob\*\*\./);

  // Invalid values ("@", "<@1>") reply ephemerally without writing
  for (const bad of ["@", "<@1>"]) {
    const { command: cmdBad, calls: callsBad } = loadRegisterCommand(response);
    const badReplies = [];
    await cmdBad.execute({
      options: {
        getUser: () => ({ id: "discord-1", toString: () => "<@discord-1>" }),
        getString: (name) => name === "member" ? "2001" : name === "display_name" ? bad : null,
        getBoolean: () => null,
      },
      reply: async (reply) => badReplies.push(reply),
      deferReply: async () => { throw new Error("should not defer on invalid display_name"); },
      client: {},
    });
    assert.equal(callsBad.links.length, 0);
    assert.equal(badReplies[0].ephemeral, true);
    assert.match(badReplies[0].content, /display name isn't valid/i);
  }
});
