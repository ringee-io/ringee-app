import { jwtVerify } from "jose";

function mondayId(value: unknown): string | null {
  if (typeof value === "number" && Number.isSafeInteger(value))
    value = String(value);
  return typeof value === "string" && /^[1-9]\d{0,19}$/.test(value)
    ? value
    : null;
}

type Refresh = {
  externalAccountId: string;
  externalId: string;
  boardId: string;
  eventId: string;
};

export async function verifyMondayWebhook(
  body: unknown,
  authorization: string | undefined,
  secret: string | undefined,
  audience: string,
): Promise<Refresh | { challenge: string } | "ignored" | null> {
  if (
    !secret ||
    typeof authorization !== "string" ||
    authorization.length > 8192 ||
    !audience
  )
    return null;
  const token = authorization.replace(/^Bearer /i, "");
  let externalAccountId: string | null;
  try {
    const { payload } = await jwtVerify(
      token,
      new TextEncoder().encode(secret),
      {
        algorithms: ["HS256"],
        audience,
        requiredClaims: ["iat", "exp"],
        maxTokenAge: "10 minutes",
        clockTolerance: 30,
      },
    );
    externalAccountId = mondayId(payload.accountId);
  } catch {
    return null;
  }
  if (!externalAccountId || !body || typeof body !== "object") return null;
  const { challenge, event } = body as {
    challenge?: unknown;
    event?: {
      type?: unknown;
      boardId?: unknown;
      pulseId?: unknown;
      triggerUuid?: unknown;
      parentItemId?: unknown;
    };
  };
  if (
    typeof challenge === "string" &&
    /^[a-zA-Z0-9_-]{8,256}$/.test(challenge) &&
    !event
  )
    return { challenge };
  if (
    !event ||
    (event.type !== "create_pulse" && event.type !== "update_column_value") ||
    event.parentItemId
  )
    return "ignored";
  const boardId = mondayId(event.boardId);
  const externalId = mondayId(event.pulseId);
  const eventId = event.triggerUuid;
  if (
    !boardId ||
    !externalId ||
    typeof eventId !== "string" ||
    !/^[a-zA-Z0-9_-]{1,128}$/.test(eventId)
  )
    return null;
  return { externalAccountId, externalId, boardId, eventId };
}
