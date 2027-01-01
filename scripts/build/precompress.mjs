import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";

const encodeGzip = promisify(gzip);
const encodeBr = promisify(brotliCompress);

// Only the public, static text bundles. The entrance documents and game data stay separate.
export async function precompress(assets) {
  const files = await readdir(assets, { recursive: true, withFileTypes: true }).catch(error => {
    if (error.code === "ENOENT") return []; // Standalone server build without a client.
    throw error;
  });
  for (const file of files) {
    if (!file.isFile() || !/\.(?:js|mjs|css|svg|json|txt|xml)$/i.test(file.name)) continue;
    const path = join(file.parentPath, file.name);
    const source = await readFile(path);
    const [gz, br] = await Promise.all([
      encodeGzip(source, { level: 9 }),
      encodeBr(source, { params: {
        [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
        [constants.BROTLI_PARAM_QUALITY]: 9,
      } }),
    ]);
    for (const [extension, bytes] of [[".gz", gz], [".br", br]]) {
      if (bytes.length < source.length) await writeFile(path + extension, bytes);
      else await rm(path + extension, { force: true });
    }
  }
}
