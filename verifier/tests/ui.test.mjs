// Browser-level acceptance tests (Playwright Chromium, no @playwright/test dependency).
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import {
  BASE_URL,
  at,
  utcDate,
  login,
  expectOk,
  createRole,
  createMember,
  createShift,
  publishSwapOk,
  applyToSwap,
  approveApplication,
  getSwapDetail,
  getMyApplications,
  getMySwaps,
  getAuditForSwap,
  getShift
} from "./helpers.mjs";
import {
  DESKTOP,
  NARROW,
  newPage,
  closePage,
  useSession,
  screenshot,
  assertNoHorizontalOverflow,
  hasVisibleFocus,
  tabUntil,
  blur,
  loginWithKeyboard,
  accessibleLabel,
  waitForAlert,
  waitForAttribute,
  waitForElementCount
} from "./ui-helpers.mjs";

let browser;

before(async () => {
  browser = await chromium.launch({ headless: true });
});

after(async () => {
  if (browser) await browser.close();
});

const GENERAL_FAR = at(120, 0);

function generalMember(admin) {
  return createMember(admin, { accreditations: [{ code: "general", validUntil: GENERAL_FAR }] });
}

async function publishNewSwap(admin, owner, roleId, startAt, endAt, title) {
  const shift = await createShift(admin, { roleId, assignedMemberId: owner.member.id, startAt, endAt, title });
  const swap = await publishSwapOk(owner.cookie, shift.id);
  return { shift, swap };
}

test("UI-01 登录失败反馈: 错误密码显示 #login-alert（role=alert、aria-live）并给出原因；1280/390 无横向滚动", async () => {
  const handle = await newPage(browser, DESKTOP);
  try {
    const { page } = handle;
    await page.goto(BASE_URL + "/login");
    await page.locator("#login-form").waitFor({ state: "visible" });
    assert.match(await page.locator("h1").first().innerText(), /TideTurn/);
    await accessibleLabel(page, "#username", "用户名");
    await accessibleLabel(page, "#password", "密码");
    assert.equal(await page.locator("#login-alert").getAttribute("role"), "alert");
    const live = await page.locator("#login-alert").getAttribute("aria-live");
    assert.ok(live && live.trim().length > 0, "#login-alert must declare aria-live");

    await page.locator("#username").fill("mira");
    await page.locator("#password").fill("definitely-wrong-password");
    await page.keyboard.press("Enter");
    const alertText = await waitForAlert(page, "#login-alert");
    assert.ok(alertText.includes("不正确") || alertText.includes("密码") || alertText.includes("失败"), "login alert should explain the credential failure, got: " + alertText);
    assert.equal(new URL(page.url()).pathname, "/login", "failed login must stay on /login");
    await assertNoHorizontalOverflow(page, "login 1280");
    await screenshot(page, "login-error-1280.png");
    await page.setViewportSize(NARROW);
    await page.waitForTimeout(200);
    await assertNoHorizontalOverflow(page, "login 390");
    await page.locator("#login-alert").waitFor({ state: "visible" });
  } finally {
    await closePage(handle);
  }
});

test("UI-02 键盘登录与退出: Tab 可达表单，Enter 提交登录并跳转；键盘退出后会话失效", async () => {
  const handle = await newPage(browser, DESKTOP);
  try {
    const { page } = handle;
    await loginWithKeyboard(page, "mira", "TideTurn!2026", "/volunteer");
    await page.locator("#logout-btn").waitFor({ state: "visible" });
    assert.match(await page.locator("h1").first().innerText(), /我的日程/);
    await page.locator("#schedule-list").waitFor({ state: "visible" });
    await blur(page);
    const logoutInfo = await tabUntil(page, (info) => info.id === "logout-btn", { label: "#logout-btn" });
    assert.ok(hasVisibleFocus(logoutInfo), "#logout-btn must show a visible keyboard focus indicator");
    await page.keyboard.press("Enter");
    await page.waitForURL((url) => url.pathname === "/login", { timeout: 8000 });
    await page.locator("#login-form").waitFor({ state: "visible" });
    await page.goto(BASE_URL + "/volunteer");
    await page.waitForURL((url) => url.pathname === "/login", { timeout: 8000 });
    await page.locator("#login-form").waitFor({ state: "visible" });
  } finally {
    await closePage(handle);
  }
});

