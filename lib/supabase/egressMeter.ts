export interface EgressRow {
  category: string;
  requests: number;
  decodedBytes: number;
  errors: number;
  contentLengthSum: number;
  contentLengthResponses: number;
  contentEncodings: Record<string, { responses: number; contentLengthSum: number }>;
}

interface MeterState {
  startedAt: string;
  hourStartedAt: string;
  rows: Map<string, EgressRow>;
  hourly: Map<string, EgressRow>;
  previousCache: Map<string, { hits: number; misses: number }>;
  timer?: ReturnType<typeof setInterval>;
}

const g = globalThis as typeof globalThis & {
  chaosEgressMeter?: MeterState;
  chaosEgressCacheCounts?: Map<string, { hits: number; misses: number }>;
};

function safeName(value: string | undefined): string {
  if (!value) return "unknown";
  try {
    const decoded = decodeURIComponent(value);
    return /^[a-zA-Z0-9_-]{1,100}$/.test(decoded) ? decoded : "unknown";
  } catch {
    return "unknown";
  }
}

export function egressCategory(input: string): string {
  try {
    const parts = new URL(input).pathname.split("/").filter(Boolean);
    for (let i = 0; i + 1 < parts.length; i += 1) {
      if (parts[i] === "rest" && parts[i + 1] === "v1") {
        if (parts[i + 2] === "rpc") return "rpc:" + safeName(parts[i + 3]);
        return "rest:" + safeName(parts[i + 2]);
      }
      if (parts[i] === "storage" && parts[i + 1] === "v1") {
        let j = i + 2;
        if (parts[j] === "render" && parts[j + 1] === "image") {
          j += 2;
        } else if (parts[j] === "object") {
          j += 1;
        } else if (parts[j] === "bucket") {
          return "storage:bucket";
        } else {
          return "storage:other";
        }
        const prefixes = new Set(["public", "sign", "authenticated", "list", "info"]);
        while (prefixes.has(parts[j]) && j + 1 < parts.length) {
          const prefix = parts[j];
          j += 1;
          if (prefix === "info" && parts[j] === "authenticated") j += 1;
          if (prefix === "info" && parts[j] === "public") j += 1;
          break;
        }
        return "storage:" + safeName(parts[j]);
      }
      if (parts[i] === "auth" && parts[i + 1] === "v1") return "auth";
    }
  } catch {
    /* Use a generic category and never retain the URL. */
  }
  return "other";
}

function state(): MeterState {
  if (!g.chaosEgressMeter) {
    const now = new Date().toISOString();
    g.chaosEgressMeter = {
      startedAt: now,
      hourStartedAt: now,
      rows: new Map(),
      hourly: new Map(),
      previousCache: new Map(),
    };
  }
  return g.chaosEgressMeter;
}

function rowFor(map: Map<string, EgressRow>, category: string): EgressRow {
  let row = map.get(category);
  if (!row) {
    row = {
      category,
      requests: 0,
      decodedBytes: 0,
      errors: 0,
      contentLengthSum: 0,
      contentLengthResponses: 0,
      contentEncodings: {},
    };
    map.set(category, row);
  }
  return row;
}

function update(category: string, fn: (row: EgressRow) => void): void {
  const s = state();
  fn(rowFor(s.rows, category));
  fn(rowFor(s.hourly, category));
}

function copyRows(map: Map<string, EgressRow>): EgressRow[] {
  return [...map.values()]
    .map((r) => ({
      ...r,
      contentEncodings: Object.fromEntries(
        Object.entries(r.contentEncodings).map(([k, v]) => [k, { ...v }]),
      ),
    }))
    .sort((a, b) => b.decodedBytes - a.decodedBytes || b.requests - a.requests);
}

export function egressSnapshot() {
  const s = state();
  return {
    startedAt: s.startedAt,
    rows: copyRows(s.rows),
    caches: [...(g.chaosEgressCacheCounts ?? new Map()).entries()].map(([name, counts]) => ({
      name,
      hits: counts.hits,
      misses: counts.misses,
    })),
  };
}

export function logHourlyEgress(): void {
  const s = state();
  const caches = [...(g.chaosEgressCacheCounts ?? new Map()).entries()].map(([name, counts]) => {
    const prev = s.previousCache.get(name) ?? { hits: 0, misses: 0 };
    s.previousCache.set(name, { ...counts });
    return { name, hits: counts.hits - prev.hits, misses: counts.misses - prev.misses };
  });
  const now = new Date().toISOString();
  console.info(
    JSON.stringify({
      event: "supabase_egress_hourly",
      from: s.hourStartedAt,
      to: now,
      rows: copyRows(s.hourly),
      caches,
    }),
  );
  s.hourly = new Map();
  s.hourStartedAt = now;
}

function startTimer(): void {
  const s = state();
  if (s.timer) return;
  s.timer = setInterval(logHourlyEgress, 60 * 60_000);
  s.timer.unref?.();
}

export function createMeteredFetch(baseFetch?: typeof fetch): typeof fetch {
  return async (input, init) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const category = egressCategory(url);
    const method = (init?.method ?? (typeof input === "object" && "method" in input ? input.method : "GET")).toUpperCase();
    startTimer();
    update(category, (r) => {
      r.requests += 1;
    });

    let response: Response;
    try {
      response = await (baseFetch ?? globalThis.fetch)(input, init);
    } catch (error) {
      update(category, (r) => {
        r.errors += 1;
      });
      throw error;
    }

    const rawLength = response.headers.get("content-length");
    const length =
      rawLength !== null && /^\d+$/.test(rawLength.trim()) ? Number(rawLength.trim()) : null;
    const rawEncoding = response.headers.get("content-encoding");
    let encoding: string | null = null;
    if (rawEncoding) {
      const normalized = rawEncoding.trim().toLowerCase();
      encoding = ["gzip", "br", "deflate", "zstd", "identity", "compress"].includes(normalized)
        ? normalized
        : "other";
    }
    update(category, (r) => {
      if (length !== null) {
        r.contentLengthSum += length;
        r.contentLengthResponses += 1;
      }
      if (encoding !== null) {
        const e = r.contentEncodings[encoding] ?? { responses: 0, contentLengthSum: 0 };
        e.responses += 1;
        if (length !== null) e.contentLengthSum += length;
        r.contentEncodings[encoding] = e;
      }
    });

    if (!response.body || method === "HEAD") return response;

    const reader = response.body.getReader();
    const body = new ReadableStream<Uint8Array>(
      {
        async pull(controller) {
          try {
            const chunk = await reader.read();
            if (chunk.done) {
              controller.close();
              return;
            }
            const size = chunk.value.byteLength;
            update(category, (r) => {
              r.decodedBytes += size;
            });
            controller.enqueue(chunk.value);
          } catch (error) {
            update(category, (r) => {
              r.errors += 1;
            });
            controller.error(error);
          }
        },
        async cancel(reason) {
          await reader.cancel(reason);
        },
      },
      { highWaterMark: 0 },
    );
    const wrapped = new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
    Object.defineProperties(wrapped, {
      url: { value: response.url },
      redirected: { value: response.redirected },
      type: { value: response.type },
    });
    return wrapped;
  };
}

export const meteredSupabaseFetch: typeof fetch = createMeteredFetch();
