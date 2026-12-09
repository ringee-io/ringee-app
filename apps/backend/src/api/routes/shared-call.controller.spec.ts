/// <reference types="node" />
import "reflect-metadata";
import assert from "node:assert/strict";
import { Writable } from "node:stream";
import { describe, it, type TestContext } from "node:test";
import { SharedCallController } from "./shared-call.controller";

const TOKEN = "A".repeat(43);

/** The parts of an Express response the audio route uses. */
class FakeResponse extends Writable {
  statusCode = 200;
  readonly headers: Record<string, string> = {};
  readonly chunks: Buffer[] = [];

  status(code: number) {
    this.statusCode = code;
    return this;
  }

  setHeader(name: string, value: string) {
    this.headers[name] = value;
  }

  override _write(
    chunk: Buffer,
    _encoding: BufferEncoding,
    done: (error?: Error | null) => void,
  ) {
    this.chunks.push(chunk);
    done();
  }
}

function fixture(
  body: ReadableStream<Uint8Array>,
  canStillStream: () => Promise<boolean> = async () => true,
) {
  const warnings: string[] = [];
  const controller = new SharedCallController({
    openAudio: async () => ({
      status: 200,
      body,
      contentLength: null,
      contentRange: null,
      fileName: null,
    }),
    canStillStream,
  } as never);
  (controller as unknown as { logger: { warn: (m: string) => void } }).logger =
    { warn: (message: string) => warnings.push(message) };
  const res = new FakeResponse();
  const run = () =>
    controller.audio(TOKEN, undefined, { headers: {} } as never, res as never);
  return { run, res, warnings };
}

describe("SharedCallController.audio (CALL-017)", () => {
  it("streams the recording to the viewer", async () => {
    const { run, res, warnings } = fixture(
      new ReadableStream({
        start(stream) {
          stream.enqueue(new Uint8Array([1, 2, 3]));
          stream.close();
        },
      }),
    );
    await run();
    assert.equal(Buffer.concat(res.chunks).length, 3);
    assert.equal(res.headers["Content-Type"], "audio/mpeg");
    assert.deepEqual(warnings, []);
  });

  it("logs storage that broke off mid-stream, without the token", async () => {
    const broken = Object.assign(new Error("terminated"), {
      code: "ECONNRESET",
    });
    const { run, warnings } = fixture(
      new ReadableStream({
        start(stream) {
          stream.enqueue(new Uint8Array([1]));
          stream.error(broken);
        },
      }),
    );
    await run();
    assert.equal(warnings.length, 1);
    assert.match(warnings[0]!, /ECONNRESET/);
    assert.equal(warnings[0]!.includes(TOKEN), false);
  });

  it("treats a viewer who leaves mid-stream as nothing to report", async () => {
    const { run, res, warnings } = fixture(new ReadableStream({ start() {} }));
    const done = run();
    for (let i = 0; i < 5; i++) await new Promise(setImmediate);
    res.destroy();
    await done;
    assert.deepEqual(warnings, []);
  });

  it("ends a stream still open once the link stops sharing the recording", async (t: TestContext) => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    let asked = 0;
    const { run, warnings } = fixture(
      // A slow viewer: the body never finishes on its own.
      new ReadableStream({ start() {} }),
      async () => {
        asked++;
        return false;
      },
    );
    const done = run();
    for (let i = 0; i < 5; i++) await new Promise(setImmediate);
    t.mock.timers.tick(60_000);
    await done;
    assert.equal(asked, 1);
    assert.deepEqual(warnings, []);
  });
});
