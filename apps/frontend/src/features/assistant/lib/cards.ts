import type {
  Action,
  ApprovalCard,
  CardContact,
  DoneCard,
  Turn
} from '../types';

/** Things the assistant changed: they can share one card. */
export type ChangeCard = Exclude<
  DoneCard,
  { type: 'numbers' | 'call_offer' | 'page_offer' }
>;
export type ChangeAction = Action & { card: ChangeCard };
export type ApprovalAction = Action & { approval: ApprovalCard };

export type CardBlock =
  | {
      type: 'numbers';
      id: string;
      card: Extract<DoneCard, { type: 'numbers' }>;
    }
  | { type: 'changes'; id: string; actions: ChangeAction[] }
  | { type: 'approval'; id: string; action: ApprovalAction }
  | {
      type: 'offers';
      id: string;
      cards: Array<Extract<DoneCard, { type: 'call_offer' | 'page_offer' }>>;
    };

/**
 * The cards of a turn, in the order a person needs them: the figures the
 * answer is about, what waits for them, what was changed — together, so that
 * one message that logs a call and schedules the next is one card — and what
 * they can press next.
 */
export function cardBlocksOf(turn: Pick<Turn, 'id' | 'actions'>): CardBlock[] {
  const blocks: CardBlock[] = [];
  const changes: ChangeAction[] = [];
  const offers: Extract<CardBlock, { type: 'offers' }>['cards'] = [];
  const approvals: CardBlock[] = [];
  for (const action of turn.actions) {
    const { card, approval } = action;
    if (approval)
      approvals.push({
        type: 'approval',
        id: action.id,
        action: action as ApprovalAction
      });
    else if (card?.type === 'numbers')
      blocks.push({ type: 'numbers', id: action.id, card });
    else if (card?.type === 'call_offer' || card?.type === 'page_offer') {
      // Offered twice, it is still one button.
      if (!offers.some((offer) => sameOffer(offer, card))) offers.push(card);
    } else if (card) changes.push(action as ChangeAction);
  }
  if (changes.length)
    blocks.push({
      type: 'changes',
      id: `${turn.id}:changes`,
      actions: changes
    });
  blocks.push(...approvals);
  if (offers.length)
    blocks.push({ type: 'offers', id: `${turn.id}:offers`, cards: offers });
  return blocks;
}

function sameOffer(a: DoneCard, b: DoneCard): boolean {
  if (a.type === 'call_offer' && b.type === 'call_offer')
    return a.phoneNumber === b.phoneNumber;
  if (a.type === 'page_offer' && b.type === 'page_offer')
    return a.page === b.page;
  return false;
}

/** How many things a card says were saved: an outcome and its note are two. */
export const thingsIn = (actions: readonly ChangeAction[]): number =>
  actions.reduce(
    (sum, { card }) =>
      sum + (card.type === 'outcome_saved' && card.note ? 2 : 1),
    0
  );

export const contactOfCard = (card: DoneCard): CardContact | null =>
  'contact' in card ? card.contact : null;

/** Whether the changes are about more than one person, who then need naming. */
export function namesPeople(actions: readonly ChangeAction[]): boolean {
  const people = new Set(
    actions.flatMap(({ card }) => contactOfCard(card)?.id ?? [])
  );
  return people.size > 1;
}

/**
 * One button that takes everything back, only when all of it can be; what can
 * only be undone in part gets its button beside each thing instead.
 */
export function undoOf(actions: readonly ChangeAction[]): {
  all: ChangeAction[] | null;
  undone: boolean;
} {
  const standing = actions.filter((action) => action.state !== 'undone');
  return {
    all:
      standing.length > 0 && standing.every((action) => action.canUndo)
        ? standing
        : null,
    undone: standing.length === 0
  };
}

/** Where the thing on a card lives in the dashboard. */
export function pathOfCard(card: DoneCard): string | null {
  switch (card.type) {
    case 'callback_scheduled':
    case 'callback_moved':
      return `/dashboard/callbacks?callback=${card.callbackId}`;
    case 'outcome_saved':
      return `/dashboard/call/${card.callId}`;
    case 'note_saved':
    case 'contact_created':
    case 'contact_updated':
      return card.contact ? `/dashboard/contact/${card.contact.id}` : null;
    case 'meeting_booked':
    case 'meeting_updated':
      return `/dashboard/meetings?meeting=${card.meetingId}`;
    case 'campaign_status':
    case 'campaign_leads_added':
      return `/dashboard/campaigns/${card.campaignId}`;
    case 'agent_saved':
      return `/dashboard/ai-voice-agents/${card.agentId}`;
    case 'dnc_added':
      return '/dashboard/dnc';
    default:
      return null;
  }
}

/** The state on screen: a card nobody answered in time expires by itself. */
export const stateOf = (action: Action, now: number): Action['state'] =>
  action.state === 'pending' &&
  action.expiresAt &&
  Date.parse(action.expiresAt) <= now
    ? 'expired'
    : action.state;
