'use client';

import * as React from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import type { Option } from '@ringee/frontend-shared/types/data-table';
import { useApi } from '@ringee/frontend-shared/hooks/use.api';
import { useTranslations } from 'next-intl';

/**
 * The call history's "AI voice agent" filter (column id `agentId`, hidden and
 * filter only): one agent's calls, every agent's (`any`) or only people's
 * (`none`), so a workspace measures its agents the way it measures its
 * people. The agents offered are the ones in the calls the viewer may see — a
 * member's own (CALL-016). The column exists from the first render, so a link
 * that carries `?agentId=` opens filtered; the control shows once there are
 * agents to offer.
 */
export function useAgentFilterColumn<TData>(): {
  column: ColumnDef<TData>;
  options: Option[];
} {
  const api = useApi();
  const t = useTranslations('calls.history.agentFilter');
  const [agents, setAgents] = React.useState<{ id: string; name: string }[]>(
    []
  );

  React.useEffect(() => {
    let active = true;
    api
      .get<{ id: string; name: string }[]>('/telephony/calls/agents')
      .then((rows) => {
        if (active) setAgents(rows);
      })
      // Without the list the filter is left out; the history still loads.
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [api]);

  const options = React.useMemo<Option[]>(
    () =>
      agents.length
        ? [
            { label: t('peopleOnly'), value: 'none' },
            { label: t('anyAgent'), value: 'any' },
            ...agents.map((agent) => ({ label: agent.name, value: agent.id }))
          ]
        : [],
    [agents, t]
  );

  const column = React.useMemo<ColumnDef<TData>>(() => {
    return {
      id: 'agentId',
      enableColumnFilter: true,
      enableSorting: false,
      enableHiding: false,
      header: () => null,
      cell: () => null,
      meta: {
        label: t('label'),
        placeholder: t('all'),
        variant: 'select',
        options
      }
    };
  }, [options, t]);

  return { column, options };
}
