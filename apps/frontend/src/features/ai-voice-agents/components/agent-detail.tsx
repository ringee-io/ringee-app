'use client';

import { QualificationBuilder } from './qualification/qualification-builder';
import { QualificationDashboard } from './qualification/qualification-dashboard';

import { useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  AlertTriangle,
  AudioLines,
  Building2,
  ClipboardList,
  Library,
  Loader2,
  Mic,
  MessageSquareText,
  PhoneCall,
  RotateCw,
  Settings2,
  Trash2
} from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle
} from '@ringee/frontend-shared/components/ui/alert';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger
} from '@ringee/frontend-shared/components/ui/alert-dialog';
import { Button } from '@ringee/frontend-shared/components/ui/button';
import { Skeleton } from '@ringee/frontend-shared/components/ui/skeleton';
import { Switch } from '@ringee/frontend-shared/components/ui/switch';
import { useOrgRole } from '@ringee/frontend-shared/hooks/use-org-role';
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger
} from '@ringee/frontend-shared/components/ui/tabs';
import { useVoiceAgentApi } from '../api';
import { FIELD_STEPS, useAgentDraft } from '../hooks/use-agent-draft';
import { describeApiError } from '../lib/api-error';
import { flagEmoji } from '../lib/voice-format';
import type { VoiceAgent, VoiceAgentTypeInfo } from '../types';
import { AgentCostEstimate } from './agent-cost-estimate';
import { AgentScreen, AgentScreenContent } from './agent-screen';
import { AgentStatusBadge } from './agent-status-badge';
import { CallsTable } from './calls-table';
import { KnowledgePanel } from './knowledge-panel';
import { CompanySection } from './sections/company-section';
import { ConversationSection } from './sections/conversation-section';
import { MachineDetectionSection } from './sections/machine-detection-section';
import { ResultsSection } from './sections/results-section';
import { SetupSection } from './sections/setup-section';
import { VoiceSection } from './sections/voice-section';
import { InboundRoutingButton } from '@ringee/frontend-shared/components/inbound-routing/routing-panel';
import { StartCallDialog } from './start-call-dialog';
import { TestPanel } from './test-panel';
import { safeReturnTo } from '../automations/lib/format';

const TABS = [
  { value: 'setup', icon: Settings2 },
  { value: 'voice', icon: AudioLines },
  { value: 'company', icon: Building2 },
  { value: 'conversation', icon: MessageSquareText },
  { value: 'results', icon: ClipboardList },
  { value: 'knowledge', icon: Library },
  { value: 'test', icon: Mic },
  { value: 'calls', icon: PhoneCall }
] as const;

export function AgentDetail({ agentId }: { agentId: string }) {
  const t = useTranslations('aiVoiceAgents.detail');
  const tCommon = useTranslations('aiVoiceAgents.common');
  const api = useVoiceAgentApi();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [agent, setAgent] = useState<VoiceAgent>();
  const [loadError, setLoadError] = useState<string | null>(null);
  const [typeInfo, setTypeInfo] = useState<VoiceAgentTypeInfo>();
  const [loading, setLoading] = useState(true);
  const [dirty, setDirty] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [loaded, types] = await Promise.all([
        api.get(agentId),
        api.listTypes().catch(() => [])
      ]);
      setAgent(loaded);
      setTypeInfo(types.find((t) => t.type === loaded.type));
    } catch (error) {
      setLoadError(describeApiError(error, t('openError')));
    } finally {
      setLoading(false);
    }
  }, [api, agentId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  // Opened from somewhere else — the Voice Agents rail's "Customize" — it
  // goes back there, so the person lands on the page they left.
  const returnTo = safeReturnTo(searchParams.get('returnTo'));
  const leave = () => router.push(returnTo ?? '/dashboard/ai-voice-agents');

  return (
    <AgentScreen onClose={leave} confirmClose={dirty}>
      {loading ? (
        <AgentScreenContent title={t('loading')}>
          <div className='space-y-4'>
            <Skeleton className='h-10 w-full rounded-lg' />
            <Skeleton className='h-96 w-full rounded-lg' />
          </div>
        </AgentScreenContent>
      ) : loadError || !agent ? (
        <AgentScreenContent title={t('agent')}>
          <Alert variant='destructive' className='rounded-lg'>
            <AlertTriangle className='size-4' />
            <AlertTitle>{t('openErrorTitle')}</AlertTitle>
            <AlertDescription className='flex flex-wrap items-center gap-3'>
              {loadError ?? t('openError')}
              <Button
                variant='outline'
                size='sm'
                className='rounded-lg'
                onClick={() => void load()}
              >
                <RotateCw className='size-3.5' />
                {tCommon('tryAgain')}
              </Button>
            </AlertDescription>
          </Alert>
        </AgentScreenContent>
      ) : (
        <AgentDetailView
          key={agent.id}
          agent={agent}
          typeInfo={typeInfo}
          initialTab={searchParams.get('tab') ?? 'setup'}
          onChanged={setAgent}
          onDirtyChange={setDirty}
          onDeleted={leave}
        />
      )}
    </AgentScreen>
  );
}

