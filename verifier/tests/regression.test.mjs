// Regression tests: these MUST pass on the untouched starter.
import test from "node:test";
import assert from "node:assert/strict";
import {
  HOUR,
  at,
  nextId,
  request,
  client,
  login,
  expectOk,
  expectError,
  createRole,
  createMember,
  grantAccreditation,
  createShift,
  patchShift,
  SEED_PASSWORD
} from "./helpers.mjs";

test("旧功能-健康检查: /api/health 报告数据库可用", async () => {
  const res = await request("GET", "/api/health");
  const body = expectOk(res, 200, "health");
  assert.equal(body.database, "ok");
});

test("旧功能-登录会话: 错误密码 401；登录后 me 返回本人；退出清除 Cookie", async () => {
  const wrong = await request("POST", "/api/auth/login", { body: { username: "mira", password: "definitely-wrong-password" } });
  expectError(wrong, 401, "INVALID_CREDENTIALS", "login with wrong password");

  const loginRes = await request("POST", "/api/auth/login", { body: { username: "mira", password: String(SEED_PASSWORD) } });
  const loginBody = expectOk(loginRes, 200, "login mira");
  assert.equal(loginBody.user.username, "mira");
  assert.equal(loginBody.user.role, "volunteer");
  assert.ok(loginRes.cookie && loginRes.cookie.startsWith("tt_session="), "login must return tt_session cookie");
  const sessionSetCookie = loginRes.setCookies.find((value) => value.startsWith("tt_session=")) || "";
  assert.match(sessionSetCookie, /HttpOnly/i, "session cookie must be HttpOnly");

  const me = expectOk(await request("GET", "/api/auth/me", { cookie: loginRes.cookie }), 200, "me with session");
  assert.equal(me.user.username, "mira");
  assert.equal(me.user.role, "volunteer");
  expectError(await request("GET", "/api/auth/me"), 401, "UNAUTHENTICATED", "me without session");

  const logout = await request("POST", "/api/auth/logout", { cookie: loginRes.cookie, body: {} });
  expectOk(logout, 200, "logout");
  const cleared = logout.setCookies.find((value) => value.startsWith("tt_session=")) || "";
  assert.match(cleared, /Max-Age=0/i, "logout must expire the session cookie");
});

test("旧功能-个人日程: /api/shifts/mine 只返回分配给自己的班次", async () => {
  const cookie = await login("mira");
  const body = expectOk(await client(cookie).get("/api/shifts/mine"), 200, "mira schedule");
  assert.ok(Array.isArray(body.shifts));
  assert.ok(body.shifts.length >= 1, "seed schedule for mira should not be empty");
  for (const shift of body.shifts) {
    assert.equal(shift.assignedMemberId, "mem_mira", "mira must only see her own shifts: " + shift.id);
  }
  assert.ok(body.shifts.some((shift) => shift.id === "shf_d1_gallery"), "seed shift shf_d1_gallery should be present");
});

test("旧功能-权限: 志愿者不能调用协调员接口；未登录 401", async () => {
  const volunteer = await login("mira");
  const deniedCalls = [
    ["POST", "/api/curator/roles", { name: "非法岗位", requiredQualifications: ["general"] }],
    ["PATCH", "/api/curator/roles/art-guide", { name: "非法修改" }],
    ["GET", "/api/curator/members", undefined],
    ["POST", "/api/curator/members", { username: "forbidden_member", displayName: "非法成员", role: "volunteer", password: String(SEED_PASSWORD) }],
    ["POST", "/api/curator/accreditations", { memberId: "mem_mira", code: "general", validUntil: new Date(Date.now() + HOUR).toISOString() }],
    ["GET", "/api/curator/shifts", undefined],
    ["POST", "/api/curator/shifts", { title: "非法班次", roleId: "art-guide", startAt: at(8, 9).toISOString(), endAt: at(8, 11).toISOString() }],
    ["PATCH", "/api/curator/shifts/shf_d1_gallery", { title: "非法修改" }],
    ["POST", "/api/curator/checkins", { memberId: "mem_mira", shiftId: "shf_d1_gallery" }]
  ];
  for (const [method, path, body] of deniedCalls) {
    const res = await request(method, path, { cookie: volunteer, body });
    expectError(res, 403, "FORBIDDEN", "volunteer " + method + " " + path);
  }

  const anonymousCalls = [
    ["GET", "/api/roles"],
    ["GET", "/api/shifts/mine"],
    ["GET", "/api/curator/members"],
    ["GET", "/api/curator/shifts"],
    ["POST", "/api/curator/shifts"]
  ];
  for (const [method, path] of anonymousCalls) {
    const res = await request(method, path, method === "POST" ? { body: {} } : {});
    expectError(res, 401, "UNAUTHENTICATED", "anonymous " + method + " " + path);
  }

  const roles = expectOk(await client(volunteer).get("/api/roles"), 200, "GET /api/roles as member");
  assert.ok(Array.isArray(roles.roles));
  assert.ok(roles.roles.length >= 5, "seed roles should be listed");
  const artGuide = roles.roles.find((item) => item.id === "art-guide");
  assert.ok(artGuide, "seed role art-guide should exist");
  assert.ok(artGuide.requiredQualifications.includes("general"));
  assert.ok(artGuide.requiredQualifications.includes("art-walk"));
});

