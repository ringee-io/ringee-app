import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Prisma } from "@prisma/client";
import { DNCEntryRepository } from "./dnc-entry.repository";

/** A repository over a client that records its raw queries. */
function recording(rows: Array<{ id: string }>) {
  const queries: Prisma.Sql[] = [];
  const exact: unknown[] = [];
  const prisma = {
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      queries.push(Prisma.sql(strings, ...values));
      return rows;
    },
    dNCEntry: {
      count: async (args: unknown) => {
        exact.push(args);
        return 1;
      },
    },
  };
  return { repo: new DNCEntryRepository(prisma as never), queries, exact };
}

describe("DNCEntryRepository.isListedInAnySpelling", () => {
  it("looks for a North American number with and without its country code, in the organization's list only", async () => {
    const { repo, queries } = recording([{ id: "entry-1" }]);

    const listed = await repo.isListedInAnySpelling(
      { userId: "user-1", organizationId: "org-1" },
      "+12125550001",
    );

    assert.equal(listed, true);
    const [query] = queries;
    assert.match(query.text, /d\."organizationId" = \$1::uuid/);
    assert.doesNotMatch(query.text, /"userId"/);
    // Digits only: `12125550001`, `1 (212) 555-0001` and `+1 212…` all match.
    assert.match(
      query.text,
      /regexp_replace\(d\."phoneNumber", '\[\^0-9\]', '', 'g'\) IN \(\$2,\$3\)/,
    );
    assert.deepEqual(query.values, ["org-1", "12125550001", "2125550001"]);
  });

  it("keeps a personal list to its owner, and other countries to their full number", async () => {
    const { repo, queries } = recording([]);

    const listed = await repo.isListedInAnySpelling(
      { userId: "user-1", organizationId: null },
      "+34600123456",
    );

    assert.equal(listed, false);
    const [query] = queries;
    assert.match(
      query.text,
      /d\."organizationId" IS NULL AND d\."userId" = \$1::uuid/,
    );
    assert.deepEqual(query.values, ["user-1", "34600123456"]);
  });

  it("falls back to the exact match for a value that is not a complete number", async () => {
    const { repo, queries, exact } = recording([]);

    assert.equal(
      await repo.isListedInAnySpelling(
        { userId: "user-1", organizationId: "org-1" },
        "invalid",
      ),
      true,
    );
    assert.equal(queries.length, 0);
    assert.deepEqual(exact, [
      { where: { organizationId: "org-1", phoneNumber: "invalid" } },
    ]);
  });
});

it("bulk insertion returns only the rows PostgreSQL inserted, with duplicate skipping (DP-106)", async () => {
  const inserted = [{ id: "new-row", phoneNumber: "+12125550100" }];
  const queries: unknown[] = [];
  const repo = new DNCEntryRepository({
    dNCEntry: {
      createManyAndReturn: async (query: unknown) => {
        queries.push(query);
        return inserted;
      },
    },
  } as never);
  const input = [
    {
      userId: "caller",
      organizationId: "org",
      phoneNumber: "+12125550100",
      source: "mcp",
    },
  ];
  assert.equal(await repo.createManyAndReturn(input), inserted);
  assert.deepEqual(queries, [
    {
      data: [{ ...input[0], reason: undefined, addedByUserId: undefined }],
      skipDuplicates: true,
    },
  ]);
  assert.deepEqual(await repo.createManyAndReturn([]), []);
  assert.equal(queries.length, 1);
});
