import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import {
  Controller,
  Get,
  Header,
  HttpCode,
  Logger,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { Public } from "@ringee/platform";
import { CallShareService } from "@ringee/services";
import type { Request, Response } from "express";
import { clientIp } from "../client-ip";
import { SharedCallRateLimitGuard } from "../guards/shared-call-rate-limit.guard";

/** How often an audio stream still playing re-checks its link. */
const STREAM_ACCESS_RECHECK_MS = 60_000;

/**
 * The public side of a shared call (CALL-017): what `ringee.io/c/<token>`
 * reads.
 *
 * `@Public()` because the viewer has no Ringee account. The proof is the
 * token: 32 random bytes, looked up by its SHA-256 hash, every failure the
 * same 404 (like a magic link, SESS-002). Each request re-reads the link, so
 * a revoke, an expiry or a detail turned off reaches a URL already sent; the
 * page is built only from what the link allows. Paced per client address.
 */
@Public()
@UseGuards(SharedCallRateLimitGuard)
@Controller("shared-calls")
export class SharedCallController {
  private readonly logger = new Logger(SharedCallController.name);

  constructor(private readonly shares: CallShareService) {}

  @Get(":token")
  @Header("Cache-Control", "no-store")
  async view(@Param("token") token: string) {
    return this.shares.openShared(token);
  }

  /** One open of the page, counted for "Opened N times". */
  @Post(":token/views")
  @HttpCode(204)
  async recordView(@Param("token") token: string, @Req() req: Request) {
    await this.shares.recordView(token, clientIp(req));
  }

  /** "Report call": counted on the link, and the team is told. */
  @Post(":token/report")
  @HttpCode(204)
  async report(@Param("token") token: string, @Req() req: Request) {
    await this.shares.report(token, clientIp(req));
  }

  /**
   * The recording, streamed through the API so the storage URL never reaches
   * the viewer. `?download=1` saves it, when the link allows downloads. A
   * stream still open re-checks the link every minute and ends when it was
   * revoked, expired or stopped sharing the recording (SECURITY.md, rule 7).
   */
  @Get(":token/audio")
  async audio(
    @Param("token") token: string,
    @Query("download") download: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const disconnected = new AbortController();
    res.on("close", () => disconnected.abort());

    const asDownload = download === "1";
    const audio = await this.shares.openAudio(token, {
      range: typeof req.headers.range === "string" ? req.headers.range : "",
      download: asDownload,
      signal: disconnected.signal,
    });

    res.status(audio.status);
    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Cache-Control", "private, no-store");
    if (audio.contentLength)
      res.setHeader("Content-Length", audio.contentLength);
    if (audio.contentRange) res.setHeader("Content-Range", audio.contentRange);
    if (audio.fileName) {
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${audio.fileName}"`,
      );
    }
    const source = Readable.fromWeb(
      audio.body as unknown as NodeReadableStream,
    );
    // What failed on the storage side — as opposed to the stream being ended
    // from this one: the viewer leaving (their connection closes first, then
    // the pipe tears the source down), or the link no longer sharing it.
    let storageError: Error | undefined;
    let viewerLeft = false;
    let revoked = false;
    res.on("close", () => {
      if (!res.writableFinished && !storageError) viewerLeft = true;
    });
    source.on("error", (error: NodeJS.ErrnoException) => {
      if (viewerLeft || revoked) return;
      if (error.name === "AbortError") return;
      if (error.code === "ERR_STREAM_PREMATURE_CLOSE") return;
      storageError ??= error;
    });
    const recheck = setInterval(() => {
      void this.shares.canStillStream(token, asDownload).then((allowed) => {
        if (allowed || source.destroyed) return;
        revoked = true;
        source.destroy();
      });
    }, STREAM_ACCESS_RECHECK_MS);

    try {
      await pipeline(source, res);
    } catch {
      // The headers are out: nothing more can be sent, the pipe ends here.
      // A viewer who left or a link that stopped sharing is not a failure;
      // storage that broke off is — logged without the token or the URL.
      if (storageError && !revoked) {
        const code = (storageError as NodeJS.ErrnoException).code;
        this.logger.warn(
          `A shared recording stopped streaming: ${code ?? storageError.name}`,
        );
      }
    } finally {
      clearInterval(recheck);
    }
  }
}
