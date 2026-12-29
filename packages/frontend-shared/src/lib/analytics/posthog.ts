"use client";

import posthog, { type CaptureResult } from "posthog-js";
import {
  CLIENT_ANALYTICS_EVENTS,
  CLIENT_ANALYTICS_SCHEMA_VERSION,
  CLIENT_ENVELOPE,
  type ClientAnalyticsEvent,
} from "./events";
import { isMeasuredPage, isWorkspacePage } from "./pages";
import {
  redactText,
  sanitizeFrameUrl,
  sanitizePath,
  sanitizeStackFrame,
  sanitizeUrl,
  sanitizeValue,
} from "./sanitize";

/**
 * The dashboard's PostHog client (Stage 4B), owned by `useAnalytics`.
 *
 * - Public configuration only: the project key and ingestion host. No
 *   personal or management key ever reaches the browser.
 * - One identity with the backend: the internal user id, and the effective
 *   workspace as the `workspace` group — both from `GET /analytics/identity`.
 *   The person stays identified in this browser until they sign out or
 *   somebody else signs in. Never drop them because a page loaded: `reset`
 *   ends the session too, and each reload then counts as another visit.
 * - The workspace is the page's own, not the one PostHog kept from an earlier
 *   page or another tab (`scrubEvent`). A dashboard page learns it from the
 *   API a moment after it loads, and what it captures until then waits.
 * - No autocapture, no session replay, no surveys, no flags, no automatic
 *   exception capture (Sentry owns uncaught errors in the browser): every
 *   event is an allowlisted one, and `before_send` sanitizes URLs once more.
 * - Pageviews are captured by `PostHogPageviews` alone, so the dashboard's
 *   gtag/Ahrefs pageviews and these never double up.
 *
 * Without `NEXT_PUBLIC_POSTHOG_KEY` nothing loads and every call is a no-op.
 */

const KEY = process.env.NEXT_PUBLIC_POSTHOG_KEY;
const HOST = process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com";
const ENVIRONMENT =
  process.env.NEXT_PUBLIC_RINGEE_ENVIRONMENT ||
  process.env.NEXT_PUBLIC_VERCEL_ENV ||
  process.env.NODE_ENV ||
  "development";
const RELEASE =
  process.env.NEXT_PUBLIC_RINGEE_RELEASE ||
  process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA ||
  "unversioned";

export const ANALYTICS_WORKSPACE_GROUP = "workspace";

export interface AnalyticsIdentity {
  distinctId: string;
  workspace: { key: string; type: "personal" | "organization" };
  /** Ringee's own staff: left out of the numbers by PostHog's test filter. */
  internal?: boolean;
}

/**
 * How long a dashboard page's events wait for its workspace: all but one load
 * in a hundred know it by then (1.3 s at the median, December 2026).
 */
const IDENTITY_WAIT_MS = 10_000;

interface HeldEvent {
  event: string;
  properties: Record<string, unknown>;
  at: Date;
}

let started = false;
/** The workspace on screen; null outside the dashboard and until it is known. */
let workspace: AnalyticsIdentity["workspace"] | null = null;
/** What is waiting for the workspace; null when nothing has to. */
let held: HeldEvent[] | null = null;
let heldUntil: ReturnType<typeof setTimeout> | undefined;

/** The envelope every event carries, as super properties. */
function registerEnvelope(): void {
  posthog.register({
    schema_version: CLIENT_ANALYTICS_SCHEMA_VERSION,
    actor_type: "human",
    environment: ENVIRONMENT,
    release_version: RELEASE,
  });
}

/** `reset` clears super properties too: the envelope is registered again. */
function resetPerson(): void {
  posthog.reset();
  registerEnvelope();
}

/** Who this browser is identified as, on this page or an earlier one. */
function identifiedPerson(): string | null {
  return posthog.get_property("$user_state") === "identified"
    ? posthog.get_distinct_id()
    : null;
}

/** Captures an event, or keeps it until the page knows its workspace. */
function emit(
  event: string,
  properties: Record<string, unknown>,
  at?: Date,
): void {
  if (held) held.push({ event, properties, at: at ?? new Date() });
  else posthog.capture(event, properties, at && { timestamp: at });
}

/** Sends what was waiting, each event at the time it happened. */
function releaseHeld(leaving = false): void {
  const events = held ?? [];
  held = null;
  clearTimeout(heldUntil);
  try {
    for (const { event, properties, at } of events) {
      posthog.capture(event, properties, {
        timestamp: at,
        // A page being closed only delivers beacons.
        ...(leaving && { transport: "sendBeacon" as const }),
      });
    }
  } catch {
    // Ignore: analytics is optional.
  }
}

export function analyticsEnabled(): boolean {
  return typeof window !== "undefined" && Boolean(KEY);
}