test("旧功能-协调员维护: 创建岗位/成员/班次，PATCH 班次后 scheduleVersion 递增", async () => {
  const admin = await login("rowan");
  const role = await createRole(admin, { id: nextId("role"), requiredQualifications: ["general"] });
  const renamed = expectOk(
    await client(admin).patch("/api/curator/roles/" + role.id, { name: role.name + "（已调整）" }),
    200,
    "PATCH role"
  ).role;
  assert.equal(renamed.name, role.name + "（已调整）");
  assert.deepEqual(renamed.requiredQualifications, ["general"]);

  const member = await createMember(admin, { accreditations: [{ code: "general", validUntil: at(45, 0) }] });
  const members = expectOk(await client(admin).get("/api/curator/members"), 200, "GET /api/curator/members");
  const listed = members.members.find((item) => item.id === member.member.id);
  assert.ok(listed, "new member should be listed");
  assert.ok(Array.isArray(listed.accreditations));
  assert.ok(listed.accreditations.some((item) => item.code === "general"));
  assert.ok(members.members.some((item) => item.id === "mem_mira" && item.role === "volunteer"));

  const shift = await createShift(admin, {
    roleId: role.id,
    assignedMemberId: member.member.id,
    startAt: at(8, 9),
    endAt: at(8, 11)
  });
  assert.equal(shift.scheduleVersion, 1);
  assert.equal(shift.assignedMemberId, member.member.id);

  const patched = await patchShift(admin, shift.id, { title: shift.title + "（调整）" });
  assert.equal(patched.scheduleVersion, 2, "PATCH shift must increment scheduleVersion");
  assert.equal(patched.assignedMemberId, member.member.id);
  const patchedAgain = await patchShift(admin, shift.id, { title: shift.title + "（再调整）" });
  assert.equal(patchedAgain.scheduleVersion, 3);

  const allShifts = expectOk(await client(admin).get("/api/curator/shifts"), 200, "GET /api/curator/shifts").shifts;
  assert.ok(allShifts.some((item) => item.id === shift.id && item.scheduleVersion === 3));
  const own = expectOk(await client(member.cookie).get("/api/shifts/mine"), 200, "member schedule" ).shifts;
  assert.ok(own.some((item) => item.id === shift.id));
  assert.ok(own.every((item) => item.assignedMemberId === member.member.id));
});

test("旧功能-入场核验: 无资质拒绝、过期拒绝、已排班且资质有效通过、未排班拒绝", async () => {
  const admin = await login("rowan");
  const role = await createRole(admin, { requiredQualifications: ["general"] });
  const member = await createMember(admin);
  const shift = await createShift(admin, {
    roleId: role.id,
    assignedMemberId: member.member.id,
    startAt: at(8, 9),
    endAt: at(8, 11)
  });

  const noAccreditation = await client(admin).post("/api/curator/checkins", { memberId: member.member.id, shiftId: shift.id });
  expectError(noAccreditation, 409, "CHECKIN_REJECTED", "checkin without accreditation");

  await grantAccreditation(admin, member.member.id, "general", new Date(Date.now() - HOUR));
  const expired = await client(admin).post("/api/curator/checkins", { memberId: member.member.id, shiftId: shift.id });
  expectError(expired, 409, "CHECKIN_REJECTED", "checkin with expired accreditation");

  await grantAccreditation(admin, member.member.id, "general", at(45, 0));
  const accepted = await client(admin).post("/api/curator/checkins", { memberId: member.member.id, shiftId: shift.id });
  const acceptedBody = expectOk(accepted, 201, "checkin accepted");
  assert.equal(acceptedBody.checkin.memberId, member.member.id);
  assert.equal(acceptedBody.checkin.shiftId, shift.id);

  const other = await createMember(admin, { accreditations: [{ code: "general", validUntil: at(45, 0) }] });
  const notAssigned = await client(admin).post("/api/curator/checkins", { memberId: other.member.id, shiftId: shift.id });
  expectError(notAssigned, 409, "CHECKIN_REJECTED", "checkin for member not assigned to shift");
});

test("旧功能-入场核验权限: 志愿者调用核验接口 403，未登录 401", async () => {
  const volunteer = await login("mira");
  const denied = await request("POST", "/api/curator/checkins", { cookie: volunteer, body: { memberId: "mem_mira", shiftId: "shf_d1_gallery" } });
  expectError(denied, 403, "FORBIDDEN", "volunteer checkin");
  const anonymous = await request("POST", "/api/curator/checkins", { body: { memberId: "mem_mira", shiftId: "shf_d1_gallery" } });
  expectError(anonymous, 401, "UNAUTHENTICATED", "anonymous checkin");
});