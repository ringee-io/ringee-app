/// <reference types="node" />
import "reflect-metadata";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { apiConfiguration } from "@ringee/configuration";
import { WellKnownController } from "../api/routes/well-known.controller";
import { McpOAuthMetadata } from "./mcp-oauth.metadata";

type Config = typeof apiConfiguration & Record<string, unknown>;
const config = apiConfiguration as Config;
const KEYS = [
  "BACKEND_URL",
  "MCP_OAUTH_AUTHORIZATION_SERVERS",
  "MCP_OAUTH_SCOPES",
  "MCP_OAUTH_CHATGPT_RESOURCES",
] as const;
let saved: Record<string, unknown> = {};

beforeEach(() => {
  saved = Object.fromEntries(KEYS.map((key) => [key, config[key]]));
  config.BACKEND_URL = "https://api.example.test/";
  config.MCP_OAUTH_AUTHORIZATION_SERVERS = undefined;
  config.MCP_OAUTH_SCOPES = undefined;
  config.MCP_OAUTH_CHATGPT_RESOURCES = undefined;
});
afterEach(() => {
  for (const key of KEYS) config[key] = saved[key] as never;
});

const metadata = (issuer: string | null = "https://clerk.example.test") =>
  new McpOAuthMetadata({ oauthIssuer: issuer } as never);

describe("McpOAuthMetadata (MCP-010)", () => {
  it("names the canonical endpoint as the resource and Clerk as its authorization server", () => {
    const oauth = metadata();
    assert.equal(oauth.resource, "https://api.example.test/api/mcp");
    assert.equal(oauth.chatgptAppResource, "https://chatgpt.example.test/mcp");
    assert.deepEqual(oauth.document(oauth.resource), {
      resource: "https://api.example.test/api/mcp",
      authorization_servers: ["https://clerk.example.test"],
      scopes_supported: ["openid", "profile", "email"],
      bearer_methods_supported: ["header"],
      resource_name: "Ringee",
    });
  });

  it("points the challenge at the path-suffixed metadata (RFC 9728)", () => {
    const oauth = metadata();
    assert.equal(
      oauth.challenge(oauth.resource),
      'Bearer realm="Ringee", resource_metadata="https://api.example.test/.well-known/oauth-protected-resource/api/mcp", scope="openid profile email"',
    );
    assert.equal(
      oauth.challenge(oauth.resource, 'Bad "token"\r\n'),
      'Bearer realm="Ringee", resource_metadata="https://api.example.test/.well-known/oauth-protected-resource/api/mcp", scope="openid profile email", error="invalid_token", error_description="Bad token"',
    );
  });

  it("never advertises offline_access and honors configured overrides", () => {
    config.MCP_OAUTH_SCOPES = "profile, email offline_access";
    config.MCP_OAUTH_AUTHORIZATION_SERVERS = "https://auth.example.test/ ";
    const oauth = metadata();
    assert.deepEqual(oauth.scopes, ["profile", "email"]);
    assert.deepEqual(oauth.authorizationServers, ["https://auth.example.test"]);
  });

  it("challenges without a sign-in pointer when there is no resource to name", () => {
    const oauth = metadata();
    assert.equal(oauth.challenge(null), 'Bearer realm="Ringee"');
    config.BACKEND_URL = "https://backend.example.test";
    assert.equal(oauth.chatgptAppResource, null);
  });

  it("offers no OAuth sign-in when no authorization server is configured", () => {
    const oauth = metadata(null);
    assert.equal(oauth.oauthOffered, false);
    assert.equal(oauth.challenge(oauth.resource), 'Bearer realm="Ringee"');
    assert.equal(
      oauth.challenge(oauth.resource, "Invalid API key"),
      'Bearer realm="Ringee", error="invalid_token", error_description="Invalid API key"',
    );
  });

  it("names the ChatGPT app's own server beside the API host, or as configured", () => {
    assert.deepEqual(metadata().chatgptAppResources, [
      "https://chatgpt.example.test/mcp",
      "https://chatgpt.example.test",
    ]);
    config.BACKEND_URL = "https://backend.example.test";
    assert.deepEqual(metadata().chatgptAppResources, []);
    config.MCP_OAUTH_CHATGPT_RESOURCES =
      "https://assistant.example.test/mcp, https://assistant.example.test";
    assert.deepEqual(metadata().chatgptAppResources, [
      "https://assistant.example.test/mcp",
      "https://assistant.example.test",
    ]);
  });

  it("is served at the origin root, both path-suffixed and plain", () => {
    const controller = new WellKnownController(metadata());
    const expected = metadata().document("https://api.example.test/api/mcp");
    assert.deepEqual(controller.mcpProtectedResource(), expected);
    assert.deepEqual(controller.rootProtectedResource(), expected);
  });
});
