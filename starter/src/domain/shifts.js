import crypto from "node:crypto";
import { getDb } from "../db.js";
import { HttpError } from "../errors.js";
import { iso, parseDate, parseId, requireString } from "./common.js";

export function serializeShift(doc) {
  if (!doc) return null;
  return {
    id: doc._id,
    title: doc.title,
    roleId: doc.roleId,
    startAt: iso(doc.startAt),
    endAt: iso(doc.endAt),
    assignedMemberId: doc.assignedMemberId ?? null,
    scheduleVersion: doc.scheduleVersion
  };
}

async function validateShiftInput(input, current) {
  const db = getDb();
  const next = {
    title: current ? current.title : undefined,
    roleId: current ? current.roleId : undefined,
    startAt: current ? current.startAt : undefined,
    endAt: current ? current.endAt : undefined,
    assignedMemberId: current ? current.assignedMemberId ?? null : null
  };
  if (!current || input.title !== undefined) next.title = requireString(input.title, "title", { max: 120 });
  if (!current || input.roleId !== undefined) {
    next.roleId = parseId(input.roleId, "roleId");
    if (!(await db.collection("roles").findOne({ _id: next.roleId }))) throw new HttpError(400, "VALIDATION_ERROR", "roleId 对应岗位不存在");
  }
  if (!current || input.startAt !== undefined) next.startAt = parseDate(input.startAt, "startAt");
  if (!current || input.endAt !== undefined) next.endAt = parseDate(input.endAt, "endAt");
  if (next.endAt.getTime() <= next.startAt.getTime()) throw new HttpError(400, "VALIDATION_ERROR", "endAt 必须晚于 startAt");
  if (input.assignedMemberId !== undefined) {
    if (input.assignedMemberId === null) next.assignedMemberId = null;
    else {
      next.assignedMemberId = parseId(input.assignedMemberId, "assignedMemberId");
      if (!(await db.collection("members").findOne({ _id: next.assignedMemberId }))) {
        throw new HttpError(400, "VALIDATION_ERROR", "assignedMemberId 对应成员不存在");
      }
    }
  }
  return next;
}

export async function createShift(input) {
  const validated = await validateShiftInput(input, null);
  const now = new Date();
  const doc = {
    _id: input.id === undefined ? "shf_" + crypto.randomUUID() : parseId(input.id, "id"),
    ...validated,
    scheduleVersion: 1,
    createdAt: now,
    updatedAt: now
  };
  try {
    await getDb().collection("shifts").insertOne(doc);
  } catch (error) {
    if (error && error.code === 11000) throw new HttpError(409, "SHIFT_EXISTS", "班次编号已存在");
    throw error;
  }
  return serializeShift(doc);
}

export async function updateShift(id, input) {
  const db = getDb();
  const current = await db.collection("shifts").findOne({ _id: id });
  if (!current) throw new HttpError(404, "NOT_FOUND", "班次不存在");
  const next = await validateShiftInput(input, current);
  const updated = await db.collection("shifts").findOneAndUpdate(
    { _id: id },
    { $set: { ...next, updatedAt: new Date() }, $inc: { scheduleVersion: 1 } },
    { returnDocument: "after" }
  );
  return serializeShift(updated);
}

export async function listShiftsForMember(memberId) {
  const shifts = await getDb().collection("shifts").find({ assignedMemberId: memberId }).sort({ startAt: 1, _id: 1 }).toArray();
  return shifts.map(serializeShift);
}

export async function listAllShifts() {
  const shifts = await getDb().collection("shifts").find({}).sort({ startAt: 1, _id: 1 }).toArray();
  return shifts.map(serializeShift);
}

export async function verifyCheckin(input) {
  const memberId = parseId(input.memberId, "memberId");
  const shiftId = parseId(input.shiftId, "shiftId");
  const db = getDb();
  const [shift, member, accreditation] = await Promise.all([
    db.collection("shifts").findOne({ _id: shiftId }),
    db.collection("members").findOne({ _id: memberId }),
    db.collection("accreditations").findOne({ memberId, code: "general" })
  ]);
  if (!shift || !member || shift.assignedMemberId !== memberId) {
    throw new HttpError(409, "CHECKIN_REJECTED", "该成员没有被排到这张班次");
  }
  const now = new Date();
  if (!accreditation || accreditation.validUntil.getTime() <= now.getTime()) {
    throw new HttpError(409, "CHECKIN_REJECTED", "该成员没有有效的节庆入场资质");
  }
  const doc = {
    _id: "chk_" + crypto.randomUUID(),
    memberId,
    shiftId,
    verifiedBy: input.verifiedBy,
    verifiedAt: now
  };
  await db.collection("checkins").insertOne(doc);
  return {
    id: doc._id,
    memberId,
    shiftId,
    verifiedBy: doc.verifiedBy,
    verifiedAt: iso(doc.verifiedAt)
  };
}
