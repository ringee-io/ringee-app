'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useApi } from '@ringee/frontend-shared/hooks/use.api';
import { ApiError, type ApiClient } from '@ringee/frontend-shared/lib/api';
import { useAiStream } from '@/features/ai/hooks/use-ai-stream';
import type { StreamMessage } from '@/features/ai/types';
import { useCreditStore } from '@/features/credit/store/credit.store';
import {
  acceptTurn,
  afterReconnect,
  applyEvent,
  dropTurn,
  endTurn,
  isLocal,
  localTurn,
  mergeThread,
  movingActions,
  runningTurn,
  withAction
} from '../lib/thread';
import type {
  Action,
  Conversation,
  PageHint,
  StreamEvent,
  Thread,
  Turn
} from '../types';

/** While a turn works it is read again now and then, whatever the stream did. */
const RECHECK_MS = 10_000;
const CALL_RECHECK_MS = 5_000;
/** An AI call this old is looked at less often. */
const LONG_CALL_MS = 10 * 60_000;
const LONG_CALL_RECHECK_MS = 60_000;
/** How long the turn before may take to let go of the conversation. */
const BUSY_RETRIES = 5;
const BUSY_WAIT_MS = 700;

export type Problem =
  | 'failed'
  | 'unavailable'
  | 'busy'
  | 'gone'
  | 'open'
  | 'stop';

interface Sent {
  conversation: Conversation;
  turn: Turn;
  ticket: string;
}

const conversationPath = (id: string) => `/assistant/conversations/${id}`;
const actionPath = (id: string, actionId: string) =>
  `${conversationPath(id)}/actions/${actionId}`;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const statusOf = (error: unknown) =>
  error instanceof ApiError ? error.status : 0;

function problemOf(error: unknown): Problem {
  switch (statusOf(error)) {
    case 404:
      return 'gone';
    case 409:
      return 'busy';
    case 503:
      return 'unavailable';
    default:
      return 'failed';
  }
}

/** What the server says about a refusal; nothing when it did not answer. */
function reasonOf(error: unknown): string | null {
  const status = statusOf(error);
  return status >= 400 && status < 500 ? (error as ApiError).message : null;
}

/** Sends the message, once the turn before it has let go. */
async function deliver(
  api: ApiClient,
  body: {
    conversationId: string | null;
    text: string;
    timeZone: string;
    page: PageHint;
  }
): Promise<Sent> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await api.post<Sent>('/assistant/messages', body);
    } catch (error) {
      if (statusOf(error) !== 409 || attempt > BUSY_RETRIES) throw error;
      await wait(BUSY_WAIT_MS);
    }
  }
}

/** The conversation this tab was in, for a reload to come back to it. */
function useRemembered(key: string) {
  const storageKey = `ringee:assistant:${key}`;
  const recall = useCallback(() => {
    try {
      return sessionStorage.getItem(storageKey);
    } catch {
      return null;
    }
  }, [storageKey]);
  const remember = useCallback(
    (id: string | null) => {
      try {
        if (id) sessionStorage.setItem(storageKey, id);
        else sessionStorage.removeItem(storageKey);
      } catch {
        // Without storage a reload starts a new conversation.
      }
    },
    [storageKey]
  );
  return { recall, remember };
}

/**
 * The conversation with the assistant: what is on screen, and everything the
 * person can do with it. Lives in the dashboard layout, so it goes on while
 * they move between pages and while the bar is out of sight.
 */
