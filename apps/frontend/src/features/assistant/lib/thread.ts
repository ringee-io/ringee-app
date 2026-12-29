import type { Action, Reply, Step, StreamEvent, Turn, TurnEnd } from '../types';

/**
 * The conversation on screen, built from three sources that can overlap and
 * arrive out of order: what the person just sent, the events of the stream and
 * the thread as the server has it. Everything here is pure and safe to apply
 * twice; what has settled never goes back to running.
 */

const LOCAL = 'local:';

/** A message on its way: shown at once, before the server has answered. */
export function localTurn(text: string, now: Date, key: string): Turn {
  return {
    id: `${LOCAL}${key}`,
    text,
    createdAt: now.toISOString(),
    end: null,
    steps: [],
    replies: [],
    actions: []
  };
}

export const isLocal = (turn: Turn): boolean => turn.id.startsWith(LOCAL);

/** The turn that is being answered, if there is one: always the last. */
export function runningTurn(turns: readonly Turn[]): Turn | null {
  const last = turns.at(-1);
  return last && last.end === null ? last : null;
}

/**
 * The turn the stream talks about: the last one the server knows of. A message
 * sent while another was being answered is already on screen after it.
 */
function changeCurrent(turns: readonly Turn[], change: (turn: Turn) => Turn) {
  const index = turns.findLastIndex((turn) => !isLocal(turn));
  const current = turns[index];
  if (!current) return turns as Turn[];
  const next = change(current);
  return next === current
    ? (turns as Turn[])
    : turns.map((turn, i) => (i === index ? next : turn));
}

// ── One of each ───────────────────────────────────────────────────

/** A step that ended stays as it ended. */
function mergeStep(known: Step | undefined, incoming: Step): Step {
  if (!known) return incoming;
  return incoming.state === 'running' ? known : incoming;
}

const ACTION_ORDER: Record<Action['state'], number> = {
  pending: 0,
  running: 1,
  done: 2,
  failed: 2,
  declined: 2,
  expired: 2,
  undone: 3
};

/** The later of two readings of a card, with the link only one of them has. */
function mergeAction(known: Action | undefined, incoming: Action): Action {
  if (!known) return incoming;
  const stale =
    ACTION_ORDER[incoming.state] < ACTION_ORDER[known.state] ||
    // A call that ended does not ring again.
    (!!known.agentCall && !known.agentCall.live && !!incoming.agentCall?.live);
  if (stale) return known;
  return known.joinUrl && !incoming.joinUrl
    ? { ...incoming, joinUrl: known.joinUrl }
    : incoming;
}

function upsert<T extends { id: string }>(
  items: readonly T[],
  incoming: T,
  merge: (known: T | undefined, incoming: T) => T
): T[] {
  const index = items.findIndex((item) => item.id === incoming.id);
  if (index < 0) return [...items, merge(undefined, incoming)];
  const merged = merge(items[index], incoming);
  return merged === items[index]
    ? (items as T[])
    : items.map((item, i) => (i === index ? merged : item));
}

/** Puts a card where it already is, or in the turn being answered. */
export function withAction(turns: readonly Turn[], action: Action): Turn[] {
  const holds = (turn: Turn) =>
    turn.actions.some((item) => item.id === action.id);
  if (turns.some(holds))
    return turns.map((turn) =>
      holds(turn)
        ? { ...turn, actions: upsert(turn.actions, action, mergeAction) }
        : turn
    );
  return changeCurrent(turns, (turn) => ({
    ...turn,
    actions: [...turn.actions, action]
  }));
}

function isAction(value: unknown): value is Action {
  const action = value as Partial<Action> | null;
  return (
    !!action &&
    typeof action === 'object' &&
    typeof action.id === 'string' &&
    typeof action.state === 'string' &&
    (!!action.card || !!action.approval)
  );
}

// ── The stream ────────────────────────────────────────────────────

