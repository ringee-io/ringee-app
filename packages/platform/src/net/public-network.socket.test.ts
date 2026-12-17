import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { requestPublic } from "./public-network";

/**
 * Against a real socket on loopback (the operator escape hatch), because the
 * failures here depend on when the body's bytes arrive relative to the reader.
 */
describe("public HTTP response body over a real socket", () => {
  let server: Server | undefined;

  afterEach(async () => {
    await new Promise<void>((resolve) =>
      server ? server.close(() => resolve()) : resolve(),
    );
    server = undefined;
  });

  async function serve(status: number, body: string): Promise<URL> {
    server = createServer((_req, res) => {
      res.writeHead(status, {
        location: "https://public.example/home",
        "content-type": "text/html",
        "content-length": Buffer.byteLength(body),
      });
      res.end(body);
    });
    await new Promise<void>((resolve) =>
      server!.listen(0, "127.0.0.1", resolve),
    );
    const { port } = server.address() as AddressInfo;
    return new URL(`http://127.0.0.1:${port}/`);
  }

  it("survives a redirect's uncompressed body being discarded unread", async () => {
    // A body already buffered when the reader cancelled was enqueued into the
    // closed stream on the next tick: an uncaught throw that terminated the
    // process on every demo request whose website redirected (production,
    // 2026-12-12..17).
    const url = await serve(
      301,
      `<html><body>${"Moved ".repeat(50)}</body></html>`,
    );
    for (let attempt = 0; attempt < 5; attempt++) {
      const response = await requestPublic(url, {
        timeoutMs: 1000,
        allowPrivateNetwork: true,
      });
      expect(response.status).toBe(301);
      await response.body?.cancel();
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  });

  it("still reads a whole uncompressed body", async () => {
    const page = `<html><body>${"Hello ".repeat(5000)}</body></html>`;
    const url = await serve(200, page);
    const response = await requestPublic(url, {
      timeoutMs: 1000,
      allowPrivateNetwork: true,
    });
    expect(await response.text()).toBe(page);
  });
});
