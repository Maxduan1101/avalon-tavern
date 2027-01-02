import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import manifest from "../../docs/media/assets.json" with { type: "json" };

// esbuild bundles the manifest into the server. Production only needs dist and dist-server.
const pack = manifest.assetGroups.find(group => group.id === "tavern-animals-v6");
const records = pack?.reviewedFiles ?? [];
const paths = new Set(pack?.paths);
if (paths.size !== 31 || pack?.paths.length !== paths.size || records.length !== paths.size ||
    new Set(records.map(record => record.file)).size !== paths.size ||
    !records.every(({ file }) => paths.has(file) && /^public\/assets\/animals\/\w+\.(?:glb|png|jpg)$/.test(file))) {
  throw new Error("动物资源清单不完整，请检查 docs/media/assets.json 的 tavern-animals-v6 分组。");
}
export const animalFiles: readonly string[] = records.map(item => item.file.slice("public/".length));
const marker = ".animal-pack-v6";

export function hasAnimalPack(webRoot: string): boolean {
  // A nine-outfit build needs no assets. Never downgrade a damaged fifteen-outfit build silently.
  if (!existsSync(join(webRoot, marker)) && !animalFiles.some(file => existsSync(join(webRoot, file)))) return false;
  for (const [index, file] of animalFiles.entries()) {
    const path = join(webRoot, file);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    const { bytes, sha256 } = records[index];
    if (!stat?.isFile() || stat.size !== bytes || createHash("sha256").update(readFileSync(path)).digest("hex") !== sha256) {
      throw new Error(`动物资源缺失或校验失败：${file}`);
    }
  }
  return true;
}

// Git ignores local exports, but Vite normally publishes everything below public.
export function copyPublicAssets(source: string, output: string, includeAnimals: boolean) {
  cpSync(source, output, {
    recursive: true,
    filter(path) {
      const file = relative(source, path).split(sep).join("/");
      if (lstatSync(path).isSymbolicLink()) return false;
      if (file === "assets/animals") return includeAnimals;
      return !file.startsWith("assets/animals/") || animalFiles.includes(file);
    },
  });
  if (includeAnimals) writeFileSync(join(output, marker), "");
  if (hasAnimalPack(output) !== includeAnimals) throw new Error("动物资源与构建选项不一致。");
}
