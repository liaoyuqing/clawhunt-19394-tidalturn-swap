import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const verifierRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const scope = (process.env.SCOPE || "all").trim().toLowerCase();
const selections = {
  all: ["tests/regression.test.mjs", "tests/api.test.mjs", "tests/ui.test.mjs"],
  regression: ["tests/regression.test.mjs"],
  api: ["tests/api.test.mjs"],
  ui: ["tests/ui.test.mjs"]
};
const files = selections[scope];
if (!files) {
  console.error("[verifier] Unknown SCOPE=" + scope + "; expected all|regression|api|ui");
  process.exit(2);
}
console.log("[verifier] SCOPE=" + scope + " TEST_LABEL=" + (process.env.TEST_LABEL || "run") + " files=" + files.join(","));
const args = [
  "--test",
  "--test-concurrency=1",
  "--test-reporter=spec",
  "--test-timeout=240000",
  ...files
];
const result = spawnSync(process.execPath, args, {
  cwd: verifierRoot,
  stdio: "inherit",
  env: process.env
});
if (result.error) {
  console.error("[verifier] Failed to start node --test:", result.error);
  process.exit(1);
}
process.exit(result.status ?? 1);
