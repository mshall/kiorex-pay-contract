import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const src = (p: string) => fileURLToPath(new URL(`./src/${p}`, import.meta.url));
export default defineConfig({
  resolve: { alias: [
    { find: /^@kiorex\/pay-contract\/(sdk|testkit|reference|client|psp-vendors)$/, replacement: src("$1/index.ts") },
    { find: /^@kiorex\/pay-contract$/, replacement: src("index.ts") },
  ] },
  test: { include: ["test/**/*.test.ts"], environment: "node" },
});
