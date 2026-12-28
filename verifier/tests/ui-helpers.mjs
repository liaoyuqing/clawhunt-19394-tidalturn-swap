// Playwright helpers for the black-box browser tests.
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { BASE_URL } from "./helpers.mjs";

export const DESKTOP = { width: 1280, height: 800 };
export const NARROW = { width: 390, height: 844 };

export async function newPage(browser, viewport = DESKTOP) {
  const context = await browser.newContext({ viewport, locale: "zh-CN", timezoneId: "UTC" });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  page.setDefaultNavigationTimeout(15000);
  return { context, page };
}

export async function closePage(handle) {
  try { await handle.context.close(); } catch { /* best effort */ }
}

export async function useSession(handle, cookie) {
  const index = cookie.indexOf("=");
  const name = cookie.slice(0, index);
  const value = cookie.slice(index + 1);
  await handle.context.addCookies([{ name, value, url: BASE_URL }]);
}

export async function screenshot(page, name) {
  const directory = process.env.SCREENSHOT_DIR;
  if (!directory) return;
  fs.mkdirSync(directory, { recursive: true });
  await page.screenshot({ path: path.join(directory, name), fullPage: true });
}

export async function assertNoHorizontalOverflow(page, label) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0),
    clientWidth: document.documentElement.clientWidth,
    innerWidth: window.innerWidth
  }));
  assert.ok(
    metrics.scrollWidth <= metrics.clientWidth + 1,
    label + ": horizontal overflow at " + metrics.innerWidth + "px viewport (scrollWidth=" + metrics.scrollWidth + ", clientWidth=" + metrics.clientWidth + ")"
  );
}

export async function activeElementInfo(page) {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!el) return null;
    const style = getComputedStyle(el);
    return {
      tag: el.tagName,
      id: el.id || "",
      text: (el.innerText || el.value || "").trim().slice(0, 100),
      dataDecide: el.getAttribute("data-decide"),
      dataAppId: el.getAttribute("data-app-id"),
      dataSwapId: el.getAttribute("data-swap-id"),
      dataApplySwap: el.getAttribute("data-apply-swap"),
      dataCancelSwap: el.getAttribute("data-cancel-swap"),
      dataWithdrawApplication: el.getAttribute("data-withdraw-application"),
      outlineStyle: style.outlineStyle,
      outlineWidth: style.outlineWidth,
      boxShadow: style.boxShadow
    };
  });
}

export function hasVisibleFocus(info) {
  if (!info) return false;
  const width = Number.parseFloat(info.outlineWidth || "0");
  const style = String(info.outlineStyle || "").toLowerCase();
  const shadow = String(info.boxShadow || "none").toLowerCase();
  return (style !== "none" && width > 0) || (shadow !== "none" && shadow !== "");
}

/** Press Tab until the focused element satisfies the predicate; throws with a clear message otherwise. */
export async function tabUntil(page, predicate, { maxTabs = 60, label = "target control" } = {}) {
  let info = await activeElementInfo(page);
  for (let index = 0; index <= maxTabs; index += 1) {
    if (info && predicate(info)) return info;
    if (index === maxTabs) break;
    await page.keyboard.press("Tab");
    info = await activeElementInfo(page);
  }
  throw new Error("Keyboard navigation could not reach " + label + " within " + maxTabs + " Tab presses; active=" + JSON.stringify(info));
}

export async function blur(page) {
  await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
}

export async function loginWithKeyboard(page, username, password, expectedPath) {
  await page.goto(BASE_URL + "/login");
  await page.locator("#login-form").waitFor({ state: "visible" });
  await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
  await tabUntil(page, (info) => info.id === "username", { label: "#username" });
  await page.keyboard.type(username);
  await page.keyboard.press("Tab");
  const afterTab = await activeElementInfo(page);
  assert.equal(afterTab.id, "password", "Tab from #username should move to #password, got " + JSON.stringify(afterTab));
  await page.keyboard.type(password);
  await page.keyboard.press("Enter");
  await page.waitForURL((url) => url.pathname === expectedPath, { timeout: 8000 });
}

export async function accessibleLabel(page, selector, expectedText) {
  const element = page.locator(selector);
  await element.waitFor({ state: "attached" });
  const labels = await element.evaluate((node) => Array.from(node.labels || []).map((label) => (label.textContent || "").trim()));
  assert.ok(labels.length > 0, selector + " must have a programmatically associated label");
  if (expectedText) {
    assert.ok(labels.some((text) => text.includes(expectedText)), selector + " label should contain \"" + expectedText + "\", got " + JSON.stringify(labels));
  }
  return labels;
}

export async function waitForAlert(page, selector) {
  const alert = page.locator(selector);
  await alert.waitFor({ state: "visible" });
  assert.equal(await alert.getAttribute("role"), "alert", selector + " must have role=alert");
  const live = await alert.getAttribute("aria-live");
  assert.ok(live && live.trim().length > 0, selector + " must declare aria-live");
  const text = (await alert.innerText()).trim();
  assert.ok(text.length > 0, selector + " must expose a readable reason in its alert region");
  return text;
}

export async function waitForAttribute(page, selector, attribute, value, label) {
  await page
    .waitForFunction(
      ({ selector, attribute, value }) => {
        const elements = Array.from(document.querySelectorAll(selector));
        return elements.some((element) => element.getAttribute(attribute) === value);
      },
      { selector, attribute, value },
      { timeout: 6000 }
    )
    .catch(() => {});
  const elements = await page.locator(selector).count();
  assert.ok(elements > 0, label + ": no element matches " + selector);
  const values = await page.locator(selector).evaluateAll((nodes, attr) => nodes.map((node) => node.getAttribute(attr)), attribute);
  assert.ok(values.includes(value), label + ": expected " + selector + " to have " + attribute + "=" + value + ", got " + JSON.stringify(values));
}

export async function waitForElementCount(page, selector, expected, label) {
  await page
    .waitForFunction(
      ({ selector, expected }) => document.querySelectorAll(selector).length === expected,
      { selector, expected },
      { timeout: 6000 }
    )
    .catch(() => {});
  const actual = await page.locator(selector).count();
  assert.equal(actual, expected, label + ": expected " + expected + " elements matching " + selector + ", got " + actual);
}
