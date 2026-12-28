// New-contract API tests. They are expected to fail on the untouched starter (501 NOT_IMPLEMENTED).
import test from "node:test";
import assert from "node:assert/strict";
import { MongoClient } from "mongodb";
import {
  BASE_URL,
  HOUR,
  MINUTE,
  sleep,
  at,
  utcDate,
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
  publishSwap,
  publishSwapOk,
  applyToSwap,
  approveApplication,
  rejectApplication,
  cancelSwap,
  withdrawApplication,
  getShift,
  getAuditForSwap,
  getSwapDetail,
  getMyApplications,
  getMySwaps,
  assertStableCreatedOrder,
  assertStableAuditOrder,
  assertListEnvelope
} from "./helpers.mjs";

// Far-future accreditation validity used by ordinary fixtures.
const GENERAL_FAR = at(120, 0);

async function generalMember(admin, extra = {}) {
  return createMember(admin, {
    ...extra,
    accreditations: [{ code: "general", validUntil: GENERAL_FAR }, ...(extra.accreditations || [])]
  });
}

async function memberWithShifts(admin, roleId, ranges, accreditations = [{ code: "general", validUntil: GENERAL_FAR }]) {
  const created = await createMember(admin, { accreditations });
  for (const range of ranges) {
    await createShift(admin, { roleId, assignedMemberId: created.member.id, startAt: range[0], endAt: range[1] });
  }
  return created;
}

async function publishNewSwap(admin, owner, roleId, startAt, endAt, title) {
  const shift = await createShift(admin, { roleId, assignedMemberId: owner.member.id, startAt, endAt, title });
  const swap = await publishSwapOk(owner.cookie, shift.id);
  return { shift, swap };
}

test("API-01 发布权限与唯一开放: 未登录 401；非本人被拒且不落库；本人发布 201 并保存版本；重复发布 409 SWAP_ALREADY_OPEN", async () => {
  const admin = await login("rowan");
  const role = await createRole(admin, { requiredQualifications: ["general"] });
  const owner = await createMember(admin);
  const intruder = await createMember(admin);
  const shift = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: at(8, 9), endAt: at(8, 11) });

  const anonymous = await request("POST", "/api/swaps", { body: { shiftId: shift.id } });
  expectError(anonymous, 401, "UNAUTHENTICATED", "anonymous publish");

  const rejected = await client(intruder.cookie).post("/api/swaps", { shiftId: shift.id });
  // TASK does not pin a code for publishing someone else's shift: require a clean rejection and no persisted swap.
  assert.ok([400, 403, 409].includes(rejected.status), "publishing another member's shift must be rejected, got " + rejected.status + ": " + rejected.text);
  assert.equal(rejected.body && rejected.body.ok, false);
  assert.ok(rejected.body && typeof rejected.body.error === "string" && rejected.body.error.length > 0);
  const afterRejected = expectOk(await client(admin).get("/api/swaps?role=" + role.id + "&status=all"), 200, "list after rejected publish");
  assert.equal(afterRejected.total, 0, "rejected publish must not create a swap");

  const created = await client(owner.cookie).post("/api/swaps", { shiftId: shift.id });
  const swap = expectOk(created, 201, "owner publish").swap;
  assert.ok(swap.id, "swap id");
  assert.equal(swap.shiftId, shift.id);
  assert.equal(swap.ownerId, owner.member.id);
  assert.equal(swap.ownerDisplayName, owner.member.displayName);
  assert.equal(swap.status, "open");
  assert.equal(swap.scheduleVersion, shift.scheduleVersion);
  assert.equal(swap.shift.id, shift.id);
  assert.equal(swap.shift.assignedMemberId, owner.member.id);
  assert.equal(swap.shift.roleId, role.id);
  assert.equal(swap.shift.scheduleVersion, shift.scheduleVersion);
  assert.ok(swap.shift.startAt && swap.shift.endAt && swap.shift.title);
  assert.ok(swap.createdAt && swap.updatedAt);
  assert.deepEqual(swap.applications, [], "a new swap has no applications");

  const second = await client(owner.cookie).post("/api/swaps", { shiftId: shift.id });
  expectError(second, 409, "SWAP_ALREADY_OPEN", "second open swap for same shift");
  const listed = expectOk(await client(admin).get("/api/swaps?role=" + role.id + "&status=all"), 200, "list after publish");
  assert.equal(listed.total, 1);
  assert.equal(listed.items[0].id, swap.id);
});

test("API-02 仅未来班次: 已开始或已结束的班次不能发布，未开始班次可以发布", async () => {
  const admin = await login("rowan");
  const role = await createRole(admin, { requiredQualifications: ["general"] });
  const owner = await createMember(admin);
  const now = Date.now();
  const startedShift = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: new Date(now + 1200), endAt: new Date(now + 6 * HOUR) });
  const endedShift = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: new Date(now + 1200), endAt: new Date(now + 2400) });
  const futureShift = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: at(8, 9), endAt: at(8, 11) });

  await sleep(3200);
  const started = await client(owner.cookie).post("/api/swaps", { shiftId: startedShift.id });
  expectError(started, [400, 409], null, "publish an already-started shift");
  const ended = await client(owner.cookie).post("/api/swaps", { shiftId: endedShift.id });
  expectError(ended, [400, 409], null, "publish an already-ended shift");
  const beforeFuture = expectOk(await client(admin).get("/api/swaps?role=" + role.id + "&status=all"), 200, "list before future publish");
  assert.equal(beforeFuture.total, 0, "rejected publishes must not create swaps");

  const future = await publishSwap(owner.cookie, futureShift.id);
  const futureSwap = expectOk(future.res, 201, "publish a future shift").swap;
  assert.equal(futureSwap.status, "open");
});

test("API-03 取消发布: 非发布者 403 NOT_POSTING_OWNER；取消后 pending 变 closed、班次归属与 scheduleVersion 不变；取消后可重新发布", async () => {
  const admin = await login("rowan");
  const role = await createRole(admin, { requiredQualifications: ["general"] });
  const owner = await generalMember(admin);
  const applicant = await generalMember(admin);
  const shift = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: at(8, 10), endAt: at(8, 12) });
  const swap = await publishSwapOk(owner.cookie, shift.id);
  const applied = expectOk(await applyToSwap(applicant.cookie, swap.id, { note: "我想接这个班" }), 201, "apply before cancel");
  const appId = applied.application.id;

  expectError(await request("POST", "/api/swaps/" + swap.id + "/cancel", { body: {} }), 401, "UNAUTHENTICATED", "anonymous cancel");
  expectError(await cancelSwap(applicant.cookie, swap.id), 403, "NOT_POSTING_OWNER", "non-owner cancel");
  assert.equal((await getSwapDetail(owner.cookie, swap.id)).swap.status, "open", "failed cancel must leave swap open");

  const cancelled = expectOk(await cancelSwap(owner.cookie, swap.id), 200, "owner cancel");
  assert.equal(cancelled.swap.id, swap.id);
  assert.equal(cancelled.swap.status, "cancelled");
  const after = await getSwapDetail(owner.cookie, swap.id);
  assert.equal(after.swap.status, "cancelled");
  const closed = after.swap.applications.find((item) => item.id === appId);
  assert.ok(closed, "application present after cancel");
  assert.equal(closed.status, "closed", "pending application must become closed on cancel");
  const mineApps = await getMyApplications(applicant.cookie);
  assert.equal(mineApps.items.find((item) => item.id === appId).status, "closed");

  const shiftAfter = await getShift(admin, shift.id);
  assert.equal(shiftAfter.assignedMemberId, owner.member.id, "cancel must not change shift ownership");
  assert.equal(shiftAfter.scheduleVersion, shift.scheduleVersion, "cancel must not change scheduleVersion");
  const openList = expectOk(await client(admin).get("/api/swaps?role=" + role.id + "&status=open"), 200, "open list after cancel");
  assert.equal(openList.total, 0);
  const cancelledList = expectOk(await client(admin).get("/api/swaps?role=" + role.id + "&status=cancelled"), 200, "cancelled list");
  assert.equal(cancelledList.total, 1);
  assert.equal(cancelledList.items[0].id, swap.id);

  const secondCancel = await cancelSwap(owner.cookie, swap.id);
  expectError(secondCancel, 409, null, "second cancel without idempotency key");
  assert.equal((await getSwapDetail(owner.cookie, swap.id)).swap.status, "cancelled");
  const republished = await publishSwapOk(owner.cookie, shift.id);
  assert.notEqual(republished.id, swap.id, "a new swap must be created after cancellation");
  assert.equal(republished.status, "open");
  assert.equal(republished.scheduleVersion, shift.scheduleVersion);
});

test("API-04 撤回申请: 未登录 401、非申请人 403 NOT_APPLICATION_OWNER、非待处理 409；撤回不改归属或发布状态、不写审计", async () => {
  const admin = await login("rowan");
  const role = await createRole(admin, { requiredQualifications: ["general"] });
  const owner = await generalMember(admin);
  const applicant = await generalMember(admin);
  const bystander = await generalMember(admin);
  const shift = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: at(8, 10), endAt: at(8, 12) });
  const swap = await publishSwapOk(owner.cookie, shift.id);
  const applied = expectOk(await applyToSwap(applicant.cookie, swap.id, { note: "待撤回" }), 201, "apply");
  const appId = applied.application.id;

  expectError(await request("POST", "/api/swaps/" + swap.id + "/applications/" + appId + "/withdraw", { body: {} }), 401, "UNAUTHENTICATED", "anonymous withdraw");
  expectError(await withdrawApplication(bystander.cookie, swap.id, appId), 403, "NOT_APPLICATION_OWNER", "bystander withdraw");
  expectError(await withdrawApplication(owner.cookie, swap.id, appId), 403, "NOT_APPLICATION_OWNER", "posting owner withdraw");
  expectError(await withdrawApplication(admin, swap.id, appId), 403, "NOT_APPLICATION_OWNER", "coordinator withdraw someone else's application");

  const withdrawn = expectOk(await withdrawApplication(applicant.cookie, swap.id, appId), 200, "applicant withdraw");
  assert.equal(withdrawn.application.id, appId);
  assert.equal(withdrawn.application.status, "withdrawn");
  const detail = await getSwapDetail(owner.cookie, swap.id);
  assert.equal(detail.swap.status, "open", "withdraw must not close the swap");
  assert.equal(detail.swap.applications.find((item) => item.id === appId).status, "withdrawn");
  const shiftAfter = await getShift(admin, shift.id);
  assert.equal(shiftAfter.assignedMemberId, owner.member.id);
  assert.equal(shiftAfter.scheduleVersion, shift.scheduleVersion);
  assert.equal((await getAuditForSwap(admin, swap.id)).total, 0, "withdraw must not write audit");
  const repeat = await withdrawApplication(applicant.cookie, swap.id, appId);
  expectError(repeat, 409, null, "withdraw non-pending application without idempotency key");
});

