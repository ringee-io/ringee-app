import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CallOutcome } from "@prisma/client";
import { ContactRepository } from "./contact.repository";

describe("contacts-by-outcome call scoping (DP-101 / D-05)", () => {
  for (const match of ["any", "last"] as const) {
    for (const organizationId of ["org", null]) {
      for (const memberUserId of ["caller", undefined]) {
        it(`${match}: scopes both qualification and the returned last call (${organizationId ?? "personal"}, ${memberUserId ?? "all"})`, async () => {
          const queries: Array<{ model: string; query: any }> = [];
          const repo = new ContactRepository({
            call: {
              findMany: async (query: unknown) => {
                queries.push({ model: "call", query });
                return [{ contactId: "contact", outcome: CallOutcome.sale }];
              },
            },
            contact: {
              count: async (query: unknown) => {
                queries.push({ model: "count", query });
                return 0;
              },
              findMany: async (query: unknown) => {
                queries.push({ model: "contact", query });
                return [];
              },
            },
          } as never);
          await repo.listByCallOutcome(
            { userId: "caller", organizationId },
            { outcomes: [CallOutcome.sale], match, memberUserId },
          );
          const expectedCalls = organizationId
            ? {
                organizationId,
                ...(memberUserId ? { userId: memberUserId } : {}),
              }
            : { userId: "caller", organizationId: null };
          const list = queries.find((q) => q.model === "contact")!.query;
          assert.deepEqual(list.include.calls.where, expectedCalls);
          assert.equal(list.where.organizationId, organizationId);
          if (match === "any")
            assert.deepEqual(list.where.calls.some, {
              ...expectedCalls,
              outcome: { in: [CallOutcome.sale] },
            });
          else {
            const where = queries.find((q) => q.model === "call")!.query.where;
            assert.deepEqual(where, {
              ...expectedCalls,
              contact: {
                is: {
                  ...(organizationId
                    ? { organizationId }
                    : { userId: "caller", organizationId: null }),
                  deletedAt: null,
                  doNotCall: false,
                  unsubscribed: false,
                },
              },
            });
          }
        });
      }
    }
  }
});
