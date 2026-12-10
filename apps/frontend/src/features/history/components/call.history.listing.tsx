import { searchParamsCache } from '@ringee/frontend-shared/lib/searchparams';
import { CallTable } from './call.history.tables';
import { columns } from './call.history.tables/columns';
import { apiServer } from '@ringee/frontend-shared/lib/api.server';

type CallListingPage = {};

/** `any`, `none` or an agent's UUID: what `/telephony/calls` takes. */
const AGENT_FILTER =
  /^(any|none|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export default async function CallListingPage({}: CallListingPage) {
  const page = searchParamsCache.get('page');
  const search = searchParamsCache.get('name');
  const pageLimit = searchParamsCache.get('perPage');
  const dateFrom = searchParamsCache.get('dateFrom');
  const dateTo = searchParamsCache.get('dateTo');
  const memberId = searchParamsCache.get('memberId');
  const agentId = searchParamsCache.get('agentId');

  const params = new URLSearchParams();
  params.set('page', String(page));
  params.set('limit', String(pageLimit));
  if (search) params.set('search', search);
  if (dateFrom) params.set('dateFrom', dateFrom);
  if (dateTo) params.set('dateTo', dateTo);
  // Admin member filter — the backend re-applies role scoping (members are
  // always pinned to themselves regardless of this value, freelancers see all
  // their own calls). `/telephony/calls` reads the member id as `userId`.
  if (memberId) params.set('userId', memberId);
  // Who handled the call: one AI voice agent, any of them ("any") or only
  // people ("none"). A value that is none of them (an old link) is dropped
  // rather than failing the page.
  if (agentId && AGENT_FILTER.test(agentId)) params.set('agentId', agentId);

  const data = await apiServer.get(`/telephony/calls?${params.toString()}`);

  const totalCalls = data.total;
  const calls: any[] = data.data;

  return <CallTable data={calls} totalItems={totalCalls} columns={columns} />;
}