test("API-05 申请权限与状态: 未登录 401；本人班 409 OWN_SHIFT；非开放换班不可申请；不存在的换班 404", async () => {
  const admin = await login("rowan");
  const role = await createRole(admin, { requiredQualifications: ["general"] });
  const owner = await generalMember(admin);
  const applicant = await generalMember(admin);
  const shift = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: at(8, 12), endAt: at(8, 14) });
  const swap = await publishSwapOk(owner.cookie, shift.id);

  expectError(await request("POST", "/api/swaps/" + swap.id + "/applications", { body: {} }), 401, "UNAUTHENTICATED", "anonymous apply");
  expectError(await client(owner.cookie).post("/api/swaps/" + swap.id + "/applications", { note: "自己的班" }), 409, "OWN_SHIFT", "owner applies to own swap");
  assert.equal((await getSwapDetail(owner.cookie, swap.id)).swap.applications.length, 0, "rejected own-shift application must not be stored");

  const ok = expectOk(await applyToSwap(applicant.cookie, swap.id, { note: "我可以接" }), 201, "applicant apply");
  assert.ok(ok.application.id);
  assert.equal(ok.application.swapId, swap.id);
  assert.equal(ok.application.shiftId, shift.id);
  assert.equal(ok.application.applicantId, applicant.member.id);
  assert.equal(ok.application.status, "pending");
  assert.equal(ok.application.note, "我可以接");
  assert.ok(ok.application.createdAt && ok.application.updatedAt);

  expectOk(await cancelSwap(owner.cookie, swap.id), 200, "cancel swap");
  const late = await generalMember(admin);
  const lateApply = await applyToSwap(late.cookie, swap.id, { note: "太晚了" });
  expectError(lateApply, [400, 409], null, "apply to cancelled swap");
  assert.equal((await getMyApplications(late.cookie)).total, 0, "rejected application must not be stored");
  expectError(await client(applicant.cookie).get("/api/swaps/" + nextId("swp")), 404, "NOT_FOUND", "unknown swap detail");
  expectError(await client(applicant.cookie).post("/api/swaps/" + nextId("swp") + "/applications", {}), 404, "NOT_FOUND", "apply to unknown swap");
});

test("API-06 岗位多资质: 缺少任一 requiredQualification 返回 409 QUALIFICATIONS_MISSING 且不落库；补齐后成功", async () => {
  const admin = await login("rowan");
  const role = await createRole(admin, { requiredQualifications: ["general", "art-walk"] });
  const owner = await createMember(admin);
  const applicant = await generalMember(admin);
  const shift = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: at(8, 10), endAt: at(8, 12) });
  const swap = await publishSwapOk(owner.cookie, shift.id);

  const missing = await applyToSwap(applicant.cookie, swap.id, { note: "只有 general" });
  expectError(missing, 409, "QUALIFICATIONS_MISSING", "missing art-walk");
  assert.equal((await getMyApplications(applicant.cookie)).total, 0, "missing-qualification application must not be stored");

  await grantAccreditation(admin, applicant.member.id, "art-walk", GENERAL_FAR);
  const ok = expectOk(await applyToSwap(applicant.cookie, swap.id, { note: "补齐资质" }), 201, "apply after granting second qualification");
  assert.equal(ok.application.status, "pending");
});

test("API-07 资质有效期边界: validUntil 恰好等于班次结束时刻通过；少 1 分钟 409 QUALIFICATIONS_EXPIRED", async () => {
  const admin = await login("rowan");
  const role = await createRole(admin, { requiredQualifications: ["general"] });
  const owner = await createMember(admin);
  const endAt = at(8, 14);
  const shift = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: at(8, 12), endAt });
  const swap = await publishSwapOk(owner.cookie, shift.id);
  const exact = await createMember(admin, { accreditations: [{ code: "general", validUntil: endAt }] });
  const shorter = await createMember(admin, { accreditations: [{ code: "general", validUntil: new Date(endAt.getTime() - MINUTE) }] });

  const exactApply = expectOk(await applyToSwap(exact.cookie, swap.id, { note: "恰好有效" }), 201, "validUntil == shift.endAt");
  assert.equal(exactApply.application.status, "pending");
  const shortApply = await applyToSwap(shorter.cookie, swap.id, { note: "差一分钟" });
  expectError(shortApply, 409, "QUALIFICATIONS_EXPIRED", "validUntil = shift.endAt - 1 minute");
  assert.equal((await getMyApplications(shorter.cookie)).total, 0, "expired qualification application must not be stored");

  const approved = expectOk(await approveApplication(admin, swap.id, exactApply.application.id), 200, "approve exact validity boundary");
  assert.equal(approved.application.status, "approved");
  assert.equal(approved.swap.status, "filled");
});

test("API-08 休息边界: 前班后班恰好 10 小时通过；少 1 分钟 409 REST_INSUFFICIENT", async () => {
  const admin = await login("rowan");
  const role = await createRole(admin, { requiredQualifications: ["general"] });
  const owner = await createMember(admin);
  const target = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: at(10, 12), endAt: at(10, 14) });
  const swap = await publishSwapOk(owner.cookie, target.id);
  const exactBefore = await memberWithShifts(admin, role.id, [[at(10, 0), at(10, 2)]]);
  const exactAfter = await memberWithShifts(admin, role.id, [[at(11, 0), at(11, 2)]]);
  const shortBefore = await memberWithShifts(admin, role.id, [[at(10, 0), at(10, 2, 1)]]);
  const shortAfter = await memberWithShifts(admin, role.id, [[at(10, 23, 59), at(11, 2)]]);

  const beforeOk = expectOk(await applyToSwap(exactBefore.cookie, swap.id, { note: "前班后恰好 10 小时" }), 201, "10h rest before target");
  assert.equal(beforeOk.application.status, "pending");
  const afterOk = expectOk(await applyToSwap(exactAfter.cookie, swap.id, { note: "后班前恰好 10 小时" }), 201, "10h rest after target");
  assert.equal(afterOk.application.status, "pending");
  expectError(await applyToSwap(shortBefore.cookie, swap.id, {}), 409, "REST_INSUFFICIENT", "9h59 rest before target");
  expectError(await applyToSwap(shortAfter.cookie, swap.id, {}), 409, "REST_INSUFFICIENT", "9h59 rest after target");
  assert.equal((await getMyApplications(shortBefore.cookie)).total, 0);
  assert.equal((await getMyApplications(shortAfter.cookie)).total, 0);
});

test("API-09 半开区间重叠: 严格重叠 409 SHIFT_OVERLAP；紧邻不算重叠但休息不足 409 REST_INSUFFICIENT", async () => {
  const admin = await login("rowan");
  const role = await createRole(admin, { requiredQualifications: ["general"] });
  const owner = await createMember(admin);
  const target = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: at(10, 12), endAt: at(10, 14) });
  const swap = await publishSwapOk(owner.cookie, target.id);
  const cases = [
    { name: "目标开始前重叠", startAt: at(10, 11), endAt: at(10, 13), code: "SHIFT_OVERLAP" },
    { name: "目标结束内重叠", startAt: at(10, 13), endAt: at(10, 15), code: "SHIFT_OVERLAP" },
    { name: "完全包含目标", startAt: at(10, 11), endAt: at(10, 15), code: "SHIFT_OVERLAP" },
    { name: "紧邻前班", startAt: at(10, 10), endAt: at(10, 12), code: "REST_INSUFFICIENT" },
    { name: "紧邻后班", startAt: at(10, 14), endAt: at(10, 16), code: "REST_INSUFFICIENT" }
  ];
  for (const item of cases) {
    const member = await memberWithShifts(admin, role.id, [[item.startAt, item.endAt]]);
    const res = await applyToSwap(member.cookie, swap.id, { note: item.name });
    expectError(res, 409, item.code, item.name);
    assert.equal((await getMyApplications(member.cookie)).total, 0, item.name + " must not be stored");
  }
});

test("API-10 累计 20 小时边界: 恰好 20 小时申请通过并可批准；20 小时零 1 分钟 409 HOURS_EXCEEDED", async () => {
  const admin = await login("rowan");
  const role = await createRole(admin, { requiredQualifications: ["general"] });
  const owner = await createMember(admin);
  const target = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: at(12, 12), endAt: at(12, 14) });
  const swap = await publishSwapOk(owner.cookie, target.id);
  const exact = await memberWithShifts(admin, role.id, [[at(9, 12), at(9, 18)], [at(10, 12), at(10, 18)], [at(11, 12), at(11, 18)]]);
  const over = await memberWithShifts(admin, role.id, [[at(9, 12), at(9, 18)], [at(10, 12), at(10, 18)], [at(11, 12), at(11, 18, 1)]]);

  const exactApply = expectOk(await applyToSwap(exact.cookie, swap.id, { note: "恰好 20 小时" }), 201, "exactly 20 hours");
  const overApply = await applyToSwap(over.cookie, swap.id, { note: "超过 1 分钟" });
  expectError(overApply, 409, "HOURS_EXCEEDED", "20h + 1 minute");
  assert.equal((await getMyApplications(over.cookie)).total, 0, "over-hours application must not be stored");
  const approved = expectOk(await approveApplication(admin, swap.id, exactApply.application.id), 200, "approve exactly 20 hours");
  assert.equal(approved.swap.status, "filled");
  assert.equal(approved.application.status, "approved");
});

