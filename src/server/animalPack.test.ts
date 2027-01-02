import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { hasAnimalPack } from "./animalPack";

it("enables the animal roster only with all models, portraits and the revolver", async () => {
  const root = await mkdtemp(join(tmpdir(), "avalon-pack-"));
  const folder = join(root, "assets", "animals");
  try {
    expect(hasAnimalPack(root)).toBe(false);
    await mkdir(folder, { recursive: true });
    for (const name of ["pig", "fox", "dog", "bull", "rabbit", "rhino"]) {
      await writeFile(join(folder, name + ".glb"), "model");
      await writeFile(join(folder, name + ".png"), "portrait");
    }
    expect(hasAnimalPack(root)).toBe(false);
    await writeFile(join(folder, "revolver.glb"), "model");
    expect(hasAnimalPack(root)).toBe(true);
    await writeFile(join(folder, "fox.png"), "");
    expect(hasAnimalPack(root)).toBe(false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
