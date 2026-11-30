import { defineConfig } from "tsup";
export default defineConfig({ entry: { index: "src/index.ts", "psp-vendors": "src/psp-vendors/index.ts" }, format: ["esm", "cjs"], dts: true, sourcemap: true, clean: true, target: "node24", platform: "node" });
