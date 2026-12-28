import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function parseArgs(argv) {
  const args = { variant: "reference", scope: "all", out: "", expectFail: false, keep: false };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--variant") args.variant = argv[++index];
    else if (token === "--scope") args.scope = argv[++index];
    else if (token === "--out") args.out = argv[++index];
    else if (token === "--expect-fail") args.expectFail = true;
    else if (token === "--keep") args.keep = true;
    else if (token === "--help" || token === "-h") {
      console.log("Usage: node scripts/verify.mjs --variant starter|reference|alternative|mutant:<id> --scope all|regression|api|ui [--out <dir>] [--expect-fail]");
      process.exit(0);
    } else {
      throw new Error("Unknown argument: " + token);
    }
  }
  return args;
}

function safeLabel(value) {
  return value.replace(/[^A-Za-z0-9_-]+/g, "_");
}

function run(command, args, options = {}) {
  return spawnSync(command, args, {
    cwd: options.cwd ?? repoRoot,
    env: { ...process.env, ...(options.env ?? {}) },
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout: options.timeout ?? 30 * 60 * 1000
  });
}

function listPatches(variant) {
  if (variant === "starter") return [];
  if (variant === "reference") return ["reference/solution.patch"];
  if (variant === "alternative") return ["alternative/solution.patch"];
  if (variant.startsWith("mutant:")) {
    const id = variant.slice("mutant:".length);
    const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, "mutants", "manifest.json"), "utf8"));
    const item = manifest.find((entry) => entry.id === id);
    if (!item) throw new Error("Unknown mutant id: " + id);
    return ["reference/solution.patch", item.patch];
  }
  throw new Error("Unknown variant: " + variant);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!["all", "regression", "api", "ui"].includes(args.scope)) throw new Error("Unknown scope: " + args.scope);
  const label = args.variant.startsWith("mutant:") ? args.variant.replace(":", "-") : args.variant;
  const outDir = path.resolve(repoRoot, args.out || path.join("verification-output", label));
  fs.mkdirSync(path.join(outDir, "screenshots"), { recursive: true });
  const workRoot = path.join(repoRoot, ".verify-work");
  const runDir = path.join(workRoot, safeLabel(label) + "-" + crypto.randomBytes(3).toString("hex"));
  const appDir = path.join(runDir, "app");
  fs.mkdirSync(appDir, { recursive: true });

  const starterDir = path.join(repoRoot, "starter");
  fs.cpSync(starterDir, appDir, {
    recursive: true,
    filter: (source) => {
      const base = path.basename(source);
      return base !== "node_modules" && base !== ".git";
    }
  });

  for (const patchRel of listPatches(args.variant)) {
    const patchPath = path.join(repoRoot, patchRel);
    const applied = run("git", ["apply", "--whitespace=nowarn", patchPath], { cwd: appDir });
    if (applied.status !== 0) {
      console.error("Patch failed: " + patchRel);
      console.error(applied.stderr || applied.stdout);
      process.exit(2);
    }
  }

  const projectStem = safeLabel(label).slice(0, 24).toLowerCase().replace(/[^a-z0-9]+$/g, "");
  const project = "ttv_" + (projectStem || "run") + "_" + crypto.randomBytes(3).toString("hex");
  const composeBase = ["compose", "-p", project, "-f", path.join(repoRoot, "docker-compose.yml")];
  const env = {
    APP_DIR: appDir,
    EVIDENCE_DIR: outDir,
    TEST_LABEL: label,
    VERIFY_SCOPE: args.scope,
    TT_WEB_PORT: "0"
  };
  const cleanup = () => {
    run("docker", [...composeBase, "down", "-v", "--remove-orphans"], { env });
    if (!args.keep) fs.rmSync(runDir, { recursive: true, force: true });
  };

  const started = Date.now();
  try {
    run("docker", [...composeBase, "down", "-v", "--remove-orphans"], { env });
    const up = run("docker", [...composeBase, "up", "-d", "--build", "--wait", "--wait-timeout", "180", "mongo", "mongo-init", "web"], { env, timeout: 15 * 60 * 1000 });
    fs.writeFileSync(path.join(outDir, "compose-up.stderr.log"), up.stderr || "");
    if (up.status !== 0) {
      fs.writeFileSync(path.join(outDir, "compose-up.stdout.log"), up.stdout || "");
      console.error("Compose startup failed. See compose-up logs in " + path.relative(repoRoot, outDir));
      console.error((up.stderr || up.stdout || "").split("\n").slice(-30).join("\n"));
      cleanup();
      process.exit(3);
    }
    const webLogs = run("docker", [...composeBase, "logs", "--no-color", "web"], { env });
    fs.writeFileSync(path.join(outDir, "web.log"), (webLogs.stdout || "") + (webLogs.stderr || ""));

    const startedVerify = Date.now();
    const testRun = run("docker", [...composeBase, "run", "--rm", "-T", "verifier"], { env, timeout: 20 * 60 * 1000 });
    const durationSeconds = ((Date.now() - startedVerify) / 1000).toFixed(2);
    const testLog = (testRun.stdout || "") + (testRun.stderr || "");
    fs.writeFileSync(path.join(outDir, "tests.log"), testLog);
    process.stdout.write(testLog);
    const summary = [
      "variant=" + args.variant,
      "scope=" + args.scope,
      "test_exit_code=" + testRun.status,
      "verify_seconds=" + durationSeconds,
      "total_seconds=" + ((Date.now() - started) / 1000).toFixed(2),
      "expected=" + (args.expectFail ? "failure" : "success"),
      ""
    ].join("\n");
    fs.writeFileSync(path.join(outDir, "summary.txt"), summary);
    const expectationMet = args.expectFail ? testRun.status !== 0 : testRun.status === 0;
    cleanup();
    if (!expectationMet) {
      console.error("Verification expectation not met. Summary: " + summary.replace(/\n/g, " "));
      process.exit(testRun.status || 1);
    }
    process.exit(0);
  } catch (error) {
    console.error(error && error.stack ? error.stack : error);
    cleanup();
    process.exit(3);
  }
}

main();