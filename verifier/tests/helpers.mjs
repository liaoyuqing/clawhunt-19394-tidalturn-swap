// Shared black-box helpers for the TideTurn verifier.
// Only public HTTP endpoints are used here; nothing imports application code.
import assert from "node:assert/strict";
import crypto from "node:crypto";

export const BASE_URL = (process.env.BASE_URL || "http://web:3000").replace(/\/+$/, "");
export const SEED_PASSWORD = "TideTurn!2026";
export const MEMBER_PASSWORD = "SyntheticTestPass!2026";

export const MINUTE = 60 * 1000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

const RUN_STAMP = crypto.randomBytes(4).toString("hex");
let sequence = 0;

/** Short unique identifier that satisfies the starter id/member/role validation rules. */
export function nextId(prefix = "v") {
  sequence += 1;
  return prefix + "_" + RUN_STAMP + "_" + sequence.toString(36);
}

export function uniqueUsername(prefix = "vol") {
  sequence += 1;
  return prefix + "_" + RUN_STAMP + "_" + sequence.toString(36);
}

function utcMidnight(date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

// All verifier fixtures are placed well in the future and relative to one fixed UTC day,
// so they never collide with starter seed shifts and do not depend on the wall-clock date.
const FESTIVAL_BASE = utcMidnight(new Date(Date.now() + 2 * DAY));

/** Timestamp dayOffset days after the fixture base day, at the given UTC hour/minute. */
export function at(dayOffset, hour = 0, minute = 0) {
  return new Date(FESTIVAL_BASE.getTime() + dayOffset * DAY + hour * HOUR + minute * MINUTE);
}

export function utcDate(value) {
  return new Date(value).toISOString().slice(0, 10);
}

export function iso(value) {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function snippet(res) {
  return (res && res.text ? res.text : "").slice(0, 500);
}

export async function request(method, path, { cookie, body, headers = {}, timeoutMs = 30000 } = {}) {
  const init = {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers
    },
    signal: AbortSignal.timeout(timeoutMs)
  };
  if (body !== undefined) init.body = JSON.stringify(body);
  const response = await fetch(BASE_URL + path, init);
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  const setCookies = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
  const sessionCookie = setCookies.find((value) => value.startsWith("tt_session=")) || setCookies[0] || null;
  return {
    status: response.status,
    body: json,
    text,
    cookie: sessionCookie ? sessionCookie.split(";")[0] : null,
    setCookies,
    headers: response.headers,
    url: path
  };
}

export function client(cookie) {
  return {
    cookie,
    get: (path) => request("GET", path, { cookie }),
    post: (path, body = {}, headers = {}) => request("POST", path, { cookie, body, headers }),
    patch: (path, body = {}) => request("PATCH", path, { cookie, body }),
    del: (path) => request("DELETE", path, { cookie })
  };
}

export function expectOk(res, status, label = "request") {
  const allowed = Array.isArray(status) ? status : [status];
  assert.ok(allowed.includes(res.status), label + ": expected status " + allowed.join("/") + " but got " + res.status + ": " + snippet(res));
  assert.ok(res.body && res.body.ok === true, label + ": expected ok:true but got " + snippet(res));
  return res.body;
}

/** codes may be a single string, an array, or null (any error code). */
export function expectError(res, status, codes, label = "request") {
  const allowedStatus = Array.isArray(status) ? status : [status];
  assert.ok(allowedStatus.includes(res.status), label + ": expected status " + allowedStatus.join("/") + " but got " + res.status + ": " + snippet(res));
  assert.ok(res.body && res.body.ok === false, label + ": expected ok:false but got " + snippet(res));
  if (codes !== null && codes !== undefined) {
    const allowedCodes = Array.isArray(codes) ? codes : [codes];
    assert.ok(allowedCodes.includes(res.body.error), label + ": expected error " + allowedCodes.join("/") + " but got " + res.body.error + ": " + snippet(res));
  }
  return res.body;
}

export async function login(username, password = String(SEED_PASSWORD)) {
  const res = await request("POST", "/api/auth/login", { body: { username, password } });
  expectOk(res, 200, "login(" + username + ")");
  assert.ok(res.cookie, "login(" + username + ") must set tt_session cookie");
  return res.cookie;
}

export async function createRole(adminCookie, { requiredQualifications = [], name, id } = {}) {
  const roleId = id || nextId("role");
  const res = await client(adminCookie).post("/api/curator/roles", {
    id: roleId,
    name: name || "验收岗位 " + roleId,
    requiredQualifications
  });
  return expectOk(res, 201, "createRole").role;
}

export async function grantAccreditation(adminCookie, memberId, code, validUntil) {
  const res = await client(adminCookie).post("/api/curator/accreditations", {
    memberId,
    code,
    validUntil: iso(validUntil)
  });
  return expectOk(res, 200, "grantAccreditation").accreditation;
}

export async function createMember(adminCookie, { role = "volunteer", accreditations = [], username, displayName } = {}) {
  const usernameValue = username || uniqueUsername(role === "coordinator" ? "coord" : "vol");
  const res = await client(adminCookie).post("/api/curator/members", {
    username: usernameValue,
    displayName: displayName || "验收成员 " + usernameValue,
    role,
    password: String(MEMBER_PASSWORD)
  });
  const member = expectOk(res, 201, "createMember").member;
  for (const item of accreditations) {
    await grantAccreditation(adminCookie, member.id, item.code, item.validUntil);
  }
  const cookie = await login(usernameValue, MEMBER_PASSWORD);
  return { member, cookie, username: usernameValue };
}

export async function createShift(adminCookie, { roleId, assignedMemberId, startAt, endAt, title }) {
  const res = await client(adminCookie).post("/api/curator/shifts", {
    title: title || "验收班次 " + nextId("s"),
    roleId,
    startAt: iso(startAt),
    endAt: iso(endAt),
    assignedMemberId
  });
  return expectOk(res, 201, "createShift").shift;
}

export async function patchShift(adminCookie, shiftId, changes) {
  const res = await client(adminCookie).patch("/api/curator/shifts/" + shiftId, changes);
  return expectOk(res, 200, "patchShift").shift;
}

export async function publishSwap(ownerCookie, shiftId, idempotencyKey) {
  const res = await client(ownerCookie).post(
    "/api/swaps",
    { shiftId },
    idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}
  );
  return { res, swap: res.body ? res.body.swap || null : null };
}

