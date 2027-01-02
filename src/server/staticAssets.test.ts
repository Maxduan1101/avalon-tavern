import http from "node:http";
import { once } from "node:events";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import express from "express";
import helmet from "helmet";
import { createAccessGate } from "./accessGate";
import { staticAssets } from "./staticAssets";

const content = Buffer.from("/* 一个桌面 */ body { color: #28231c; }\n".repeat(150));
const files = ["game-kb0Ni_0V.js", "table-45YtasBL.css", "art/chair.svg", "notice.txt"];
const url = "/assets/" + files[0];
const app = express();
const server = http.createServer(app);
let dir: string;
let port: number;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "avalon-assets-"));
  const assets = join(dir, "assets");
  const { precompress } = await import(new URL("../../scripts/build/precompress.mjs", import.meta.url).href);
  await precompress(assets); // build:server also works before a client has been built.
  await mkdir(join(assets, "art"), { recursive: true });
  for (const file of [...files, "crew.webp", "font.woff2"]) await writeFile(join(assets, file), content);
  await writeFile(join(assets, "tiny.js"), "1");
  await writeFile(join(dir, "index.html"), "private");
  await precompress(assets);
  await precompress(assets); // No double-compression on repeated builds.

  app.use(helmet());
  app.use(createAccessGate("test").protectPages(async () => "locked"));
  app.use("/assets/notice.txt", (_, res, next) => { res.set("Cache-Control", "public, no-transform"); next(); });
  app.use(staticAssets(dir, true));
  await once(server.listen(0, "127.0.0.1"), "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error("Missing test port");
  port = address.port;
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  if (dir) await rm(dir, { recursive: true, force: true });
});

// Read raw bytes. fetch would transparently decompress the payload.
function read(path = url, headers: Record<string, string> = {}, method = "GET") {
  return new Promise<{ status?: number; headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path, headers, method }, res => {
      const chunks: Buffer[] = [];
      res.on("data", chunk => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on("error", reject);
    }).on("error", reject);
  });
}

describe("precompressed production assets", () => {
  it("only generates useful variants of public text files", async () => {
    const paths = (await readdir(join(dir, "assets"), { recursive: true })).map(p => p.replaceAll("\\", "/"));
    expect(paths.filter(p => /\.(?:gz|br)$/.test(p)).sort())
      .toEqual(files.flatMap(p => [p + ".br", p + ".gz"]).sort());
    for (const file of ["crew.webp", "font.woff2", "notice.txt", "tiny.js"]) {
      expect((await read("/assets/" + file, { "Accept-Encoding": "br" })).headers["content-encoding"]).toBeUndefined();
    }
  });

  it.each([
    ["gzip", "gzip"], ["gzip, deflate, br", "br"], ["gzip;q=0.9, br;q=0.3", "gzip"],
    ["br;q=0, *;q=1", "gzip"], ["identity;q=1, gzip;q=0.4", undefined], ["identity", undefined],
    ["br;q=0, gzip;q=0", undefined], ["", undefined],
  ] as const)("negotiates %s, preserves MIME, security and cache headers", async (accept, expected) => {
    const result = await read(url + "?v=1", accept ? { "Accept-Encoding": accept } : {});
    expect(result.status).toBe(200);
    expect(result.headers["content-encoding"]).toBe(expected);
    expect(result.headers["content-type"]).toContain("javascript");
    expect(result.headers["content-security-policy"]).toBeTruthy();
    expect(result.headers["content-length"]).toBe(String(result.body.length));
    expect(result.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
    expect(result.headers.vary).toContain("Accept-Encoding");
    const decoded = expected === "br" ? brotliDecompressSync(result.body) : expected === "gzip" ? gunzipSync(result.body) : result.body;
    expect(decoded.equals(content)).toBe(true);
  });

  it("serves nested SVGs and preserves the negotiated validators for HEAD and 304", async () => {
    const headers = { "Accept-Encoding": "br" };
    const svg = await read("/assets/art/chair.svg", headers);
    expect(svg.headers["content-type"]).toContain("image/svg+xml");
    expect(svg.headers["cache-control"]).toBe("public, max-age=86400");
    expect(brotliDecompressSync(svg.body).equals(content)).toBe(true);
    const path = "/assets/" + files[1];
    const head = await read(path, headers, "HEAD");
    expect(head.body.length).toBe(0);
    expect(head.headers["content-type"]).toContain("text/css");
    expect(head.headers["content-encoding"]).toBe("br");
    expect(head.headers["content-length"]).toBe(String(svg.body.length));
    const etag = head.headers.etag!;
    expect(etag).toBeTruthy();
    const cached = await read(path, { ...headers, "If-None-Match": etag });
    expect(cached.status).toBe(304);
    expect(cached.headers.vary).toContain("Accept-Encoding");
    expect(cached.headers.etag).toBe(etag);
    expect(cached.body.length).toBe(0);
    expect((await read(path, { "If-None-Match": etag })).status).toBe(200);
  });

  it("keeps ranges, untransformable responses and protected pages intact", async () => {
    const headers = { "Accept-Encoding": "br, gzip" };
    const range = await read(url, { ...headers, Range: "bytes=0-12" });
    expect(range.status).toBe(206);
    expect(range.body.equals(content.subarray(0, 13))).toBe(true);
    const raw = await read(url, { ...headers, "Cache-Control": "max-age=0, no-transform" });
    expect(raw.body.equals(content)).toBe(true);
    expect((await read(url, { "Accept-Encoding": "*;q=0" })).status).toBe(406);
    const gate = await read("/index.html", headers);
    expect(gate.body.toString()).toBe("locked");
    expect(gate.headers["cache-control"]).toBe("no-store");
    expect(gate.headers.vary).toContain("Cookie");
  });
});
