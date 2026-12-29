'use client';

import { createContext, useContext } from 'react';

/** What a card or a row can ask of the assistant around it. */
export interface Commands {
  /** Sends a message as if the person had written it. */
  ask: (text: string) => void;
  /** Leaves the beginning of a sentence in the field, for them to finish. */
  fill: (text: string) => void;
  /** Gets out of the way: they are going to another page, or calling. */
  minimize: () => void;
  decide: (actionId: string, accepted: boolean) => void;
  undo: (actionIds: readonly string[]) => void;
  /** Cards waiting for the server. */
  busy: ReadonlySet<string>;
  /** Why it refused a card. Null when it did not say. */
  refusals: Readonly<Record<string, string | null>>;
  now: number;
}

const Context = createContext<Commands | null>(null);

export const CommandsProvider = Context.Provider;

export function useCommands(): Commands {
  const commands = useContext(Context);
  if (!commands) throw new Error('The assistant is not mounted around this');
  return commands;
}
