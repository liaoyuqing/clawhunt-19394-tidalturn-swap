const numberFromEnv = (name, fallback) => {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) throw new Error("Invalid numeric environment value: " + name);
  return value;
};

export const config = {
  port: numberFromEnv("PORT", 3000),
  mongoUri: process.env.MONGODB_URI || "mongodb://mongo:27017/tidalturn?replicaSet=rs0",
  dbName: process.env.DB_NAME || "tidalturn",
  sessionSecret: process.env.SESSION_SECRET || "tidalturn-classroom-session-material",
  seedOnStart: process.env.SEED_ON_START !== "false",
  seedAnchorDate: process.env.SEED_ANCHOR_DATE || ""
};
