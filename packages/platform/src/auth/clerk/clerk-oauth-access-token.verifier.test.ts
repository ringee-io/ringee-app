import {
  SignJWT,
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  type JWK,
  type KeyLike,
} from "jose";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  OAuthAccessTokenError,
  OAuthProviderUnavailableError,
  audienceIncludes,
  canonicalResource,
  protectedResourceMetadataUrl,
} from "../oauth-access-token";
import { hasPersonalApiKeyPrefix } from "../../api-keys/personal-api-key.util";
import {
  ClerkOAuthAccessTokenVerifier,
  clerkIssuerFromPublishableKey,
} from "./clerk-oauth-access-token.verifier";

const ISSUER = "https://clerk.example.test";
const RESOURCE = "https://api.example.test/api/mcp";
const NOW = Date.UTC(2026, 11, 15, 12, 0, 0);
const nowSeconds = Math.floor(NOW / 1000);

let privateKey: KeyLike;
let otherPrivateKey: KeyLike;
let jwks: ReturnType<typeof createLocalJWKSet>;

beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  privateKey = pair.privateKey;
  otherPrivateKey = (await generateKeyPair("RS256")).privateKey;
  const publicJwk: JWK = {
    ...(await exportJWK(pair.publicKey)),
    kid: "k1",
    alg: "RS256",
  };
  jwks = createLocalJWKSet({ keys: [publicJwk] });
});

function sign(
  claims: Record<string, unknown>,
  header: { typ?: string; kid?: string; alg?: string } = {},
  key: KeyLike = privateKey,
): Promise<string> {
  return new SignJWT(claims)
    .setProtectedHeader({
      alg: header.alg ?? "RS256",
      kid: header.kid ?? "k1",
      ...(header.typ === undefined ? { typ: "at+jwt" } : { typ: header.typ }),
    })
    .sign(key);
}

function accessClaims(overrides: Record<string, unknown> = {}) {
  return {
    iss: ISSUER,
    sub: "user_123",
    client_id: "client_abc",
    scope: "openid profile email",
    jti: "oat_jti_1",
    iat: nowSeconds - 60,
    nbf: nowSeconds - 60,
    exp: nowSeconds + 3600,
    ...overrides,
  };
}

function verifier(
  overrides: Partial<
    ConstructorParameters<typeof ClerkOAuthAccessTokenVerifier>[0]
  > = {},
) {
  return new ClerkOAuthAccessTokenVerifier({
    issuer: ISSUER,
    secretKey: "sk_test_secret",
    jwks,
    now: () => NOW,
    ...overrides,
  });
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected a rejection");
}

describe("clerkIssuerFromPublishableKey", () => {
  const key = (host: string, kind = "live") =>
    `pk_${kind}_${Buffer.from(`${host}$`).toString("base64")}`;

  it("decodes the instance's Frontend API URL", () => {
    expect(clerkIssuerFromPublishableKey(key("clerk.ringee.io"))).toBe(
      "https://clerk.ringee.io",
    );
    expect(
      clerkIssuerFromPublishableKey(
        key("picked-slug-93.clerk.accounts.dev", "test"),
      ),
    ).toBe("https://picked-slug-93.clerk.accounts.dev");
  });

  it("refuses anything that is not a publishable key naming a host", () => {
    expect(clerkIssuerFromPublishableKey(undefined)).toBeNull();
    expect(clerkIssuerFromPublishableKey("")).toBeNull();
    expect(clerkIssuerFromPublishableKey("sk_live_abc")).toBeNull();
    expect(
      clerkIssuerFromPublishableKey(key("clerk.ringee.io").slice(0, -4)),
    ).toBeNull();
    expect(
      clerkIssuerFromPublishableKey(
        `pk_live_${Buffer.from("evil.example/path$").toString("base64")}`,
      ),
    ).toBeNull();
    expect(
      clerkIssuerFromPublishableKey(
        `pk_live_${Buffer.from("no-terminator.example").toString("base64")}`,
      ),
    ).toBeNull();
  });
});