/** Loads the SDK once, in the browser, when a project key is configured. */
export function ensureAnalytics(): boolean {
  if (!analyticsEnabled()) return false;
  if (started) return true;
  started = true;
  try {
    // Ahead of PostHog's own listener, which closes the page's last view.
    window.addEventListener("pagehide", () => releaseHeld(true));
    posthog.init(KEY!, {
      api_host: HOST,
      // Pageviews are captured explicitly (PostHogPageviews), leaves too.
      capture_pageview: false,
      capture_pageleave: true,
      autocapture: false,
      capture_dead_clicks: false,
      capture_heatmaps: false,
      rageclick: false,
      capture_performance: false,
      // Later, reviewed steps (Stage 4 §12): replay, surveys, flags.
      disable_session_recording: true,
      disable_surveys: true,
      disable_product_tours: true,
      disable_conversations: true,
      disable_web_experiments: true,
      advanced_disable_flags: true,
      // Sentry owns uncaught browser errors; journeys capture their own.
      capture_exceptions: false,
      person_profiles: "identified_only",
      mask_all_text: true,
      mask_all_element_attributes: true,
      mask_personal_data_properties: true,
      before_send: scrubEvent,
    });
    registerEnvelope();
  } catch {
    // Telemetry never breaks the page.
  }
  return true;
}

/**
 * The dashboard is asking whose page this is: from here on its events wait
 * for the answer, and go out without a workspace if none comes in time.
 */
export function awaitAnalyticsIdentity(): void {
  if (!ensureAnalytics()) return;
  workspace = null;
  if (held) return;
  held = [];
  heldUntil = setTimeout(releaseHeld, IDENTITY_WAIT_MS);
}

/**
 * Applies the identity the server derived: the same human id the backend
 * facts carry, and the effective workspace group.
 */
export function applyAnalyticsIdentity(next: AnalyticsIdentity): void {
  if (!ensureAnalytics()) return;
  try {
    const known = identifiedPerson();
    if (known !== next.distinctId) {
      // Identifying over somebody else would continue their session.
      if (known) resetPerson();
      posthog.identify(next.distinctId);
    }
    if (next.internal) posthog.setInternalOrTestUser();
    // Announced once per browser; each event names it on its own.
    if (posthog.getGroups()[ANALYTICS_WORKSPACE_GROUP] !== next.workspace.key) {
      posthog.group(ANALYTICS_WORKSPACE_GROUP, next.workspace.key, {
        workspace_type: next.workspace.type,
      });
    }
    workspace = next.workspace;
    releaseHeld();
  } catch {
    // Ignore: analytics is optional.
  }
}

/**
 * Nobody is signed in: whoever this browser was identified as is not the
 * author of what comes next. Does nothing for a visitor.
 */
export function clearAnalyticsIdentity(): void {
  if (!ensureAnalytics()) return;
  clearAnalyticsWorkspace();
  try {
    if (identifiedPerson()) resetPerson();
  } catch {
    // Ignore.
  }
}

/** The dashboard closed: the pages outside it belong to no workspace. */
export function clearAnalyticsWorkspace(): void {
  workspace = null;
  releaseHeld();
}

/**
 * The visitor this browser reports as, for a request the server records on
 * their behalf. Undefined once somebody is identified here: what a new request
 * leads to must not be taken for theirs.
 */
export function analyticsVisitorId(): string | undefined {
  if (!ensureAnalytics()) return undefined;
  try {
    return identifiedPerson() ? undefined : posthog.get_distinct_id();
  } catch {
    return undefined;
  }
}

/** One allowlisted interaction or exposure, with its workspace. */
export function captureClientEvent(
  event: ClientAnalyticsEvent,
  properties: Record<string, unknown> = {},
): void {
  if (!ensureAnalytics()) return;
  try {
    const allowed = new Set<string>([
      ...CLIENT_ENVELOPE,
      ...CLIENT_ANALYTICS_EVENTS[event],
    ]);
    const clean: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(properties)) {
      if (!allowed.has(key)) continue;
      const sanitized = sanitizeValue(value);
      if (sanitized !== undefined) clean[key] = sanitized;
    }
    emit(event, clean);
  } catch {
    // Ignore.
  }
}

/**
 * A page view, with the address and time it had: the SDK may have loaded after
 * the visitor moved on. Called by `PostHogPageviews` only.
 */
export function capturePageview(view: { url: string; at: Date }): void {
  if (!ensureAnalytics()) return;
  try {
    const { pathname } = new URL(view.url);
    if (isWorkspacePage(pathname) && !workspace) awaitAnalyticsIdentity();
    emit("$pageview", { $current_url: view.url, $pathname: pathname }, view.at);
  } catch {
    // Ignore.
  }
}

/** Where a journey exception happened, in bounded vocabulary. */
export interface ClientExceptionContext {
  component: string;
  operation: string;
  journeyStep: string;
  severity?: "warning" | "error" | "critical";
  /** A normalized code (`http_502`, `timeout`) — never a message. */
  errorCode?: string;
  /** Opaque, authorized correlation ids. */
  correlation?: Record<string, string | null | undefined>;
}

/**
 * A technical failure of a scoped journey (number lookup, first call,
 * booking, AI activation). Not for expected blockers. The message and stack
 * are redacted before the SDK sees them; Sentry keeps owning uncaught errors.
 */