export function useConversation(workspace: string, onOutOfCredit: () => void) {
  const api = useApi();
  const { recall, remember } = useRemembered(workspace);

  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [loading, setLoading] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  /** Cards waiting for the server, and what it said when it refused. */
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [refusals, setRefusals] = useState<
    Readonly<Record<string, string | null>>
  >({});

  const turnsNow = useRef<Turn[]>([]);
  const idNow = useRef<string | null>(null);
  /** Goes up with every change of conversation: late answers are dropped. */
  const visit = useRef(0);
  const sending = useRef<number | null>(null);
  const stopOnceSent = useRef(false);
  const ticket = useRef<string | null>(null);

  const update = useCallback((change: (turns: readonly Turn[]) => Turn[]) => {
    turnsNow.current = change(turnsNow.current);
    setTurns(turnsNow.current);
  }, []);

  const goTo = useCallback(
    (next: Conversation | null) => {
      idNow.current = next?.id ?? null;
      setConversation(next);
      remember(next?.id ?? null);
    },
    [remember]
  );

  /** Leaves whatever is on screen. A turn that is working goes on without it. */
  const leave = useCallback(() => {
    const now = ++visit.current;
    goTo(null);
    update(() => []);
    ticket.current = null;
    stopOnceSent.current = false;
    setLoading(false);
    setStopping(false);
    setProblem(null);
    setBusy(new Set());
    setRefusals({});
    return now;
  }, [goTo, update]);

  // ── Reading it ──────────────────────────────────────────────────

  const refresh = useCallback(async () => {
    const id = idNow.current;
    const at = visit.current;
    if (!id) return;
    try {
      const thread = await api.get<Thread>(conversationPath(id));
      if (at !== visit.current) return;
      setConversation(thread.conversation);
      update((known) => mergeThread(known, thread.turns));
    } catch {
      // The next look tells.
    }
  }, [api, update]);

  const open = useCallback(
    async (id: string, { quietly = false } = {}) => {
      const at = leave();
      setLoading(true);
      try {
        const thread = await api.get<Thread>(conversationPath(id));
        if (at !== visit.current) return;
        goTo(thread.conversation);
        update(() => thread.turns);
      } catch (error) {
        if (at !== visit.current) return;
        if (!quietly) setProblem(statusOf(error) === 404 ? 'gone' : 'open');
      } finally {
        if (at === visit.current) setLoading(false);
      }
    },
    [api, goTo, leave, update]
  );

  const recalled = useRef(false);
  useEffect(() => {
    if (recalled.current) return;
    recalled.current = true;
    const id = recall();
    if (id) void open(id, { quietly: true });
  }, [open, recall]);

  // ── The turn that is working ────────────────────────────────────

  const running = runningTurn(turns);
  const working = running !== null;
  const streamed =
    conversation && running && !isLocal(running) ? conversation.id : null;

  const onEvent = useCallback(
    (message: StreamMessage) => {
      const event = message as unknown as StreamEvent;
      if (event.type === 'usage') {
        // Exactly what the reply cost, taken off the balance on screen.
        const credit = useCreditStore.getState();
        if (credit.hasLoaded && event.costCredits > 0)
          credit.setBalance(Math.max(0, credit.balance - event.costCredits));
        return;
      }
      update((known) => applyEvent(known, event));
    },
    [update]
  );
  useAiStream(streamed, onEvent, {
    takeTicket: () => {
      const taken = ticket.current;
      ticket.current = null;
      return taken;
    },
    onOpen: () => {
      // Whatever happened before the stream opened is in the thread.
      update(afterReconnect);
      void refresh();
    }
  });

  useEffect(() => {
    if (!streamed) return;
    const timer = setInterval(() => void refresh(), RECHECK_MS);
    return () => clearInterval(timer);
  }, [refresh, streamed]);

  const wasWorking = useRef(false);
  useEffect(() => {
    if (wasWorking.current && !working) {
      setStopping(false);
      stopOnceSent.current = false;
      const credit = useCreditStore.getState();
      if (credit.hasLoaded) void credit.fetchBalance(api, false, true);
    }
    wasWorking.current = working;
  }, [api, working]);

  // ── What was approved here and is still going, such as an AI call ─

  const moving = movingActions(turns);
  const movingIds = moving.map((action) => action.id).join();
  const youngest = moving
    .map((action) => action.createdAt)
    .sort()
    .at(-1);
  useEffect(() => {
    if (!movingIds || !youngest) return;
    const at = visit.current;
    let timer: ReturnType<typeof setTimeout>;
    const look = async () => {
      const id = idNow.current;
      if (id && !document.hidden)
        await Promise.all(
          movingIds.split(',').map((actionId) =>
            api.get<Action>(actionPath(id, actionId)).then(
              (action) => {
                if (at === visit.current)
                  update((known) => withAction(known, action));
              },
              () => undefined
            )
          )
        );
      if (at === visit.current) next();
    };
    const next = () => {
      const long = Date.now() - Date.parse(youngest) > LONG_CALL_MS;
      timer = setTimeout(
        () => void look(),
        long ? LONG_CALL_RECHECK_MS : CALL_RECHECK_MS
      );
    };
    next();
    return () => clearTimeout(timer);
  }, [api, movingIds, update, youngest]);

  // ── Talking ─────────────────────────────────────────────────────

  const stop = useCallback(async () => {
    const turn = runningTurn(turnsNow.current);
    const id = idNow.current;
    if (!turn) return;
    setStopping(true);
    if (isLocal(turn) || !id) {
      stopOnceSent.current = true;
      return;
    }
    const at = visit.current;
    try {
      await api.post(`${conversationPath(id)}/stop`);
      if (at === visit.current) await refresh();
    } catch {
      if (at !== visit.current) return;
      setStopping(false);
      setProblem('stop');
    }
  }, [api, refresh]);

  /**
   * Sends a message. One sent while another is being answered takes over: that
   * turn stops where it is. Resolves false when it was not sent.
   */
  const send = useCallback(
    async (text: string, page: PageHint): Promise<boolean> => {
      const message = text.trim();
      const at = visit.current;
      if (!message || sending.current === at) return false;
      sending.current = at;
      setProblem(null);

      const id = idNow.current;
      const before = runningTurn(turnsNow.current);
      const mine = localTurn(message, new Date(), crypto.randomUUID());
      update((known) => [...known, mine]);
      try {
        if (before && id) {
          await api.post(`${conversationPath(id)}/stop`);
          update((known) => endTurn(known, before.id, 'cancelled'));
        }
        const sent = await deliver(api, {
          conversationId: id,
          text: message,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          page
        });
        // They went to another conversation: this one is answered all the same.
        if (at !== visit.current) return true;
        ticket.current = sent.ticket;
        goTo(sent.conversation);
        update((known) => acceptTurn(known, mine.id, sent.turn));
        if (stopOnceSent.current) void stop();
        return true;
      } catch (error) {
        if (at !== visit.current) return false;
        if (statusOf(error) === 402) {
          update((known) => dropTurn(known, mine.id));
          onOutOfCredit();
          return false;
        }
        const reason = problemOf(error);
        if (reason === 'gone') leave();
        else update((known) => dropTurn(known, mine.id));
        setProblem(reason);
        return false;
      } finally {
        if (sending.current === at) sending.current = null;
      }
    },
    [api, goTo, leave, onOutOfCredit, stop, update]
  );

  // ── Deciding and undoing ────────────────────────────────────────

  /** Runs a request about one card and shows what came of it. */
  const act = useCallback(
    async (actionId: string, path: string, body: object): Promise<boolean> => {
      const id = idNow.current;
      const at = visit.current;
      if (!id) return false;
      const show = (action: Action) => {
        if (at === visit.current) update((known) => withAction(known, action));
      };
      const before = turnsNow.current
        .flatMap((turn) => turn.actions)
        .find((action) => action.id === actionId)?.state;
      setBusy((ids) => new Set(ids).add(actionId));
      setRefusals(({ [actionId]: _, ...others }) => others);
      try {
        show(
          await api.post<Action>(`${actionPath(id, actionId)}/${path}`, body)
        );
        return true;
      } catch (error) {
        // The answer may have been lost on its way back, so what stands is
        // read again before saying that nothing happened.
        const stands = await api
          .get<Action>(actionPath(id, actionId))
          .catch(() => null);
        if (stands) show(stands);
        const happened = !!stands && stands.state !== before;
        if (at === visit.current && !happened)
          setRefusals((known) => ({ ...known, [actionId]: reasonOf(error) }));
        return happened;
      } finally {
        if (at === visit.current)
          setBusy(
            (ids) => new Set([...ids].filter((item) => item !== actionId))
          );
      }
    },
    [api, update]
  );

  const decide = useCallback(
    (actionId: string, accepted: boolean) =>
      act(actionId, 'decision', { accepted }),
    [act]
  );

  /** Takes things back one by one, the last one first, until one refuses. */
  const undo = useCallback(
    async (actionIds: readonly string[]) => {
      for (const actionId of [...actionIds].reverse())
        if (!(await act(actionId, 'undo', {}))) return;
    },
    [act]
  );

  return {
    conversation,
    turns,
    loading,
    working,
    stopping,
    problem,
    busy,
    refusals,
    send,
    stop,
    decide,
    undo,
    open,
    startNew: leave
  };
}
