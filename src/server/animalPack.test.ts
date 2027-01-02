import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { animalFiles, copyPublicAssets, hasAnimalPack } from "./animalPack";

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "avalon-pack-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const source = join(root, "public");
  const output = join(root, "dist");
  const folder = join(source, "assets/animals");
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "unreviewed.glb"), "private");
  return { source, output, folder };
}

it("keeps the original roster and omits local exports when the pack is absent", async () => {
  const { source, output, folder } = await fixture();
  await writeFile(join(source, "icon.png"), "icon");
  expect(hasAnimalPack(source)).toBe(false);
  copyPublicAssets(source, output, false);
  expect(await readdir(join(output, "assets"))).toEqual([]);
  expect(await readFile(join(output, "icon.png"), "utf8")).toBe("icon");
  await writeFile(join(folder, "fox.png"), "partial");
  expect(() => hasAnimalPack(source)).toThrow(/动物资源缺失或校验失败/);
});

it.skipIf(!hasAnimalPack("public"))("publishes only reviewed files and rejects incomplete or corrupt textures", async () => {
  const { source, output, folder } = await fixture();
  await cp("public/assets/animals", folder, { recursive: true });
  expect(hasAnimalPack(source)).toBe(true);
  copyPublicAssets(source, output, true);
  const assets = join(output, "assets/animals");
  const files = await readdir(assets);
  expect(files).toHaveLength(31);
  expect(files.sort()).toEqual(animalFiles.map(file => basename(file)).sort());
  expect(hasAnimalPack(output)).toBe(true);
  const texture = join(assets, "A371.jpg");
  const bytes = await readFile(texture);
  bytes[0] ^= 1;
  await writeFile(texture, bytes);
  expect(() => hasAnimalPack(output)).toThrow("A371.jpg");
  await rm(texture);
  expect(() => hasAnimalPack(output)).toThrow("A371.jpg");
  await rm(assets, { recursive: true });
  expect(() => hasAnimalPack(output)).toThrow(/动物资源缺失或校验失败/);
});
