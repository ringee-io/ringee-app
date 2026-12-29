'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import {
  Check,
  CircleAlert,
  CircleCheck,
  Copy,
  Cpu,
  Phone,
  Shield
} from 'lucide-react';
import { Button } from '@ringee/frontend-shared/components/ui/button';
import { useOrgRole } from '@ringee/frontend-shared/hooks/use-org-role';
import { useCreditStore } from '@/features/credit/store/credit.store';
import { stateOf, type ApprovalAction } from '../lib/cards';
import type { ApprovalCard as Approval } from '../types';
import { useWords } from '../hooks/use-words';
import { useCommands } from './commands';
import {
  Card,
  CardFoot,
  CardHead,
  CardRow,
  CardRows,
  Chip,
  Mono,
  Refusal,
  Spinner,
  TOUCH
} from './ui';

/** "Cancel" would read as its opposite on a card that asks to cancel. */
const KEEPS: ReadonlySet<Approval['type']> = new Set([
  'cancel_agent_call',
  'cancel_meeting',
  'revoke_session'
]);

/** What an approval is called: on its card, and on the minimized bar. */
export function useApprovalTitle() {
  const t = useTranslations('assistant.approval');
  const { who } = useWords();
  return (approval: Approval): string => {
    const key = `titles.${approval.type}`;
    return t.has(key)
      ? t(key, {
          who: who(approval.contact, approval.phoneNumber),
          name: approval.name ?? t('campaign')
        })
      : approval.title;
  };
}

/** The credit there is, for whoever may see it: never for a member. */
function useCreditNote(): string | null {
  const t = useTranslations('assistant.approval');
  const { canAccessAdminFeatures } = useOrgRole();
  const amount = useCreditStore((state) =>
    state.hasLoaded ? `$${state.balance.toFixed(2)}` : null
  );
  return canAccessAdminFeatures && amount ? t('available', { amount }) : null;
}

function useWarning(approval: Approval): string | null {
  const t = useTranslations('assistant.approval');
  const { isOrgMember } = useOrgRole();
  const credit = useCreditNote();
  const key =
    approval.type === 'agent_call' && isOrgMember
      ? 'notes.agent_call_member'
      : `notes.${approval.type}`;
  const text = t.has(key)
    ? t(key)
    : approval.spendsCredit
      ? t('notes.spendsCredit')
      : null;
  return approval.spendsCredit && credit ? `${text} ${credit}` : text;
}

function ApprovalRows({ approval }: { approval: Approval }) {
  const t = useTranslations('assistant.approval.rows');
  const cards = useTranslations('assistant.cards.rows');
  const { now } = useCommands();
  const words = useWords();
  const { contact, agent } = approval;
  const number = approval.phoneNumber ?? contact?.phoneNumber ?? null;
  const theirClock = words.there(
    new Date(now).toISOString(),
    contact?.timezone
  );
  const lines: ReactNode[] = [];

  // The title already says who, or their number when that is all there is.
  if (number && (contact?.name || approval.type === 'agent_call'))
    lines.push(
      <CardRow
        key='to'
        label={approval.type === 'agent_call' ? t('to') : cards('phone')}
        small={approval.type === 'agent_call' ? theirClock : null}
      >
        <Mono>{words.named(number)}</Mono>
      </CardRow>
    );
  if (approval.from)
    lines.push(
      <CardRow key='from' label={t('from')}>
        <Mono>{words.named(approval.from)}</Mono>
      </CardRow>
    );
  if (agent)
    lines.push(
      <CardRow
        key='agent'
        label={t('agent')}
        small={agent.voice ? t('voice', { voice: agent.voice }) : null}
      >
        {agent.name}
      </CardRow>
    );
  if (approval.at)
    lines.push(
      <CardRow
        key='at'
        label={cards('when')}
        small={words.there(approval.at, contact?.timezone)}
      >
        {words.when(approval.at)}
      </CardRow>
    );
  if (approval.name)
    lines.push(
      <CardRow
        key='name'
        label={
          approval.type === 'activate_campaign' ||
          approval.type === 'remove_lead'
            ? cards('campaign')
            : cards('what')
        }
      >
        {approval.name}
      </CardRow>
    );
  if (approval.count !== null)
    lines.push(
      <CardRow key='count' label={t('contacts')}>
        {approval.count}
      </CardRow>
    );
  approval.details.forEach(({ label, value }, index) =>
    lines.push(
      <CardRow key={`detail-${index}`} label={label}>
        {value}
      </CardRow>
    )
  );
  return lines.length ? <CardRows>{lines}</CardRows> : null;
}

/** The link of a session, which the server gives once and does not keep. */
function SessionLink({ url }: { url: string }) {
  const t = useTranslations('assistant.approval');
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <>
      <CardRows>
        <CardRow label={t('rows.link')}>
          <span className='font-mono text-[12px] break-all select-all'>
            {url}
          </span>
        </CardRow>
      </CardRows>
      <CardFoot note={t('linkOnce')}>
        <Button
          variant='outline'
          size='sm'
          className={TOUCH}
          onClick={() =>
            void navigator.clipboard.writeText(url).then(
              () => setCopied(true),
              () => undefined
            )
          }
        >
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
          <span aria-live='polite'>{t(copied ? 'copied' : 'copyLink')}</span>
        </Button>
      </CardFoot>
    </>
  );
}

/**
 * Something that waits for the person: who and what it is about, what it will
 * cost or undo, and the two answers. After theirs it tells what came of it. An
 * AI call keeps moving here until it ends.
 */
