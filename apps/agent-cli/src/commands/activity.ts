import { Command } from "commander";
import type {
  CallDetail,
  CallOutcome,
  CallStatus,
  CallbackStatus,
  DayActivityCallback as CallbackEntry,
  MeetingSummary,
} from "@ringee-io/agent";
import { getClient, run } from "../client.js";
import { c, heading, json, kv, line, ok, wantsJson, warn } from "../ui.js";

const CALLBACK_STATUSES: CallbackStatus[] = [
  "scheduled",
  "due",
  "in_progress",
  "completed",
  "missed",
  "cancelled",
];

function printCall(call: CallDetail, opts: { full: boolean }): void {
  const who = call.contact?.name || call.contact?.phoneNumber || call.toNumber;
  const arrow = call.direction === "inbound" ? "←" : "→";
  line(`${c.bold(`${arrow} ${who}`)}  ${c.gray(call.id)}`);
  kv("from", call.fromNumber);
  kv("to", call.toNumber);
  kv("status", call.status);
  kv("when", call.startedAt ?? call.createdAt);
  kv("duration", call.duration);
  kv("outcome", call.outcome);
  kv("disposition", call.dispositionName);
  kv("note", call.outcomeNote);
  if (call.contact?.company) kv("company", call.contact.company);
  kv("recording", call.recordingUrl);
  if (call.transcription) {
    if (opts.full) {
      line(`  ${c.gray("transcript")}`);
      call.transcription.split("\n").forEach((l) => line(`    ${l}`));
    } else {
      const preview = call.transcription.replace(/\s+/g, " ").slice(0, 140);
      const ellipsis = call.transcription.length > 140 ? "…" : "";
      kv("transcript", `${preview}${ellipsis}`);
    }
  }
}

const OUTCOMES: CallOutcome[] = [
  "meeting_booked",
  "sale",
  "interested",
  "follow_up",
  "callback_scheduled",
  "not_interested",
  "no_answer",
  "no_conversation",
  "voicemail",
  "wrong_number",
  "gatekeeper",
];

export function printCallback(cb: CallbackEntry): void {
  const who = cb.contact?.name || cb.contact?.phoneNumber || "(unknown)";
  line(`${c.bold(who)}  ${c.gray(cb.callbackId)}`);
  kv("at", cb.scheduledAt);
  kv("status", cb.status);
  kv("phone", cb.contact?.phoneNumber);
  kv("company", cb.contact?.company);
  kv("campaign", cb.campaign?.name);
  kv("note", cb.note);
  kv("completed", cb.completedAt);
}

function printMeeting(meeting: MeetingSummary): void {
  heading(meeting.title || meeting.meetingId);
  kv("id", meeting.meetingId);
  kv("at", meeting.scheduledAt);
  kv("duration", meeting.duration);
  kv("status", meeting.status);
  kv("location", meeting.location);
}