test("API-11 申请不占工时与审批重查: 两个各自合规的申请都受理；先批一个后另一个 409 HOURS_EXCEEDED 且无半更新", async () => {
  const admin = await login("rowan");
  const role = await createRole(admin, { requiredQualifications: ["general"] });
  const owner = await createMember(admin);
  const applicant = await memberWithShifts(admin, role.id, [[at(8, 8), at(8, 16)], [at(9, 10), at(9, 16)]]);
  const target1 = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: at(11, 12), endAt: at(11, 16) });
  const target2 = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: at(12, 12), endAt: at(12, 16) });
  const swap1 = await publishSwapOk(owner.cookie, target1.id);
  const swap2 = await publishSwapOk(owner.cookie, target2.id);

  const app1 = expectOk(await applyToSwap(applicant.cookie, swap1.id, { note: "申请一" }), 201, "apply swap1 while pending does not reserve hours");
  const app2 = expectOk(await applyToSwap(applicant.cookie, swap2.id, { note: "申请二" }), 201, "apply swap2 while swap1 application is pending");
  const beforeShift2 = await getShift(admin, target2.id);

  const approved1 = expectOk(await approveApplication(admin, swap1.id, app1.application.id), 200, "approve first swap");
  assert.equal(approved1.swap.status, "filled");
  const approved2 = await approveApplication(admin, swap2.id, app2.application.id);
  expectError(approved2, 409, "HOURS_EXCEEDED", "second approval exceeds 20 hours after first approval");

  const shift2After = await getShift(admin, target2.id);
  assert.equal(shift2After.assignedMemberId, owner.member.id, "failed approval must not change shift ownership");
  assert.equal(shift2After.scheduleVersion, beforeShift2.scheduleVersion, "failed approval must not change scheduleVersion");
  const detail2 = await getSwapDetail(owner.cookie, swap2.id);
  assert.equal(detail2.swap.status, "open", "failed approval must leave swap open");
  assert.equal(detail2.swap.applications.find((item) => item.id === app2.application.id).status, "pending");
  assert.equal((await getAuditForSwap(admin, swap2.id)).total, 0, "failed approval must not write audit");
  assert.equal((await getAuditForSwap(admin, swap1.id)).total, 1, "successful approval writes exactly one audit");
  assert.equal((await getShift(admin, target1.id)).assignedMemberId, applicant.member.id);
});

test("API-12 通过审批: 改归属、swap filled、其他 pending 变 closed、审计字段齐全；重复通过 409 APPLICATION_NOT_PENDING 且不重复审计；filled 不可再取消/申请", async () => {
  const admin = await login("rowan");
  const role = await createRole(admin, { requiredQualifications: ["general"] });
  const owner = await generalMember(admin);
  const app1 = await generalMember(admin);
  const app2 = await generalMember(admin);
  const shift = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: at(8, 10), endAt: at(8, 12) });
  const swap = await publishSwapOk(owner.cookie, shift.id);
  const application1 = expectOk(await applyToSwap(app1.cookie, swap.id, { note: "申请一" }), 201, "apply app1").application;
  const application2 = expectOk(await applyToSwap(app2.cookie, swap.id, { note: "申请二" }), 201, "apply app2").application;
  assert.equal((await getAuditForSwap(admin, swap.id)).total, 0);

  const decisionNote = "同意换班，请按时到岗";
  const approved = expectOk(await approveApplication(admin, swap.id, application1.id, { decisionNote }), 200, "approve application1");
  assert.equal(approved.swap.id, swap.id);
  assert.equal(approved.swap.status, "filled");
  assert.equal(approved.application.id, application1.id);
  assert.equal(approved.application.status, "approved");
  assert.equal(approved.application.decisionNote, decisionNote);
  assert.equal(approved.application.decidedBy, "mem_rowan");
  assert.ok(Number.isFinite(Date.parse(approved.application.decidedAt)));
  assert.ok(approved.audit && approved.audit.id, "approval returns an audit record");
  assert.equal(approved.audit.action, "approved");
  assert.equal(approved.audit.swapId, swap.id);
  assert.equal(approved.audit.shiftId, shift.id);
  assert.equal(approved.audit.applicationId, application1.id);
  assert.equal(approved.audit.actorId, "mem_rowan");
  assert.ok(Number.isFinite(Date.parse(approved.audit.at)));
  assert.equal(approved.audit.fromMemberId, owner.member.id);
  assert.equal(approved.audit.toMemberId, application1.applicantId);
  assert.ok(Array.isArray(approved.closedApplicationIds));
  assert.deepEqual([...approved.closedApplicationIds].sort(), [application2.id].sort(), "other pending applications must be closed");

  const detail = await getSwapDetail(owner.cookie, swap.id);
  assert.equal(detail.swap.status, "filled");
  const stored1 = detail.swap.applications.find((item) => item.id === application1.id);
  const stored2 = detail.swap.applications.find((item) => item.id === application2.id);
  assert.equal(stored1.status, "approved");
  assert.equal(stored2.status, "closed");
  assert.ok(stored1.applicantDisplayName && stored1.applicantId && stored1.createdAt && stored1.updatedAt);
  const app2Mine = await getMyApplications(app2.cookie);
  assert.equal(app2Mine.items.find((item) => item.id === application2.id).status, "closed");
  const shiftAfter = await getShift(admin, shift.id);
  assert.equal(shiftAfter.assignedMemberId, application1.applicantId, "approval must reassign the shift to the applicant");
  assert.equal(shiftAfter.scheduleVersion, shift.scheduleVersion, "approval only changes ownership; scheduleVersion must not be incremented");

  const auditList = await getAuditForSwap(admin, swap.id);
  assert.equal(auditList.total, 1, "approval writes exactly one audit");
  const entry = auditList.items[0];
  assert.equal(entry.id, approved.audit.id);
  assert.equal(entry.action, "approved");
  assert.equal(entry.swapId, swap.id);
  assert.equal(entry.shiftId, shift.id);
  assert.equal(entry.applicationId, application1.id);
  assert.equal(entry.actorId, "mem_rowan");
  assert.equal(entry.actorDisplayName, "Rowan Vale");
  assert.ok(Number.isFinite(Date.parse(entry.at)));
  assert.equal(entry.fromMemberId, owner.member.id);
  assert.equal(entry.fromDisplayName, owner.member.displayName);
  assert.equal(entry.toMemberId, application1.applicantId);
  assert.equal(entry.toDisplayName, stored1.applicantDisplayName);

  const again = await approveApplication(admin, swap.id, application1.id);
  expectError(again, 409, "APPLICATION_NOT_PENDING", "re-approve an approved application without idempotency key");
  assert.equal((await getAuditForSwap(admin, swap.id)).total, 1, "re-approval must not add audit");
  const approveClosed = await approveApplication(admin, swap.id, application2.id);
  expectError(approveClosed, 409, null, "approve a closed application");
  assert.equal((await getAuditForSwap(admin, swap.id)).total, 1);

  const lateCancel = await cancelSwap(owner.cookie, swap.id);
  expectError(lateCancel, 409, null, "cancel a filled swap");
  assert.equal((await getSwapDetail(owner.cookie, swap.id)).swap.status, "filled");
  assert.equal((await getShift(admin, shift.id)).assignedMemberId, application1.applicantId, "failed cancel must not alter ownership");
  const lateApply = await applyToSwap(app2.cookie, swap.id, { note: "太晚了" });
  expectError(lateApply, [400, 409], null, "apply to filled swap");
  assert.equal((await getSwapDetail(owner.cookie, swap.id)).swap.applications.length, 2, "failed application must not be stored");
});

test("API-13 拒绝申请: 志愿者 403 FORBIDDEN、未登录 401；拒绝后 swap 仍 open、归属与版本不变、无审计；非待处理不可再通过", async () => {
  const admin = await login("rowan");
  const role = await createRole(admin, { requiredQualifications: ["general"] });
  const owner = await generalMember(admin);
  const app1 = await generalMember(admin);
  const app2 = await generalMember(admin);
  const shift = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: at(8, 10), endAt: at(8, 12) });
  const swap = await publishSwapOk(owner.cookie, shift.id);
  const application1 = expectOk(await applyToSwap(app1.cookie, swap.id, { note: "申请一" }), 201, "apply app1").application;
  const application2 = expectOk(await applyToSwap(app2.cookie, swap.id, { note: "申请二" }), 201, "apply app2").application;
  const beforeShift = await getShift(admin, shift.id);

  expectError(await approveApplication(owner.cookie, swap.id, application1.id), 403, "FORBIDDEN", "volunteer posting owner approve");
  expectError(await rejectApplication(app1.cookie, swap.id, application1.id), 403, "FORBIDDEN", "volunteer applicant reject");
  expectError(await request("POST", "/api/swaps/" + swap.id + "/applications/" + application1.id + "/approve", { body: {} }), 401, "UNAUTHENTICATED", "anonymous approve");
  expectError(await request("POST", "/api/swaps/" + swap.id + "/applications/" + application1.id + "/reject", { body: {} }), 401, "UNAUTHENTICATED", "anonymous reject");
  const unchanged = await getSwapDetail(owner.cookie, swap.id);
  assert.ok(unchanged.swap.applications.every((item) => item.status === "pending"), "forbidden decisions must not change application state");

  const rejected = expectOk(await rejectApplication(admin, swap.id, application1.id, { decisionNote: "档期不合适" }), 200, "coordinator reject");
  assert.equal(rejected.swap.id, swap.id);
  assert.equal(rejected.swap.status, "open", "reject must keep the swap open");
  assert.equal(rejected.application.id, application1.id);
  assert.equal(rejected.application.status, "rejected");
  assert.equal(rejected.application.decisionNote, "档期不合适");
  assert.equal(rejected.application.decidedBy, "mem_rowan");
  assert.ok(Number.isFinite(Date.parse(rejected.application.decidedAt)));

  const shiftAfter = await getShift(admin, shift.id);
  assert.equal(shiftAfter.assignedMemberId, owner.member.id);
  assert.equal(shiftAfter.scheduleVersion, beforeShift.scheduleVersion);
  const detail = await getSwapDetail(owner.cookie, swap.id);
  assert.equal(detail.swap.status, "open");
  assert.equal(detail.swap.applications.find((item) => item.id === application1.id).status, "rejected");
  assert.equal(detail.swap.applications.find((item) => item.id === application2.id).status, "pending");
  assert.equal((await getAuditForSwap(admin, swap.id)).total, 0, "reject must not write audit");
  const app1Mine = await getMyApplications(app1.cookie);
  assert.equal(app1Mine.items.find((item) => item.id === application1.id).status, "rejected");

  const approveRejected = await approveApplication(admin, swap.id, application1.id);
  expectError(approveRejected, 409, "APPLICATION_NOT_PENDING", "approve a rejected application");
  assert.equal((await getAuditForSwap(admin, swap.id)).total, 0);
});

