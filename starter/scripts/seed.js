import { config } from "../src/config.js";
import { connectDb, closeDb, ensureIndexes, getDb } from "../src/db.js";
import { seedPlan, seedSummary, seedDigest } from "../src/domain/seed-data.js";

async function main() {
  const reset = process.argv.includes("--reset");
  const onlyIfEmpty = process.argv.includes("--if-empty") || (!reset && !process.argv.includes("--force"));
  await connectDb();
  const db = getDb();
  if (reset) {
    await db.dropDatabase();
  } else if (onlyIfEmpty) {
    const count = await db.collection("members").countDocuments();
    if (count > 0) {
      console.log(JSON.stringify({ seeded: false, reason: "database-not-empty" }));
      return;
    }
  }
  await ensureIndexes();
  const plan = seedPlan(config.seedAnchorDate);
  const now = new Date();
  if (plan.members.length) await db.collection("members").insertMany(plan.members.map((m) => ({ _id: m.id, ...m, createdAt: now })));
  if (plan.roles.length) await db.collection("roles").insertMany(plan.roles.map((r) => ({ _id: r.id, ...r, createdAt: now })));
  if (plan.shifts.length) {
    await db.collection("shifts").insertMany(
      plan.shifts.map((s) => ({ _id: s.id, ...s, scheduleVersion: 1, createdAt: now, updatedAt: now }))
    );
  }
  if (plan.accreditations.length) {
    await db.collection("accreditations").insertMany(
      plan.accreditations.map((a) => ({ _id: a.id, ...a, createdAt: now }))
    );
  }
  console.log(JSON.stringify({ seeded: true, digest: seedDigest(plan), summary: seedSummary(plan) }, null, 2));
}

main()
  .catch((error) => {
    console.error("Seed failed:", error && error.message ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDb();
  });
