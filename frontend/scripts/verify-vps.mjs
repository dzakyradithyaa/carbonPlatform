// Read-only production acceptance except signing this test session in/out.
// Credentials remain in the ignored deployment secret file, never in output.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";

const access = JSON.parse(
  await readFile(
    new URL("../../deploy/.secrets/nyamplung-access.json", import.meta.url),
    "utf8"
  )
);
const base = access.url;
assert.equal(base, "https://nyamplung.komunitech.id");
const output = (name) =>
  fileURLToPath(
    new URL(`../../../outputs/nyamplung-${name}.png`, import.meta.url)
  );
const browser = await chromium.launch({
  args: ["--enable-unsafe-swiftshader"],
});
const context = await browser.newContext({
  viewport: { width: 1600, height: 1200 },
});
context.setDefaultTimeout(30000);
const page = await context.newPage();
const errors = [];
const failedAssets = [];
const workerResponses = [];
page.on("pageerror", (error) => errors.push(error.message));
context.on("response", (response) => {
  const url = new URL(response.url());
  if (url.origin === base && url.pathname.startsWith("/assets/")) {
    if (response.status() >= 400)
      failedAssets.push({ path: url.pathname, status: response.status() });
    if (/maplibre-gl-worker.*\.js$/.test(url.pathname))
      workerResponses.push(response.status());
  }
});
let csrf;
try {
  const redirect = await context.request.get(
    "http://nyamplung.komunitech.id/",
    { maxRedirects: 0 }
  );
  assert.equal(redirect.status(), 301);
  assert.equal(redirect.headers().location, `${base}/`);
  assert.equal(
    (await context.request.get(`${base}/api/bootstrap`)).status(),
    401
  );
  const health = await (await context.request.get(`${base}/api/health`)).json();
  assert.equal(health.status, "ok");
  assert.equal(health.demo_mode, false);
  for (const email of [
    "admin@primestep.local",
    "demo@primestep.local",
    "viewer@primestep.local",
    "surveyor@primestep.local",
  ]) {
    const oldLogin = await context.request.post(`${base}/api/auth/login`, {
      headers: { Origin: base },
      data: { email, password: "PrimeStep2026!" },
    });
    assert.equal(
      oldLogin.status(),
      401,
      "Default credentials must not work in production"
    );
  }
  await page.goto(base);
  await expect(
    page.getByRole("heading", { name: "Selamat datang" })
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Buka ruang demonstrasi" })
  ).toHaveCount(0);
  await page.screenshot({ path: output("login"), fullPage: true });
  await page.getByPlaceholder("nama@institusi.ac.id").fill(access.admin.email);
  await page
    .getByPlaceholder("Masukkan kata sandi")
    .fill(access.admin.password);
  const loggedIn = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/auth/login" &&
      response.request().method() === "POST"
  );
  await page.getByRole("button", { name: "Masuk ke ruang kerja" }).click();
  const login = await loggedIn;
  assert.equal(login.status(), 200);
  csrf = (await login.json()).csrf_token;
  const setCookie = (await login.headersArray())
    .filter((header) => header.name.toLowerCase() === "set-cookie")
    .map((header) => header.value);
  assert.ok(
    setCookie.some(
      (value) =>
        value.startsWith("primestep_session=") &&
        /; secure/i.test(value) &&
        /; httponly/i.test(value)
    )
  );
  assert.ok(setCookie.every((value) => /samesite=lax/i.test(value)));
  await expect(
    page.getByRole("combobox", { name: "Pilih kawasan" })
  ).toBeVisible();
  const get = async (path) => {
    const response = await context.request.get(`${base}/api${path}`, {
      timeout: 180000,
    });
    assert.equal(response.status(), 200, `${path}: ${response.status()}`);
    return response.json();
  };
  const boot = await get("/bootstrap");
  assert.ok(boot.sites.some((site) => site.id === "demo-site" && site.is_demo));
  await page.goto(
    `${base}/?page=map&site=demo-site&survey=survey-october-2026`
  );
  await expect(page.getByLabel("Peta interaktif pohon")).toBeVisible();
  await expect
    .poll(() => workerResponses.includes(200), { timeout: 60000 })
    .toBe(true);
  await expect(
    page.getByLabel("Peta interaktif pohon").locator("canvas")
  ).toBeVisible();
  await page.screenshot({ path: output("demo-map"), fullPage: true });
  const real = await get("/scans/scan-crop-utm49s-a3c43f3450f6");
  assert.equal(real.point_count, 39116261);
  assert.equal(real.is_demo, false);
  assert.equal(real.acquired_at, "");
  const overview = await get(
    `/scans/${real.id}/points?limit=1000&budget=1000&color_by=classification`
  );
  const b = real.bounds,
    x = (b[0] + b[3]) / 2,
    y = (b[1] + b[4]) / 2;
  const regionBounds = [x - 5, y - 5, b[2], x + 5, y + 5, b[5]].join(",");
  const ground = await get(
    `/scans/${real.id}/points?limit=1000&budget=1000&color_by=classification&classes=2&bounds=${regionBounds}`
  );
  assert.ok(
    ground.matched_total > 0 && ground.matched_total < overview.matched_total
  );
  assert.ok(ground.classifications.every((code) => code === 2));
  const groundIndex = overview.classifications.indexOf(2);
  assert.ok(groundIndex >= 0);
  assert.deepEqual(
    overview.colors.slice(groundIndex * 3, groundIndex * 3 + 3),
    ground.colors.slice(0, 3)
  );
  assert.ok(
    ground.point_indices.every(
      (index) => index >= 0 && index < real.point_count
    )
  );
  await page.goto(
    `${base}/?page=lidar&site=${real.site_id}&survey=${real.survey_id}`
  );
  await page
    .getByRole("button", { name: "Select area", exact: true })
    .waitFor({ timeout: 60000 });
  await page
    .getByRole("combobox", { name: "Point budget" })
    .selectOption("20000");
  await page
    .getByRole("combobox", { name: "Point color" })
    .selectOption("classification");
  await expect(page.locator(".lidar-status")).toContainText("20,000", {
    timeout: 180000,
  });
  await expect(page.locator(".lidar-region-note")).not.toContainText(
    "loading points",
    { timeout: 180000 }
  );
  await page.getByRole("button", { name: "Top", exact: true }).click();
  const refinement = page.waitForResponse(
    (response) => {
      const url = new URL(response.url());
      return (
        url.pathname === `/api/scans/${real.id}/points` &&
        url.searchParams.has("bounds") &&
        response.status() === 200
      );
    },
    { timeout: 180000 }
  );
  for (let i = 0; i < 6; i++)
    await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  assert.ok((await (await refinement).json()).matched_total < real.point_count);
  await expect(page.locator(".lidar-region-note")).toContainText(
    "Visible-area detail",
    { timeout: 180000 }
  );
  await expect(page.locator(".lidar-region-note")).not.toContainText(
    "loading points",
    { timeout: 180000 }
  );
  await page.screenshot({ path: output("real-lidar-zoom"), fullPage: true });
  const realStatus = await page.locator(".lidar-status").textContent();
  const demo = await get("/scans?site_id=demo-site");
  assert.equal(demo.length, 2);
  assert.ok(demo.every((scan) => scan.is_demo && scan.point_count === 56320));
  await page.goto(
    `${base}/?page=lidar&site=demo-site&survey=survey-october-2026`
  );
  await page
    .getByText("SYNTHETIC DEMONSTRATION", { exact: true })
    .waitFor({ timeout: 60000 });
  await expect(page.locator(".lidar-status")).toContainText("56,320", {
    timeout: 180000,
  });
  await expect(page.locator(".lidar-region-note")).not.toContainText(
    "loading points",
    { timeout: 180000 }
  );
  await page.screenshot({ path: output("retained-demo"), fullPage: true });
  const badCsrf = await context.request.post(`${base}/api/auth/logout`, {
    headers: { Origin: base, "X-CSRF-Token": "invalid" },
  });
  assert.equal(badCsrf.status(), 403);
  assert.deepEqual(errors, []);
  assert.deepEqual(failedAssets, []);
  console.log(
    JSON.stringify(
      {
        url: base,
        https: true,
        secureCookies: true,
        defaultPasswordsRejected: true,
        csrfProtected: true,
        sites: boot.sites.map((site) => ({ id: site.id, demo: site.is_demo })),
        realPoints: real.point_count,
        realStatus,
        groundRegionPoints: ground.matched_total,
        demoScans: demo.map((scan) => ({
          id: scan.id,
          points: scan.point_count,
        })),
        mapWorkerLoaded: workerResponses.includes(200),
        failedAssets,
        browserErrors: errors,
      },
      null,
      2
    )
  );
} catch (error) {
  await page
    .screenshot({ path: output("verification-failure"), fullPage: true })
    .catch(() => {});
  throw error;
} finally {
  if (csrf)
    await context.request
      .post(`${base}/api/auth/logout`, {
        headers: { Origin: base, "X-CSRF-Token": csrf },
      })
      .catch(() => {});
  await context.close();
  await browser.close();
}