test("API-14 审计只追加: 拒绝/撤回/取消/失败审批不新增，一次成功通过恰好新增一条；不存在新增或删除审计的写接口", async () => {
  const admin = await login("rowan");
  const role = await createRole(admin, { requiredQualifications: ["general"] });
  const owner = await generalMember(admin);
  const readAuditTotal = async () => expectOk(await client(admin).get("/api/curator/audit?limit=1"), 200, "read audit total").total;
  const totalBefore = await readAuditTotal();

  const a = await publishNewSwap(admin, owner, role.id, at(8, 10), at(8, 11));
  const mA = await generalMember(admin);
  const appA = expectOk(await applyToSwap(mA.cookie, a.swap.id, { note: "待拒绝" }), 201).application;
  expectOk(await rejectApplication(admin, a.swap.id, appA.id), 200, "reject");

  const b = await publishNewSwap(admin, owner, role.id, at(9, 10), at(9, 11));
  const mB = await generalMember(admin);
  const appB = expectOk(await applyToSwap(mB.cookie, b.swap.id, { note: "待撤回" }), 201).application;
  expectOk(await withdrawApplication(mB.cookie, b.swap.id, appB.id), 200, "withdraw");

  const c = await publishNewSwap(admin, owner, role.id, at(10, 10), at(10, 11));
  const mC = await generalMember(admin);
  expectOk(await applyToSwap(mC.cookie, c.swap.id, { note: "待取消" }), 201, "apply before cancel");
  expectOk(await cancelSwap(owner.cookie, c.swap.id), 200, "cancel");

  const d = await publishNewSwap(admin, owner, role.id, at(11, 10), at(11, 11));
  const mD = await generalMember(admin);
  const appD = expectOk(await applyToSwap(mD.cookie, d.swap.id, { note: "待失败审批" }), 201).application;
  await patchShift(admin, d.shift.id, { title: d.shift.title + "（调整）" });
  expectError(await approveApplication(admin, d.swap.id, appD.id), 409, "STALE_SCHEDULE", "stale-schedule approval");

  assert.equal(await readAuditTotal(), totalBefore, "reject, withdraw, cancel and failed approval must not write audit");

  const e = await publishNewSwap(admin, owner, role.id, at(12, 10), at(12, 11));
  const mE = await generalMember(admin);
  const appE = expectOk(await applyToSwap(mE.cookie, e.swap.id, { note: "待通过" }), 201).application;
  expectOk(await approveApplication(admin, e.swap.id, appE.id), 200, "successful approval");
  assert.equal(await readAuditTotal(), totalBefore + 1, "exactly one audit is appended by one successful approval");
  for (const target of [a, b, c, d]) {
    assert.equal((await getAuditForSwap(admin, target.swap.id)).total, 0, "no audit for " + target.swap.id);
  }
  const eAudit = await getAuditForSwap(admin, e.swap.id);
  assert.equal(eAudit.total, 1);

  const postAudit = await client(admin).post("/api/curator/audit", { action: "approved" });
  assert.ok(postAudit.status >= 400 && postAudit.status < 500, "POST /api/curator/audit must not create audit records, got " + postAudit.status);
  const deleteAudit = await client(admin).del("/api/curator/audit/" + eAudit.items[0].id);
  assert.ok(deleteAudit.status >= 400 && deleteAudit.status < 500, "DELETE audit must not be allowed, got " + deleteAudit.status);
  assert.equal((await getAuditForSwap(admin, e.swap.id)).total, 1, "audit records must not be deletable");
});

test("API-15 排班版本: PATCH 班次后 apply 与 approve 均返回 409 STALE_SCHEDULE 且不改状态", async () => {
  const admin = await login("rowan");
  const role = await createRole(admin, { requiredQualifications: ["general"] });
  const owner = await generalMember(admin);
  const app1 = await generalMember(admin);
  const app2 = await generalMember(admin);

  const shift1 = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: at(8, 10), endAt: at(8, 12) });
  const swap1 = await publishSwapOk(owner.cookie, shift1.id);
  const patched1 = await patchShift(admin, shift1.id, { title: shift1.title + "（排班调整）" });
  assert.equal(patched1.scheduleVersion, shift1.scheduleVersion + 1);
  const applyStale = await applyToSwap(app1.cookie, swap1.id, { note: "版本已变" });
  expectError(applyStale, 409, "STALE_SCHEDULE", "apply after schedule version changed");
  const detail1 = await getSwapDetail(owner.cookie, swap1.id);
  assert.equal(detail1.swap.status, "open");
  assert.equal(detail1.swap.applications.length, 0, "stale apply must not be stored");
  assert.equal(detail1.swap.scheduleVersion, shift1.scheduleVersion);
  assert.equal(detail1.swap.shift.scheduleVersion, patched1.scheduleVersion);
  assert.equal((await getMyApplications(app1.cookie)).total, 0);

  const shift2 = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: at(9, 10), endAt: at(9, 12) });
  const swap2 = await publishSwapOk(owner.cookie, shift2.id);
  const application = expectOk(await applyToSwap(app2.cookie, swap2.id, { note: "先申请" }), 201).application;
  const patched2 = await patchShift(admin, shift2.id, { title: shift2.title + "（排班调整）" });
  const approveStale = await approveApplication(admin, swap2.id, application.id);
  expectError(approveStale, 409, "STALE_SCHEDULE", "approve after schedule version changed");
  const shift2After = await getShift(admin, shift2.id);
  assert.equal(shift2After.assignedMemberId, owner.member.id);
  assert.equal(shift2After.scheduleVersion, patched2.scheduleVersion);
  const detail2 = await getSwapDetail(owner.cookie, swap2.id);
  assert.equal(detail2.swap.status, "open");
  assert.equal(detail2.swap.applications.find((item) => item.id === application.id).status, "pending");
  assert.equal((await getAuditForSwap(admin, swap2.id)).total, 0);
});

test("API-16 幂等重放: 发布/申请/撤回/通过/拒绝/取消同键同内容返回同一资源、不重复写入、不重复审计", async () => {
  const admin = await login("rowan");
  const role = await createRole(admin, { requiredQualifications: ["general"] });
  const owner = await generalMember(admin);
  const app1 = await generalMember(admin);
  const app2 = await generalMember(admin);
  const swapsForRole = async () => expectOk(await client(admin).get("/api/swaps?role=" + role.id + "&status=all&limit=50"), 200, "list swaps for role");

  // --- publish replay ---
  const s1 = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: at(8, 9), endAt: at(8, 10) });
  const p1 = await publishSwap(owner.cookie, s1.id, "rp-pub");
  const w1 = expectOk(p1.res, 201, "publish first").swap;
  const p2 = await publishSwap(owner.cookie, s1.id, "rp-pub");
  const w1b = expectOk(p2.res, [200, 201], "publish replay").swap;
  assert.equal(w1b.id, w1.id, "publish replay must return the same swap");
  assert.equal((await swapsForRole()).total, 1, "publish replay must not create a second swap");

  // --- apply replay ---
  const a1 = await applyToSwap(app1.cookie, w1.id, { note: "重放申请", idempotencyKey: "rp-apply" });
  const application1 = expectOk(a1, 201, "apply first").application;
  const a2 = await applyToSwap(app1.cookie, w1.id, { note: "重放申请", idempotencyKey: "rp-apply" });
  const application1b = expectOk(a2, [200, 201], "apply replay").application;
  assert.equal(application1b.id, application1.id, "apply replay must return the same application");
  const detail1 = await getSwapDetail(owner.cookie, w1.id);
  assert.equal(detail1.swap.applications.length, 1, "apply replay must not insert a second application");
  assert.equal(detail1.swap.applications[0].id, application1.id);

  // --- withdraw replay ---
  const wd1 = await withdrawApplication(app1.cookie, w1.id, application1.id, "rp-withdraw");
  const withdrawn1 = expectOk(wd1, 200, "withdraw first").application;
  assert.equal(withdrawn1.status, "withdrawn");
  const wd2 = await withdrawApplication(app1.cookie, w1.id, application1.id, "rp-withdraw");
  const withdrawn2 = expectOk(wd2, 200, "withdraw replay").application;
  assert.equal(withdrawn2.id, application1.id);
  assert.equal(withdrawn2.status, "withdrawn");
  assert.equal((await getMyApplications(app1.cookie)).total, 1, "withdraw replay must not duplicate application");
  assert.equal((await getSwapDetail(owner.cookie, w1.id)).swap.status, "open");

  // --- approve replay ---
  const s2 = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: at(9, 9), endAt: at(9, 10) });
  const w2 = await publishSwapOk(owner.cookie, s2.id);
  const application2 = expectOk(await applyToSwap(app2.cookie, w2.id, { note: "待批准", idempotencyKey: "s2-apply" }), 201, "apply on swap2").application;
  const ap1 = await approveApplication(admin, w2.id, application2.id, { decisionNote: "同意", idempotencyKey: "rp-approve" });
  const approved1 = expectOk(ap1, 200, "approve first");
  const firstAuditId = approved1.audit.id;
  const ap2 = await approveApplication(admin, w2.id, application2.id, { decisionNote: "同意", idempotencyKey: "rp-approve" });
  const approved2 = expectOk(ap2, 200, "approve replay");
  assert.equal(approved2.application.id, application2.id);
  assert.equal(approved2.application.status, "approved");
  assert.equal(approved2.audit.id, firstAuditId, "approve replay must return the same audit record");
  assert.equal((await getAuditForSwap(admin, w2.id)).total, 1, "approve replay must not append audit");
  assert.equal((await getShift(admin, s2.id)).assignedMemberId, application2.applicantId);

  // --- reject replay ---
  const s3 = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: at(10, 9), endAt: at(10, 10) });
  const w3 = await publishSwapOk(owner.cookie, s3.id);
  const application3 = expectOk(await applyToSwap(app1.cookie, w3.id, { note: "待拒绝" }), 201, "apply on swap3").application;
  const rj1 = await rejectApplication(admin, w3.id, application3.id, { decisionNote: "不通过", idempotencyKey: "rp-reject" });
  const rejected1 = expectOk(rj1, 200, "reject first");
  assert.equal(rejected1.application.status, "rejected");
  const rj2 = await rejectApplication(admin, w3.id, application3.id, { decisionNote: "不通过", idempotencyKey: "rp-reject" });
  const rejected2 = expectOk(rj2, 200, "reject replay");
  assert.equal(rejected2.application.id, application3.id);
  assert.equal(rejected2.application.status, "rejected");
  assert.equal(rejected2.swap.status, "open");
  assert.equal((await getAuditForSwap(admin, w3.id)).total, 0, "reject replay must not append audit");
  assert.equal((await getMyApplications(app1.cookie)).items.filter((item) => item.swapId === w3.id).length, 1, "reject replay must not duplicate application");

  // --- cancel replay ---
  const s4 = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: at(11, 9), endAt: at(11, 10) });
  const w4 = await publishSwapOk(owner.cookie, s4.id);
  const application4 = expectOk(await applyToSwap(app2.cookie, w4.id, { note: "待取消" }), 201, "apply on swap4").application;
  const c1 = await cancelSwap(owner.cookie, w4.id, "rp-cancel");
  const cancelled1 = expectOk(c1, 200, "cancel first");
  assert.equal(cancelled1.swap.status, "cancelled");
  const c2 = await cancelSwap(owner.cookie, w4.id, "rp-cancel");
  const cancelled2 = expectOk(c2, 200, "cancel replay");
  assert.equal(cancelled2.swap.id, w4.id);
  assert.equal(cancelled2.swap.status, "cancelled");
  const detail4 = await getSwapDetail(owner.cookie, w4.id);
  assert.equal(detail4.swap.applications.length, 1, "cancel replay must not duplicate application");
  assert.equal(detail4.swap.applications.find((item) => item.id === application4.id).status, "closed");
  const s4After = await getShift(admin, s4.id);
  assert.equal(s4After.assignedMemberId, owner.member.id, "cancel replay must not change ownership");
  assert.equal(s4After.scheduleVersion, s4.scheduleVersion, "cancel replay must not change scheduleVersion");

  assert.equal((await swapsForRole()).total, 4, "exactly one swap per shift after all replays");
});

