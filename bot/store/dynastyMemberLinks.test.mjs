import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function compileTs(relativePath, deps) {
  const source = readFileSync(new URL(relativePath, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, { console })(exports, (name) => {
    if (name in deps) return deps[name];
    throw new Error(`Unexpected dependency: ${name}`);
  });
  return exports;
}

function loadStore() {
  const memberUserIdMod = compileTs("./memberUserId.ts", {});
  const supabaseStub = {
    getSupabaseServiceClient: () => ({}),
    hasSupabaseServiceCredentials: () => false,
  };
  const linksMod = compileTs("./dynastyMemberLinks.ts", {
    "@/lib/supabase/service": supabaseStub,
    "@/bot/store/memberUserId": memberUserIdMod,
  });
  const advanceMod = compileTs("./dynastyAdvanceStore.ts", {
    "@/lib/supabase/service": supabaseStub,
    "@/bot/store/memberUserId": memberUserIdMod,
  });
  return { ...linksMod, ...advanceMod, ...memberUserIdMod };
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

test("toMemberUserId accepts 64-bit safe integers and numeric strings and rejects invalid values", () => {
  const { toMemberUserId } = loadStore();
  assert.equal(toMemberUserId(1005453896963), 1005453896963);
  assert.equal(toMemberUserId("1005453896963"), 1005453896963);
  for (const bad of [0, -1, "abc", 1.5, 2 ** 53, null, undefined, ""]) {
    assert.throws(() => toMemberUserId(bad), /Invalid Dynasty member user ID/);
  }
});

test("ready declarations round-trip 64-bit member user IDs in memory and from Supabase rows", async () => {
  const { InMemoryDynastyAdvanceStore, SupabaseDynastyAdvanceStore } = loadStore();
  const memStore = new InMemoryDynastyAdvanceStore();
  await memStore.setDeclaration(123, "123:2027:8", 1005453896963, "discord-clemson", true);
  const decls = await memStore.listDeclarations(123, "123:2027:8");
  assert.deepEqual(JSON.parse(JSON.stringify(decls)), [
    { memberUserId: 1005453896963, discordUserId: "discord-clemson" },
  ]);

  const fakeClient = {
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: async () => ({
            data: [{ member_user_id: "1005453896963", discord_user_id: "discord-clemson" }],
            error: null,
          }),
        }),
      }),
    }),
  };
  const supaStore = new SupabaseDynastyAdvanceStore(fakeClient);
  const supaDecls = await supaStore.listDeclarations(123, "123:2027:8");
  assert.equal(supaDecls[0].memberUserId, 1005453896963);
});
