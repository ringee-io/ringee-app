/** Types for parity-coverage.mjs (read by the TypeScript docs generator). */
export type Mark =
  | "ok"
  | "partial"
  | "missing"
  | "deferred"
  | "excluded"
  | "n/a";
export type ManifestInterface = "public" | "cli" | "mcp";

export interface ManifestCell {
  mark: Mark;
  names?: string[];
  note?: string;
}

export interface ManifestOperation {
  id: string;
  resource: string;
  operation: string;
  public: ManifestCell;
  cli: ManifestCell;
  mcp: ManifestCell;
  service: string;
  status: string;
  sensitive: boolean;
  oneImplementation: boolean;
  action: string;
}

export interface InterfaceCoverage {
  interface: string;
  eligible: number;
  available: number;
  consistent: number;
  missing: number;
  deferred: number;
  excluded: number;
  availability: string;
  consistency: string;
  availabilityIncludingDeferred: string;
}

export interface OverallCoverage {
  operations: number;
  eligibleNow: number;
  pairsEligible: number;
  pairsAvailable: number;
  pairsConsistent: number;
  availableEverywhereEligible: number;
  consistentEverywhereEligible: number;
  eligibleOnAllThree: number;
  availableOnAllThree: number;
  consistentOnAllThree: number;
  availableOps: number;
  oneImplementation: number;
  excludedEverywhere: number;
  deferredEverywhere: number;
  sensitive: number;
  statusTotals: Record<string, number>;
}

export const INTERFACES: ManifestInterface[];
export const LABEL: Record<ManifestInterface, string>;
export function percent(part: number, whole: number): string;
export function computeCoverage(operations: ManifestOperation[]): {
  perInterface: InterfaceCoverage[];
  overall: OverallCoverage;
};
