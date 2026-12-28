import { jwtVerify } from "jose";

export async function verifyPipedriveIframe(
  token: unknown,
  query: { companyId: unknown; userId: unknown },
  secret: string | undefined,
): Promise<boolean> {
  if (!secret || typeof token !== "string" || token.length > 4096) return false;
  const { companyId, userId } = query;
  if (
    typeof companyId !== "string" ||
    typeof userId !== "string" ||
    !/^\d{1,16}$/.test(companyId) ||
    !/^\d{1,16}$/.test(userId)
  )
    return false;
  try {
    const { payload } = await jwtVerify(
      token,
      new TextEncoder().encode(secret),
      {
        algorithms: ["HS256"],
        clockTolerance: 30,
      },
    );
    if (
      payload.exp == null &&
      (typeof payload.iat !== "number" ||
        Math.abs(Date.now() / 1000 - payload.iat) > 300)
    )
      return false;
    return (
      String(payload.companyId ?? payload.company_id) === companyId &&
      String(payload.userId ?? payload.user_id) === userId
    );
  } catch {
    return false;
  }
}
