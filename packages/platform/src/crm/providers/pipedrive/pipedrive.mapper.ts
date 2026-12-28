import { CrmError } from "../../errors";
import { safeHttpUrl } from "../../html";
import type {
  CrmCallLogInput,
  CrmCompanySyncResult,
  CrmContactSyncResult,
  CrmRecordRef,
} from "../../types";

export type PipedriveId = number | string;

type LabeledValue = { value: string; primary?: boolean };

export type PipedrivePerson = {
  id: number;
  name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  job_title?: string | null;
  phones?: LabeledValue[] | null;
  emails?: LabeledValue[] | null;
  owner_id?: number | null;
  org_id?: number | null;
  custom_fields?: Record<string, unknown> | null;
};

export type PipedriveOrganization = {
  id: number;
  name: string;
  website?: string | null;
  industry?: number | { id: number; label: string } | null;
  employee_count?: number | null;
  custom_fields?: Record<string, unknown> | null;
};

export function pipedriveNumericId(value: unknown): number {
  const id =
    typeof value === "string" && /^\d{1,16}$/.test(value)
      ? Number(value)
      : value;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1) {
    throw new CrmError("VALIDATION", false, "invalid Pipedrive record id");
  }
  return id;
}

export function pipedriveRef(
  id: PipedriveId,
  externalType: CrmRecordRef["externalType"],
): CrmRecordRef {
  return { externalId: String(pipedriveNumericId(id)), externalType };
}

export function pipedriveAssociation(records: CrmRecordRef[]): {
  person_id?: number;
  org_id?: number;
} {
  const person = records.find((record) => record.externalType === "person");
  const company = records.find((record) => record.externalType === "company");
  return {
    ...(person ? { person_id: pipedriveNumericId(person.externalId) } : {}),
    ...(company ? { org_id: pipedriveNumericId(company.externalId) } : {}),
  };
}

export function pipedriveRecord(records: CrmRecordRef[]): CrmRecordRef {
  const record =
    records.find((item) => item.externalType === "person") ??
    records.find((item) => item.externalType === "company");
  if (!record) {
    throw new CrmError(
      "VALIDATION",
      false,
      "Pipedrive activity requires a linked person or organization",
    );
  }
  return record;
}

export function pipedriveValues(
  values: LabeledValue[] | null | undefined,
): string[] {
  return [...(values ?? [])]
    .sort((a, b) => Number(Boolean(b.primary)) - Number(Boolean(a.primary)))
    .map(({ value }) => value.trim())
    .filter(Boolean);
}

export function mapPipedrivePerson(
  item: PipedrivePerson,
  campaignFieldCode?: string,
): CrmContactSyncResult {
  const fields = { ...item.custom_fields };
  if (campaignFieldCode && fields[campaignFieldCode] != null) {
    fields.campaign = fields[campaignFieldCode];
  }
  return {
    contact: pipedriveRef(item.id, "person"),
    phones: pipedriveValues(item.phones),
    emails: pipedriveValues(item.emails),
    firstName: item.first_name ?? null,
    lastName: item.last_name ?? null,
    displayName: item.name ?? null,
    jobTitle: item.job_title ?? null,
    owner: item.owner_id
      ? { externalId: String(item.owner_id), name: null, email: null }
      : null,
    company: item.org_id ? pipedriveRef(item.org_id, "company") : null,
    customFields: fields,
    raw: item,
  };
}

export function pipedriveDomain(
  value: string | null | undefined,
): string | null {
  if (!value?.trim()) return null;
  const website = safeHttpUrl(
    value.includes("://") ? value : `https://${value.trim()}`,
  );
  return website ? new URL(website).hostname.replace(/^www\./, "") : null;
}

export function mapPipedriveOrganization(
  item: PipedriveOrganization,
): CrmCompanySyncResult {
  return {
    company: pipedriveRef(item.id, "company"),
    name: item.name,
    domain: pipedriveDomain(item.website),
    industry:
      typeof item.industry === "object" ? (item.industry?.label ?? null) : null,
    size: item.employee_count == null ? null : String(item.employee_count),
    phone: null,
    website: item.website ?? null,
    customFields: item.custom_fields ?? {},
    raw: item,
  };
}

export function pipedriveOutcome(input: CrmCallLogInput): string {
  if (input.outcome === "wrong_number") return "wrong_number";
  if (input.outcome === "no_answer" || input.answered === false)
    return "no_answer";
  return "connected";
}
