import { statSync } from "node:fs";
import { join } from "node:path";

const models = ["pig", "fox", "dog", "bull", "rabbit", "rhino"];
const files = [...models.flatMap(id => [id + ".glb", id + ".png"]), "revolver.glb"];

// Vite checks public at build time. A deployed server only has the copied dist tree.
export function hasAnimalPack(webRoot: string): boolean {
  return files.every(name => {
    const file = statSync(join(webRoot, "assets", "animals", name), { throwIfNoEntry: false });
    return file?.isFile() && file.size > 0;
  });
}
