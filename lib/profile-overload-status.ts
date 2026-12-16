import { AsyncLocalStorage } from "node:async_hooks";
import http from "node:http";
import https from "node:https";

/**
 * Next.js 16.4.6 only maps thrown RSC errors to 401, 403, 404, or a redirect.
 * This marks the already-open profile response so the status line stays on
 * /contractors/[slug] and is not a second URL.
 */
const OVERLOAD_HTML =
  '<!doctype html><html lang="en"><head><meta name="robots" content="noindex, nofollow"><title>Temporarily unavailable</title></head><body>Contractor Trust Report is temporarily unavailable. Please try again shortly.</body></html>';

type OverloadMark = { overload: boolean };

type OverloadSlot = {
  installed: boolean;
  marks: AsyncLocalStorage<OverloadMark>;
};

/**
 * instrumentation.ts and the profile page are separate bundles. A module-local
 * AsyncLocalStorage in one bundle cannot see the request mark stored by the other.
 * One process-wide slot keeps the mark on the response Next actually writes.
 */
const OVERLOAD_SLOT = Symbol.for("contractor.profile.overload.status");

function overloadSlot(): OverloadSlot {
  const host = globalThis as unknown as Record<symbol, OverloadSlot | undefined>;
  const existing = host[OVERLOAD_SLOT];
  if (existing) return existing;
  const created: OverloadSlot = { installed: false, marks: new AsyncLocalStorage() };
  host[OVERLOAD_SLOT] = created;
  return created;
}

function applyOverload(res: http.ServerResponse): void {
  res.statusCode = 503;
  res.removeHeader("link");
  res.setHeader("retry-after", "2");
  res.setHeader("cache-control", "no-store");
  res.setHeader("x-robots-tag", "noindex, nofollow");
  res.setHeader("content-type", "text/html; charset=utf-8");
  res.setHeader("content-length", Buffer.byteLength(OVERLOAD_HTML));
}

function wrapResponse(res: http.ServerResponse, mark: OverloadMark): void {
  const origWriteHead = res.writeHead;
  const origWrite = res.write;
  const origEnd = res.end;
  const origFlushHeaders = res.flushHeaders;
  let replaced = false;

  const finish = (callback?: () => void) => {
    if (replaced || res.headersSent || res.writableEnded) {
      if (callback) callback();
      return res;
    }
    replaced = true;
    applyOverload(res);
    const end = origEnd as unknown as (
      this: http.ServerResponse,
      chunk: string,
      cb?: () => void,
    ) => http.ServerResponse;
    return callback ? end.call(res, OVERLOAD_HTML, callback) : end.call(res, OVERLOAD_HTML);
  };

  // Next calls flushHeaders() before the first write. Swallow that flush when
  // this response is already marked so the status line is still unsent and
  // the following write/end can be the 503 document.
  res.flushHeaders = function (this: http.ServerResponse) {
    if (replaced || this.writableEnded) return;
    if (mark.overload && !this.headersSent) {
      applyOverload(this);
      return;
    }
    return origFlushHeaders.call(this);
  };
  res.writeHead = function (this: http.ServerResponse, statusCode: number, ...args: unknown[]) {
    if (mark.overload && !replaced && !this.headersSent) {
      // Do not flush here. Next then writes an error document, and a flushed
      // content-length would truncate that document instead of our 503 body.
      applyOverload(this);
      return this;
    }
    return origWriteHead.apply(this, [statusCode, ...args] as never);
  } as http.ServerResponse["writeHead"];
  res.write = function (this: http.ServerResponse, chunk: unknown, ...args: unknown[]) {
    if (mark.overload && !replaced && !this.headersSent) {
      finish();
      return true;
    }
    if (replaced) return true;
    return origWrite.apply(this, [chunk, ...args] as never);
  } as http.ServerResponse["write"];
  res.end = function (this: http.ServerResponse, ...args: unknown[]) {
    if (mark.overload && !replaced && !this.headersSent) {
      const callback = args.find((arg) => typeof arg === "function") as (() => void) | undefined;
      return finish(callback);
    }
    if (replaced) {
      const callback = args.find((arg) => typeof arg === "function") as (() => void) | undefined;
      if (callback) callback();
      return this;
    }
    return origEnd.apply(this, args as never);
  } as http.ServerResponse["end"];
}

function patchServer(Server: { prototype: http.Server }): void {
  const origEmit = Server.prototype.emit;
  Server.prototype.emit = function (this: http.Server, event: string, ...args: unknown[]) {
    if (event === "request" && args[1] instanceof http.ServerResponse) {
      const mark: OverloadMark = { overload: false };
      wrapResponse(args[1], mark);
      return overloadSlot().marks.run(mark, () => origEmit.apply(this, [event, ...args] as never));
    }
    return origEmit.apply(this, [event, ...args] as never);
  };
}

export function installProfileOverloadStatus(): void {
  const slot = overloadSlot();
  if (slot.installed) return;
  slot.installed = true;
  patchServer(http.Server);
  patchServer(https.Server);
}

export function markProfileOverloadResponse(): void {
  const mark = overloadSlot().marks.getStore();
  if (mark) mark.overload = true;
}
