'use client';

import { useEffect, useState } from 'react';
import { useApi } from '@ringee/frontend-shared/hooks/use.api';
import { Button } from '@ringee/frontend-shared/components/ui/button';
import { useVoiceAgentApi } from '@/features/ai-voice-agents/api';
import { SELECT_CLASS } from '@/features/ai-voice-agents/components/qualification/question-editor';
import type { VoiceAgent } from '@/features/ai-voice-agents/types';
import type { Campaign } from '../types/campaign.types';

export function QualificationCampaignSettings({
  campaign,
  onUpdated
}: {
  campaign: Campaign;
  onUpdated: () => void;
}) {
  const api = useApi(),
    agentsApi = useVoiceAgentApi();
  const [agents, setAgents] = useState<VoiceAgent[]>([]);
  const initial = campaign.qualificationSettings;
  const [agentId, setAgentId] = useState(initial?.agentId ?? '');
  const [exclude, setExclude] = useState(
    initial?.excludePreviouslyQualified ?? true
  );
  const [requalify, setRequalify] = useState(initial?.requalify ?? false);
  const [completion, setCompletion] = useState(
    initial?.completion ?? 'qualification'
  );
  const [consent, setConsent] = useState(initial?.consentConfirmed ?? false);
  const [statuses, setStatuses] = useState<string[]>(initial?.statuses ?? []);
  const [saving, setSaving] = useState(false),
    [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void agentsApi
      .list()
      .then((result) => {
        if (active)
          setAgents(
            result.data.filter(
              (a) => a.type === 'lead_qualification' && a.status === 'active'
            )
          );
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [agentsApi]);
  const editable = campaign.status === 'draft' || campaign.status === 'paused';
  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await api.patch(`/campaigns/${campaign.id}`, {
        qualificationSettings: agentId
          ? {
              agentId,
              excludePreviouslyQualified: exclude,
              requalify,
              completion,
              statuses,
              consentConfirmed: consent
            }
          : null
      });
      onUpdated();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : 'Campaign settings could not be saved.'
      );
    } finally {
      setSaving(false);
    }
  };
  return (
    <section className='space-y-4 rounded-xl border p-6'>
      <div>
        <h3 className='font-semibold'>AI lead qualification</h3>
        <p className='text-muted-foreground mt-1 text-sm'>
          Use an active qualification agent with this campaign’s contact lists,
          calling hours and retry rules. Pause the campaign before changing its
          agent.
        </p>
      </div>
      <fieldset disabled={!editable || saving} className='space-y-4'>
        <label className='block space-y-1 text-sm'>
          <span>Qualification agent</span>
          <select
            className={SELECT_CLASS}
            value={agentId}
            onChange={(e) => setAgentId(e.target.value)}
          >
            <option value=''>Human dialer</option>
            {agents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name}
              </option>
            ))}
          </select>
        </label>
        {agentId ? (
          <>
            <label className='flex min-h-11 items-center gap-2 text-sm'>
              <input
                type='checkbox'
                checked={exclude}
                onChange={(e) => setExclude(e.target.checked)}
              />
              Exclude previously qualified contacts
            </label>
            <label className='flex min-h-11 items-center gap-2 text-sm'>
              <input
                type='checkbox'
                checked={requalify}
                onChange={(e) => setRequalify(e.target.checked)}
              />
              Explicitly allow requalification of contacts with completed
              results
            </label>
            <label className='block space-y-1 text-sm'>
              <span>Complete a lead when</span>
              <select
                className={SELECT_CLASS}
                value={completion}
                onChange={(e) =>
                  setCompletion(e.target.value as typeof completion)
                }
              >
                <option value='qualification'>Qualification is complete</option>
                <option value='qualified'>Lead is qualified</option>
                <option value='meeting'>Meeting is booked</option>
              </select>
            </label>
            <label className='block space-y-1 text-sm'>
              <span>Include qualification statuses (empty includes all)</span>
              <select
                multiple
                className={`${SELECT_CLASS} h-28`}
                value={statuses}
                onChange={(e) =>
                  setStatuses(
                    Array.from(e.target.selectedOptions, (o) => o.value)
                  )
                }
              >
                {['unqualified', 'completed', 'incomplete', 'disqualified'].map(
                  (status) => (
                    <option key={status} value={status}>
                      {status}
                    </option>
                  )
                )}
              </select>
            </label>
            <label className='flex min-h-11 items-start gap-2 text-sm'>
              <input
                type='checkbox'
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
                className='mt-1'
              />
              <span>
                I confirm these contacts may receive automated calls and the
                organization’s consent and recording requirements have been met.
              </span>
            </label>
          </>
        ) : null}
      </fieldset>
      {error ? (
        <p role='alert' className='text-destructive text-sm'>
          {error}
        </p>
      ) : null}
      <Button
        variant='outline'
        disabled={!editable || saving || (!!agentId && !consent)}
        onClick={() => void save()}
      >
        Save qualification settings
      </Button>
    </section>
  );
}