function withReply(
  turns: readonly Turn[],
  id: string,
  change: (reply: Reply) => Reply | null
): Turn[] {
  return changeCurrent(turns, (turn) =>
    turn.replies.some((reply) => reply.id === id)
      ? {
          ...turn,
          replies: turn.replies.flatMap((reply) => {
            if (reply.id !== id) return [reply];
            const next = change(reply);
            return next ? [next] : [];
          })
        }
      : turn
  );
}

function withStep(turns: readonly Turn[], step: Step): Turn[] {
  return changeCurrent(turns, (turn) => ({
    ...turn,
    steps: upsert(turn.steps, step, mergeStep)
  }));
}

export function applyEvent(turns: readonly Turn[], event: StreamEvent): Turn[] {
  switch (event.type) {
    case 'turn_started':
      if (turns.some((turn) => turn.id === event.turnId))
        return turns as Turn[];
      return [
        ...turns,
        {
          id: event.turnId,
          text: event.text,
          createdAt: event.createdAt,
          end: null,
          steps: [],
          replies: [],
          actions: []
        }
      ];
    case 'message_started':
      if (event.role !== 'assistant') return turns as Turn[];
      return changeCurrent(turns, (turn) =>
        turn.replies.some((reply) => reply.id === event.messageId)
          ? turn
          : {
              ...turn,
              replies: [
                ...turn.replies,
                { id: event.messageId, text: '', streaming: true }
              ]
            }
      );
    case 'text_delta':
      // One whose beginning was missed waits for its whole text.
      return withReply(turns, event.messageId, (reply) =>
        reply.streaming
          ? { ...reply, text: `${reply.text}${event.delta}` }
          : reply
      );
    case 'message_completed': {
      const text = event.content?.trim() ? event.content : null;
      const known = turns.some((turn) =>
        turn.replies.some((reply) => reply.id === event.messageId)
      );
      if (!known)
        return text === null
          ? (turns as Turn[])
          : changeCurrent(turns, (turn) => ({
              ...turn,
              replies: [...turn.replies, { id: event.messageId, text }]
            }));
      // What it said in the end is the server's to tell: a declined answer
      // comes back empty and leaves the screen.
      return withReply(turns, event.messageId, (reply) =>
        text === null ? null : { id: reply.id, text }
      );
    }
    case 'tool_started':
      return withStep(turns, {
        id: event.toolCallId,
        kind: event.step ?? 'read',
        state: 'running',
        facts: {}
      });
    case 'tool_completed':
      return withStep(turns, {
        id: event.toolCallId,
        kind: event.step ?? 'read',
        state: event.state ?? (event.ok ? 'done' : 'failed'),
        facts: event.facts ?? {}
      });
    case 'tool_event':
    case 'confirmation_request':
      return isAction(event.payload)
        ? withAction(turns, event.payload)
        : (turns as Turn[]);
    case 'confirmation_resolved':
      return isAction(event.result)
        ? withAction(turns, event.result)
        : (turns as Turn[]);
    case 'completed':
      return endTurn(turns, event.turnId, event.finishReason as TurnEnd);
    default:
      return turns as Turn[];
  }
}

/** What was running when it ended did not get done, as far as is known here. */
export function endTurn(
  turns: readonly Turn[],
  turnId: string | undefined,
  end: TurnEnd
): Turn[] {
  return turns.map((turn) => {
    if (turn.id !== turnId || turn.end !== null) return turn;
    return {
      ...turn,
      end,
      replies: settled(turn.replies),
      steps: turn.steps.map((step) =>
        step.state === 'running' ? { ...step, state: 'skipped' } : step
      )
    };
  });
}

/** Without the replies nobody is writing any more and that said nothing. */
function settled(replies: readonly Reply[]): Reply[] {
  return replies.flatMap(({ id, text }) => (text.trim() ? [{ id, text }] : []));
}

/**
 * The stream dropped and came back: a reply that was being written has a hole
 * where the connection was down. It leaves the screen until its whole text
 * arrives, rather than reading as something it does not say.
 */
