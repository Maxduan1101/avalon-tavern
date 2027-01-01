import { existsSync, readdirSync } from "node:fs";
import type { ServerResponse } from "node:http";
import path from "node:path";
import express, { type RequestHandler } from "express";

const suffix = { br: ".br", gzip: ".gz" };

// Equal quality favors Brotli, even when browsers advertise "gzip, deflate, br".
function chooseEncoding(header: string, gzip: boolean, br: boolean) {
  const quality = new Map<string, number>();
  for (const field of header.toLowerCase().split(",")) {
    const match = /^\s*(br|gzip|identity|\*)\s*(?:;\s*q\s*=\s*(0?\.\d{1,3}|0|1(?:\.0{0,3})?))?\s*$/.exec(field);
    if (match) quality.set(match[1], Number(match[2] ?? 1));
  }
  const wildcard = quality.get("*") ?? 0;
  const g = gzip ? quality.get("gzip") ?? wildcard : 0;
  const b = br ? quality.get("br") ?? wildcard : 0;
  const identity = quality.get("identity");
  if (Math.max(g, b) > 0 && Math.max(g, b) >= (identity ?? 0)) return b >= g ? "br" : "gzip";
  return (identity ?? quality.get("*")) === 0 ? null : "identity";
}

export function staticAssets(dist: string, privateMode: boolean): RequestHandler {
  const assets = path.join(dist, "assets");
  const files = new Set(existsSync(assets) ? readdirSync(assets, { recursive: true, withFileTypes: true })
    .filter(file => file.isFile()).map(file => path.relative(assets, path.join(file.parentPath, file.name)).split(path.sep).join("/")) : []);
  function cache(res: ServerResponse, file: string) {
    if (!privateMode || res.hasHeader("Cache-Control")) return;
    const versioned = /[-.][A-Za-z0-9_-]{8,}\.(?:js|css|woff2)$/.test(path.basename(file));
    res.setHeader("Cache-Control", versioned ? "public, max-age=31536000, immutable" : "public, max-age=86400");
  }
  const plain = express.static(dist, {
    setHeaders(res, file) { if (file.startsWith(assets + path.sep)) cache(res, file); },
  });

  return (req, res, next) => {
    const file = req.path.startsWith("/assets/") ? req.path.slice(8) : "";
    // Only select known build artifacts, never construct a disk path from unchecked URL input.
    if ((req.method !== "GET" && req.method !== "HEAD") || !files.has(file) ||
      !/\.(?:js|mjs|css|svg|json|txt|xml)$/i.test(file)) return plain(req, res, next);

    res.vary("Accept-Encoding").vary("Cache-Control");
    const noTransform = /(?:^|,)\s*no-transform\s*(?:,|$)/i;
    const encode = !req.headers.range && !noTransform.test(req.get("Cache-Control") ?? "") &&
      !noTransform.test(String(res.getHeader("Cache-Control") ?? ""));
    const encoding = chooseEncoding(req.get("Accept-Encoding") ?? "",
      encode && files.has(file + suffix.gzip), encode && files.has(file + suffix.br));
    if (!encoding) {
      res.status(406).set("Cache-Control", "no-store").end();
      return;
    }
    if (encoding === "identity") return plain(req, res, next);

    cache(res, file);
    res.type(path.extname(file));
    res.sendFile(file + suffix[encoding], {
      root: assets, acceptRanges: false, headers: { "Content-Encoding": encoding },
    });
  };
}