describe("resource indicators", () => {
  it("compares resources in canonical form", () => {
    expect(canonicalResource("HTTPS://API.Example.test:443/api/mcp/")).toBe(
      RESOURCE,
    );
    expect(
      canonicalResource("https://api.example.test/api/mcp?x=1"),
    ).toBeNull();
    expect(
      canonicalResource("https://api.example.test/api/mcp#frag"),
    ).toBeNull();
    expect(canonicalResource("ftp://api.example.test/api/mcp")).toBeNull();
    expect(canonicalResource("not a url")).toBeNull();
    expect(audienceIncludes([`${RESOURCE}/`], RESOURCE)).toBe(true);
    expect(
      audienceIncludes(["https://chatgpt.example.test/mcp"], RESOURCE),
    ).toBe(false);
    expect(audienceIncludes([], RESOURCE)).toBe(false);
  });

  it("places the metadata at the path-suffixed well-known URL (RFC 9728)", () => {
    expect(protectedResourceMetadataUrl(RESOURCE)).toBe(
      "https://api.example.test/.well-known/oauth-protected-resource/api/mcp",
    );
    expect(protectedResourceMetadataUrl("https://chatgpt.example.test")).toBe(
      "https://chatgpt.example.test/.well-known/oauth-protected-resource",
    );
  });

  it("tells a personal API key apart by its prefix alone", () => {
    expect(hasPersonalApiKeyPrefix("ringee_sk_short")).toBe(true);
    expect(hasPersonalApiKeyPrefix("oat_abc")).toBe(false);
    expect(hasPersonalApiKeyPrefix("eyJhbGciOi.x.y")).toBe(false);
    expect(hasPersonalApiKeyPrefix(null)).toBe(false);
  });
});