export async function publishSwapOk(ownerCookie, shiftId) {
  const { res } = await publishSwap(ownerCookie, shiftId);
  return expectOk(res, 201, "publishSwap").swap;
}

export async function applyToSwap(applicantCookie, swapId, { note, idempotencyKey } = {}) {
  const body = note === undefined ? {} : { note };
  return client(applicantCookie).post(
    "/api/swaps/" + swapId + "/applications",
    body,
    idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}
  );
}

export async function approveApplication(coordinatorCookie, swapId, applicationId, { decisionNote, idempotencyKey } = {}) {
  const body = decisionNote === undefined ? {} : { decisionNote };
  return client(coordinatorCookie).post(
    "/api/swaps/" + swapId + "/applications/" + applicationId + "/approve",
    body,
    idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}
  );
}

export async function rejectApplication(coordinatorCookie, swapId, applicationId, { decisionNote, idempotencyKey } = {}) {
  const body = decisionNote === undefined ? {} : { decisionNote };
  return client(coordinatorCookie).post(
    "/api/swaps/" + swapId + "/applications/" + applicationId + "/reject",
    body,
    idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}
  );
}

export async function cancelSwap(ownerCookie, swapId, idempotencyKey) {
  return client(ownerCookie).post(
    "/api/swaps/" + swapId + "/cancel",
    {},
    idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}
  );
}

export async function withdrawApplication(applicantCookie, swapId, applicationId, idempotencyKey) {
  return client(applicantCookie).post(
    "/api/swaps/" + swapId + "/applications/" + applicationId + "/withdraw",
    {},
    idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}
  );
}

export async function getShift(adminCookie, shiftId) {
  const res = await client(adminCookie).get("/api/curator/shifts");
  const body = expectOk(res, 200, "GET /api/curator/shifts");
  const shift = body.shifts.find((item) => item.id === shiftId);
  assert.ok(shift, "shift " + shiftId + " should exist in /api/curator/shifts");
  return shift;
}

export async function getAuditForSwap(coordinatorCookie, swapId) {
  const res = await client(coordinatorCookie).get("/api/curator/audit?swapId=" + encodeURIComponent(swapId) + "&limit=50");
  return expectOk(res, 200, "GET /api/curator/audit?swapId=" + swapId);
}

export async function getSwapDetail(cookie, swapId) {
  const res = await client(cookie).get("/api/swaps/" + swapId);
  return expectOk(res, 200, "GET /api/swaps/" + swapId);
}

export async function getMyApplications(cookie, query = "") {
  const res = await client(cookie).get("/api/applications/mine" + (query ? "?" + query : ""));
  return expectOk(res, 200, "GET /api/applications/mine" + (query ? "?" + query : ""));
}

export async function getMySwaps(cookie, query = "") {
  const res = await client(cookie).get("/api/swaps/mine" + (query ? "?" + query : ""));
  return expectOk(res, 200, "GET /api/swaps/mine" + (query ? "?" + query : ""));
}

/** Check relative order of a list of swaps: createdAt desc, id asc for equal createdAt. */
export function assertStableCreatedOrder(items, label = "list") {
  assert.ok(Array.isArray(items), label + ": items must be an array");
  for (let index = 1; index < items.length; index += 1) {
    const previous = items[index - 1];
    const current = items[index];
    const previousAt = Date.parse(previous.createdAt);
    const currentAt = Date.parse(current.createdAt);
    assert.ok(Number.isFinite(previousAt) && Number.isFinite(currentAt), label + ": createdAt must be parseable at index " + index);
    const correct = previousAt > currentAt || (previousAt === currentAt && String(previous.id) < String(current.id));
    assert.ok(correct, label + ": expected createdAt desc then id asc but got " + previous.id + "(" + previous.createdAt + ") before " + current.id + "(" + current.createdAt + ")");
  }
}

/** Check audit order: at desc, id asc for equal timestamps. */
export function assertStableAuditOrder(items, label = "audit") {
  for (let index = 1; index < items.length; index += 1) {
    const previous = items[index - 1];
    const current = items[index];
    const previousAt = Date.parse(previous.at);
    const currentAt = Date.parse(current.at);
    assert.ok(Number.isFinite(previousAt) && Number.isFinite(currentAt), label + ": at must be parseable at index " + index);
    const correct = previousAt > currentAt || (previousAt === currentAt && String(previous.id) < String(current.id));
    assert.ok(correct, label + ": expected at desc then id asc at index " + index);
  }
}

export function assertListEnvelope(body, { page, limit, total, hasMore }, label = "list") {
  assert.ok(Array.isArray(body.items), label + ": items must be an array");
  assert.equal(body.page, page, label + ": page");
  assert.equal(body.limit, limit, label + ": limit");
  if (total !== undefined) assert.equal(body.total, total, label + ": total");
  if (hasMore !== undefined) assert.equal(body.hasMore, hasMore, label + ": hasMore");
}

export async function sleep(ms) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}