import { defineConfig } from "tsup";
export default defineConfig({
  entry: { index: "src/index.ts", "psp-vendors": "src/psp-vendors/index.ts", sdk: "src/sdk/index.ts", testkit: "src/testkit/index.ts", reference: "src/reference/index.ts", client: "src/client/index.ts" },
  format: ["esm", "cjs"], dts: true, sourcemap: true, clean: true, target: "node24", platform: "node",
});
