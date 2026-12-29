import type { Step, StepFacts } from '../types';

/** The ways to say a finished step, the one that tells the most first. */
const TELLINGS: ReadonlyArray<[string, ReadonlyArray<keyof StepFacts>]> = [
  ['nameAt', ['name', 'at']],
  ['nameCompany', ['name', 'company']],
  ['name', ['name']],
  ['outcome', ['outcome']],
  ['at', ['at']],
  ['count', ['count']]
];

/**
 * Which text says a step. `has` tells what is written: a step the server
 * learned after this page was loaded reads as a plain lookup.
 */
export function stepKey(step: Step, has: (key: string) => boolean): string {
  const base = has(`steps.${step.kind}.now`)
    ? `steps.${step.kind}`
    : 'steps.read';
  if (step.state === 'running') return `${base}.now`;
  if (step.state === 'failed') return `${base}.failed`;
  const telling = TELLINGS.find(
    ([key, facts]) =>
      facts.every((fact) => step.facts[fact] !== undefined) &&
      has(`${base}.${key}`)
  );
  return `${base}.${telling ? telling[0] : 'done'}`;
}