export function captureClientException(
  error: unknown,
  context: ClientExceptionContext,
): void {
  if (!ensureAnalytics()) return;
  try {
    const source = error instanceof Error ? error : new Error(String(error));
    const copy = new Error(redactText(source.message));
    copy.name = /^[A-Za-z][A-Za-z0-9_]{0,60}$/.test(source.name)
      ? source.name
      : "Error";
    copy.stack = (source.stack ?? "")
      .split("\n")
      .slice(0, 30)
      .map((line) =>
        line.trimStart().startsWith("at ")
          ? sanitizeStackFrame(line)
          : redactText(line),
      )
      .join("\n");
    const correlation: Record<string, string> = {};
    for (const [key, value] of Object.entries(context.correlation ?? {})) {
      if (/^[a-z_]{1,32}$/.test(key) && typeof value === "string" && value) {
        const clean = sanitizeValue(value);
        if (typeof clean === "string")
          correlation[`correlation_${key}`] = clean;
      }
    }
    posthog.captureException(copy, {
      runtime: "browser",
      component: bounded(context.component),
      operation: bounded(context.operation),
      journey_step: bounded(context.journeyStep),
      severity: context.severity ?? "error",
      error_code: bounded(context.errorCode ?? normalizeCode(error)),
      ...correlation,
    });
  } catch {
    // Ignore.
  }
}

function bounded(value: string): string {
  const clean = value.trim().slice(0, 64);
  return /^[A-Za-z0-9_.:-]+$/.test(clean) ? clean : "unspecified";
}

function normalizeCode(error: unknown): string {
  const candidate = error as {
    status?: unknown;
    code?: unknown;
    name?: unknown;
  };
  if (typeof candidate?.status === "number") return `http_${candidate.status}`;
  if (
    typeof candidate?.code === "string" &&
    /^[a-z_]{2,40}$/i.test(candidate.code)
  ) {
    return candidate.code;
  }
  if (typeof candidate?.name === "string") return bounded(candidate.name);
  return "unknown";
}

/**
 * The last pass over every outgoing event, PostHog's own included: the pages
 * nobody measures, addresses, exception messages and the workspace.
 */
function scrubEvent(event: CaptureResult | null): CaptureResult | null {
  if (!event) return event;
  if (!isMeasuredPage(window.location.pathname)) return null;
  const properties: Record<string, unknown> = scrubAddresses(event.properties);
  for (const key of ["$set", "$set_once"]) {
    if (properties[key]) {
      properties[key] = scrubAddresses(
        properties[key] as Record<string, unknown>,
      );
    }
  }
  // `$groupidentify` announces a group; any other event happens in one.
  if (event.event !== "$groupidentify") {
    delete properties.$groups;
    if (workspace) {
      properties.workspace_key = workspace.key;
      properties.workspace_type = workspace.type;
      properties.$groups = { [ANALYTICS_WORKSPACE_GROUP]: workspace.key };
    }
  }
  const list = properties.$exception_list;
  if (Array.isArray(list)) {
    properties.$exception_list = list.map((entry) => {
      if (!entry || typeof entry !== "object") return entry;
      const item = { ...(entry as Record<string, unknown>) };
      if (typeof item.value === "string") item.value = redactText(item.value);
      const stacktrace = item.stacktrace as { frames?: unknown } | undefined;
      if (stacktrace && Array.isArray(stacktrace.frames)) {
        item.stacktrace = {
          ...stacktrace,
          frames: stacktrace.frames.map(scrubFrame),
        };
      }
      return item;
    });
  }
  // Snapshot of the DOM, chain of elements: never needed, never sent.
  delete properties.$elements;
  delete properties.$elements_chain;
  return {
    ...event,
    properties,
    ...(event.$set && { $set: scrubAddresses(event.$set) }),
    ...(event.$set_once && { $set_once: scrubAddresses(event.$set_once) }),
  } as CaptureResult;
}

/**
 * A copy with every address sanitized. PostHog repeats the page's under many
 * names (`$session_entry_url`, `$prev_pageview_pathname`, the person's
 * `$initial_current_url`), so they are told by how the names end.
 */
function scrubAddresses(
  properties: Record<string, unknown>,
): Record<string, unknown> {
  const clean = { ...properties };
  for (const [key, value] of Object.entries(clean)) {
    if (typeof value !== "string") continue;
    if (/pathname$/i.test(key)) clean[key] = sanitizePath(value);
    // A referrer may be `$direct`, or an app without a web address.
    else if (/(?:url|referrer)$/i.test(key) && value.startsWith("http")) {
      clean[key] = sanitizeUrl(value);
    }
  }
  return clean;
}

/**
 * A frame as the SDK parsed it: its script URLs sanitized once more, and no
 * source context or variables — as the server's `scrubFrame` does.
 */
function scrubFrame(frame: unknown): unknown {
  if (!frame || typeof frame !== "object") return frame;
  const clean = { ...(frame as Record<string, unknown>) };
  for (const key of ["context_line", "pre_context", "post_context", "vars"]) {
    delete clean[key];
  }
  for (const key of ["filename", "abs_path"]) {
    const value = clean[key];
    if (typeof value === "string" && value.includes("://")) {
      clean[key] = sanitizeFrameUrl(value);
    }
  }
  return clean;
}
