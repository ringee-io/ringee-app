/// <reference types="node" />
import "reflect-metadata";
import assert from "node:assert/strict";
import { it } from "node:test";
import type { Request, Response } from "express";
import { McpChatgptController } from "./mcp.chatgpt.controller";

it("requires current Ringee membership when a Clerk session selects an organization", async () => {
  const calls: unknown[][] = [];
  let role: string | null = "org:member";
  const controller = new McpChatgptController(
    {
      openSseSession: async (...args: unknown[]) => calls.push(args),
      handlePostMessage: async (...args: unknown[]) => calls.push(args),
    } as never,
    {
      getCachedByClerkId: async () => ({ id: "user-1" }),
    } as never,
    {
      getByClerkId: async () => ({ id: "org-1" }),
      getMemberRole: async (userId: string, organizationId: string) => {
        assert.deepEqual([userId, organizationId], ["user-1", "org-1"]);
        return role;
      },
    } as never,
  );
  const request = {
    auth: () => ({
      isAuthenticated: true,
      tokenType: "session_token",
      userId: "clerk-user-1",
      orgId: "clerk-org-1",
      orgRole: "org:admin",
    }),
  } as unknown as Request;
  const statuses: number[] = [];
  const challenges: string[] = [];
  const response = {
    setHeader: (name: string, value: string) => {
      assert.equal(name, "WWW-Authenticate");
      challenges.push(value);
    },
    status(code: number) {
      statuses.push(code);
      return this;
    },
    json: () => undefined,
  } as unknown as Response;

  await controller.sse(request, response);
  assert.deepEqual(calls, [
    [
      { userId: "user-1", organizationId: "org-1" },
      "/api/mcp/chatgpt/messages",
      response,
      { authMethod: "oauth" },
      "org:member",
    ],
  ]);

  role = null;
  await controller.messages("session-1", request, response, {});
  await controller.sse(request, response);
  assert.equal(calls.length, 1);
  assert.deepEqual(statuses, [401, 401]);
  assert.equal(challenges.length, 2);
  assert.ok(challenges.every((challenge) => challenge.startsWith("Bearer ")));
});