test("UI-03 志愿者键盘发布换班: Enter 提交后 #my-postings 出现 open 发布并回读一致；1280/390 无横向滚动", async () => {
  const admin = await login("rowan");
  const role = await createRole(admin, { requiredQualifications: ["general"] });
  const owner = await generalMember(admin);
  const shift = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: at(10, 9), endAt: at(10, 11), title: "UI 发布验收班次" });
  const handle = await newPage(browser, DESKTOP);
  try {
    const { page } = handle;
    await useSession(handle, owner.cookie);
    await page.goto(BASE_URL + "/volunteer");
    await page.locator("#publish-form").waitFor({ state: "visible" });
    await page.locator("#schedule-list").waitFor({ state: "visible" });
    assert.ok((await page.locator("#schedule-list").innerText()).includes(shift.title), "fixture shift must be visible in #schedule-list");
    await accessibleLabel(page, "#publish-shift");
    await page.locator("#publish-shift").selectOption(shift.id);
    await page.locator("#publish-shift").focus();
    const submitInfo = await tabUntil(page, (info) => info.tag === "BUTTON" && info.text.includes("发布换班"), { label: "publish submit button", maxTabs: 80 });
    assert.ok(hasVisibleFocus(submitInfo), "publish submit button must show a visible focus indicator");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelectorAll("#my-postings [data-swap-id][data-status]").length >= 1, undefined, { timeout: 6000 });
    const posting = page.locator("#my-postings [data-swap-id][data-status]").first();
    const swapId = await posting.getAttribute("data-swap-id");
    assert.ok(swapId, "posting must expose data-swap-id");
    assert.equal(await posting.getAttribute("data-status"), "open");
    const mine = await getMySwaps(owner.cookie, "status=all");
    assert.ok(mine.items.some((item) => item.id === swapId && item.status === "open"), "UI-published swap must be readable through GET /api/swaps/mine");

    await page.reload();
    await page.locator("#my-postings [data-swap-id=\"" + swapId + "\"][data-status=\"open\"]").waitFor({ state: "visible" });
    await assertNoHorizontalOverflow(page, "volunteer 1280");
    await screenshot(page, "volunteer-1280.png");
    await page.setViewportSize(NARROW);
    await page.waitForTimeout(200);
    await assertNoHorizontalOverflow(page, "volunteer 390");
    await page.locator("#my-postings [data-swap-id=\"" + swapId + "\"][data-status=\"open\"]").waitFor({ state: "visible" });
    await screenshot(page, "volunteer-390.png");
  } finally {
    await closePage(handle);
  }
});

