import { inLanguage, type LocalizedPhrase } from "./blueprints/language";

/**
 * How an agent introduces itself on a call whose surface promises that the
 * person hears, in the greeting, that an AI is calling for the company and that
 * the call is recorded (AGENT-027).
 *
 * It is a value of that one call: the agent's own name, given to the greeting
 * with the rest of the sentence attached. The agent, its greeting and every
 * other call it makes stay as they are.
 */
const INTRODUCTIONS: LocalizedPhrase = {
  en: "{name}, an AI assistant on a recorded line",
  es: "{name}, un asistente de inteligencia artificial en una llamada grabada",
  pt: "{name}, um assistente de inteligência artificial em uma chamada gravada",
  fr: "{name}, un assistant d'intelligence artificielle sur un appel enregistré",
  de: "{name}, ein KI-Assistent in einem aufgezeichneten Anruf",
  it: "{name}, un assistente di intelligenza artificiale in una chiamata registrata",
};

/** The Ringee-owned variables every default greeting names itself with. */
const NAME_VARIABLE = "agent_name";
const COMPANY_VARIABLE = "company_name";

/** The per-call variables that make the agent introduce itself as an AI. */
export function aiIntroductionVariables(agent: {
  name: string;
  voiceLanguage: string | null;
}): Record<string, string> {
  return {
    [NAME_VARIABLE]: inLanguage(INTRODUCTIONS, agent.voiceLanguage).replace(
      "{name}",
      () => agent.name,
    ),
  };
}

/** Whether a greeting says who is calling, and for whom. */
export function greetingIntroduces(
  greeting: string | null | undefined,
): boolean {
  return [NAME_VARIABLE, COMPANY_VARIABLE].every((variable) =>
    greeting?.includes(`{{${variable}}}`),
  );
}

/**
 * Whether a call was placed with the introduction, from its stored variables.
 * Only Ringee can store one: the name is not among the variables a client may
 * send for any agent type.
 */
export function introducedAsAi(variables: unknown): boolean {
  if (!variables || typeof variables !== "object") return false;
  return (
    typeof (variables as Record<string, unknown>)[NAME_VARIABLE] === "string"
  );
}