describe("ClerkOAuthAccessTokenVerifier — JWT access tokens", () => {
  it("accepts an RFC 9068 access token and maps it to Ringee terms", async () => {
    const token = await sign(
      accessClaims({ aud: [RESOURCE, "https://other.example.test"] }),
    );
    await expect(verifier().verify(token)).resolves.toEqual({
      subject: "user_123",
      clientId: "client_abc",
      scopes: ["openid", "profile", "email"],
      audiences: [RESOURCE, "https://other.example.test"],
      organizations: null,
      expiresAt: new Date((nowSeconds + 3600) * 1000),
      tokenId: "oat_jti_1",
      format: "jwt",
    });
  });

  it("reads the organizations the person granted on the consent screen", async () => {
    const one = await sign(accessClaims({ org_id: "org_a" }));
    expect((await verifier().verify(one)).organizations).toEqual(["org_a"]);

    const several = await sign(
      accessClaims({
        org_id: "org_a",
        granted_orgs: [
          { id: "org_a", name: "Acme" },
          { id: "org_b", name: "Globex" },
        ],
      }),
    );
    expect((await verifier().verify(several)).organizations).toEqual([
      "org_a",
      "org_b",
    ]);
  });

  it("judges expiry again after a slow key fetch", async () => {
    // Expired 4 s before verification starts: inside the 5 s tolerance then,
    // 3 s outside it once the keys arrive.
    let clock = NOW;
    const token = await sign(accessClaims({ exp: nowSeconds - 4 }));
    const slow = verifier({
      now: () => clock,
      jwks: async (header, input) => {
        clock += 4_000;
        return jwks(header, input);
      },
    });
    const error = await rejection(slow.verify(token));
    expect((error as OAuthAccessTokenError).reason).toBe("expired");
  });

  it("accepts the media-type spelling of the access-token type and `scp`", async () => {
    const token = await sign(
      accessClaims({ scp: ["profile"], scope: undefined, aud: RESOURCE }),
      { typ: "application/at+jwt" },
    );
    const verified = await verifier().verify(token);
    expect(verified.scopes).toEqual(["profile"]);
    expect(verified.audiences).toEqual([RESOURCE]);
  });

  it("refuses a Clerk session token: a dashboard session is not an MCP credential", async () => {
    const session = await sign(
      { iss: ISSUER, sub: "user_123", sid: "sess_1", exp: nowSeconds + 60 },
      { typ: "JWT" },
    );
    const error = await rejection(verifier().verify(session));
    expect(error).toBeInstanceOf(OAuthAccessTokenError);
    expect((error as OAuthAccessTokenError).reason).toBe("invalid");
  });

  it("refuses a token without a type header", async () => {
    const untyped = await new SignJWT(accessClaims())
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .sign(privateKey);
    await expect(verifier().verify(untyped)).rejects.toBeInstanceOf(
      OAuthAccessTokenError,
    );
  });

  it("refuses another issuer, a foreign key and an expired token", async () => {
    const foreignIssuer = await sign(
      accessClaims({ iss: "https://evil.example.test" }),
    );
    expect(
      (
        (await rejection(
          verifier().verify(foreignIssuer),
        )) as OAuthAccessTokenError
      ).reason,
    ).toBe("invalid");

    const foreignKey = await sign(accessClaims(), {}, otherPrivateKey);
    expect(
      (
        (await rejection(
          verifier().verify(foreignKey),
        )) as OAuthAccessTokenError
      ).reason,
    ).toBe("invalid");

    const expired = await sign(accessClaims({ exp: nowSeconds - 60 }));
    expect(
      ((await rejection(verifier().verify(expired))) as OAuthAccessTokenError)
        .reason,
    ).toBe("expired");
  });

  it("refuses a token without a subject or expiry", async () => {
    await expect(
      verifier().verify(await sign(accessClaims({ sub: undefined }))),
    ).rejects.toBeInstanceOf(OAuthAccessTokenError);
    await expect(
      verifier().verify(await sign(accessClaims({ exp: undefined }))),
    ).rejects.toBeInstanceOf(OAuthAccessTokenError);
  });

  it("refuses unsigned and symmetric-key tokens (algorithm confusion)", async () => {
    const [header, payload] = (await sign(accessClaims())).split(".");
    const none = `${Buffer.from(JSON.stringify({ alg: "none", typ: "at+jwt", kid: "k1" })).toString("base64url")}.${payload}.`;
    await expect(verifier().verify(none)).rejects.toBeInstanceOf(
      OAuthAccessTokenError,
    );
    const hs256 = await new SignJWT(accessClaims())
      .setProtectedHeader({ alg: "HS256", typ: "at+jwt", kid: "k1" })
      .sign(new TextEncoder().encode("a-shared-secret-of-sufficient-length!!"));
    await expect(verifier().verify(hs256)).rejects.toBeInstanceOf(
      OAuthAccessTokenError,
    );
    expect(header).toBeTruthy();
  });

  it("refuses what is neither a JWT nor an opaque token, and oversized input", async () => {
    for (const token of [
      "",
      "garbage",
      "a.b",
      "ringee_sk_abc",
      "x".repeat(9000),
    ]) {
      const error = await rejection(verifier().verify(token));
      expect(error).toBeInstanceOf(OAuthAccessTokenError);
      expect((error as OAuthAccessTokenError).reason).toBe("malformed");
    }
  });

  it("answers unavailable, not invalid, when the signing keys cannot be fetched", async () => {
    const token = await sign(accessClaims());
    const down = verifier({
      jwks: async () => {
        throw new Error("getaddrinfo ENOTFOUND clerk.example.test");
      },
    });
    await expect(down.verify(token)).rejects.toBeInstanceOf(
      OAuthProviderUnavailableError,
    );
  });

  it("refuses every token when no issuer is configured", async () => {
    const error = await rejection(
      verifier({ issuer: null }).verify(await sign(accessClaims())),
    );
    expect((error as OAuthAccessTokenError).reason).toBe("unsupported");
  });

  it("matches an issuer configured with trailing slashes", async () => {
    const slashed = verifier({ issuer: `${ISSUER}//` });
    expect(slashed.issuer).toBe(ISSUER);
    await expect(
      slashed.verify(await sign(accessClaims())),
    ).resolves.toMatchObject({ subject: "user_123" });
  });

  it("trims the issuer in linear time on a long run of slashes", () => {
    const started = Date.now();
    verifier({ issuer: `x${"/".repeat(100_000)}x` });
    // The old /\/+$/ took seconds here (CodeQL js/polynomial-redos).
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe("ClerkOAuthAccessTokenVerifier — opaque access tokens", () => {
  const verifyBody = (overrides: Record<string, unknown> = {}) => ({
    object: "clerk_idp_oauth_access_token",
    id: "oat_id_1",
    client_id: "client_old",
    subject: "user_123",
    scopes: ["profile", "email"],
    revoked: false,
    expired: false,
    expiration: NOW + 3_600_000,
    aud: [RESOURCE],
    ...overrides,
  });
  const respond = (status: number, body: unknown = {}) =>
    vi.fn(async () => new Response(JSON.stringify(body), { status }));

  it("asks Clerk's Backend API with the secret key and reads the audience", async () => {
    const fetch = respond(200, verifyBody());
    const verified = await verifier({ fetch }).verify("oat_valid");
    expect(verified).toEqual({
      subject: "user_123",
      clientId: "client_old",
      scopes: ["profile", "email"],
      audiences: [RESOURCE],
      organizations: null,
      expiresAt: new Date(NOW + 3_600_000),
      tokenId: "oat_id_1",
      format: "opaque",
    });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      "https://api.clerk.com/v1/oauth_applications/access_tokens/verify",
    );
    expect((init.headers as Record<string, string>).Authorization).toBe(
      "Bearer sk_test_secret",
    );
    expect(JSON.parse(init.body as string)).toEqual({
      access_token: "oat_valid",
    });
  });

  it("reads granted organizations from the verify response", async () => {
    const fetch = respond(
      200,
      verifyBody({
        org_id: "org_a",
        granted_orgs: [{ id: "org_a" }, { id: "org_b" }],
      }),
    );
    expect(
      (await verifier({ fetch }).verify("oat_orgs")).organizations,
    ).toEqual(["org_a", "org_b"]);
  });

  it("reuses a verdict briefly instead of asking Clerk on every request", async () => {
    const fetch = respond(200, verifyBody());
    const instance = verifier({ fetch });
    await instance.verify("oat_valid");
    await instance.verify("oat_valid");
    expect(fetch).toHaveBeenCalledTimes(1);

    const refused = respond(404);
    const other = verifier({ fetch: refused });
    await expect(other.verify("oat_unknown")).rejects.toBeInstanceOf(
      OAuthAccessTokenError,
    );
    await expect(other.verify("oat_unknown")).rejects.toBeInstanceOf(
      OAuthAccessTokenError,
    );
    expect(refused).toHaveBeenCalledTimes(1);
  });

  it("refuses an unknown, revoked or expired token", async () => {
    expect(
      (
        (await rejection(
          verifier({ fetch: respond(404) }).verify("oat_a"),
        )) as OAuthAccessTokenError
      ).reason,
    ).toBe("invalid");
    expect(
      (
        (await rejection(
          verifier({
            fetch: respond(200, verifyBody({ revoked: true })),
          }).verify("oat_b"),
        )) as OAuthAccessTokenError
      ).reason,
    ).toBe("revoked");
    expect(
      (
        (await rejection(
          verifier({
            fetch: respond(200, verifyBody({ expired: true })),
          }).verify("oat_c"),
        )) as OAuthAccessTokenError
      ).reason,
    ).toBe("expired");
    expect(
      (
        (await rejection(
          verifier({
            fetch: respond(200, verifyBody({ expiration: NOW - 60_000 })),
          }).verify("oat_d"),
        )) as OAuthAccessTokenError
      ).reason,
    ).toBe("expired");
    expect(
      (
        (await rejection(
          verifier({ fetch: respond(200, verifyBody({ subject: "" })) }).verify(
            "oat_e",
          ),
        )) as OAuthAccessTokenError
      ).reason,
    ).toBe("invalid");
  });

  it("answers unavailable when Clerk refuses our secret, is down or unreachable", async () => {
    for (const fetch of [
      respond(401),
      respond(429),
      respond(503),
      vi.fn(async () => {
        throw new TypeError("fetch failed");
      }),
    ]) {
      await expect(
        verifier({ fetch: fetch as unknown as typeof globalThis.fetch }).verify(
          "oat_x",
        ),
      ).rejects.toBeInstanceOf(OAuthProviderUnavailableError);
    }
  });

  it("refuses opaque tokens when no secret key is configured", async () => {
    const fetch = respond(200, verifyBody());
    const error = await rejection(
      verifier({ secretKey: null, fetch }).verify("oat_valid"),
    );
    expect((error as OAuthAccessTokenError).reason).toBe("unsupported");
    expect(fetch).not.toHaveBeenCalled();
  });
});
