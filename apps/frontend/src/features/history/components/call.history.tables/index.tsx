'use client';

import * as React from 'react';
import { DataTable } from '@ringee/frontend-shared/components/ui/table/data-table';
import { DataTableViewOptions } from '@ringee/frontend-shared/components/ui/table/data-table-view-options';
import { DataTableFacetedFilter } from '@ringee/frontend-shared/components/ui/table/data-table-faceted-filter';
import { useDataTable } from '@ringee/frontend-shared/hooks/use-data-table';
import { ColumnDef } from '@tanstack/react-table';
import { parseAsInteger, useQueryState } from 'nuqs';
import { useTranslations } from 'next-intl';
import { DateRangeFilter } from '@/components/date-range-filter';
import { useMemberFilterColumn } from '@/components/use-member-filter-column';
import { CallHistoryDetailDialog } from '../call-history-detail-dialog';
import { useAgentFilterColumn } from './use-agent-filter-column';

interface CallTableParams<TData, TValue> {
  data: TData[];
  totalItems: number;
  columns: ColumnDef<TData, TValue>[];
}
export function CallTable<TData, TValue>({
  data,
  totalItems,
  columns
}: CallTableParams<TData, TValue>) {
  const [pageSize] = useQueryState('perPage', parseAsInteger.withDefault(10));
  const t = useTranslations('common.memberFilter');
  const tAgent = useTranslations('calls.history.agentFilter');

  const pageCount = Math.ceil(totalItems / pageSize);

  // Admin-only "Member" faceted filter (hidden filter-only column). Members and
  // freelancers don't get the column; the date filter below is for everyone.
  const { column: memberColumn, options: memberOptions } =
    useMemberFilterColumn<TData>();
  // Who handled the call — an AI voice agent or people — for everyone who
  // has agent calls to look at, not only admins.
  const { column: agentColumn, options: agentOptions } =
    useAgentFilterColumn<TData>();
  const tableColumns = React.useMemo(
    () => [
      ...columns,
      ...(memberColumn ? [memberColumn as ColumnDef<TData, TValue>] : []),
      agentColumn as ColumnDef<TData, TValue>
    ],
    [agentColumn, columns, memberColumn]
  );

  const { table } = useDataTable({
    data,
    columns: tableColumns,
    pageCount: pageCount,
    shallow: false,
    debounceMs: 500,
    initialState: {
      columnVisibility: { memberId: false, agentId: false },
      columnPinning: { right: ['actions'] }
    }
  });

  const memberTableColumn = memberColumn
    ? table.getColumn('memberId')
    : undefined;
  const agentTableColumn = table.getColumn('agentId');
  // Shown once there are agents to offer, or while a link's filter is on.
  const showAgentFilter =
    !!agentTableColumn &&
    (agentOptions.length > 0 || agentTableColumn.getIsFiltered());

  return (
    <>
      <CallHistoryDetailDialog />
      <DataTable table={table}>
        <div className='flex w-full items-center justify-between gap-2 p-1'>
          <div className='flex flex-1 flex-wrap items-center gap-2'>
            <DateRangeFilter />
            {memberTableColumn && (
              <DataTableFacetedFilter
                column={memberTableColumn}
                title={t('member')}
                options={memberOptions}
              />
            )}
            {showAgentFilter && (
              <DataTableFacetedFilter
                column={agentTableColumn}
                title={tAgent('label')}
                options={agentOptions}
              />
            )}
          </div>
          <div className='flex items-center gap-2'>
            <DataTableViewOptions table={table} />
          </div>
        </div>
      </DataTable>
    </>
  );
}