test("UI-04 志愿者键盘申请: 成功申请进入 pending；不合约申请 409 时保留申请说明并显示 role=alert 原因；刷新后回读一致", async () => {
  const admin = await login("rowan");
  const goodRole = await createRole(admin, { requiredQualifications: ["general"] });
  const badRole = await createRole(admin, { requiredQualifications: ["general", "art-walk"] });
  const owner = await createMember(admin);
  const goodShift = await createShift(admin, { roleId: goodRole.id, assignedMemberId: owner.member.id, startAt: at(10, 9), endAt: at(10, 10) });
  const badShift = await createShift(admin, { roleId: badRole.id, assignedMemberId: owner.member.id, startAt: at(10, 11), endAt: at(10, 12) });
  const goodSwap = await publishSwapOk(owner.cookie, goodShift.id);
  const badSwap = await publishSwapOk(owner.cookie, badShift.id);
  const applicant = await generalMember(admin);
  const handle = await newPage(browser, DESKTOP);
  try {
    const { page } = handle;
    await useSession(handle, applicant.cookie);
    await page.goto(BASE_URL + "/volunteer");
    await page.locator("#browse-list [data-swap-id=\"" + goodSwap.id + "\"][data-status]").waitFor({ state: "visible" });
    await page.locator("#browse-list [data-swap-id=\"" + badSwap.id + "\"][data-status]").waitFor({ state: "visible" });

    // Change-driven browse filters (no submit-button press). Only this test's fresh roles are selected,
    // so the filtered counts are isolated from swaps created by earlier tests in the shared database.
    const browseCards = "#browse-list [data-swap-id][data-status]";
    await page.selectOption("#browse-role", goodRole.id);
    await waitForElementCount(page, browseCards, 1, "browse role filter (change-driven) for the compatible role");
    assert.equal(await page.locator(browseCards).first().getAttribute("data-swap-id"), goodSwap.id);

    // Successful keyboard application on the compatible swap.
    const goodNote = "周六上午可以到岗";
    await accessibleLabel(page, "#apply-note-" + goodSwap.id, "申请说明");
    await page.locator("#apply-note-" + goodSwap.id).focus();
    await page.keyboard.type(goodNote);
    let applyInfo = await tabUntil(page, (info) => info.dataApplySwap === goodSwap.id, { label: "apply button for compatible swap", maxTabs: 100 });
    assert.ok(hasVisibleFocus(applyInfo), "apply button must show a visible focus indicator");
    await page.keyboard.press("Enter");
    await page.locator("#my-applications [data-application-id][data-swap-id=\"" + goodSwap.id + "\"][data-status=\"pending\"]").waitFor({ state: "visible" });
    const goodAppId = await page.locator("#my-applications [data-application-id][data-swap-id=\"" + goodSwap.id + "\"][data-status=\"pending\"]").first().getAttribute("data-application-id");
    assert.ok(goodAppId, "new application card must expose data-application-id");
    const appsAfterGood = await getMyApplications(applicant.cookie);
    assert.equal(appsAfterGood.total, 1, "exactly one application must exist after the successful UI apply");
    assert.equal(appsAfterGood.items[0].id, goodAppId);
    assert.equal(appsAfterGood.items[0].status, "pending");
    assert.equal(appsAfterGood.items[0].swapId, goodSwap.id);
    assert.equal(appsAfterGood.items[0].note, goodNote);

    // Switch to the incompatible role: the change event itself must re-read the list (no submit press).
    await page.selectOption("#browse-role", badRole.id);
    // Wait for the filtered result itself to render. The previous good-role list already had one card,
    // so waiting only for count===1 would return before the change-driven request completes.
    await page.locator('#browse-list [data-swap-id="' + badSwap.id + '"][data-status]').waitFor({ state: "visible" });
    await waitForElementCount(page, browseCards, 1, "browse role filter (change-driven) for the conflicting role");
    assert.equal(await page.locator(browseCards).first().getAttribute("data-swap-id"), badSwap.id);

    // Conflicting application: the role requires art-walk which the applicant lacks.
    const badNote = "冲突时这段申请说明必须保留：我只有 general，但想申请这个班。";
    await accessibleLabel(page, "#apply-note-" + badSwap.id, "申请说明");
    await page.locator("#apply-note-" + badSwap.id).focus();
    await page.keyboard.type(badNote);
    applyInfo = await tabUntil(page, (info) => info.dataApplySwap === badSwap.id, { label: "apply button for conflicting swap", maxTabs: 100 });
    assert.ok(hasVisibleFocus(applyInfo), "conflicting apply button must show a visible focus indicator");
    const alertBox = page.locator("#browse-alert");
    const previousAlert = (await alertBox.isVisible()) ? (await alertBox.innerText()).trim() : "";
    await page.keyboard.press("Enter");
    await page.waitForFunction(
      (previous) => {
        const el = document.querySelector("#browse-alert");
        if (!el) return false;
        const style = getComputedStyle(el);
        const visible = style.display !== "none" && style.visibility !== "hidden" && el.getBoundingClientRect().width > 0;
        const text = (el.innerText || "").trim();
        return visible && text.length > 0 && text !== previous;
      },
      previousAlert,
      { timeout: 6000 }
    ).catch(() => {});
    const alertText = await waitForAlert(page, "#browse-alert");
    if (previousAlert) assert.notEqual(alertText, previousAlert, "conflict alert must update with the 409 reason instead of keeping the previous success text");
    const badNoteInput = page.locator("#apply-note-" + badSwap.id);
    await badNoteInput.waitFor({ state: "visible" });
    assert.equal(await badNoteInput.inputValue(), badNote, "409 apply conflict must preserve the typed application note");
    await page.waitForFunction((swapId) => document.querySelectorAll("#my-applications [data-application-id][data-swap-id=\"" + swapId + "\"]").length === 0, badSwap.id, { timeout: 6000 });
    assert.equal((await getMyApplications(applicant.cookie)).total, 1, "a 409 application must not be persisted");

    await assertNoHorizontalOverflow(page, "apply conflict 1280");
    await screenshot(page, "apply-conflict-1280.png");
    await page.setViewportSize(NARROW);
    await page.waitForTimeout(200);
    await assertNoHorizontalOverflow(page, "apply conflict 390");
    await waitForAlert(page, "#browse-alert");
    await badNoteInput.waitFor({ state: "visible" });
    assert.equal(await badNoteInput.inputValue(), badNote, "narrow viewport conflict must preserve the typed application note");
    await screenshot(page, "apply-conflict-390.png");

    await page.reload();
    await page.locator("#my-applications [data-application-id=\"" + goodAppId + "\"][data-swap-id=\"" + goodSwap.id + "\"][data-status=\"pending\"]").waitFor({ state: "visible" });
    await page.waitForFunction((swapId) => document.querySelectorAll("#my-applications [data-application-id][data-swap-id=\"" + swapId + "\"]").length === 0, badSwap.id, { timeout: 6000 });
    assert.equal(await page.locator("#my-applications [data-application-id][data-swap-id]").count(), 1, "after reload only the successful application should be listed");
  } finally {
    await closePage(handle);
  }
});

