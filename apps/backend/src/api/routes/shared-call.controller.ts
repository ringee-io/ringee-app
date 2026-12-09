import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import {
  Controller,
  Get,
  Header,
  HttpCode,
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
   * the viewer. `?download=1` saves it, when the link allows downloads.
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

    const audio = await this.shares.openAudio(token, {
      range: typeof req.headers.range === "string" ? req.headers.range : "",
      download: download === "1",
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
    // A viewer who leaves mid-stream ends the pipe; that is not an error.
    await pipeline(
      Readable.fromWeb(audio.body as unknown as NodeReadableStream),
      res,
    ).catch(() => undefined);
  }
}
