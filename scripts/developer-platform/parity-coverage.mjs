/**
 * Parity coverage of a manifest's operations — the arithmetic behind the
 * tables of docs/developer-platform/PARITY-MATRIX.md. Shared by
 * `parity-report.mjs` and the catalog's documentation generator
 * (packages/agent/src/contracts/docs.ts), so both count the same way.
 *
 * A cell's `mark` is one of ok, partial, missing, deferred, excluded, n/a.
 */
export const INTERFACES = ["public", "cli", "mcp"];
export const LABEL = { public: "Public API", cli: "CLI", mcp: "MCP" };
const ELIGIBLE = new Set(["ok", "partial", "missing"]);
const AVAILABLE = new Set(["ok", "partial"]);

export const percent = (part, whole) =>
  whole === 0 ? "—" : `${((part / whole) * 100).toFixed(1)}%`;

export function computeCoverage(operations) {
  const count = (predicate) => operations.filter(predicate).length;

  const perInterface = INTERFACES.map((iface) => {
    const marks = operations.map((o) => o[iface].mark);
    const n = (mark) => marks.filter((m) => m === mark).length;
    const eligible = marks.filter((m) => ELIGIBLE.has(m)).length;
    const available = marks.filter((m) => AVAILABLE.has(m)).length;
    return {
      interface: LABEL[iface],
      eligible,
      available,
      consistent: n("ok"),
      missing: n("missing"),
      deferred: n("deferred"),
      excluded: n("excluded"),
      availability: percent(available, eligible),
      consistency: percent(n("ok"), eligible),
      availabilityIncludingDeferred: percent(
        available,
        eligible + n("deferred"),
      ),
    };
  });

  const eligibleOn = (o) => INTERFACES.filter((i) => ELIGIBLE.has(o[i].mark));
  const eligibleOps = operations.filter((o) => eligibleOn(o).length > 0);
  const pairs = eligibleOps.flatMap((o) => eligibleOn(o).map((i) => o[i].mark));
  const onAllThree = operations.filter((o) => eligibleOn(o).length === 3);
  const availableOps = operations.filter((o) =>
    INTERFACES.some((i) => AVAILABLE.has(o[i].mark)),
  );
  const statusTotals = {};
  for (const o of operations) {
    statusTotals[o.status] = (statusTotals[o.status] ?? 0) + 1;
  }

  const overall = {
    operations: operations.length,
    eligibleNow: eligibleOps.length,
    pairsEligible: pairs.length,
    pairsAvailable: pairs.filter((m) => AVAILABLE.has(m)).length,
    pairsConsistent: pairs.filter((m) => m === "ok").length,
    availableEverywhereEligible: eligibleOps.filter((o) =>
      eligibleOn(o).every((i) => AVAILABLE.has(o[i].mark)),
    ).length,
    consistentEverywhereEligible: eligibleOps.filter((o) =>
      eligibleOn(o).every((i) => o[i].mark === "ok"),
    ).length,
    eligibleOnAllThree: onAllThree.length,
    availableOnAllThree: onAllThree.filter((o) =>
      INTERFACES.every((i) => AVAILABLE.has(o[i].mark)),
    ).length,
    consistentOnAllThree: onAllThree.filter((o) =>
      INTERFACES.every((i) => o[i].mark === "ok"),
    ).length,
    availableOps: availableOps.length,
    oneImplementation: availableOps.filter((o) => o.oneImplementation).length,
    excludedEverywhere: count((o) =>
      INTERFACES.every((i) => o[i].mark === "excluded"),
    ),
    // Deferred wherever it is not excluded (EV-1 and EV-2 are deferred on the
    // Public API and excluded on the other two), as PARITY-MATRIX.md counts it.
    deferredEverywhere: count((o) => {
      const open = INTERFACES.map((i) => o[i].mark).filter(
        (mark) => mark !== "excluded" && mark !== "n/a",
      );
      return open.length > 0 && open.every((mark) => mark === "deferred");
    }),
    sensitive: count((o) => o.sensitive),
    statusTotals,
  };
  return { perInterface, overall };
}
