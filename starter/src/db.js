import { MongoClient } from "mongodb";
import { config } from "./config.js";

let client = null;
let database = null;

export async function connectDb(uri = config.mongoUri) {
  if (database) return database;
  client = new MongoClient(uri, {
    maxPoolSize: 20,
    serverSelectionTimeoutMS: 15000,
    retryWrites: true
  });
  await client.connect();
  database = client.db(config.dbName);
  return database;
}

export function getDb() {
  if (!database) throw new Error("Database connection has not been opened");
  return database;
}

export function getClient() {
  if (!client) throw new Error("Database connection has not been opened");
  return client;
}

export async function ensureIndexes() {
  const db = getDb();
  await db.collection("members").createIndex({ username: 1 }, { unique: true });
  await db.collection("roles").createIndex({ name: 1 });
  await db.collection("shifts").createIndex({ assignedMemberId: 1, startAt: 1 });
  await db.collection("shifts").createIndex({ roleId: 1, startAt: 1 });
  await db.collection("accreditations").createIndex({ memberId: 1, code: 1 }, { unique: true });
  await db.collection("checkins").createIndex({ memberId: 1, shiftId: 1, verifiedAt: -1 });
}

export async function closeDb() {
  if (client) await client.close();
  client = null;
  database = null;
}
