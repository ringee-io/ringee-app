import { createHash } from "node:crypto";
import {
  BadGatewayException,
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { apiConfiguration } from "@ringee/configuration";
import {
  CallRepository,
  CallShareLinkRepository,
  type CallShareDetail,
  type CallShareLink,
  type CallShareLinkSettings,
} from "@ringee/database";
import {
  CryptoService,
  EMAIL_PROVIDER,
  RedisService,
  type EmailInterface,
  type OwnershipContext,
} from "@ringee/platform";
import {
  hashShareToken,
  isShareTokenShape,
  newShareToken,
} from "./call-share-token";
import {
  DEFAULT_SHARE_SETTINGS,
  buildSharedCallView,
  expiryFrom,
  hasSomethingToShare,
  isLinkLive,
  settingsOf,
  shareAvailability,
  sharedRecordingFileName,
  sharedRecordingUrl,
} from "./call-share-view";
import type {
  CallShareLinkView,
  CallShareSettings,
  CallShareSettingsPatch,
  CallShareState,
  SharedCallAudio,
  SharedCallView,
} from "./call-share.types";

const NOTHING_TO_SHARE =
  "Turn on the recording or the transcript so there's something to share.";

/** A viewer reopening the page within this window is still one open. */
const VIEW_DEDUPE_SECONDS = 10 * 60;
/** One report per viewer and link a day; the team hears once a day per link. */
const REPORT_DEDUPE_SECONDS = 24 * 60 * 60;
/** How long storage may take to start answering for a recording. */
const AUDIO_HEADERS_TIMEOUT_MS = 15_000;

const BOOLEAN_SETTINGS = [
  "showRecording",
  "showTranscript",
  "showOutcome",
  "showContact",
  "showAgent",
  "showNotes",
  "showPhones",
  "allowDownload",
] as const;

/**
 * Every failed open answers the same, whatever failed — unknown, revoked,
 * expired, or a call that left its workspace — like a magic link (SESS-002).
 */
const unavailable = () =>
  new NotFoundException("This link is no longer available");

/** `settings` with what `patch` names, and only valid values of it. */
function applyPatch(
  settings: CallShareSettings,
  patch: CallShareSettingsPatch,
): CallShareSettings {
  const next = { ...settings };
  for (const key of BOOLEAN_SETTINGS) {
    const value = patch[key];
    if (typeof value === "boolean") next[key] = value;
  }
  if (patch.expiresInDays !== undefined) {
    next.expiresInDays = patch.expiresInDays ?? null;
  }
  return next;
}

/** One request `Range` this route forwards: a single byte range, or none. */
function singleByteRange(header: string | undefined): string | undefined {
  if (!header || header.length > 64) return undefined;
  return /^bytes=(\d+-\d*|-\d+)$/.test(header.trim())
    ? header.trim()
    : undefined;
}

const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex").slice(0, 24);

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/**
 * Public links to calls (CALL-017).
 *
 * Whoever may open a call in the dashboard — anyone in its workspace for an
 * admin, only their own calls for an organization member (CALL-016) — may
 * share it, change what its page shows, and revoke it. A call has one live
 * link at a time; its options change that same link at once.
 *
 * The public side resolves a token to its link and rebuilds the page from the
 * call on every open, through `buildSharedCallView` and only through it, so a
 * revoke, an expiry or a turned-off detail reaches a URL already sent.
 */
@Injectable()
export class CallShareService {
  private readonly logger = new Logger(CallShareService.name);

  constructor(
    private readonly calls: CallRepository,
    private readonly links: CallShareLinkRepository,
    private readonly crypto: CryptoService,
    private readonly redis: RedisService,
    @Inject(EMAIL_PROVIDER) private readonly email: EmailInterface,
  ) {}

  // ── Managing a call's link ─────────────────────────────────────────────

  async getForCall(
    ctx: OwnershipContext,
    callId: string,
    options: { filterUserId?: string } = {},
  ): Promise<CallShareState> {
    const call = await this.loadCall(ctx, callId, options);
    return this.stateOf(call, await this.links.findLatestForCall(call.id));
  }

  /**
   * Creates the call's link and returns it. A call that already has a live
   * link gets that one back unchanged: a second click never replaces a URL
   * someone just copied.
   */
  async create(
    ctx: OwnershipContext,
    callId: string,
    input: CallShareSettingsPatch,
    actorUserId: string,
    options: { filterUserId?: string } = {},
  ): Promise<CallShareState> {
    const call = await this.loadCall(ctx, callId, options);
    const settings = applyPatch(DEFAULT_SHARE_SETTINGS, input);
    if (!hasSomethingToShare(settings, shareAvailability(call))) {
      throw new BadRequestException(NOTHING_TO_SHARE);
    }

    const now = new Date();
    const token = newShareToken();
    const { link } = await this.links.createUnlessLive(
      {
        callId: call.id,
        userId: call.userId,
        organizationId: call.organizationId,
        tokenHash: hashShareToken(token),
        tokenEncrypted: this.crypto.encrypt({ token }),
        ...this.settingsData(settings),
        expiresAt: expiryFrom(settings.expiresInDays, now),
        createdByUserId: actorUserId,
      },
      now,
    );
    return this.stateOf(call, link, now);
  }

  /** Changes what the live link shows, at once, on the same URL. */
  async update(
    ctx: OwnershipContext,
    callId: string,
    patch: CallShareSettingsPatch,
    options: { filterUserId?: string } = {},
  ): Promise<CallShareState> {
    const call = await this.loadCall(ctx, callId, options);
    const now = new Date();
    const live = await this.links.findLiveForCall(call.id);
    if (!live || !isLinkLive(live, now)) {
      throw new NotFoundException("This call has no live link");
    }

    const next = applyPatch(settingsOf(live), patch);
    if (!hasSomethingToShare(next, shareAvailability(call))) {
      throw new BadRequestException(NOTHING_TO_SHARE);
    }

    const updated = await this.links.updateLive(live.id, {
      ...this.settingsData(next),
      // A new expiry counts from now; leaving it alone keeps the date.
      ...(patch.expiresInDays !== undefined
        ? { expiresAt: expiryFrom(next.expiresInDays, now) }
        : { expiresInDays: live.expiresInDays }),
    });
    if (!updated) throw new NotFoundException("This call has no live link");
    return this.stateOf(call, updated, now);
  }

  /** Turns the live link off. Revoking twice is not an error. */
  async revoke(
    ctx: OwnershipContext,
    callId: string,
    actorUserId: string,
    options: { filterUserId?: string } = {},
  ): Promise<CallShareState> {
    const call = await this.loadCall(ctx, callId, options);
    const live = await this.links.findLiveForCall(call.id);
    if (live) await this.links.revoke(live.id, actorUserId);
    return this.stateOf(call, await this.links.findLatestForCall(call.id));
  }

  // ── The public page ────────────────────────────────────────────────────

  /** The page a token opens: only what its link allows, read fresh. */
  async openShared(token: string): Promise<SharedCallView> {
    const { link, call } = await this.resolve(token);
    const view = buildSharedCallView(call, settingsOf(link));
    if (!view.recording && !view.transcript) throw unavailable();
    return view;
  }

  /**
   * Counts an open. A viewer reopening the page within ten minutes is still
   * the one open, so a refresh does not inflate "Opened N times".
   */
  async recordView(token: string, viewer: string): Promise<void> {
    const { link } = await this.resolve(token);
    const fresh = await this.claimOnce(
      `ringee:call-share:view:${link.id}:${digest(viewer)}`,
      VIEW_DEDUPE_SECONDS,
    );
    if (fresh) await this.links.recordView(link.id);
  }

  /**
   * A viewer reports the page. It is counted on the link once per viewer a
   * day, and the team is told once a day per link — by email, best-effort.
   */
  async report(token: string, viewer: string): Promise<void> {
    const { link, call } = await this.resolve(token);
    const fresh = await this.claimOnce(
      `ringee:call-share:report:${link.id}:${digest(viewer)}`,
      REPORT_DEDUPE_SECONDS,
    );
    if (!fresh) return;
    await this.links.recordReport(link.id);

    const tellTeam = await this.claimOnce(
      `ringee:call-share:report-email:${link.id}`,
      REPORT_DEDUPE_SECONDS,
    );
    if (tellTeam) {
      void this.emailReport(link, call).catch((error: unknown) => {
        this.logger.warn(
          `Could not email the report of shared link ${link.id}: ${(error as Error)?.name ?? "error"}`,
        );
      });
    }
  }

  /**
   * The recording, streamed from the public copy (REC-001) through this API,
   * so the storage URL never reaches the viewer and a revoke stops the audio
   * too. One byte range is forwarded, which is what lets the player seek.
   */
  async openAudio(
    token: string,
    request: { range?: string; download?: boolean; signal?: AbortSignal },
  ): Promise<SharedCallAudio> {
    const { link, call } = await this.resolve(token);
    const url = sharedRecordingUrl(call);
    if (!link.showRecording || !url) throw unavailable();
    if (request.download && !link.allowDownload) throw unavailable();

    const range = singleByteRange(request.range);
    const upstream = new AbortController();
    request.signal?.addEventListener("abort", () => upstream.abort(), {
      once: true,
    });
    const timer = setTimeout(() => upstream.abort(), AUDIO_HEADERS_TIMEOUT_MS);
    let res: Response;
    try {
      // The URL is the one recording processing stored for its own upload,
      // never one a client sent.
      res = await fetch(url, {
        headers: range ? { Range: range } : undefined,
        signal: upstream.signal,
      });
    } catch {
      throw new BadGatewayException("The recording could not be read");
    } finally {
      clearTimeout(timer);
    }

    if ((res.status !== 200 && res.status !== 206) || !res.body) {
      await res.body?.cancel().catch(() => undefined);
      if (res.status === 416) {
        throw new BadRequestException("The requested range is not available");
      }
      this.logger.warn(
        `Shared link ${link.id}: storage answered ${res.status} for its recording`,
      );
      throw new BadGatewayException("The recording could not be read");
    }

    return {
      status: res.status,
      body: res.body,
      contentLength: res.headers.get("content-length"),
      contentRange:
        res.status === 206 ? res.headers.get("content-range") : null,
      fileName: request.download
        ? sharedRecordingFileName(call, settingsOf(link))
        : null,
    };
  }

  // ── Internals ──────────────────────────────────────────────────────────

  private async loadCall(
    ctx: OwnershipContext,
    callId: string,
    options: { filterUserId?: string },
  ): Promise<CallShareDetail> {
    const call = await this.calls.findShareDetailForOwner(ctx, callId, options);
    if (!call) throw new NotFoundException("Call not found");
    return call;
  }

  /**
   * The live link a token opens, with its call. The call must still be in
   * the workspace the link was made in, and a personal workspace whose owner
   * was blocked shares nothing (WRK-007).
   */
  private async resolve(
    token: string,
    now: Date = new Date(),
  ): Promise<{ link: CallShareLink; call: CallShareDetail }> {
    if (!isShareTokenShape(token)) throw unavailable();
    const found = await this.links.findByTokenHash(hashShareToken(token));
    if (!found || !isLinkLive(found, now)) throw unavailable();
    const { call, ...link } = found;
    const inWorkspace = link.organizationId
      ? call.organizationId === link.organizationId
      : call.organizationId === null &&
        call.userId === link.userId &&
        !call.user?.blockedAt;
    if (!inWorkspace) throw unavailable();
    return { link, call };
  }

  private stateOf(
    call: CallShareDetail,
    latest: CallShareLink | null,
    now: Date = new Date(),
  ): CallShareState {
    const preview = buildSharedCallView(call, {
      ...DEFAULT_SHARE_SETTINGS,
      showNotes: true,
      showPhones: true,
    });
    return {
      link: latest && isLinkLive(latest, now) ? this.present(latest) : null,
      lastSettings: latest ? settingsOf(latest) : null,
      available: shareAvailability(call),
      preview: preview.transcript
        ? {
            ...preview,
            transcript: {
              ...preview.transcript,
              lines: preview.transcript.lines.slice(0, 1),
            },
          }
        : preview,
    };
  }

  private present(link: CallShareLink): CallShareLinkView {
    return {
      url: this.urlOf(link),
      settings: settingsOf(link),
      expiresAt: link.expiresAt,
      viewCount: link.viewCount,
      lastViewedAt: link.lastViewedAt,
      createdAt: link.createdAt,
    };
  }

  /** The link's URL, read back from its encrypted token. */
  private urlOf(link: CallShareLink): string | null {
    try {
      const { token } = this.crypto.decrypt(link.tokenEncrypted);
      if (!isShareTokenShape(token)) return null;
      return `${apiConfiguration.FRONTEND_URL.replace(/\/+$/, "")}/c/${token}`;
    } catch {
      this.logger.warn(`Shared link ${link.id}: its token could not be read`);
      return null;
    }
  }

  private settingsData(
    settings: CallShareSettings,
  ): Omit<CallShareLinkSettings, "expiresAt"> {
    return {
      showRecording: settings.showRecording,
      showTranscript: settings.showTranscript,
      showOutcome: settings.showOutcome,
      showContact: settings.showContact,
      showAgent: settings.showAgent,
      showNotes: settings.showNotes,
      showPhones: settings.showPhones,
      allowDownload: settings.allowDownload,
      expiresInDays: settings.expiresInDays,
    };
  }

  /** Marks `key` once for `ttlSeconds`. Pacing only: Redis down counts it. */
  private async claimOnce(key: string, ttlSeconds: number): Promise<boolean> {
    try {
      return await this.redis.setIfAbsent(key, "1", ttlSeconds);
    } catch {
      return true;
    }
  }

  private async emailReport(
    link: CallShareLink,
    call: CallShareDetail,
  ): Promise<void> {
    const to = apiConfiguration.RINGEE_TEAM_EMAIL;
    if (!to) return;
    const workspace = call.organization?.name
      ? `the organization “${escapeHtml(call.organization.name)}”`
      : "a personal workspace";
    const html = `<div style="font-family:system-ui,sans-serif;max-width:560px">
      <h2 style="margin:0 0 8px">A shared call was reported</h2>
      <p style="margin:0 0 12px;color:#555">Someone who opened a public call link reported it. It has been reported ${link.reportCount + 1} time(s).</p>
      <table style="font-size:14px">
        <tr><td style="padding:2px 12px 2px 0"><b>Link</b></td><td>${escapeHtml(link.id)}</td></tr>
        <tr><td style="padding:2px 12px 2px 0"><b>Call</b></td><td>${escapeHtml(call.id)}</td></tr>
        <tr><td style="padding:2px 12px 2px 0"><b>Workspace</b></td><td>${workspace}</td></tr>
      </table>
      <p style="margin-top:16px;color:#777;font-size:13px">The link stays live until its workspace or Ringee revokes it (CallShareLink.revokedAt).</p>
    </div>`;
    const result = await this.email.send({
      to: [to],
      subject: "[Ringee] A shared call was reported",
      html,
      fromName: "Ringee Notifications",
      fromAddress: apiConfiguration.EMAIL_FROM_ADDRESS,
      idempotencyKey: `call-share-report:${link.id}:${new Date().toISOString().slice(0, 10)}`,
    });
    if (!result.accepted) {
      this.logger.warn(
        `The report of shared link ${link.id} was not emailed: the provider refused it`,
      );
    }
  }
}
