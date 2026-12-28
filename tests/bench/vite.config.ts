import { defineConfig } from "vite";
export default defineConfig({
  root: "tests/bench",
  base: "./",
  build: { outDir: "../../bench-dist", emptyOutDir: true, target: "es2022" },
});
