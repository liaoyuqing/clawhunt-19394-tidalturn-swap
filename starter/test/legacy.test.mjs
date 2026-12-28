import test from "node:test";
import assert from "node:assert/strict";

const BASE_URL = process.env.BASE_URL || "http://web:3000";
const TEST_PASSCODE = "SyntheticTestPass!2026";
let sequence = 0;
const stamp = Date.now().toString(36);

async function request(method, path, { cookie, body, headers } = {}) {
  const response = await fetch(BASE_URL + path, {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(headers ?? {})
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  let json = null;
  try { json = await response.json(); } catch { json = null; }
  let setCookie = null;
  const raw = response.headers.getSetCookie ? response.headers.getSetCookie() : [];
  if (raw.length) setCookie = raw[0].split(";")[0];
  return { status: response.status, body: json, cookie: setCookie };
}

async function login(username, password) {
  const result = await request("POST", "/api/auth/login", { body: { username, password } });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  return result.cookie;
}

test("health reports database connectivity", async () => {
  const result = await request("GET", "/api/health");
  assert.equal(result.status, 200);
  assert.equal(result.body.ok, true);
  assert.equal(result.body.database, "ok");
});

test("login, session lookup and logout preserve legacy behaviour", async () => {
  const wrong = await request("POST", "/api/auth/login", { body: { username: "mira", password: "not-the-password" } });
  assert.equal(wrong.status, 401);
  const cookie = await login("mira", "TideTurn!2026");
  const me = await request("GET", "/api/auth/me", { cookie });
  assert.equal(me.status, 200);
  assert.equal(me.body.user.username, "mira");
  assert.equal(me.body.user.role, "volunteer");
  const logout = await request("POST", "/api/auth/logout", { cookie, body: {} });
  assert.equal(logout.status, 200);
});

test("member personal schedule only contains own shifts", async () => {
  const cookie = await login("mira", "TideTurn!2026");
  const result = await request("GET", "/api/shifts/mine", { cookie });
  assert.equal(result.status, 200);
  assert.ok(Array.isArray(result.body.shifts));
  assert.ok(result.body.shifts.length >= 1);
  for (const shift of result.body.shifts) assert.equal(shift.assignedMemberId, "mem_mira");
  assert.ok(result.body.shifts.some((shift) => shift.id === "shf_d1_gallery"));
});

test("coordinators maintain roles and shifts, volunteers are denied", async () => {
  const volunteer = await login("mira", "TideTurn!2026");
  const denied = await request("POST", "/api/curator/roles", { cookie: volunteer, body: { name: "非法岗位", requiredQualifications: ["general"] } });
  assert.equal(denied.status, 403);
  const coordinator = await login("rowan", "TideTurn!2026");
  sequence += 1;
  const roleId = "legacy-role-" + stamp + "-" + sequence;
  const role = await request("POST", "/api/curator/roles", { cookie: coordinator, body: { id: roleId, name: "旧功能测试岗位", requiredQualifications: ["general"] } });
  assert.equal(role.status, 201, JSON.stringify(role.body));
  const member = await request("POST", "/api/curator/members", { cookie: coordinator, body: { username: "legacy_" + stamp + "_" + sequence, displayName: "旧功能测试成员", role: "volunteer", password: String(TEST_PASSCODE) } });
  assert.equal(member.status, 201, JSON.stringify(member.body));
  const startAt = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString();
  const endAt = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000 + 2 * 60 * 60 * 1000).toISOString();
  const shift = await request("POST", "/api/curator/shifts", { cookie: coordinator, body: { title: "旧功能测试班次", roleId, startAt, endAt, assignedMemberId: member.body.member.id } });
  assert.equal(shift.status, 201, JSON.stringify(shift.body));
  assert.equal(shift.body.shift.scheduleVersion, 1);
  const patched = await request("PATCH", "/api/curator/shifts/" + shift.body.shift.id, { cookie: coordinator, body: { title: "旧功能测试班次（已调整）" } });
  assert.equal(patched.status, 200, JSON.stringify(patched.body));
  assert.equal(patched.body.shift.scheduleVersion, 2);
  const memberCookie = await login(member.body.member.username, TEST_PASSCODE);
  const mine = await request("GET", "/api/shifts/mine", { cookie: memberCookie });
  assert.equal(mine.status, 200);
  assert.ok(mine.body.shifts.some((item) => item.id === shift.body.shift.id));
});

test("entry verification accepts assigned active members and rejects others", async () => {
  const coordinator = await login("rowan", "TideTurn!2026");
  sequence += 1;
  const username = "checkin_" + stamp + "_" + sequence;
  const member = await request("POST", "/api/curator/members", { cookie: coordinator, body: { username, displayName: "入场核验成员", role: "volunteer", password: String(TEST_PASSCODE) } });
  assert.equal(member.status, 201, JSON.stringify(member.body));
  const memberId = member.body.member.id;
  const startAt = new Date(Date.now() + 6 * 24 * 60 * 60 * 1000).toISOString();
  const endAt = new Date(Date.now() + 6 * 24 * 60 * 60 * 1000 + 2 * 60 * 60 * 1000).toISOString();
  const shift = await request("POST", "/api/curator/shifts", { cookie: coordinator, body: { title: "入场核验班次", roleId: "art-guide", startAt, endAt, assignedMemberId: memberId } });
  assert.equal(shift.status, 201, JSON.stringify(shift.body));
  const noAccreditation = await request("POST", "/api/curator/checkins", { cookie: coordinator, body: { memberId, shiftId: shift.body.shift.id } });
  assert.equal(noAccreditation.status, 409);
  const validUntil = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  const granted = await request("POST", "/api/curator/accreditations", { cookie: coordinator, body: { memberId, code: "general", validUntil } });
  assert.equal(granted.status, 200, JSON.stringify(granted.body));
  const accepted = await request("POST", "/api/curator/checkins", { cookie: coordinator, body: { memberId, shiftId: shift.body.shift.id } });
  assert.equal(accepted.status, 201, JSON.stringify(accepted.body));
  assert.equal(accepted.body.checkin.memberId, memberId);
  const otherMember = await login("mira", "TideTurn!2026");
  const rejectedAssignment = await request("POST", "/api/curator/checkins", { cookie: coordinator, body: { memberId: "mem_mira", shiftId: shift.body.shift.id } });
  assert.equal(rejectedAssignment.status, 409);
  assert.ok(otherMember);
});