export function afterReconnect(turns: readonly Turn[]): Turn[] {
  return changeCurrent(turns, (turn) =>
    turn.replies.some((reply) => reply.streaming)
      ? { ...turn, replies: turn.replies.filter((reply) => !reply.streaming) }
      : turn
  );
}

// ── The server's copy ─────────────────────────────────────────────

function mergeTurn(known: Turn | undefined, incoming: Turn): Turn {
  if (!known) return incoming;
  const steps = incoming.steps.reduce(
    (all, step) => upsert(all, step, mergeStep),
    known.steps
  );
  const actions = incoming.actions.reduce(
    (all, action) => upsert(all, action, mergeAction),
    known.actions
  );
  const end = known.end ?? incoming.end;
  const theirs = new Set(incoming.replies.map((reply) => reply.id));
  const replies = [
    ...incoming.replies,
    // Being written now, or finished after the server read its copy.
    ...known.replies.filter((reply) => !theirs.has(reply.id))
  ];
  return {
    ...incoming,
    end,
    steps,
    actions,
    replies: end === null ? replies : settled(replies)
  };
}

/**
 * Brings the screen up to the server's copy without undoing what the stream
 * already told: that copy may have been read a moment before.
 */
export function mergeThread(
  turns: readonly Turn[],
  incoming: readonly Turn[]
): Turn[] {
  const known = new Map(turns.map((turn) => [turn.id, turn]));
  const theirs = new Set(incoming.map((turn) => turn.id));
  return [
    ...incoming.map((turn) => mergeTurn(known.get(turn.id), turn)),
    ...turns.filter((turn) => !theirs.has(turn.id))
  ];
}

/** The server took the message: its turn replaces the one shown meanwhile. */
export function acceptTurn(
  turns: readonly Turn[],
  localId: string,
  accepted: Turn
): Turn[] {
  const known = turns.find((turn) => turn.id === accepted.id);
  const merged = mergeTurn(known, accepted);
  const rest = turns.filter((turn) => turn.id !== accepted.id);
  return rest.some((turn) => turn.id === localId)
    ? rest.map((turn) => (turn.id === localId ? merged : turn))
    : [...rest, merged];
}

export const dropTurn = (turns: readonly Turn[], id: string): Turn[] =>
  turns.filter((turn) => turn.id !== id);

// ── What is worth telling ─────────────────────────────────────────

/** Approvals nobody has answered and that can still be. */
export function waitingActions(turns: readonly Turn[], now: number): Action[] {
  return turns.flatMap((turn) =>
    turn.actions.filter(
      (action) =>
        action.state === 'pending' &&
        (!action.expiresAt || Date.parse(action.expiresAt) > now)
    )
  );
}

/** Approved and not finished: an AI call goes on after its approval. */
export const movingActions = (turns: readonly Turn[]): Action[] =>
  turns.flatMap((turn) =>
    turn.actions.filter(
      (action) => action.state === 'running' || action.agentCall?.live
    )
  );

/** Something in this turn stayed done, or waits to be. */
export const changedSomething = (turn: Turn): boolean =>
  turn.actions.some(
    (action) =>
      action.approval !== null ||
      (action.card !== null &&
        action.card.type !== 'numbers' &&
        action.card.type !== 'page_offer' &&
        action.card.type !== 'call_offer')
  );

/** Whoever this turn talks about: the last contact it named. */
export function contactOfTurn(
  turn: Turn
): { contactId: string; name: string } | null {
  const named = [
    ...turn.steps.map(({ facts }) =>
      facts.contactId && facts.name
        ? { contactId: facts.contactId, name: facts.name }
        : null
    ),
    ...turn.actions.map(({ card, approval }) => {
      const contact =
        approval?.contact ?? (card && 'contact' in card ? card.contact : null);
      return contact?.name
        ? { contactId: contact.id, name: contact.name }
        : null;
    })
  ];
  return named.filter((item) => item !== null).at(-1) ?? null;
}