test("UI-05 志愿者键盘撤回与取消: 撤回待处理申请、取消自己的开放发布；刷新后状态与接口一致", async () => {
  const admin = await login("rowan");
  const role = await createRole(admin, { requiredQualifications: ["general"] });
  const owner = await generalMember(admin);
  const otherOwner = await generalMember(admin);
  const ownShift = await createShift(admin, { roleId: role.id, assignedMemberId: owner.member.id, startAt: at(11, 9), endAt: at(11, 10) });
  const ownSwap = await publishSwapOk(owner.cookie, ownShift.id);
  const otherShift = await createShift(admin, { roleId: role.id, assignedMemberId: otherOwner.member.id, startAt: at(13, 9), endAt: at(13, 10) });
  const otherSwap = await publishSwapOk(otherOwner.cookie, otherShift.id);
  const application = expectOk(await applyToSwap(owner.cookie, otherSwap.id, { note: "UI 撤回验收申请" }), 201, "fixture apply").application;

  const handle = await newPage(browser, DESKTOP);
  try {
    const { page } = handle;
    await useSession(handle, owner.cookie);
    await page.goto(BASE_URL + "/volunteer");
    await page.locator("#my-postings [data-swap-id=\"" + ownSwap.id + "\"][data-status=\"open\"]").waitFor({ state: "visible" });
    await page.locator("#my-applications [data-application-id=\"" + application.id + "\"][data-status=\"pending\"]").waitFor({ state: "visible" });

    await blur(page);
    const withdrawInfo = await tabUntil(page, (info) => info.dataWithdrawApplication === application.id, { label: "withdraw button", maxTabs: 100 });
    assert.ok(hasVisibleFocus(withdrawInfo), "withdraw button must show a visible focus indicator");
    await page.keyboard.press("Enter");
    await waitForAttribute(page, "#my-applications [data-application-id=\"" + application.id + "\"][data-status]", "data-status", "withdrawn", "withdraw");
    assert.equal((await getMyApplications(owner.cookie)).items.find((item) => item.id === application.id).status, "withdrawn");

    await blur(page);
    const cancelInfo = await tabUntil(page, (info) => info.dataCancelSwap === ownSwap.id, { label: "cancel button", maxTabs: 100 });
    assert.ok(hasVisibleFocus(cancelInfo), "cancel button must show a visible focus indicator");
    await page.keyboard.press("Enter");
    await waitForAttribute(page, "#my-postings [data-swap-id=\"" + ownSwap.id + "\"][data-status]", "data-status", "cancelled", "cancel");
    assert.equal((await getMySwaps(owner.cookie, "status=all")).items.find((item) => item.id === ownSwap.id).status, "cancelled");
    const otherAfter = await getSwapDetail(otherOwner.cookie, otherSwap.id);
    assert.equal(otherAfter.swap.status, "open", "cancelling my own posting must not affect another member's posting");
    const ownShiftAfter = await getShift(admin, ownShift.id);
    assert.equal(ownShiftAfter.assignedMemberId, owner.member.id, "cancel must not change the shift assignment");
    assert.equal(ownShiftAfter.scheduleVersion, ownShift.scheduleVersion, "cancel must not change scheduleVersion");

    await page.reload();
    await page.locator("#my-postings [data-swap-id=\"" + ownSwap.id + "\"][data-status=\"cancelled\"]").waitFor({ state: "visible" });
    await page.locator("#my-applications [data-application-id=\"" + application.id + "\"][data-status=\"withdrawn\"]").waitFor({ state: "visible" });
    await assertNoHorizontalOverflow(page, "volunteer withdraw 1280");
  } finally {
    await closePage(handle);
  }
});

