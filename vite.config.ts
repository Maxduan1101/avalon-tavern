import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { copyPublicAssets, hasAnimalPack } from "./src/server/animalPack";

// Every supported browser reads woff2, so Fontsource's woff fallbacks would only bloat dist.
const dropWoffFallbacks = {
  postcssPlugin: "drop-woff-fallbacks",
  Declaration: {
    src(decl: { value: string }) {
      decl.value = decl.value.replace(/,\s*url\([^)]*\.woff\)\s*format\(["']woff["']\)/g, "");
    },
  },
};

// Builds without the animal bundle still use the nine original outfits.
const publicRoot = fileURLToPath(new URL("./public", import.meta.url));
const includeAnimals = hasAnimalPack(publicRoot);
process.env.VITE_ANIMAL_PACK = includeAnimals ? "1" : "0";
const publicAssets: Plugin = {
  name: "tavern-public-assets",
  apply: "build",
  writeBundle({ dir }) {
    if (!dir) throw new Error("缺少静态资源输出目录。");
    copyPublicAssets(publicRoot, dir, includeAnimals);
  },
};
process.env.VITE_PRIVATE_TABLE = "1";
export default defineConfig({
  plugins: [publicAssets, process.env.VITE_PRIVATE_TABLE === "1" && {name:"private-quiet-table",enforce:"pre",resolveId(source,importer){ if(importer?.replaceAll("\\","/").endsWith("/src/client/main.ts")&&["./voice","./audio","./audioControls"].includes(source))return fileURLToPath(new URL("./src/client/quietTable.ts",import.meta.url)); }}],
  css: { postcss: { plugins: [dropWoffFallbacks] } },
  server: {
    host: "127.0.0.1",
    port: 5173,
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    copyPublicDir: false,
    // CSP has no font-src data:, so font slices must stay as same-origin files.
    assetsInlineLimit: (file) => (/\.woff2?$/.test(file) ? false : undefined),
    license: { fileName: "assets/third-party-licenses.txt" },
    rollupOptions: {
      input: { game: "index.html", access: "access.html" },
      output: {
        // Keep the engine cached when models, game logic or camera controls change.
        codeSplitting: { groups: [
          { name: "three-core", test: /three[\\/]build[\\/]three\.core\.js$/ },
          { name: "three-webgl", test: /three[\\/]build[\\/]three\.module\.js$/ },
        ] },
        postBanner: "/*! Third-party licenses: /assets/third-party-licenses.txt */",
      },
    },
  },
});