test("API-17 幂等冲突(发布/申请/通过): 同主体同操作同键但内容或资源不同 409 IDEMPOTENCY_CONFLICT，且不产生副作用", async () => {
  const admin = await login("rowan");
  const role = await createRole(admin, { requiredQualifications: ["general"] });
  const owner = await generalMember(admin);
  const applicant = await generalMember(admin);
  const s1 = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: at(8, 9), endAt: at(8, 10) });
  const s2 = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: at(9, 9), endAt: at(9, 10) });

  const w1 = expectOk((await publishSwap(owner.cookie, s1.id, "cf-pub")).res, 201, "publish s1").swap;
  const conflictingPublish = await publishSwap(owner.cookie, s2.id, "cf-pub");
  expectError(conflictingPublish.res, 409, "IDEMPOTENCY_CONFLICT", "publish a different shift with the same key");
  const ownerMine = await getMySwaps(owner.cookie, "status=all&limit=50");
  assert.equal(ownerMine.total, 1, "conflicting publish must not create a swap");
  assert.equal(ownerMine.items[0].id, w1.id);
  const w2 = expectOk((await publishSwap(owner.cookie, s2.id, "cf-pub-2")).res, 201, "publish s2 with a fresh key").swap;

  const application1 = expectOk(await applyToSwap(applicant.cookie, w1.id, { note: "同一个键", idempotencyKey: "cf-apply" }), 201, "apply s1").application;
  const conflictingApply = await applyToSwap(applicant.cookie, w2.id, { note: "同一个键", idempotencyKey: "cf-apply" });
  expectError(conflictingApply, 409, "IDEMPOTENCY_CONFLICT", "apply to a different swap with the same key");
  const applicantApps = await getMyApplications(applicant.cookie, "limit=50");
  assert.equal(applicantApps.total, 1, "conflicting apply must not create an application");
  assert.equal(applicantApps.items[0].id, application1.id);

  expectOk(await approveApplication(admin, w1.id, application1.id, { idempotencyKey: "cf-approve" }), 200, "approve first application");
  const application2 = expectOk(await applyToSwap(applicant.cookie, w2.id, { note: "第二个申请" }), 201, "apply s2").application;
  const beforeShift2 = await getShift(admin, s2.id);
  const conflictingApprove = await approveApplication(admin, w2.id, application2.id, { idempotencyKey: "cf-approve" });
  expectError(conflictingApprove, 409, "IDEMPOTENCY_CONFLICT", "approve a different application with the same key");
  const detail2 = await getSwapDetail(owner.cookie, w2.id);
  assert.equal(detail2.swap.status, "open", "conflicting approve must not fill swap2");
  assert.equal(detail2.swap.applications.find((item) => item.id === application2.id).status, "pending");
  const shift2After = await getShift(admin, s2.id);
  assert.equal(shift2After.assignedMemberId, owner.member.id, "conflicting approve must not change ownership");
  assert.equal(shift2After.scheduleVersion, beforeShift2.scheduleVersion);
  assert.equal((await getAuditForSwap(admin, w2.id)).total, 0, "conflicting approve must not write audit");
  assert.equal((await getAuditForSwap(admin, w1.id)).total, 1, "first approval still has exactly one audit");
});

test("API-18 幂等冲突(取消/撤回/拒绝): 同键不同资源 409 IDEMPOTENCY_CONFLICT，且不改变第二个目标", async () => {
  const admin = await login("rowan");
  const role = await createRole(admin, { requiredQualifications: ["general"] });
  const owner = await generalMember(admin);
  const applicant = await generalMember(admin);
  const swaps = [];
  for (let index = 0; index < 4; index += 1) {
    const shift = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: at(8 + index, 9), endAt: at(8 + index, 10) });
    swaps.push(await publishSwapOk(owner.cookie, shift.id));
  }
  const [w4, w5, w6, w7] = swaps;

  expectOk(await cancelSwap(owner.cookie, w4.id, "cf-cancel"), 200, "cancel swap4");
  const conflictingCancel = await cancelSwap(owner.cookie, w5.id, "cf-cancel");
  expectError(conflictingCancel, 409, "IDEMPOTENCY_CONFLICT", "cancel a different swap with the same key");
  assert.equal((await getSwapDetail(owner.cookie, w5.id)).swap.status, "open", "conflicting cancel must not cancel swap5");

  const app5 = expectOk(await applyToSwap(applicant.cookie, w5.id, { note: "五" }), 201).application;
  const app6 = expectOk(await applyToSwap(applicant.cookie, w6.id, { note: "六" }), 201).application;
  expectOk(await withdrawApplication(applicant.cookie, w5.id, app5.id, "cf-withdraw"), 200, "withdraw app5");
  const conflictingWithdraw = await withdrawApplication(applicant.cookie, w6.id, app6.id, "cf-withdraw");
  expectError(conflictingWithdraw, 409, "IDEMPOTENCY_CONFLICT", "withdraw a different application with the same key");
  assert.equal((await getSwapDetail(owner.cookie, w6.id)).swap.applications.find((item) => item.id === app6.id).status, "pending", "conflicting withdraw must not change app6");

  expectOk(await rejectApplication(admin, w6.id, app6.id, { decisionNote: "第一次拒绝", idempotencyKey: "cf-reject" }), 200, "reject app6");
  const app7 = expectOk(await applyToSwap(applicant.cookie, w7.id, { note: "七" }), 201).application;
  const conflictingReject = await rejectApplication(admin, w7.id, app7.id, { decisionNote: "第二次拒绝", idempotencyKey: "cf-reject" });
  expectError(conflictingReject, 409, "IDEMPOTENCY_CONFLICT", "reject a different application with the same key");
  const detail7 = await getSwapDetail(owner.cookie, w7.id);
  assert.equal(detail7.swap.status, "open");
  assert.equal(detail7.swap.applications.find((item) => item.id === app7.id).status, "pending", "conflicting reject must not change app7");
  assert.equal((await getAuditForSwap(admin, w6.id)).total, 0);
  assert.equal((await getAuditForSwap(admin, w7.id)).total, 0);
});

test("API-19 幂等键作用域: 跨操作复用同一键互不冲突；不同主体复用同一键也互不冲突", async () => {
  const admin = await login("rowan");
  const role = await createRole(admin, { requiredQualifications: ["general"] });
  const owner1 = await generalMember(admin);
  const owner2 = await generalMember(admin);
  const s1 = await createShift(admin, { roleId: role.id, assignedMemberId: owner1.member.id, startAt: at(8, 8), endAt: at(8, 10) });
  const s2 = await createShift(admin, { roleId: role.id, assignedMemberId: owner2.member.id, startAt: at(9, 12), endAt: at(9, 14) });

  const w1 = expectOk((await publishSwap(owner1.cookie, s1.id, "cross-key")).res, 201, "owner1 publish").swap;
  const w2 = expectOk((await publishSwap(owner2.cookie, s2.id, "cross-key")).res, 201, "owner2 publish with the same key as another actor").swap;
  assert.notEqual(w2.id, w1.id, "a different actor must not replay another actor's idempotent publish");
  assert.equal(w2.ownerId, owner2.member.id);

  expectOk(await cancelSwap(owner1.cookie, w1.id, "cross-key"), 200, "owner1 cancel with a key previously used for publish");
  const applied = expectOk(await applyToSwap(owner1.cookie, w2.id, { note: "跨操作复用", idempotencyKey: "cross-key" }), 201, "owner1 apply with a key previously used for publish/cancel");
  assert.equal(applied.application.status, "pending");

  const rejected = expectOk(await rejectApplication(admin, w2.id, applied.application.id, { decisionNote: "跨操作", idempotencyKey: "cross-key" }), 200, "coordinator reject reusing the same key");
  assert.equal(rejected.application.status, "rejected");
  assert.equal(rejected.swap.status, "open");
});