/**
 * The agent itself, once loaded.
 *
 * Split out so the draft state is created from a real agent rather than from
 * `undefined` and then patched — a form whose initial values arrive one render
 * late is exactly how an edit screen loses the first thing you type.
 */
function AgentDetailView({
  agent,
  typeInfo,
  initialTab,
  onChanged,
  onDirtyChange,
  onDeleted
}: {
  agent: VoiceAgent;
  typeInfo?: VoiceAgentTypeInfo;
  initialTab: string;
  onChanged: (agent: VoiceAgent) => void;
  onDirtyChange: (dirty: boolean) => void;
  onDeleted: () => void;
}) {
  const t = useTranslations('aiVoiceAgents.detail');
  const tCommon = useTranslations('aiVoiceAgents.common');
  const api = useVoiceAgentApi();
  const draft = useAgentDraft(agent.type, agent);
  // UX only: deleting an agent is admin-only on the server (AGENT-018).
  const { canAccessAdminFeatures: canDelete } = useOrgRole();
  const [tab, setTab] = useState(initialTab);
  const [callsKey, setCallsKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  const active = agent.status === 'active';
  // A receptionist answers the numbers routed to it and never dials; every
  // other type only dials. The server enforces both directions.
  const receptionist = agent.type === 'receptionist';

  useEffect(() => {
    onDirtyChange(draft.dirty);
  }, [draft.dirty, onDirtyChange]);

  useEffect(
    () => () => {
      onDirtyChange(false);
    },
    [onDirtyChange]
  );

  /**
   * Re-reads the agent without the skeleton. Used when knowledge finishes
   * indexing: the server re-syncs the assistant at that moment, so the header's
   * status and any provider error shown here are stale until this runs.
   */
  const refreshAgent = useCallback(async () => {
    const loaded = await api.get(agent.id).catch(() => null);
    if (loaded) onChanged(loaded);
  }, [api, agent.id, onChanged]);

  const save = async () => {
    const { saved, errors } = await draft.save();
    if (!saved) {
      // Show the tab holding the first field the save refused.
      const firstBad = Object.keys(errors)[0];
      const owner = firstBad?.startsWith('extractionFields')
        ? ('results' as const)
        : firstBad
          ? FIELD_STEPS[firstBad]
          : undefined;
      if (owner) setTab(owner);
      return;
    }

    onChanged(saved);
    // The row saved even when the provider refused it — `status: error` with
    // the reason on `lastError` is the agent telling you it cannot take calls
    // yet, and claiming "Saved" over that is how a broken agent goes unnoticed.
    if (saved.status === 'error') {
      toast.warning(t('savedWithError'));
    } else {
      toast.success(t('saved'));
    }
  };

  const toggleStatus = async () => {
    setBusy(true);
    setStatusError(null);
    try {
      const updated = await api.setStatus(
        agent.id,
        active ? 'disabled' : 'active'
      );
      onChanged(updated);
      toast.success(active ? t('disabled') : t('activated'));
    } catch (error) {
      // Activation fails for a reason the user can act on — no calendar, no
      // verified key — so it belongs on the screen, not in a toast that goes.
      setStatusError(describeApiError(error, t('statusError')));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    try {
      await api.remove(agent.id);
      toast.success(t('deleted'));
      onDeleted();
    } catch (error) {
      toast.error(describeApiError(error, t('deleteError')));
    }
  };

  return (
    <AgentScreenContent
      title={agent.name}
      badge={<AgentStatusBadge status={agent.status} />}
      subtitle={
        <>
          {typeInfo?.title ?? agent.type}
          {draft.selectedVoice
            ? ` · ${flagEmoji(draft.selectedVoice.countryCode)} ${
                draft.selectedVoice.displayName
              }`
            : ''}
        </>
      }
      actions={
        <>
          <label className='flex items-center gap-2 text-sm'>
            <Switch
              checked={active}
              disabled={busy}
              onCheckedChange={() => void toggleStatus()}
              aria-label={active ? t('deactivateAria') : t('activateAria')}
            />
            <span className='hidden sm:inline'>
              {active ? t('activeLabel') : t('inactiveLabel')}
            </span>
          </label>

          {receptionist ? (
            <InboundRoutingButton agentId={agent.id} />
          ) : (
            <StartCallDialog
              agentId={agent.id}
              callerNumberId={agent.callerNumberId}
              variables={typeInfo?.variables ?? []}
              onStarted={() => {
                setTab('calls');
                setCallsKey((k) => k + 1);
              }}
            />
          )}

          {canDelete ? (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  variant='ghost'
                  aria-label={t('deleteAria')}
                  className='size-10 rounded-lg p-0'
                >
                  <Trash2 className='size-4' />
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>
                    {t('deleteTitle', { name: agent.name })}
                  </AlertDialogTitle>
                  <AlertDialogDescription>
                    {t('deleteHint')}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel className='rounded-lg'>
                    {tCommon('cancel')}
                  </AlertDialogCancel>
                  <AlertDialogAction
                    className='rounded-lg'
                    onClick={() => void remove()}
                  >
                    {tCommon('delete')}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          ) : null}
        </>
      }
      footer={
        draft.dirty ? (
          <>
            <span className='text-muted-foreground flex-1 text-sm'>
              {t('unsaved')}
            </span>
            <Button
              className='rounded-lg'
              onClick={() => void save()}
              disabled={draft.saving}
            >
              {draft.saving ? (
                <Loader2 className='size-4 animate-spin' />
              ) : null}
              {t('saveChanges')}
            </Button>
          </>
        ) : undefined
      }
    >
      <div className='space-y-4'>
        <div className='flex justify-end'>
          <AgentCostEstimate />
        </div>

        {/* The setup failure comes first: nothing else on this screen matters
            while the agent cannot be built provider-side. */}
        {agent.status === 'error' && agent.lastError ? (
          <Alert variant='destructive' className='rounded-lg'>
            <AlertTriangle className='size-4' />
            <AlertTitle>{t('setupFailedTitle')}</AlertTitle>
            <AlertDescription className='flex flex-wrap items-center gap-3'>
              {agent.lastError}
              <Button
                variant='outline'
                size='sm'
                className='rounded-lg'
                onClick={() => void save()}
                disabled={draft.saving}
              >
                {draft.saving ? (
                  <Loader2 className='size-3.5 animate-spin' />
                ) : (
                  <RotateCw className='size-3.5' />
                )}
                {t('retrySetup')}
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}

        {draft.saveError ? (
          <Alert variant='destructive' className='rounded-lg'>
            <AlertTriangle className='size-4' />
            <AlertDescription>{draft.saveError}</AlertDescription>
          </Alert>
        ) : null}

        {statusError ? (
          <Alert variant='destructive' className='rounded-lg'>
            <AlertTriangle className='size-4' />
            <AlertTitle>{t('activateErrorTitle')}</AlertTitle>
            <AlertDescription>{statusError}</AlertDescription>
          </Alert>
        ) : null}

        {!active && draft.blockers.length > 0 ? (
          <Alert className='rounded-lg'>
            <AlertTriangle className='size-4' />
            <AlertDescription>
              {t('blockers', { items: draft.blockers.join(', ') })}
            </AlertDescription>
          </Alert>
        ) : null}

        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className='h-auto flex-wrap justify-start rounded-lg'>
            {agent.type === 'lead_qualification' ? (
              <>
                <TabsTrigger value='qualification'>
                  {t('tabs.qualification')}
                </TabsTrigger>
                <TabsTrigger value='qualification-analytics'>
                  {t('tabs.qualificationAnalytics')}
                </TabsTrigger>
              </>
            ) : null}
            {TABS.map(({ value, icon: Icon }) => (
              <TabsTrigger
                key={value}
                value={value}
                className='gap-1.5 rounded-lg'
              >
                <Icon className='size-3.5' />
                {t(`tabs.${value}`)}
              </TabsTrigger>
            ))}
          </TabsList>

          {agent.type === 'lead_qualification' ? (
            <>
              <TabsContent value='qualification' className='pt-6'>
                <QualificationBuilder draft={draft} />
              </TabsContent>
              <TabsContent value='qualification-analytics' className='pt-6'>
                <QualificationDashboard
                  agentId={agent.id}
                  config={draft.qualificationConfig}
                />
              </TabsContent>
            </>
          ) : null}
          <TabsContent value='setup' className='space-y-8 pt-6'>
            <SetupSection draft={draft} type={agent.type} />
            {/* Detection is about the calls an agent places; a receptionist
                places none. */}
            {receptionist ? null : <MachineDetectionSection draft={draft} />}
          </TabsContent>

          <TabsContent value='voice' className='pt-6'>
            <VoiceSection draft={draft} />
          </TabsContent>

          <TabsContent value='company' className='pt-6'>
            <CompanySection draft={draft} agentId={agent.id} />
          </TabsContent>

          <TabsContent value='conversation' className='pt-6'>
            <ConversationSection
              draft={draft}
              variables={typeInfo?.variables ?? []}
            />
          </TabsContent>

          <TabsContent value='results' className='pt-6'>
            <ResultsSection draft={draft} />
          </TabsContent>

          <TabsContent value='knowledge' className='pt-6'>
            <KnowledgePanel
              agentId={agent.id}
              onSourceReady={() => void refreshAgent()}
            />
          </TabsContent>

          <TabsContent value='test' className='pt-6'>
            <TestPanel
              agentId={agent.id}
              variables={typeInfo?.variables ?? []}
            />
          </TabsContent>

          <TabsContent value='calls' className='pt-6'>
            <CallsTable agentId={agent.id} refreshKey={callsKey} />
          </TabsContent>
        </Tabs>
      </div>
    </AgentScreenContent>
  );
}
