import { notFound } from 'next/navigation';
import { unstable_noStore as noStore } from 'next/cache';
import { Separator } from '@ringee/frontend-shared/components/ui/separator';
import { apiServer } from '@ringee/frontend-shared/lib/api.server';
import { searchParamsCache } from '@ringee/frontend-shared/lib/searchparams';
import type {
  ContactList,
  ContactListContact,
  ContactListDispositionBreakdown,
  Paged
} from '../types';
import { ListContactsTable } from './list-contacts-table';
import { ListDetailHeader } from './list-detail-header';
import { ListsLoadError } from './lists-load-error';

/**
 * One list, how its contacts stand by disposition, and a page of them. A list
 * the caller may not see answers 404, exactly like a missing one (LIST-001),
 * and renders as not found.
 */
export default async function ListDetailServer({ listId }: { listId: string }) {
  noStore();

  const search = searchParamsCache.get('name');
  const dispositions = searchParamsCache.get('disposition');
  const params = new URLSearchParams({
    page: String(searchParamsCache.get('page')),
    limit: String(searchParamsCache.get('perPage'))
  });
  if (search) params.set('search', search);
  if (dispositions.length > 0) {
    params.set('disposition', dispositions.join(','));
  }

  let list: ContactList;
  let contacts: Paged<ContactListContact>;
  let breakdown: ContactListDispositionBreakdown | null;
  try {
    [list, contacts, breakdown] = await Promise.all([
      apiServer.get<ContactList>(`/contact-lists/${listId}`),
      apiServer.get<Paged<ContactListContact>>(
        `/contact-lists/${listId}/contacts?${params.toString()}`
      ),
      // The counts are a summary: without them the contacts still show.
      apiServer
        .get<ContactListDispositionBreakdown>(
          `/contact-lists/${listId}/dispositions`
        )
        .catch(() => null)
    ]);
  } catch (error) {
    const status = (error as { status?: number })?.status;
    // 400 is a malformed id in the URL.
    if (status === 404 || status === 400) notFound();
    return <ListsLoadError />;
  }

  return (
    <div className='flex flex-1 flex-col space-y-4'>
      <ListDetailHeader list={list} />
      <Separator />
      <ListContactsTable
        list={list}
        data={contacts.data}
        totalItems={contacts.meta.total}
        breakdown={breakdown}
        searching={!!search || dispositions.length > 0}
      />
    </div>
  );
}