test("API-20 浏览筛选与分页: 默认只列 open；role/date/status 过滤；稳定排序、分页 total/hasMore 与非法参数", async () => {
  const admin = await login("rowan");
  const role = await createRole(admin, { requiredQualifications: ["general"] });
  const otherRole = await createRole(admin, { requiredQualifications: ["general"] });
  const owner = await generalMember(admin);
  const applicant = await generalMember(admin);
  const asCoord = client(admin);

  const day10Ids = [];
  for (let index = 0; index < 7; index += 1) {
    const shift = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: at(10, 8 + index), endAt: at(10, 9 + index) });
    day10Ids.push((await publishSwapOk(owner.cookie, shift.id)).id);
  }
  const day11Ids = [];
  for (let index = 0; index < 3; index += 1) {
    const shift = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: at(11, 9 + index), endAt: at(11, 10 + index) });
    day11Ids.push((await publishSwapOk(owner.cookie, shift.id)).id);
  }
  const filledShift = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: at(12, 9), endAt: at(12, 10) });
  const filledSwap = await publishSwapOk(owner.cookie, filledShift.id);
  const filledApp = expectOk(await applyToSwap(applicant.cookie, filledSwap.id, { note: "申请并入" }), 201).application;
  expectOk(await approveApplication(admin, filledSwap.id, filledApp.id), 200, "approve for filled filter");
  const cancelledShift = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: at(12, 11), endAt: at(12, 12) });
  const cancelledSwap = await publishSwapOk(owner.cookie, cancelledShift.id);
  expectOk(await cancelSwap(owner.cookie, cancelledSwap.id), 200, "cancel for cancelled filter");
  const otherShift = await createShift(admin, { roleId: otherRole.id, assignedMemberId: owner.member.id, startAt: at(11, 14), endAt: at(11, 15) });
  const otherSwap = await publishSwapOk(owner.cookie, otherShift.id);

  const allForRole = expectOk(await asCoord.get("/api/swaps?role=" + role.id + "&status=all&limit=50"), 200, "all swaps for role");
  assertListEnvelope(allForRole, { page: 1, limit: 50, total: 12, hasMore: false });
  assert.equal(allForRole.items.length, 12);
  assertStableCreatedOrder(allForRole.items, "browse all");
  const ids = new Set(allForRole.items.map((item) => item.id));
  assert.equal(ids.size, 12);
  for (const id of [...day10Ids, ...day11Ids, filledSwap.id, cancelledSwap.id]) {
    assert.ok(ids.has(id), "missing swap in browse list: " + id);
  }
  assert.ok(!ids.has(otherSwap.id), "role filter must exclude other roles");

  const sample = allForRole.items.find((item) => item.id === filledSwap.id);
  assert.equal(sample.status, "filled");
  assert.equal(sample.ownerId, owner.member.id);
  assert.equal(sample.ownerDisplayName, owner.member.displayName);
  assert.ok(sample.createdAt && sample.updatedAt);
  assert.equal(sample.shift.id, filledShift.id);
  assert.equal(sample.shift.roleId, role.id);
  assert.equal(sample.shift.roleName, role.name);
  assert.equal(sample.shift.title, filledShift.title);
  assert.ok(sample.shift.startAt && sample.shift.endAt);
  // Clarified contract: approval only changes ownership, so scheduleVersion is unchanged until a PATCH happens.
  assert.equal(sample.shift.scheduleVersion, filledShift.scheduleVersion, "approval must not increment scheduleVersion");

  const defaults = expectOk(await asCoord.get("/api/swaps?role=" + role.id + "&limit=50"), 200, "default status");
  assert.equal(defaults.total, 10, "GET /api/swaps default status must be open");
  assert.ok(defaults.items.every((item) => item.status === "open"));
  const filled = expectOk(await asCoord.get("/api/swaps?role=" + role.id + "&status=filled&limit=50"), 200, "filled filter");
  assert.equal(filled.total, 1);
  assert.equal(filled.items[0].id, filledSwap.id);
  const cancelled = expectOk(await asCoord.get("/api/swaps?role=" + role.id + "&status=cancelled&limit=50"), 200, "cancelled filter");
  assert.equal(cancelled.total, 1);
  assert.equal(cancelled.items[0].id, cancelledSwap.id);

  const d10 = utcDate(at(10, 8));
  const d11 = utcDate(at(11, 9));
  const d12 = utcDate(at(12, 9));
  const byDate10 = expectOk(await asCoord.get("/api/swaps?role=" + role.id + "&status=all&date=" + d10 + "&limit=50"), 200, "date D10");
  assert.equal(byDate10.total, 7, "date filter must match the UTC date of shift.startAt");
  assert.ok(byDate10.items.every((item) => item.shift.startAt.slice(0, 10) === d10));
  assert.equal(expectOk(await asCoord.get("/api/swaps?role=" + role.id + "&status=all&date=" + d11 + "&limit=50"), 200, "date D11").total, 3);
  assert.equal(expectOk(await asCoord.get("/api/swaps?role=" + role.id + "&status=all&date=" + d12 + "&limit=50"), 200, "date D12 all").total, 2);
  assert.equal(expectOk(await asCoord.get("/api/swaps?role=" + role.id + "&date=" + d12 + "&limit=50"), 200, "date D12 open").total, 0, "open-only default must exclude filled/cancelled rows on D12");
  const byOtherRole = expectOk(await asCoord.get("/api/swaps?role=" + otherRole.id + "&status=all&limit=50"), 200, "other role filter");
  assert.equal(byOtherRole.total, 1);
  assert.equal(byOtherRole.items[0].id, otherSwap.id);
  const combined = expectOk(await asCoord.get("/api/swaps?role=" + role.id + "&status=open&date=" + d11 + "&limit=50"), 200, "role+status+date combined");
  assert.equal(combined.total, 3);

  const defaultLimit = expectOk(await asCoord.get("/api/swaps?role=" + role.id + "&status=all"), 200, "default limit");
  assertListEnvelope(defaultLimit, { page: 1, limit: 10, total: 12, hasMore: true });
  assert.equal(defaultLimit.items.length, 10);
  assertStableCreatedOrder(defaultLimit.items, "browse default limit");

  const pageIds = [];
  for (let page = 1; page <= 3; page += 1) {
    const body = expectOk(await asCoord.get("/api/swaps?role=" + role.id + "&status=all&page=" + page + "&limit=5"), 200, "browse page " + page);
    assertListEnvelope(body, { page, limit: 5, total: 12, hasMore: page < 3 });
    assertStableCreatedOrder(body.items, "browse page " + page);
    assert.equal(body.items.length, page < 3 ? 5 : 2);
    pageIds.push(...body.items.map((item) => item.id));
  }
  assert.equal(pageIds.length, 12);
  assert.equal(new Set(pageIds).size, 12, "pages must not overlap or skip items");
  const page2 = expectOk(await asCoord.get("/api/swaps?role=" + role.id + "&status=all&page=2&limit=5"), 200, "browse page 2");
  const page2Again = expectOk(await asCoord.get("/api/swaps?role=" + role.id + "&status=all&page=2&limit=5"), 200, "browse page 2 again");
  assert.deepEqual(page2.items.map((item) => item.id), page2Again.items.map((item) => item.id), "pagination order must be stable");
  const page4 = expectOk(await asCoord.get("/api/swaps?role=" + role.id + "&status=all&page=4&limit=5"), 200, "browse page 4");
  assertListEnvelope(page4, { page: 4, limit: 5, total: 12, hasMore: false });
  assert.equal(page4.items.length, 0);

  expectError(await asCoord.get("/api/swaps?limit=51"), 400, "VALIDATION_ERROR", "limit=51");
  expectError(await asCoord.get("/api/swaps?limit=0"), 400, "VALIDATION_ERROR", "limit=0");
  expectError(await asCoord.get("/api/swaps?page=0"), 400, "VALIDATION_ERROR", "page=0");
  expectError(await request("GET", "/api/swaps"), 401, "UNAUTHENTICATED", "anonymous browse");
});

test("API-21 我的换班/我的申请/详情可见性: 仅本人数据；发布者与协调员可见全部申请，其他成员只可见自己的申请", async () => {
  const admin = await login("rowan");
  const role = await createRole(admin, { requiredQualifications: ["general"] });
  const otherRole = await createRole(admin, { requiredQualifications: ["general"] });
  const owner1 = await generalMember(admin);
  const owner2 = await generalMember(admin);
  const app1 = await generalMember(admin);
  const app2 = await generalMember(admin);
  const outsider = await generalMember(admin);

  const shift1 = await createShift(admin, { roleId: role.id, assignedMemberId: owner1.member.id, startAt: at(10, 10), endAt: at(10, 11) });
  const swap1 = await publishSwapOk(owner1.cookie, shift1.id);
  const application1 = expectOk(await applyToSwap(app1.cookie, swap1.id, { note: "一" }), 201).application;
  const application2 = expectOk(await applyToSwap(app2.cookie, swap1.id, { note: "二" }), 201).application;
  const shift2 = await createShift(admin, { roleId: role.id, assignedMemberId: owner2.member.id, startAt: at(10, 12), endAt: at(10, 13) });
  const swap2 = await publishSwapOk(owner2.cookie, shift2.id);
  const application3 = expectOk(await applyToSwap(app1.cookie, swap2.id, { note: "三" }), 201).application;
  expectOk(await rejectApplication(admin, swap1.id, application2.id), 200, "reject application2");

  const mine1 = await getMySwaps(owner1.cookie);
  assertListEnvelope(mine1, { page: 1, limit: 10, total: 1, hasMore: false });
  assert.equal(mine1.items[0].id, swap1.id);
  assert.equal(mine1.items[0].applications.length, 2, "mine must include all applications for own postings");
  const mineEntry = mine1.items[0].applications.find((item) => item.applicantId === app1.member.id);
  assert.ok(mineEntry.applicantDisplayName);
  assert.equal(mineEntry.note, "一");
  assert.equal(mineEntry.status, "pending");
  assert.equal(mineEntry.swapId, swap1.id);
  assert.equal(mineEntry.shiftId, shift1.id);
  assert.equal((await getMySwaps(app1.cookie)).total, 0, "a member without postings has an empty mine list");
  assert.equal((await getMySwaps(owner1.cookie, "status=open")).total, 1);
  assert.equal((await getMySwaps(owner1.cookie, "status=filled")).total, 0);
  assert.equal((await getMySwaps(owner1.cookie, "status=all&role=" + otherRole.id)).total, 0);
  assert.equal((await getMySwaps(owner1.cookie, "status=all&date=" + utcDate(at(10, 10)))).total, 1);
  assert.equal((await getMySwaps(owner1.cookie, "status=all&date=" + utcDate(at(11, 10)))).total, 0);

  const app1All = await getMyApplications(app1.cookie);
  assertListEnvelope(app1All, { page: 1, limit: 10, total: 2, hasMore: false });
  const app1Item = app1All.items.find((item) => item.swapId === swap2.id);
  assert.ok(app1Item, "app1 application to swap2");
  assert.equal(app1Item.id, application3.id);
  assert.equal(app1Item.shift.id, shift2.id);
  assert.equal(app1Item.shift.roleId, role.id);
  assert.equal(app1Item.shift.roleName, role.name);
  assert.equal(app1Item.shift.startAt, shift2.startAt);
  assert.equal(app1Item.swap.id, swap2.id);
  assert.equal(app1Item.swap.ownerId, owner2.member.id);
  assert.equal(app1Item.swap.ownerDisplayName, owner2.member.displayName);
  assert.equal(app1Item.applicantDisplayName, app1.member.displayName);
  assert.equal((await getMyApplications(app1.cookie, "status=pending")).total, 2);
  assert.equal((await getMyApplications(app1.cookie, "status=rejected")).total, 0);
  const app2All = await getMyApplications(app2.cookie);
  assert.equal(app2All.total, 1, "applications/mine default status must be all");
  assert.equal(app2All.items[0].id, application2.id);
  assert.equal(app2All.items[0].status, "rejected");
  assert.equal((await getMyApplications(app2.cookie, "status=pending")).total, 0);
  assert.equal((await getMyApplications(app2.cookie, "status=rejected")).total, 1);
  assert.equal((await getMyApplications(app2.cookie, "status=all&role=" + role.id + "&date=" + utcDate(at(10, 10)))).total, 1);
  assert.equal((await getMyApplications(app2.cookie, "status=all&date=" + utcDate(at(11, 10)))).total, 0);

  const ownerDetail = await getSwapDetail(owner1.cookie, swap1.id);
  assert.equal(ownerDetail.swap.applications.length, 2, "posting owner sees all applications");
  const coordDetail = await getSwapDetail(admin, swap1.id);
  assert.equal(coordDetail.swap.applications.length, 2, "coordinator sees all applications");
  const app1Detail = await getSwapDetail(app1.cookie, swap1.id);
  assert.deepEqual(app1Detail.swap.applications.map((item) => item.id), [application1.id], "applicant sees only own application in another member's posting");
  const app2Detail = await getSwapDetail(app2.cookie, swap1.id);
  assert.deepEqual(app2Detail.swap.applications.map((item) => item.id), [application2.id]);
  assert.equal((await getSwapDetail(outsider.cookie, swap1.id)).swap.applications.length, 0, "unrelated member sees no applications");
  assert.equal((await getSwapDetail(owner2.cookie, swap1.id)).swap.applications.length, 0, "another posting owner sees no applications of someone else's posting");
  expectError(await request("GET", "/api/swaps/" + swap1.id), 401, "UNAUTHENTICATED", "anonymous detail");
  expectError(await client(app1.cookie).get("/api/swaps/" + nextId("swp")), 404, "NOT_FOUND", "missing swap detail");
});

