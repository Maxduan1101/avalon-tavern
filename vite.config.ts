import { existsSync } from "node:fs";
import {fileURLToPath} from "node:url";
import { defineConfig } from "vite";

// Every supported browser reads woff2, so Fontsource's woff fallbacks would only bloat dist.
const dropWoffFallbacks = {
  postcssPlugin: "drop-woff-fallbacks",
  Declaration: {
    src(decl: { value: string }) {
      decl.value = decl.value.replace(/,\s*url\([^)]*\.woff\)\s*format\(["']woff["']\)/g, "");
    },
  },
};

// A source checkout does not include the optional model and texture bundle.
const animalFiles = ["pig","fox","dog","bull","rabbit","rhino"].flatMap(id=>[id+".glb",id+".png"]);
const hasAnimalPack = [...animalFiles,"revolver.glb"].every(name=>
  existsSync(new URL("./public/assets/animals/"+name,import.meta.url)));
process.env.VITE_ANIMAL_PACK = hasAnimalPack ? "1" : "0";
process.env.VITE_PRIVATE_TABLE = "1";
export default defineConfig({
  plugins: process.env.VITE_PRIVATE_TABLE==="1"?[{name:"private-quiet-table",enforce:"pre",resolveId(source,importer){ if(importer?.replaceAll("\\","/").endsWith("/src/client/main.ts")&&["./voice","./audio","./audioControls"].includes(source))return fileURLToPath(new URL("./src/client/quietTable.ts",import.meta.url)); }}]:[],
  css: { postcss: { plugins: [dropWoffFallbacks] } },
  server: {
    host: "127.0.0.1",
    port: 5173,
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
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
