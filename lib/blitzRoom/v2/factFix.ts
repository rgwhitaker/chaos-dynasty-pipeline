import { stripCodeFences } from "../scriptValidate";
import type { BlitzScript } from "../types";
import { resolveV2ModelConfig, type V2ModelClient } from "./modelClient";
import type { ModelCallLog } from "./types";

const SYSTEM_PROMPT =
  'You check a sports radio script against a fact sheet. Find lines that state something the fact sheet contradicts: wrong score, wrong winner, overtime when the game was not in overtime, wrong record, wrong stat, a player on the wrong team, wrong week. Opinions, jokes and predictions are fine. Return JSON {"fixes":[{"line":index,"text":"corrected line"}]}. Change only the wrong words and keep the speaker\'s voice. If nothing is wrong, return {"fixes":[]}.';

export interface FactFixResult {
  script: BlitzScript;
  call: ModelCallLog | null;
  log: {
    ok: boolean;
    costUsd: number;
    changedLines: Array<{ line: number | string; before: string; after: string }>;
    error?: string;
  };
}

export async function fixScriptFacts(
  original: BlitzScript,
  factSheetText: string,
  client: V2ModelClient,
): Promise<FactFixResult> {
  let call: ModelCallLog | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const lines = [
      "T|TITLE: " + original.title,
      "S|SUMMARY: " + original.summary,
      ...original.turns.map((t, i) => String(i) + "|" + t.speaker.toUpperCase() + ": " + t.text),
    ];
    const response = await Promise.race([
      client.complete({
      usage: { feature: "blitz_factfix" },
        purpose: "fact_check",
        model: resolveV2ModelConfig().factCheckModel,
        system: SYSTEM_PROMPT,
        user: factSheetText + "\n\nSCRIPT\n\n" + lines.join("\n"),
        temperature: 0,
        reasoningEffort: "low",
        timeoutMs: 60_000,
        responseFormatJson: true,
        noRetry: true,
      }),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("Fact correction timed out after 60 seconds")), 60_000);
      }),
    ]);
    call = response.call;
    if (!call.ok) throw new Error(call.errorMessage ?? "Fact correction call failed");
    const parsed: unknown = JSON.parse(stripCodeFences(response.content));
    if (!parsed || typeof parsed !== "object" || !Array.isArray((parsed as { fixes?: unknown }).fixes)) {
      throw new Error("Fact correction returned no fixes array");
    }

    const script: BlitzScript = { ...original, turns: original.turns.map((t) => ({ ...t })) };
    const changedLines: FactFixResult["log"]["changedLines"] = [];
    for (const raw of (parsed as { fixes: unknown[] }).fixes) {
      if (changedLines.length >= 20) break;
      if (!raw || typeof raw !== "object") continue;
      const fix = raw as { line?: unknown; text?: unknown };
      if (typeof fix.text !== "string" || !fix.text.trim()) continue;
      const text = fix.text.trim();

      let key: number | "T" | "S" | null = null;
      if (fix.line === "T" || fix.line === "S") key = fix.line;
      else if (typeof fix.line === "number" && Number.isInteger(fix.line)) key = fix.line;
      else if (typeof fix.line === "string" && /^\d+$/.test(fix.line)) key = Number(fix.line);

      let before: string;
      if (key === "T") before = script.title;
      else if (key === "S") before = script.summary;
      else if (typeof key === "number" && key >= 0 && key < script.turns.length) before = script.turns[key].text;
      else continue;

      if (text.length > before.length * 2 || text === before) continue;
      if (key === "T") script.title = text;
      else if (key === "S") script.summary = text;
      else if (typeof key === "number") script.turns[key].text = text;
      changedLines.push({ line: key as number | string, before, after: text });
    }
    return { script, call, log: { ok: true, costUsd: call.costUsd, changedLines } };
  } catch (error) {
    return {
      script: original,
      call,
      log: {
        ok: false,
        costUsd: call?.costUsd ?? 0,
        changedLines: [],
        error: error instanceof Error ? error.message : String(error),
      },
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