test("API-22 协调员看板: 志愿者 403、未登录 401；含全部换班与申请；role/date/status 过滤、稳定分页、审计过滤与字段", async () => {
  const admin = await login("rowan");
  const role = await createRole(admin, { requiredQualifications: ["general"] });
  const otherRole = await createRole(admin, { requiredQualifications: ["general"] });
  const owner = await generalMember(admin);
  const app1 = await generalMember(admin);
  const app2 = await generalMember(admin);

  const swaps = [];
  const shifts = [];
  for (const [day, hours] of [[10, 8], [10, 9], [10, 10], [10, 11], [10, 12], [11, 8], [11, 9]]) {
    const shift = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: at(day, hours), endAt: at(day, hours + 1) });
    shifts.push(shift);
    swaps.push(await publishSwapOk(owner.cookie, shift.id));
  }
  const otherShift = await createShift(admin, { roleId: otherRole.id, assignedMemberId: owner.member.id, startAt: at(12, 8), endAt: at(12, 9) });
  const otherSwap = await publishSwapOk(owner.cookie, otherShift.id);
  const app1S1 = expectOk(await applyToSwap(app1.cookie, swaps[0].id, { note: "申请 s1" }), 201).application;
  expectOk(await applyToSwap(app1.cookie, swaps[1].id, { note: "申请 s2" }), 201, "app1 applies s2");
  expectOk(await applyToSwap(app2.cookie, swaps[2].id, { note: "申请 s3" }), 201, "app2 applies s3");
  expectOk(await approveApplication(admin, swaps[0].id, app1S1.id), 200, "approve s1");
  expectOk(await cancelSwap(owner.cookie, swaps[6].id), 200, "cancel day-11 shift");
  const asCoord = client(admin);

  expectError(await client(app1.cookie).get("/api/curator/dashboard"), 403, "FORBIDDEN", "volunteer dashboard");
  expectError(await client(app1.cookie).get("/api/curator/audit"), 403, "FORBIDDEN", "volunteer audit");
  expectError(await request("GET", "/api/curator/dashboard"), 401, "UNAUTHENTICATED", "anonymous dashboard");
  expectError(await request("GET", "/api/curator/audit"), 401, "UNAUTHENTICATED", "anonymous audit");

  const all = expectOk(await asCoord.get("/api/curator/dashboard?role=" + role.id + "&status=all&limit=50"), 200, "dashboard all for role");
  assertListEnvelope(all, { page: 1, limit: 50, total: 7, hasMore: false });
  assert.equal(all.items.length, 7);
  assertStableCreatedOrder(all.items, "dashboard all");
  const byId = new Map(all.items.map((item) => [item.id, item]));
  const filledCard = byId.get(swaps[0].id);
  assert.equal(filledCard.status, "filled");
  const approvedEntry = filledCard.applications.find((item) => item.id === app1S1.id);
  assert.equal(approvedEntry.status, "approved");
  assert.ok(approvedEntry.applicantDisplayName && approvedEntry.decidedBy);
  assert.equal(byId.get(swaps[6].id).status, "cancelled");
  assert.equal(byId.get(swaps[1].id).applications[0].status, "pending");
  assert.ok(Array.isArray(byId.get(swaps[3].id).applications));

  const byOther = expectOk(await asCoord.get("/api/curator/dashboard?role=" + otherRole.id + "&status=all&limit=50"), 200, "dashboard other role");
  assert.equal(byOther.total, 1);
  assert.equal(byOther.items[0].id, otherSwap.id);
  assert.equal(expectOk(await asCoord.get("/api/curator/dashboard?role=" + role.id + "&status=all&date=" + utcDate(at(10, 8)) + "&limit=50"), 200, "dashboard date D10").total, 5);
  assert.equal(expectOk(await asCoord.get("/api/curator/dashboard?role=" + role.id + "&status=all&date=" + utcDate(at(11, 8)) + "&limit=50"), 200, "dashboard date D11").total, 2);
  assert.equal(expectOk(await asCoord.get("/api/curator/dashboard?role=" + role.id + "&status=all&date=" + utcDate(at(12, 8)) + "&limit=50"), 200, "dashboard date D12 role R").total, 0);
  const filled = expectOk(await asCoord.get("/api/curator/dashboard?role=" + role.id + "&status=filled&limit=50"), 200, "dashboard filled");
  assert.equal(filled.total, 1);
  assert.equal(filled.items[0].id, swaps[0].id);
  const cancelled = expectOk(await asCoord.get("/api/curator/dashboard?role=" + role.id + "&status=cancelled&limit=50"), 200, "dashboard cancelled");
  assert.equal(cancelled.total, 1);
  assert.equal(cancelled.items[0].id, swaps[6].id);
  assert.equal(expectOk(await asCoord.get("/api/curator/dashboard?role=" + role.id + "&status=open&limit=50"), 200, "dashboard open").total, 5);
  assert.equal(expectOk(await asCoord.get("/api/curator/dashboard?role=" + role.id + "&status=open&date=" + utcDate(at(11, 8)) + "&limit=50"), 200, "dashboard open+date").total, 1, "only one of the two day-11 swaps should still be open");

  const pageIds = [];
  for (let page = 1; page <= 3; page += 1) {
    const body = expectOk(await asCoord.get("/api/curator/dashboard?role=" + role.id + "&status=all&page=" + page + "&limit=3"), 200, "dashboard page " + page);
    assertListEnvelope(body, { page, limit: 3, total: 7, hasMore: page < 3 });
    assertStableCreatedOrder(body.items, "dashboard page " + page);
    assert.equal(body.items.length, page < 3 ? 3 : 1);
    pageIds.push(...body.items.map((item) => item.id));
  }
  assert.equal(pageIds.length, 7);
  assert.equal(new Set(pageIds).size, 7);
  const dashDefaultLimit = expectOk(await asCoord.get("/api/curator/dashboard?role=" + role.id + "&status=all"), 200, "dashboard default limit");
  assertListEnvelope(dashDefaultLimit, { page: 1, limit: 10, total: 7, hasMore: false });
  assert.equal(dashDefaultLimit.items.length, 7);
  expectError(await asCoord.get("/api/curator/dashboard?limit=51"), 400, "VALIDATION_ERROR", "dashboard limit=51");

  const audit = await getAuditForSwap(admin, swaps[0].id);
  assert.equal(audit.total, 1, "audit filter by swapId");
  const entry = audit.items[0];
  assert.equal(entry.action, "approved");
  assert.equal(entry.swapId, swaps[0].id);
  assert.equal(entry.shiftId, shifts[0].id);
  assert.equal(entry.applicationId, app1S1.id);
  assert.equal(entry.actorId, "mem_rowan");
  assert.equal(entry.actorDisplayName, "Rowan Vale");
  assert.ok(Number.isFinite(Date.parse(entry.at)));
  assert.equal(entry.fromMemberId, owner.member.id);
  assert.equal(entry.fromDisplayName, owner.member.displayName);
  assert.equal(entry.toMemberId, app1.member.id);
  assert.equal(entry.toDisplayName, app1.member.displayName);
  assert.equal((await getAuditForSwap(admin, swaps[1].id)).total, 0, "audit filter must exclude other swaps");
});

