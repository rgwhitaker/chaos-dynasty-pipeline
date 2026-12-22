import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function loadStore() {
  const source = readFileSync(new URL("./dynastyMemberLinks.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, { console })(exports, (name) => {
    if (name === "@/lib/supabase/service") {
      return {
        getSupabaseServiceClient: () => ({}),
        hasSupabaseServiceCredentials: () => false,
      };
    }
    throw new Error(`Unexpected dependency: ${name}`);
  });
  return exports;
}

test("member links are unique per Dynasty member and can be reassigned or removed", async () => {
  const { InMemoryDynastyMemberLinkStore } = loadStore();
  const store = new InMemoryDynastyMemberLinkStore();
  const first = {
    discordUserId: "discord-a",
    leagueId: 123,
    memberUserId: 2001,
    teamKey: 101,
  };
  await store.link(first);
  assert.deepEqual(
    JSON.parse(JSON.stringify(await store.findByMember(123, 2001))),
    first,
  );

  await assert.rejects(
    store.link({ ...first, discordUserId: "discord-b" }),
    /already linked to another Discord user/,
  );
  await store.link({ ...first, memberUserId: 2002, teamKey: 102 });
  assert.equal((await store.listForLeague(123))[0].memberUserId, 2002);
  assert.equal((await store.unlinkDiscordUser("discord-a")).memberUserId, 2002);
  assert.deepEqual(JSON.parse(JSON.stringify(await store.listForLeague(123))), []);
});