test("UI-06 协调员看板: 键盘分页/筛选/通过/拒绝与审计显示；刷新后回读一致；1280 无横向滚动", async () => {
  const admin = await login("rowan");
  const role = await createRole(admin, { requiredQualifications: ["general"] });
  const otherRole = await createRole(admin, { requiredQualifications: ["general"] });
  const owner = await createMember(admin);
  const app1 = await generalMember(admin);
  const app2 = await generalMember(admin);
  const coordinator = await createMember(admin, { role: "coordinator" });

  const swaps = [];
  const shifts = [];
  for (const [day, hour] of [[10, 8], [10, 9], [10, 10], [10, 11], [10, 12], [11, 8], [11, 9]]) {
    const created = await publishNewSwap(admin, owner, role.id, at(day, hour), at(day, hour + 1), "UI 看板班次 " + day + "-" + hour);
    shifts.push(created.shift);
    swaps.push(created.swap);
  }
  await publishNewSwap(admin, owner, otherRole.id, at(12, 8), at(12, 9), "UI 看板其他岗位班次");
  const app1S1 = expectOk(await applyToSwap(app1.cookie, swaps[0].id, { note: "UI 看板申请 s1" }), 201, "app1 apply s1").application;
  expectOk(await applyToSwap(app1.cookie, swaps[1].id, { note: "UI 看板申请 s2" }), 201, "app1 apply s2");
  const app2S3 = expectOk(await applyToSwap(app2.cookie, swaps[2].id, { note: "UI 看板申请 s3" }), 201, "app2 apply s3").application;
  const d10 = utcDate(at(10, 8));

  const handle = await newPage(browser, DESKTOP);
  try {
    const { page } = handle;
    await useSession(handle, coordinator.cookie);
    await page.goto(BASE_URL + "/coordinator");
    await page.locator("#dash-filter-form").waitFor({ state: "visible" });
    await page.locator("#dashboard-list").waitFor({ state: "visible" });
    assert.match(await page.locator("h1").first().innerText(), /协调员/);
    for (const selector of ["#dash-role", "#dash-date", "#dash-status", "#dash-limit"]) await accessibleLabel(page, selector);
    const limitValues = await page.locator("#dash-limit option").evaluateAll((nodes) => nodes.map((node) => node.value));
    for (const value of ["5", "10", "20"]) assert.ok(limitValues.includes(value), "#dash-limit must offer option value " + value + ", got " + JSON.stringify(limitValues));
    const swapCards = "#dashboard-list [data-swap-id][data-status]:not([data-application-id])";
    // All assertions below are scoped by this test's freshly created role. The shared database already
    // contains swaps from earlier API/UI tests, so an unfiltered global count is never asserted.
    await page.selectOption("#dash-role", role.id);
    // Force page size 20 first so the isolated baseline does not depend on the UI's default page size.
    await page.selectOption("#dash-limit", "20");
    await waitForElementCount(page, swapCards, 7, "dashboard filtered by this test's role");

    // Keyboard pagination with page size 5 while the role filter stays active (7 items -> 5 + 2).
    await page.selectOption("#dash-limit", "5");
    await waitForElementCount(page, swapCards, 5, "dashboard limit 5 page 1");
    const infoPage1 = (await page.locator("#dash-page-info").innerText()).trim();
    assert.ok(infoPage1.includes("1"), "#dash-page-info must mention the current page, got: " + infoPage1);
    await blur(page);
    await tabUntil(page, (info) => info.id === "dash-next", { label: "#dash-next", maxTabs: 80 });
    await page.keyboard.press("Enter");
    await waitForElementCount(page, swapCards, 2, "dashboard limit 5 page 2");
    const infoPage2 = (await page.locator("#dash-page-info").innerText()).trim();
    assert.notEqual(infoPage2, infoPage1, "#dash-page-info must update after moving to the next page");
    await blur(page);
    await tabUntil(page, (info) => info.id === "dash-prev", { label: "#dash-prev", maxTabs: 80 });
    await page.keyboard.press("Enter");
    await waitForElementCount(page, swapCards, 5, "dashboard back to page 1");

    // Change-driven filters: page size, status, UTC date, and switching between the two fresh roles.
    await page.selectOption("#dash-limit", "10");
    await waitForElementCount(page, swapCards, 7, "dashboard limit 10");
    await page.selectOption("#dash-status", "open");
    await waitForElementCount(page, swapCards, 7, "dashboard role+open filter before decisions");
    await page.selectOption("#dash-status", "all");
    await waitForElementCount(page, swapCards, 7, "dashboard status all");
    await page.locator("#dash-date").fill(d10);
    await waitForElementCount(page, swapCards, 5, "dashboard date filter");
    await page.locator("#dash-date").fill("");
    await waitForElementCount(page, swapCards, 7, "dashboard date cleared");
    await page.selectOption("#dash-role", otherRole.id);
    await waitForElementCount(page, swapCards, 1, "dashboard switched to the other fresh role");
    await page.selectOption("#dash-role", role.id);
    await waitForElementCount(page, swapCards, 7, "dashboard switched back to this test's role");

    // Keyboard approve.
    const approveNote = "同意，周六上午可到岗";
    await accessibleLabel(page, "#decision-note-" + app1S1.id, "审核备注");
    await page.locator("#decision-note-" + app1S1.id).focus();
    await page.keyboard.type(approveNote);
    let decisionInfo = await tabUntil(page, (info) => info.dataDecide === "approve" && info.dataAppId === app1S1.id, { label: "approve button for app1S1", maxTabs: 120 });
    assert.ok(hasVisibleFocus(decisionInfo), "approve button must show a visible focus indicator");
    await page.keyboard.press("Enter");
    await waitForAttribute(page, "#dashboard-list [data-application-id=\"" + app1S1.id + "\"][data-status]", "data-status", "approved", "approve application");
    await waitForAttribute(page, "#dashboard-list [data-swap-id=\"" + swaps[0].id + "\"][data-status]:not([data-application-id])", "data-status", "filled", "approved swap filled");

    // Keyboard reject.
    const rejectNote = "时间冲突，抱歉";
    await accessibleLabel(page, "#decision-note-" + app2S3.id, "审核备注");
    await page.locator("#decision-note-" + app2S3.id).focus();
    await page.keyboard.type(rejectNote);
    decisionInfo = await tabUntil(page, (info) => info.dataDecide === "reject" && info.dataAppId === app2S3.id, { label: "reject button for app2S3", maxTabs: 120 });
    assert.ok(hasVisibleFocus(decisionInfo), "reject button must show a visible focus indicator");
    await page.keyboard.press("Enter");
    await waitForAttribute(page, "#dashboard-list [data-application-id=\"" + app2S3.id + "\"][data-status]", "data-status", "rejected", "reject application");
    assert.equal(await page.locator("#dashboard-list [data-swap-id=\"" + swaps[2].id + "\"][data-status]:not([data-application-id])").getAttribute("data-status"), "open", "reject must keep the swap open in the UI");

    // Reload and compare with the API. The audit list must show this approval's audit id.
    const auditId = (await getAuditForSwap(admin, swaps[0].id)).items[0].id;
    await page.reload();
    await page.locator("#dash-filter-form").waitFor({ state: "visible" });
    await page.locator("#dashboard-list").waitFor({ state: "visible" });
    await page.selectOption("#dash-role", role.id);
    await page.selectOption("#dash-limit", "20");
    await waitForElementCount(page, swapCards, 7, "dashboard filtered by this test's role after reload");
    await waitForAttribute(page, "#dashboard-list [data-application-id=\"" + app1S1.id + "\"][data-status]", "data-status", "approved", "approved app after reload");
    await waitForAttribute(page, "#dashboard-list [data-swap-id=\"" + swaps[0].id + "\"][data-status]:not([data-application-id])", "data-status", "filled", "filled swap after reload");
    await waitForAttribute(page, "#dashboard-list [data-application-id=\"" + app2S3.id + "\"][data-status]", "data-status", "rejected", "rejected app after reload");
    assert.equal(await page.locator("#dashboard-list [data-swap-id=\"" + swaps[2].id + "\"][data-status]:not([data-application-id])").getAttribute("data-status"), "open");
    await page.locator("#audit-list [data-audit-id=\"" + auditId + "\"]").waitFor({ state: "visible" });
    const detailS1 = await getSwapDetail(admin, swaps[0].id);
    assert.equal(detailS1.swap.status, "filled");
    assert.equal((await getShift(admin, shifts[0].id)).assignedMemberId, app1.member.id);
    assert.equal((await getAuditForSwap(admin, swaps[0].id)).total, 1);
    assert.equal((await getSwapDetail(admin, swaps[2].id)).swap.status, "open");
    assert.equal((await getAuditForSwap(admin, swaps[2].id)).total, 0, "reject must not create audit records");

    await assertNoHorizontalOverflow(page, "coordinator 1280");
    await screenshot(page, "coordinator-1280.png");
  } finally {
    await closePage(handle);
  }
});

