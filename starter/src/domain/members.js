import crypto from "node:crypto";
import { getDb } from "../db.js";
import { HttpError } from "../errors.js";
import { hashPassword } from "../security.js";
import { parseDate, parseId, requireString, iso } from "./common.js";

export function serializeMember(member) {
  if (!member) return null;
  return {
    id: member._id,
    username: member.username,
    displayName: member.displayName,
    role: member.role
  };
}

export function serializeAccreditation(doc) {
  return {
    id: doc._id,
    memberId: doc.memberId,
    code: doc.code,
    validUntil: iso(doc.validUntil)
  };
}

export async function createMember(input) {
  const username = requireString(input.username, "username", { min: 3, max: 24 }).toLowerCase();
  if (!/^[a-z0-9_]+$/.test(username)) throw new HttpError(400, "VALIDATION_ERROR", "username 仅允许小写字母、数字与下划线");
  const displayName = requireString(input.displayName, "displayName", { max: 60 });
  const role = input.role === "coordinator" ? "coordinator" : input.role === "volunteer" || input.role === undefined ? "volunteer" : null;
  if (!role) throw new HttpError(400, "VALIDATION_ERROR", "role 只能是 volunteer 或 coordinator");
  if (typeof input.password !== "string" || input.password.length < 8 || input.password.length > 120) {
    throw new HttpError(400, "VALIDATION_ERROR", "password 长度必须在 8-120 之间");
  }
  const doc = {
    _id: input.id === undefined ? "mem_" + crypto.randomUUID() : parseId(input.id, "id"),
    username,
    displayName,
    role,
    passwordHash: hashPassword(input.password),
    createdAt: new Date()
  };
  try {
    await getDb().collection("members").insertOne(doc);
  } catch (error) {
    if (error && error.code === 11000) throw new HttpError(409, "USERNAME_EXISTS", "用户名已存在");
    throw error;
  }
  return serializeMember(doc);
}

export async function listMembers() {
  const db = getDb();
  const members = await db.collection("members").find({}).sort({ _id: 1 }).toArray();
  const accreditations = await db.collection("accreditations").find({}).sort({ memberId: 1, code: 1 }).toArray();
  const byMember = new Map();
  for (const item of accreditations) {
    if (!byMember.has(item.memberId)) byMember.set(item.memberId, []);
    byMember.get(item.memberId).push(serializeAccreditation(item));
  }
  return members.map((member) => ({ ...serializeMember(member), accreditations: byMember.get(member._id) ?? [] }));
}

export async function upsertAccreditation(input) {
  const memberId = parseId(input.memberId, "memberId");
  if (typeof input.code !== "string" || !/^[a-z0-9-]{2,40}$/.test(input.code)) {
    throw new HttpError(400, "VALIDATION_ERROR", "code 格式不正确");
  }
  const validUntil = parseDate(input.validUntil, "validUntil");
  const member = await getDb().collection("members").findOne({ _id: memberId });
  if (!member) throw new HttpError(404, "NOT_FOUND", "成员不存在");
  const collection = getDb().collection("accreditations");
  const existing = await collection.findOne({ memberId, code: input.code });
  if (existing) {
    const updated = await collection.findOneAndUpdate(
      { _id: existing._id },
      { $set: { validUntil, updatedAt: new Date() } },
      { returnDocument: "after" }
    );
    return serializeAccreditation(updated);
  }
  const doc = { _id: "acc_" + crypto.randomUUID(), memberId, code: input.code, validUntil, createdAt: new Date() };
  await collection.insertOne(doc);
  return serializeAccreditation(doc);
}