test("API-23 查询次数上界: 12 条看板 <= 10、12 条审计 <= 8、12 条浏览 <= 10、12 条我的申请 <= 10 次应用读操作", async (t) => {
  const dbName = process.env.DB_NAME || "tidalturn";
  const mongoUri = process.env.MONGODB_URI || "mongodb://mongo:27017/tidalturn?replicaSet=rs0";
  const mongo = new MongoClient(mongoUri, { serverSelectionTimeoutMS: 15000 });
  await mongo.connect();
  const db = mongo.db(dbName);
  try {
    const admin = await login("rowan");
    const role = await createRole(admin, { requiredQualifications: ["general"] });
    const owner = await createMember(admin);
    const applicant = await createMember(admin, { accreditations: [{ code: "general", validUntil: at(90, 0) }] });
    for (let index = 0; index < 12; index += 1) {
      const shift = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: at(8 + index, 12), endAt: at(8 + index, 13) });
      const swap = await publishSwapOk(owner.cookie, shift.id);
      const application = expectOk(await applyToSwap(applicant.cookie, swap.id, { note: "查询计数 " + index }), 201, "apply for profile").application;
      expectOk(await approveApplication(admin, swap.id, application.id), 200, "approve for profile");
    }

    await db.command({ profile: 2 });
    const profile = db.collection("system.profile");
    const measure = async (label, run) => {
      await sleep(250);
      const startedAt = new Date();
      const res = await run();
      const endedAt = new Date();
      await sleep(250);
      const entries = await profile.find({ ts: { $gte: new Date(startedAt.getTime() - 100), $lte: new Date(endedAt.getTime() + 100) } }).toArray();
      const reads = entries.filter((entry) => {
        if (!entry.ns || !entry.ns.startsWith(dbName + ".")) return false;
        if (entry.ns === dbName + ".system.profile") return false;
        if (entry.op === "query" || entry.op === "getmore") return true;
        if (entry.op === "command") {
          const command = entry.command || {};
          const isRead = ["find", "aggregate", "count", "distinct"].some((name) => Object.prototype.hasOwnProperty.call(command, name));
          return isRead && !command.profile;
        }
        return false;
      });
      t.diagnostic(label + ": " + reads.length + " app read operation(s), " + entries.length + " profile entries in window");
      return { res, reads };
    };

    const dashboard = await measure("dashboard 12 items (limit=50)", () => client(admin).get("/api/curator/dashboard?role=" + role.id + "&status=all&limit=50"));
    const dashboardBody = expectOk(dashboard.res, 200, "dashboard measured");
    assert.equal(dashboardBody.items.length, 12, "dashboard fixture must produce 12 items on one page");
    assert.ok(dashboard.reads.length <= 10, "dashboard with 12 rows must use <= 10 app reads, saw " + dashboard.reads.length + " (per-row queries?)");

    const audit = await measure("audit 12 items (limit=12)", () => client(admin).get("/api/curator/audit?limit=12"));
    const auditBody = expectOk(audit.res, 200, "audit measured");
    assert.equal(auditBody.items.length, 12, "audit fixture must produce 12 items on one page");
    assertStableAuditOrder(auditBody.items, "audit measured page");
    assert.ok(audit.reads.length <= 8, "audit with 12 rows must use <= 8 app reads, saw " + audit.reads.length + " (per-row queries?)");

    const browse = await measure("browse 12 items (limit=50)", () => client(applicant.cookie).get("/api/swaps?role=" + role.id + "&status=all&limit=50"));
    const browseBody = expectOk(browse.res, 200, "browse measured");
    assert.equal(browseBody.items.length, 12, "browse fixture must produce 12 items");
    assert.ok(browse.reads.length <= 10, "browse with 12 rows must use <= 10 app reads, saw " + browse.reads.length + " (per-row queries?)");

    const apps = await measure("applications/mine 12 items (limit=50)", () => client(applicant.cookie).get("/api/applications/mine?limit=50"));
    const appsBody = expectOk(apps.res, 200, "applications/mine measured");
    assert.equal(appsBody.items.length, 12, "applications/mine fixture must produce 12 items");
    assert.ok(apps.reads.length <= 10, "applications/mine with 12 rows must use <= 10 app reads, saw " + apps.reads.length + " (per-row queries?)");
  } finally {
    try { await db.command({ profile: 0 }); } catch { /* best effort */ }
    await mongo.close();
  }
});

test("API-24 并发双批同一换班: 两位协调员同时通过两个申请只成功一个；失败方 409 且最终状态一致、仅一条审计", async () => {
  const admin = await login("rowan");
  const role = await createRole(admin, { requiredQualifications: ["general"] });
  const owner = await generalMember(admin);
  const applicant1 = await generalMember(admin);
  const applicant2 = await generalMember(admin);
  const coord1 = await createMember(admin, { role: "coordinator" });
  const coord2 = await createMember(admin, { role: "coordinator" });
  const allowedLoserCodes = ["APPLICATION_NOT_PENDING", "SWAP_NOT_OPEN", "SWAP_FILLED", "SWAP_CLOSED", "CONCURRENT_CONFLICT", "NOT_PENDING"];

  for (let round = 0; round < 3; round += 1) {
    const shift = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: at(20 + round, 10), endAt: at(20 + round, 11) });
    const swap = await publishSwapOk(owner.cookie, shift.id);
    const appA = expectOk(await applyToSwap(applicant1.cookie, swap.id, { note: "并发 A " + round }), 201, "apply A").application;
    const appB = expectOk(await applyToSwap(applicant2.cookie, swap.id, { note: "并发 B " + round }), 201, "apply B").application;
    const [resA, resB] = await Promise.all([
      approveApplication(coord1.cookie, swap.id, appA.id),
      approveApplication(coord2.cookie, swap.id, appB.id)
    ]);
    const outcomes = [
      { res: resA, app: appA, applicant: applicant1 },
      { res: resB, app: appB, applicant: applicant2 }
    ];
    const successes = outcomes.filter((item) => item.res.status === 200);
    const failures = outcomes.filter((item) => item.res.status !== 200);
    assert.equal(successes.length, 1, "round " + round + ": exactly one concurrent approval must succeed, got " + outcomes.map((item) => item.res.status + ":" + item.res.text.slice(0, 160)).join(" | "));
    assert.equal(failures.length, 1);
    const failed = failures[0];
    assert.equal(failed.res.status, 409, "round " + round + ": losing approval must be 409, got " + failed.res.status + ": " + failed.res.text.slice(0, 240));
    assert.equal(failed.res.body && failed.res.body.ok, false);
    assert.ok(allowedLoserCodes.includes(failed.res.body.error), "round " + round + ": unexpected losing error code " + failed.res.body.error);
    const winner = successes[0];

    const detail = await getSwapDetail(owner.cookie, swap.id);
    assert.equal(detail.swap.status, "filled");
    assert.equal(detail.swap.applications.find((item) => item.id === winner.app.id).status, "approved");
    assert.equal(detail.swap.applications.find((item) => item.id === failed.app.id).status, "closed", "loser application must be closed, not left pending");
    const shiftAfter = await getShift(admin, shift.id);
    assert.equal(shiftAfter.assignedMemberId, winner.app.applicantId, "round " + round + ": shift must belong to the winner's applicant");
    const audit = await getAuditForSwap(admin, swap.id);
    assert.equal(audit.total, 1, "round " + round + ": exactly one audit record after the race");
    assert.equal(audit.items[0].applicationId, winner.app.id);
    assert.equal(audit.items[0].toMemberId, winner.app.applicantId);
    assert.equal(audit.items[0].fromMemberId, owner.member.id);
  }
});

test("API-25 并发批准同一申请人的两个换班: 各自合规但合并超 20 小时，只成功一个；失败方 409 且无半更新", async () => {
  const admin = await login("rowan");
  const role = await createRole(admin, { requiredQualifications: ["general"] });
  const owner = await createMember(admin);
  const coord1 = await createMember(admin, { role: "coordinator" });
  const coord2 = await createMember(admin, { role: "coordinator" });
  const allowedLoserCodes = ["HOURS_EXCEEDED", "CONCURRENT_CONFLICT"];

  for (let round = 0; round < 3; round += 1) {
    // Each round uses a fresh applicant with exactly 14 scheduled hours.
    const applicant = await memberWithShifts(admin, role.id, [[at(8, 8), at(8, 16)], [at(9, 10), at(9, 16)]]);
    const target1 = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: at(20 + round * 2, 12), endAt: at(20 + round * 2, 16) });
    const target2 = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: at(21 + round * 2, 12), endAt: at(21 + round * 2, 16) });
    const swap1 = await publishSwapOk(owner.cookie, target1.id);
    const swap2 = await publishSwapOk(owner.cookie, target2.id);
    const app1 = expectOk(await applyToSwap(applicant.cookie, swap1.id, { note: "并发一 " + round }), 201, "apply target1").application;
    const app2 = expectOk(await applyToSwap(applicant.cookie, swap2.id, { note: "并发二 " + round }), 201, "apply target2").application;

    const [res1, res2] = await Promise.all([
      approveApplication(coord1.cookie, swap1.id, app1.id),
      approveApplication(coord2.cookie, swap2.id, app2.id)
    ]);
    const outcomes = [
      { res: res1, swap: swap1, shift: target1, app: app1 },
      { res: res2, swap: swap2, shift: target2, app: app2 }
    ];
    const successes = outcomes.filter((item) => item.res.status === 200);
    const failures = outcomes.filter((item) => item.res.status !== 200);
    assert.equal(successes.length, 1, "round " + round + ": exactly one approval must succeed, got " + outcomes.map((item) => item.res.status + ":" + item.res.text.slice(0, 160)).join(" | "));
    assert.equal(failures.length, 1);
    const failed = failures[0];
    const winner = successes[0];
    assert.equal(failed.res.status, 409, "round " + round + ": losing approval must be 409, got " + failed.res.status + ": " + failed.res.text.slice(0, 240));
    assert.equal(failed.res.body && failed.res.body.ok, false);
    assert.ok(allowedLoserCodes.includes(failed.res.body.error), "round " + round + ": expected HOURS_EXCEEDED or CONCURRENT_CONFLICT, got " + (failed.res.body && failed.res.body.error));

    const winnerShift = await getShift(admin, winner.shift.id);
    assert.equal(winnerShift.assignedMemberId, applicant.member.id, "winning shift must be reassigned to the applicant");
    const failedShift = await getShift(admin, failed.shift.id);
    assert.equal(failedShift.assignedMemberId, owner.member.id, "failed approval must not change the shift owner");
    assert.equal(failedShift.scheduleVersion, failed.shift.scheduleVersion, "failed approval must not change scheduleVersion");
    const failedDetail = await getSwapDetail(owner.cookie, failed.swap.id);
    assert.equal(failedDetail.swap.status, "open", "failed swap must remain open");
    assert.equal(failedDetail.swap.applications.find((item) => item.id === failed.app.id).status, "pending", "failed application must remain pending");
    assert.equal((await getAuditForSwap(admin, failed.swap.id)).total, 0, "failed approval must not write audit");
    assert.equal((await getAuditForSwap(admin, winner.swap.id)).total, 1, "winner writes exactly one audit");

    // Sequential retry of the losing approval must now fail deterministically with HOURS_EXCEEDED.
    const retry = await approveApplication(admin, failed.swap.id, failed.app.id);
    expectError(retry, 409, "HOURS_EXCEEDED", "round " + round + ": retry after the winning approval");
    const failedShiftAfterRetry = await getShift(admin, failed.shift.id);
    assert.equal(failedShiftAfterRetry.assignedMemberId, owner.member.id, "retry failure must not change the shift owner");
    assert.equal(failedShiftAfterRetry.scheduleVersion, failed.shift.scheduleVersion);
    const retryDetail = await getSwapDetail(owner.cookie, failed.swap.id);
    assert.equal(retryDetail.swap.status, "open");
    assert.equal(retryDetail.swap.applications.find((item) => item.id === failed.app.id).status, "pending");
    assert.equal((await getAuditForSwap(admin, failed.swap.id)).total, 0, "retry failure must not write audit");
  }
});