test("UI-07 协调员审批冲突: 页面打开后申请被 API 通过，审核备注保留并显示 role=alert；390 无横向滚动；刷新回读实际 filled/approved", async () => {
  const admin = await login("rowan");
  const role = await createRole(admin, { requiredQualifications: ["general"] });
  const owner = await createMember(admin);
  const applicant = await generalMember(admin);
  const coordinator = await createMember(admin, { role: "coordinator" });
  const created = await publishNewSwap(admin, owner, role.id, at(10, 9), at(10, 10), "UI 冲突验收班次");
  const application = expectOk(await applyToSwap(applicant.cookie, created.swap.id, { note: "UI 冲突申请" }), 201, "fixture apply").application;

  const handle = await newPage(browser, NARROW);
  try {
    const { page } = handle;
    await useSession(handle, coordinator.cookie);
    await page.goto(BASE_URL + "/coordinator");
    await page.locator("#dashboard-list [data-application-id=\"" + application.id + "\"][data-status=\"pending\"]").waitFor({ state: "visible" });
    await accessibleLabel(page, "#decision-note-" + application.id, "审核备注");
    const note = "页面打开时填写的审核备注，冲突后必须保留";
    await page.locator("#decision-note-" + application.id).focus();
    await page.keyboard.type(note);

    // Another coordinator approves the application behind the open page's back.
    const background = expectOk(await approveApplication(admin, created.swap.id, application.id, { decisionNote: "API 抢先在旁路通过" }), 200, "background approval");
    assert.equal(background.swap.status, "filled");

    const approveInfo = await tabUntil(page, (info) => info.dataDecide === "approve" && info.dataAppId === application.id, { label: "stale approve button", maxTabs: 100 });
    assert.ok(hasVisibleFocus(approveInfo), "approve button must show a visible focus indicator");
    await page.keyboard.press("Enter");
    const alertText = await waitForAlert(page, "#dashboard-alert");
    assert.ok(alertText.length > 0, "conflict alert must explain the failure");
    const noteInput = page.locator("#decision-note-" + application.id);
    await noteInput.waitFor({ state: "visible" });
    assert.equal(await noteInput.inputValue(), note, "409 approval conflict must preserve the typed decision note");
    await assertNoHorizontalOverflow(page, "dashboard conflict 390");
    await screenshot(page, "dashboard-conflict-390.png");
    await waitForAlert(page, "#dashboard-alert");
    assert.equal(await noteInput.inputValue(), note, "decision note must still be present after the alert settles");

    // Reload: the page must show the real persisted state (approved + filled + one audit).
    const auditId = (await getAuditForSwap(admin, created.swap.id)).items[0].id;
    await page.reload();
    await page.locator("#dashboard-list").waitFor({ state: "visible" });
    await waitForAttribute(page, "#dashboard-list [data-application-id=\"" + application.id + "\"][data-status]", "data-status", "approved", "real state after conflict reload");
    await waitForAttribute(page, "#dashboard-list [data-swap-id=\"" + created.swap.id + "\"][data-status]:not([data-application-id])", "data-status", "filled", "real swap state after conflict reload");
    await page.locator("#audit-list [data-audit-id=\"" + auditId + "\"]").waitFor({ state: "visible" });
    assert.equal((await getSwapDetail(admin, created.swap.id)).swap.status, "filled");
    assert.equal((await getAuditForSwap(admin, created.swap.id)).total, 1);
    assert.equal((await getShift(admin, created.shift.id)).assignedMemberId, applicant.member.id);
    await assertNoHorizontalOverflow(page, "dashboard after conflict reload 390");
  } finally {
    await closePage(handle);
  }
});