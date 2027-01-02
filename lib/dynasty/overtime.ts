type OvertimeRecord = Record<string, unknown>;

function asRecord(value: unknown): OvertimeRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as OvertimeRecord) : {};
}

function regulationScore(raw: unknown): number | null {
  if (!Array.isArray(raw) || raw.length < 4) return null;
  const regulation = raw.slice(0, 4);
  if (!regulation.every((q) => typeof q === "number" && Number.isFinite(q))) return null;
  return (regulation as number[]).reduce((sum, q) => sum + q, 0);
}

/** Overtime means regulation ended tied and the final score did not. */
export function determineOvertime(rawBoxScore: unknown, ...fallbacks: unknown[]): boolean {
  const box = asRecord(rawBoxScore);
  const home = asRecord(box.Home);
  const away = asRecord(box.Away);
  const records = [...fallbacks.map(asRecord)];
  const firstFinal = (side: "home" | "away", team: OvertimeRecord): number | null => {
    for (const record of records) {
      const score = asRecord(record[side]).score;
      if (typeof score === "number" && Number.isFinite(score)) return score;
    }
    return typeof team.Score === "number" && Number.isFinite(team.Score) ? team.Score : null;
  };
  const homeRegulation = regulationScore(home.Quarters);
  const awayRegulation = regulationScore(away.Quarters);
  const homeFinal = firstFinal("home", home);
  const awayFinal = firstFinal("away", away);
  if (homeRegulation !== null && awayRegulation !== null && homeFinal !== null && awayFinal !== null) {
    return homeRegulation === awayRegulation && homeFinal !== awayFinal;
  }

  const sources = [...records, box, home, away];
  const explicit: boolean[] = [];
  for (const source of sources) {
    for (const key of ["overtime", "Overtime", "is_overtime", "isOvertime", "IsOvertime"]) {
      if (typeof source[key] === "boolean") explicit.push(source[key] as boolean);
    }
  }
  if (explicit.length > 0) return explicit.some(Boolean);

  const labelIsOvertime = (value: unknown): boolean => {
    if (typeof value === "string") return /(?:^|[^A-Za-z0-9])(?:[0-9]*OT|OVERTIME)(?![A-Za-z0-9])/.test(value);
    return false;
  };
  for (const source of sources) {
    if (labelIsOvertime(source.result) || labelIsOvertime(source.Result)) return true;
    for (const key of ["QuarterLabels", "quarterLabels", "quarter_labels", "Periods", "periods"]) {
      const labels = source[key];
      if (Array.isArray(labels) && labels.some(labelIsOvertime)) return true;
    }
    if (Array.isArray(source.Quarters)) {
      for (const q of source.Quarters) {
        if (labelIsOvertime(q) || labelIsOvertime(asRecord(q).Label) || labelIsOvertime(asRecord(q).label)) return true;
      }
    }
  }
  return false;
}
