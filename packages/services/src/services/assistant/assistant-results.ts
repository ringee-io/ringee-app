/**
 * What a tool's answer becomes before the model reads it and the conversation
 * keeps it: smaller, and without what must not travel.
 */

const DEFAULT_LIMIT = 9_000;
/** One record is the subject of the question: a transcript has to fit. */
const RECORD_LIMIT = 28_000;
const RECORD_TOOLS = new Set([
  "get_call",
  "get_contact",
  "get_ai_voice_agent_call",
]);

/**
 * Keys that never reach the model or the conversation: a session link carries
 * its token and is only ever stored hashed (SESS-001), and a recording is
 * listened to in Ringee, not read as a URL.
 */
const WITHHELD_KEYS = new Set([
  "joinUrl",
  "recordingUrl",
  "encryptionKey",
  "metadata",
]);

const MAX_DEPTH = 8;

function compact(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined || value === "") return undefined;
  if (typeof value !== "object") return value;
  if (value instanceof Date) return value.toISOString();
  if (depth >= MAX_DEPTH) return undefined;
  if (Array.isArray(value)) {
    return value
      .map((item) => compact(item, depth + 1))
      .filter((item) => item !== undefined);
  }
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, item]) => {
      if (WITHHELD_KEYS.has(key)) return [];
      const kept = compact(item, depth + 1);
      return kept === undefined ? [] : [[key, kept]];
    }),
  );
}

function cut(value: unknown, strings: number, items: number): unknown {
  if (typeof value === "string") {
    return value.length > strings ? `${value.slice(0, strings)}…` : value;
  }
  if (Array.isArray(value)) {
    const kept = value.slice(0, items).map((item) => cut(item, strings, items));
    return value.length > items
      ? [...kept, `(${value.length - items} more not shown)`]
      : kept;
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        cut(item, strings, items),
      ]),
    );
  }
  return value;
}

/** Tighter and tighter, until the answer fits. */
const CUTS: ReadonlyArray<[strings: number, items: number]> = [
  [4_000, 50],
  [1_500, 25],
  [600, 15],
  [280, 10],
  [140, 6],
  [80, 3],
];

/**
 * The answer as the model reads it. Always valid JSON: long lists and texts
 * are cut, and say so, instead of the whole being chopped at a character.
 */
export function trimToolResult(
  toolName: string,
  result: Record<string, unknown>,
): Record<string, unknown> {
  const limit = RECORD_TOOLS.has(toolName) ? RECORD_LIMIT : DEFAULT_LIMIT;
  const whole = (compact(result) ?? {}) as Record<string, unknown>;
  if (JSON.stringify(whole).length <= limit) return whole;
  let trimmed: Record<string, unknown> = whole;
  for (const [strings, items] of RECORD_TOOLS.has(toolName)
    ? [[20_000, 60] as [number, number], ...CUTS]
    : CUTS) {
    trimmed = cut(whole, strings, items) as Record<string, unknown>;
    if (JSON.stringify(trimmed).length <= limit) break;
  }
  return JSON.stringify(trimmed).length <= limit
    ? { ...trimmed, trimmed: true }
    : { trimmed: true, error: "The answer was too long to read." };
}