export function registerActivity(program: Command): void {
  const calls = program.command("calls").description("Browse call history");

  calls
    .command("get <callId>")
    .description("Show one call with its recording, transcript and outcomes")
    .action((callId: string) =>
      run(async () => json(await getClient().getCall({ callId }))),
    );

  calls
    .command("list")
    .description(
      "List calls with full detail — outcome, transcription and recording URL",
    )
    .option("--contact <contactId>", "filter to one contact's calls")
    .option("--agent <id|any|none>", "filter by AI voice agent")
    .option(
      "--campaign <campaignId|none>",
      "only this campaign's calls, or 'none' for calls outside any campaign",
    )
    .option(
      "--outcome <outcomes...>",
      `filter by outcome (one or more of: ${OUTCOMES.join(", ")})`,
    )
    .option("--status <statuses...>", "filter by status (e.g. completed)")
    .option("--from <iso>", "only calls created at or after this ISO datetime")
    .option("--to <iso>", "only calls created at or before this ISO datetime")
    .option("--full", "print the full transcription instead of a preview")
    .option("-p, --page <n>", "page number", (v) => parseInt(v, 10))
    .option("-l, --limit <n>", "page size (max 50)", (v) => parseInt(v, 10))
    .action((opts) =>
      run(async () => {
        const input = {
          contactId: opts.contact,
          campaignId: opts.campaign,
          // Raw argv strings; the client's zod schema validates them.
          outcome: opts.outcome as CallOutcome[] | undefined,
          status: opts.status as CallStatus[] | undefined,
          dateFrom: opts.from,
          dateTo: opts.to,
          page: opts.page,
          limit: opts.limit,
        };
        const client = getClient();
        const res = opts.agent
          ? await client.searchCalls({ ...input, agentId: opts.agent })
          : await client.listCalls(input);
        if (wantsJson()) return json(res);
        if (res.calls.length === 0) {
          warn("No calls matched.");
          return;
        }
        heading(`${res.total} call(s) — page ${res.page}/${res.totalPages}`);
        res.calls.forEach((call) => {
          line("");
          printCall(call, { full: !!opts.full });
        });
      }),
    );

  program
    .command("outcomes")
    .description("Log call outcomes")
    .command("log <callId> [outcome]")
    .description(
      `Record a call outcome — one of ${OUTCOMES.join(", ")} — or one of the ` +
        "workspace's dispositions with --disposition (see `ringee dispositions list`)",
    )
    .option(
      "--disposition <dispositionId>",
      "a workspace disposition; its canonical outcome is recorded",
    )
    .option("--note <note>", "free-text follow-up note")
    .action((callId: string, outcome: string | undefined, opts) =>
      run(async () => {
        if (!outcome && !opts.disposition) {
          throw new Error(
            "Pass an outcome, or --disposition <id> from `ringee dispositions list`.",
          );
        }
        const res = await getClient().logCallOutcome({
          callId,
          outcome: outcome as CallOutcome | undefined,
          dispositionId: opts.disposition,
          outcomeNote: opts.note,
        });
        if (wantsJson()) return json(res);
        ok(`Outcome logged: ${res.outcome}`);
        kv("call", res.callId);
        kv("disposition", res.disposition?.name);
        kv("note", res.outcomeNote);
      }),
    );

  program
    .command("dispositions")
    .description("Your workspace's dispositions")
    .command("list")
    .description(
      "List the workspace's dispositions and the canonical outcome each maps to",
    )
    .action(() =>
      run(async () => {
        const res = await getClient().listDispositions();
        if (wantsJson()) return json(res);
        if (res.dispositions.length === 0) {
          warn("No active dispositions.");
          return;
        }
        heading(`${res.dispositions.length} disposition(s)`);
        res.dispositions.forEach((d) => {
          line("");
          line(
            `${c.bold(d.name)}  ${c.gray(d.id)}${d.isDefault ? "" : c.gray("  (not offered by default)")}`,
          );
          kv("maps to", d.canonicalOutcome);
          kv("description", d.description);
        });
      }),
    );

  const callbacks = program
    .command("callbacks")
    .description("Manage scheduled callbacks");

  callbacks
    .command("list")
    .description("List scheduled callbacks, soonest first")
    .option(
      "--status <status>",
      `filter by status (${CALLBACK_STATUSES.join(", ")})`,
    )
    .option("-p, --page <n>", "page number", (v) => parseInt(v, 10))
    .option("-l, --limit <n>", "page size (max 50)", (v) => parseInt(v, 10))
    .action((opts) =>
      run(async () => {
        const res = await getClient().listCallbacks({
          status: opts.status as CallbackStatus | undefined,
          page: opts.page,
          limit: opts.limit,
        });
        if (wantsJson()) return json(res);
        if (res.callbacks.length === 0) {
          warn("No callbacks matched.");
          return;
        }
        heading(
          `${res.total} callback(s) — page ${res.page}/${res.totalPages}`,
        );
        res.callbacks.forEach((cb) => {
          line("");
          printCallback(cb);
        });
      }),
    );

  callbacks
    .command("create <contactId> <scheduledAt>")
    .description(
      "Schedule a callback (scheduledAt = ISO-8601 with offset, future)",
    )
    .option("--call <callId>", "source call id")
    .option("--note <note>")
    .action((contactId: string, scheduledAt: string, opts) =>
      run(async () => {
        const res = await getClient().createCallback({
          contactId,
          scheduledAt,
          callId: opts.call,
          note: opts.note,
        });
        if (wantsJson()) return json(res);
        ok("Callback scheduled.");
        kv("id", res.callbackId);
        kv("at", res.scheduledAt);
        kv("status", res.status);
      }),
    );

  callbacks
    .command("cancel <callbackId>")
    .description("Cancel a callback and its reminders")
    .action((callbackId: string) =>
      run(async () => {
        const result = await getClient().cancelCallback({ callbackId });
        if (wantsJson()) return json(result);
        ok("Callback cancelled.");
        kv("id", result.callbackId);
      }),
    );

  callbacks
    .command("reschedule <callbackId> <scheduledAt>")
    .description("Move a callback to a future time (ISO-8601 with offset)")
    .action((callbackId: string, scheduledAt: string) =>
      run(async () => {
        const result = await getClient().rescheduleCallback({
          callbackId,
          scheduledAt,
        });
        if (wantsJson()) return json(result);
        ok("Callback rescheduled.");
        kv("at", result.scheduledAt);
      }),
    );

  callbacks
    .command("complete <callbackId>")
    .description("Mark a callback as completed")
    .action((callbackId: string) =>
      run(async () => {
        const result = await getClient().completeCallback({ callbackId });
        if (wantsJson()) return json(result);
        ok("Callback completed.");
        kv("id", result.callbackId);
      }),
    );

  const meetings = program
    .command("meetings")
    .description("Manage Ringee calendar meetings");

  meetings
    .command("list")
    .description("List meetings visible in the current workspace")
    .option("--status <status>")
    .option("--calendar <calendarId>")
    .option("--from <iso>", "window start (ISO-8601 with offset)")
    .option("--to <iso>", "window end (ISO-8601 with offset)")
    .option("--search <text>")
    .option("--page <n>", "page number", Number)
    .option("--limit <n>", "page size (max 50)", Number)
    .action((opts) =>
      run(async () => {
        const result = await getClient().listMeetings({
          status: opts.status,
          calendarId: opts.calendar,
          from: opts.from,
          to: opts.to,
          search: opts.search,
          page: opts.page,
          limit: opts.limit,
        });
        if (wantsJson()) return json(result);
        heading(
          `${result.total} meeting(s) — page ${result.page}/${result.totalPages}`,
        );
        result.meetings.forEach(printMeeting);
      }),
    );

  meetings
    .command("get <meetingId>")
    .description("Show details of one meeting")
    .action((meetingId: string) =>
      run(async () => {
        const meeting = await getClient().getMeeting({ meetingId });
        if (wantsJson()) return json(meeting);
        printMeeting(meeting);
        kv("notes", meeting.notes);
      }),
    );

  meetings
    .command("update <meetingId>")
    .description("Update a meeting")
    .option("--at <iso>", "new start (ISO-8601 with offset)")
    .option("--title <title>")
    .option("--duration <minutes>", "duration in minutes", Number)
    .option("--location <location>")
    .option("--notes <notes>")
    .action((meetingId: string, opts) =>
      run(async () => {
        const meeting = await getClient().updateMeeting({
          meetingId,
          scheduledAt: opts.at,
          duration: opts.duration,
          title: opts.title,
          location: opts.location,
          notes: opts.notes,
        });
        if (wantsJson()) return json(meeting);
        printMeeting(meeting);
      }),
    );

  meetings
    .command("cancel <meetingId>")
    .description("Cancel a meeting and withdraw its calendar event")
    .option("-y, --yes", "confirm cancellation")
    .action((meetingId: string, opts) =>
      run(async () => {
        if (!opts.yes) throw new Error("Cancelling a meeting requires --yes.");
        const meeting = await getClient().cancelMeeting({
          meetingId,
          confirm: true,
        });
        if (wantsJson()) return json(meeting);
        printMeeting(meeting);
      }),
    );

  meetings
    .command("schedule <contactId> <scheduledAt>")
    .description("Book a meeting (scheduledAt = ISO-8601 with offset)")
    .option("--title <title>")
    .option("--duration <minutes>", "default 30", (v) => parseInt(v, 10))
    .option("--location <location>", "address or video URL")
    .option(
      "--email <attendeeEmail>",
      "external attendee (sends invite if calendar connected)",
    )
    .option(
      "--call <callId>",
      "source call id (sets outcome to meeting_booked)",
    )
    .option(
      "--calendar <calendarId>",
      "Ringee calendar to book on (default: the workspace's global calendar)",
    )
    .option("--notes <notes>")
    .action((contactId: string, scheduledAt: string, opts) =>
      run(async () => {
        const res = await getClient().scheduleMeeting({
          contactId,
          scheduledAt,
          title: opts.title,
          duration: opts.duration,
          location: opts.location,
          attendeeEmail: opts.email,
          callId: opts.call,
          calendarId: opts.calendar,
          notes: opts.notes,
        });
        if (wantsJson()) return json(res);
        ok("Meeting scheduled.");
        kv("id", res.meetingId);
        kv("at", res.scheduledAt);
        kv("duration", res.duration);
        kv("status", res.status);
        if (res.calendarId) kv("calendar", res.calendarId);
        // A failed external event never means the booking failed.
        if (res.externalSyncStatus === "failed") {
          kv("external event", "failed — retry from the meeting");
        }
      }),
    );
}