export function ApprovalCard({
  action,
  question
}: {
  action: ApprovalAction;
  /** What was asked for, to ask it again when this one is no longer good. */
  question: string;
}) {
  const t = useTranslations('assistant.approval');
  const problems = useTranslations('assistant.problems');
  const { decide, busy, refusals, now, ask, minimize } = useCommands();
  const words = useWords();
  const titleOf = useApprovalTitle();
  const warning = useWarning(action.approval);
  // Which of the two was pressed: that one shows that it is being done.
  const [accepting, setAccepting] = useState(false);

  const { approval, agentCall } = action;
  const state = stateOf(action, now);
  const values = {
    who: words.who(approval.contact, approval.phoneNumber),
    name: approval.name ?? t('campaign'),
    title: approval.title
  };
  const isCall = approval.type === 'agent_call';
  const deciding = busy.has(action.id);

  const askAgain = (
    <Button
      variant='outline'
      size='sm'
      className={TOUCH}
      onClick={() => ask(question)}
    >
      {t('askAgain')}
    </Button>
  );

  if (state === 'pending' || state === 'running') {
    const waiting = state === 'pending';
    const destroys =
      approval.type === 'delete_contact' || approval.type === 'cancel_meeting';
    return (
      <Card>
        <CardHead
          icon={isCall ? <Cpu aria-hidden /> : <Shield aria-hidden />}
          title={titleOf(approval)}
        >
          <Chip tone='warning'>{t(waiting ? 'needsOk' : 'working')}</Chip>
        </CardHead>
        <ApprovalRows approval={approval} />
        {action.id in refusals && !deciding ? (
          <Refusal>{refusals[action.id] ?? problems('action')}</Refusal>
        ) : null}
        <CardFoot note={warning}>
          <Button
            variant='ghost'
            className={`${TOUCH} max-lg:flex-1`}
            disabled={deciding || !waiting}
            onClick={() => {
              setAccepting(false);
              decide(action.id, false);
            }}
          >
            {t(KEEPS.has(approval.type) ? 'keep' : 'cancel')}
          </Button>
          <Button
            variant={destroys ? 'destructive' : 'default'}
            className={`${TOUCH} max-lg:flex-1`}
            disabled={deciding || !waiting}
            onClick={() => {
              setAccepting(true);
              decide(action.id, true);
            }}
          >
            {(deciding && accepting) || !waiting ? (
              <Spinner className='border-current/30 border-t-current' />
            ) : isCall ? (
              <Phone aria-hidden />
            ) : null}
            {t(`accept.${approval.type}`)}
          </Button>
        </CardFoot>
      </Card>
    );
  }

  if (state === 'declined' || state === 'expired')
    return (
      <Card>
        <CardHead
          title={
            state === 'expired'
              ? t('expired')
              : isCall
                ? t('notCalled', values)
                : t('declined')
          }
        >
          {state === 'expired' ? askAgain : null}
        </CardHead>
      </Card>
    );

  if (state === 'failed')
    return (
      <Card>
        <CardHead
          icon={
            <CircleAlert
              className='text-red-600 dark:text-red-300'
              aria-hidden
            />
          }
          title={
            isCall
              ? t('couldNotCall', values)
              : t('failed', { what: titleOf(approval) })
          }
        />
        <CardFoot
          note={
            action.errorCode === 'interrupted'
              ? t('interrupted')
              : (action.error ?? problems('action'))
          }
        >
          {askAgain}
        </CardFoot>
      </Card>
    );

  if (agentCall?.live)
    return (
      <Card>
        <CardHead icon={<Cpu aria-hidden />} title={t('call.calling', values)}>
          <Chip tone='success'>
            {t.has(`call.status.${agentCall.status}`)
              ? t(`call.status.${agentCall.status}`)
              : agentCall.status}
          </Chip>
        </CardHead>
        <ApprovalRows approval={approval} />
        <CardFoot note={t('call.keepWorking')} />
      </Card>
    );

  if (agentCall) {
    const talked = agentCall.status === 'completed';
    return (
      <Card>
        <CardHead
          icon={
            talked ? (
              <CircleCheck
                className='text-emerald-600 dark:text-emerald-400'
                aria-hidden
              />
            ) : (
              <CircleAlert
                className='text-amber-600 dark:text-amber-300'
                aria-hidden
              />
            )
          }
          title={t('call.ended', values)}
        >
          {talked ? null : (
            <Chip tone='neutral'>
              {t.has(`call.status.${agentCall.status}`)
                ? t(`call.status.${agentCall.status}`)
                : agentCall.status}
            </Chip>
          )}
        </CardHead>
        {agentCall.outcome || agentCall.summary ? (
          <CardRows>
            {agentCall.outcome ? (
              <CardRow label={t('rows.result')}>
                {words.agentOutcome(agentCall.outcome)}
              </CardRow>
            ) : null}
            {agentCall.summary ? (
              <CardRow label={t('rows.summary')}>{agentCall.summary}</CardRow>
            ) : null}
          </CardRows>
        ) : null}
        <CardFoot>
          <Button asChild variant='outline' size='sm' className={TOUCH}>
            <Link href='/dashboard/activities' onClick={minimize}>
              {t('call.openActivities')}
            </Link>
          </Button>
        </CardFoot>
      </Card>
    );
  }

  return (
    <Card>
      <CardHead
        icon={
          <CircleCheck
            className='text-emerald-600 dark:text-emerald-400'
            aria-hidden
          />
        }
        title={t(`done.${approval.type}`, values)}
      />
      {action.joinUrl ? <SessionLink url={action.joinUrl} /> : null}
    </Card>
  );
}
