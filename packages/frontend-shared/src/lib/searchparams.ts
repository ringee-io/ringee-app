import {
  createSearchParamsCache,
  createSerializer,
  parseAsInteger,
  parseAsString,
  parseAsJson,
  parseAsStringEnum,
  parseAsArrayOf,
} from "nuqs/server";

export const searchParams = {
  page: parseAsInteger.withDefault(1),
  perPage: parseAsInteger.withDefault(10),
  name: parseAsString,
  gender: parseAsString,
  category: parseAsString,
  sort: parseAsJson<Array<{ id: string; desc: boolean }>>(
    (value): Array<{ id: string; desc: boolean }> | null => {
      if (Array.isArray(value))
        return value as Array<{ id: string; desc: boolean }>;
      return null;
    },
  ).withDefault([]),
  search: parseAsString,
  tab: parseAsString.withDefault(""),
  country: parseAsString.withDefault("US"),
  areaCode: parseAsString,
  countryCode: parseAsString.withDefault("US"),
  numberType: parseAsStringEnum(["local", "toll_free", "mobile"]).withDefault(
    "local",
  ),
  features: parseAsArrayOf(parseAsString).withDefault([]),
  // Date filters for recordings
  dateFrom: parseAsString,
  dateTo: parseAsString,
  // Admin member filter (history / recordings) — DB userId
  memberId: parseAsString,
  // Call history: who handled the call — an AI voice agent's id, "any" or
  // "none" (people only)
  agentId: parseAsString,
  // Tag filtering for contacts
  tags: parseAsArrayOf(parseAsString).withDefault([]),
  // Disposition filtering inside a contact list (the breakdown's keys)
  disposition: parseAsArrayOf(parseAsString).withDefault([]),
  // advanced filter
  // filters: getFiltersStateParser().withDefault([]),
  // joinOperator: parseAsStringEnum(['and', 'or']).withDefault('and')
};

export const searchParamsCache = createSearchParamsCache(searchParams);
export const serialize = createSerializer(searchParams);
