/// <reference types="node" />
import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { UserRepository } from "./user.repository";

function build(existing: { id: string } | null = null) {
  const written: Array<Record<string, unknown>> = [];
  const write = async ({ data }: { data: Record<string, unknown> }) => {
    written.push(data);
    return { id: "user-1", emails: [] };
  };
  const repository = new UserRepository(
    {
      user: { findFirst: async () => existing, create: write, update: write },
    } as never,
    {} as never,
  );
  repository.registerToNewsletter = async () => undefined;
  return { repository, written };
}

const clerkUser = (privateMetadata: Record<string, unknown>) =>
  ({
    id: "user_clerk_1",
    firstName: "Mordechai",
    lastName: "Luria",
    phoneNumbers: [],
    emailAddresses: [],
    privateMetadata,
  }) as never;

describe("UserRepository.syncFromClerkUser", () => {
  it("creates the row without the phone requirement when its login says so", async () => {
    const { repository, written } = build();
    await repository.syncFromClerkUser(clerkUser({ phoneRequired: false }));
    assert.equal(written[0].phoneRequired, false);
  });

  it("leaves everybody else to the schema's default", async () => {
    for (const metadata of [{}, { phoneRequired: true }]) {
      const { repository, written } = build();
      await repository.syncFromClerkUser(clerkUser(metadata));
      assert.ok(!("phoneRequired" in written[0]));
    }
  });

  it("never undoes what the backoffice set afterwards", async () => {
    const { repository, written } = build({ id: "user-1" });
    await repository.syncFromClerkUser(clerkUser({ phoneRequired: false }));
    assert.ok(!("phoneRequired" in written[0]));
  });
});
