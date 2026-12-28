import crypto from "node:crypto";
import { getDb } from "../db.js";
import { HttpError } from "../errors.js";
import { optionalString, parseId, requireString } from "./common.js";

export function serializeRole(doc) {
  return {
    id: doc._id,
    name: doc.name,
    requiredQualifications: Array.isArray(doc.requiredQualifications) ? doc.requiredQualifications : []
  };
}

export function normalizeQualifications(value) {
  if (!Array.isArray(value)) throw new HttpError(400, "VALIDATION_ERROR", "requiredQualifications 必须是数组");
  const unique = [];
  for (const item of value) {
    if (typeof item !== "string" || !/^[a-z0-9-]{2,40}$/.test(item)) {
      throw new HttpError(400, "VALIDATION_ERROR", "资质代码格式不正确");
    }
    if (!unique.includes(item)) unique.push(item);
  }
  return unique;
}

export async function listRoles() {
  const roles = await getDb().collection("roles").find({}).sort({ _id: 1 }).toArray();
  return roles.map(serializeRole);
}

export async function createRole(input) {
  const name = requireString(input.name, "name", { max: 80 });
  const requiredQualifications = normalizeQualifications(input.requiredQualifications ?? []);
  const id = input.id === undefined ? "role_" + crypto.randomUUID() : parseId(input.id, "id");
  const doc = { _id: id, name, requiredQualifications, createdAt: new Date() };
  try {
    await getDb().collection("roles").insertOne(doc);
  } catch (error) {
    if (error && error.code === 11000) throw new HttpError(409, "ROLE_EXISTS", "岗位编号已存在");
    throw error;
  }
  return serializeRole(doc);
}

export async function updateRole(id, input) {
  const set = {};
  if (input.name !== undefined) set.name = requireString(input.name, "name", { max: 80 });
  if (input.requiredQualifications !== undefined) {
    set.requiredQualifications = normalizeQualifications(input.requiredQualifications);
  }
  const note = optionalString(input.changeNote, "changeNote", 200);
  if (note !== undefined) set.changeNote = note;
  if (Object.keys(set).length === 0) throw new HttpError(400, "VALIDATION_ERROR", "没有可更新的字段");
  const updated = await getDb().collection("roles").findOneAndUpdate(
    { _id: id },
    { $set: set },
    { returnDocument: "after" }
  );
  if (!updated) throw new HttpError(404, "NOT_FOUND", "岗位不存在");
  return serializeRole(updated);
}
