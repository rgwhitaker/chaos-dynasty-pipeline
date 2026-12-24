/* Universal no-dash sanitizer for outgoing Discord messages and bot text. */

const PROTECTED_SEGMENT_RE =
  /(```[\s\S]*?```|`[^`\n]+`|https?:\/\/\S+|www\.\S+)/g;

const UNICODE_DASH_RE = /[\u2012\u2013\u2014\u2015]/;
const UNICODE_DASH_GLOBAL_RE = /[\u2012\u2013\u2014\u2015]+/g;
const SINGLE_PLACEHOLDER_DASH_RE = /^[\u2012\u2013\u2014\u2015]$/;
const DIGIT_EN_DASH_RE = /(\d)[ \t]*\u2013[ \t]*(\d)/g;
const DOUBLE_HYPHEN_RE = new RegExp("\u002d{2,}");
const DOUBLE_HYPHEN_GLOBAL_RE = new RegExp("\u002d{2,}", "g");
const HORIZONTAL_RULE_LINE_RE = new RegExp("^[ \t]*\u002d{2,}[ \t]*$");
const LEADING_DASH_RE = new RegExp("^[ \t]*(?:[\u2012\u2013\u2014\u2015]+|\u002d{2,})[ \t]*");
const TRAILING_DASH_RE = new RegExp("[ \t]*(?:[\u2012\u2013\u2014\u2015]+|\u002d{2,})[ \t]*$");
const INLINE_UNICODE_DASH_RE = /[ \t]*[\u2012\u2013\u2014\u2015]+[ \t]*/g;
const INLINE_DOUBLE_HYPHEN_RE = new RegExp("[ \t]*\u002d{2,}[ \t]*", "g");

function sanitizeUnprotectedLine(line: string): string {
  if (HORIZONTAL_RULE_LINE_RE.test(line)) {
    return "";
  }

  let out = line;

  /* En dash between digits becomes a single ASCII hyphen (for example 1-32 or 29-27). */
  out = out.replace(DIGIT_EN_DASH_RE, "$1-$2");

  /* Leading or trailing dashes on a line are removed. */
  out = out.replace(LEADING_DASH_RE, "");
  out = out.replace(TRAILING_DASH_RE, "");

  /* Remaining Unicode dashes and prose hyphen runs become ", ". */
  out = out.replace(INLINE_UNICODE_DASH_RE, ", ");
  out = out.replace(INLINE_DOUBLE_HYPHEN_RE, ", ");

  /* Clean up punctuation and repeated horizontal whitespace. */
  out = out.replace(/[ 	]+,/g, ",");
  out = out.replace(/([.!?:;]),/g, "$1");
  out = out.replace(/,(?:[ 	]*,)+/g, ",");
  out = out.replace(/,[ 	]*$/g, (m) => (m.length > 1 ? "," : m));
  out = out.replace(/[ 	]{2,}/g, " ");
  out = out.replace(/[ 	]+$/g, "");

  return out;
}

function sanitizeUnprotectedSegment(segment: string): string {
  return segment
    .split("\n")
    .map((line) => sanitizeUnprotectedLine(line))
    .join("\n");
}

export function sanitizeNoDashes(text: string): string {
  if (!text) return text;
  if (SINGLE_PLACEHOLDER_DASH_RE.test(text.trim())) {
    return "n/a";
  }

  const protectedSegments: string[] = [];
  const masked = text.replace(PROTECTED_SEGMENT_RE, (match) => {
    const idx = protectedSegments.length;
    protectedSegments.push(match);
    return `\uE000P${idx}\uE001`;
  });

  const cleaned = sanitizeUnprotectedSegment(masked);
  if (protectedSegments.length === 0) {
    return cleaned;
  }

  return cleaned.replace(/\uE000P(\d+)\uE001/g, (_, idxStr) => {
    return protectedSegments[Number(idxStr)] ?? "";
  });
}

export function hasDisallowedDash(text: string): boolean {
  if (!text) return false;
  const parts = text.split(PROTECTED_SEGMENT_RE);
  for (let i = 0; i < parts.length; i += 2) {
    const seg = parts[i];
    if (!seg) continue;
    for (const line of seg.split("\n")) {
      if (HORIZONTAL_RULE_LINE_RE.test(line)) continue;
      if (UNICODE_DASH_RE.test(line) || DOUBLE_HYPHEN_RE.test(line)) {
        return true;
      }
    }
  }
  return false;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function sanitizeEmbed(embed: unknown): unknown {
  if (!isPlainObject(embed)) return embed;
  const next: Record<string, unknown> = { ...embed };
  if (typeof next.title === "string") {
    next.title = sanitizeNoDashes(next.title);
  }
  if (typeof next.description === "string") {
    next.description = sanitizeNoDashes(next.description);
  }
  if (isPlainObject(next.author)) {
    next.author = {
      ...next.author,
      ...(typeof next.author.name === "string"
        ? { name: sanitizeNoDashes(next.author.name) }
        : {}),
    };
  }
  if (isPlainObject(next.footer)) {
    next.footer = {
      ...next.footer,
      ...(typeof next.footer.text === "string"
        ? { text: sanitizeNoDashes(next.footer.text) }
        : {}),
    };
  }
  if (Array.isArray(next.fields)) {
    next.fields = next.fields.map((field) => {
      if (!isPlainObject(field)) return field;
      return {
        ...field,
        ...(typeof field.name === "string" ? { name: sanitizeNoDashes(field.name) } : {}),
        ...(typeof field.value === "string" ? { value: sanitizeNoDashes(field.value) } : {}),
      };
    });
  }
  return next;
}

function sanitizeComponent(component: unknown): unknown {
  if (!isPlainObject(component)) return component;
  const next: Record<string, unknown> = { ...component };
  if (typeof next.label === "string") {
    next.label = sanitizeNoDashes(next.label);
  }
  if (typeof next.placeholder === "string") {
    next.placeholder = sanitizeNoDashes(next.placeholder);
  }
  if (Array.isArray(next.options)) {
    next.options = next.options.map((opt) => {
      if (!isPlainObject(opt)) return opt;
      return {
        ...opt,
        ...(typeof opt.label === "string" ? { label: sanitizeNoDashes(opt.label) } : {}),
        ...(typeof opt.description === "string"
          ? { description: sanitizeNoDashes(opt.description) }
          : {}),
      };
    });
  }
  if (Array.isArray(next.components)) {
    next.components = next.components.map((child) => sanitizeComponent(child));
  }
  return next;
}

function sanitizeMessageBody(body: Record<string, unknown>): Record<string, unknown> {
  const next: Record<string, unknown> = { ...body };
  if (typeof next.content === "string") {
    next.content = sanitizeNoDashes(next.content);
  }
  if (Array.isArray(next.embeds)) {
    next.embeds = next.embeds.map((embed) => sanitizeEmbed(embed));
  }
  if (Array.isArray(next.components)) {
    next.components = next.components.map((comp) => sanitizeComponent(comp));
  }
  if (isPlainObject(next.data)) {
    next.data = sanitizeMessageBody(next.data);
  }
  return next;
}

export function sanitizeDiscordPayloadDashes<T>(payload: T): T {
  if (typeof payload === "string") {
    return sanitizeNoDashes(payload) as unknown as T;
  }
  if (!isPlainObject(payload)) {
    return payload;
  }
  return sanitizeMessageBody(payload) as unknown as T;
}

const GUARDED_CLIENTS = new WeakSet<object>();

export function isDiscordMessageSendRoute(method: string, route: string): boolean {
  const upper = method.toUpperCase();
  const cleanRoute = route.split("?")[0];
  if (upper === "POST" && /^\/channels\/[^/]+\/messages$/.test(cleanRoute)) {
    return true;
  }
  if (upper === "PATCH" && /^\/channels\/[^/]+\/messages\/[^/]+$/.test(cleanRoute)) {
    return true;
  }
  if (upper === "POST" && /^\/webhooks\/[^/]+\/[^/]+$/.test(cleanRoute)) {
    return true;
  }
  if (upper === "PATCH" && /^\/webhooks\/[^/]+\/[^/]+\/messages\/[^/]+$/.test(cleanRoute)) {
    return true;
  }
  if (upper === "POST" && /^\/interactions\/[^/]+\/[^/]+\/callback$/.test(cleanRoute)) {
    return true;
  }
  return false;
}

interface RestRequestOptionsLike {
  method?: string;
  fullRoute?: string;
  route?: string;
  body?: unknown;
  [key: string]: unknown;
}

interface DiscordClientRestLike {
  rest: {
    request: (options: RestRequestOptionsLike) => Promise<unknown>;
  };
}

export function installDiscordNoDashGuard(client: DiscordClientRestLike): void {
  if (!client?.rest || typeof client.rest.request !== "function") {
    return;
  }
  if (GUARDED_CLIENTS.has(client.rest)) {
    return;
  }
  GUARDED_CLIENTS.add(client.rest);

  const originalRequest = client.rest.request.bind(client.rest);
  client.rest.request = async (options: RestRequestOptionsLike) => {
    if (options && typeof options === "object") {
      const method = typeof options.method === "string" ? options.method : "";
      const route =
        typeof options.fullRoute === "string"
          ? options.fullRoute
          : typeof options.route === "string"
            ? options.route
            : "";
      if (isDiscordMessageSendRoute(method, route) && options.body !== undefined) {
        return originalRequest({
          ...options,
          body: sanitizeDiscordPayloadDashes(options.body),
        });
      }
    }
    return originalRequest(options);
  };
}

export { UNICODE_DASH_GLOBAL_RE, DOUBLE_HYPHEN_GLOBAL_RE };
