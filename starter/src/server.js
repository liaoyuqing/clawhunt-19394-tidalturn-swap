import { config } from "./config.js";
import { connectDb, ensureIndexes, getDb } from "./db.js";
import { seedPlan, seedSummary, seedDigest } from "./domain/seed-data.js";
import { createApp } from "./app.js";

async function seedOnStartIfNeeded() {
  if (!config.seedOnStart) return;
  const db = getDb();
  const count = await db.collection("members").countDocuments();
  if (count > 0) return;
  const plan = seedPlan(config.seedAnchorDate);
  const now = new Date();
  await ensureIndexes();
  await db.collection("members").insertMany(plan.members.map((m) => ({ _id: m.id, ...m, createdAt: now })));
  await db.collection("roles").insertMany(plan.roles.map((r) => ({ _id: r.id, ...r, createdAt: now })));
  await db.collection("shifts").insertMany(
    plan.shifts.map((s) => ({ _id: s.id, ...s, scheduleVersion: 1, createdAt: now, updatedAt: now }))
  );
  await db.collection("accreditations").insertMany(
    plan.accreditations.map((a) => ({ _id: a.id, ...a, createdAt: now }))
  );
  console.log(JSON.stringify({ seed: "completed", digest: seedDigest(plan), summary: seedSummary(plan) }));
}

async function main() {
  await connectDb();
  await ensureIndexes();
  await seedOnStartIfNeeded();
  const app = createApp();
  const server = app.listen(config.port, () => {
    console.log("TideTurn workspace listening on service port " + config.port);
  });
  const shutdown = async () => {
    server.close();
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

main().catch((error) => {
  console.error("Startup failed:", error && error.message ? error.message : error);
  process.exit(1);
});
