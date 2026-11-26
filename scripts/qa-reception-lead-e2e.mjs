import { mkdirSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const base = (process.env.OPS_URL || "http://localhost:3002").replace(/\/$/, "");
const receptionUser = process.env.OPS_RECEPTION_USER || "tuyen";
const managerUser = process.env.OPS_MANAGER_USER || "quanly";
const leadUser = process.env.OPS_LEAD_USER || "e2elead";
const password = process.env.OPS_PASSWORD || "123456";
const leadPassword = process.env.OPS_LEAD_PASSWORD || "Lead1234!";
const runId = process.env.QA_RUN_ID || `LEAD-${new Date().toISOString().slice(0, 10).replaceAll("-", "")}-1`;
const guest = process.env.OPS_GUEST || `E2E Truong ${runId.slice(-12)}`;
const outDir = join(root, "qa", "evidence", runId);

mkdirSync(outDir, { recursive: true });

function gitCommit() {
  const short = execSync("git rev-parse --short HEAD", { cwd: root }).toString().trim();
  const dirty = execSync("git status --porcelain", { cwd: root }).toString().trim().length > 0;
  return dirty ? `${short}-dirty` : short;
}

function addDaysVN(iso, days) {
  const date = new Date(`${iso}T12:00:00+07:00`);
  date.setDate(date.getDate() + days);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(date);
}

const browser = await chromium.launch({ channel: "chrome", headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await context.newPage();
const results = [];
let bookingUrl = "";
let room = "";
let nextRoom = "";
let nextCheckOut = "";

async function ready() {
  await page.waitForLoadState("networkidle", { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(300);
}

async function go(path) {
  await page.goto(`${base}${path}`, { waitUntil: "domcontentloaded", timeout: 30000 });
  await ready();
}

async function login(username, secret = password) {
  await context.clearCookies();
  await go("/login");
  await page.locator('input[name="username"]').fill(username);
  await page.locator('input[name="password"]').fill(secret);
  await Promise.all([
    page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30000 }),
    page.getByRole("button", { name: "Đăng nhập" }).click(),
  ]);
  await ready();
}

async function pageText() {
  const body = await page.locator("body").innerText();
  const values = await page.evaluate(() =>
    [...document.querySelectorAll("input, textarea, select")]
      .map((element) => element.value || "")
      .join("\n"),
  );
  return `${body}\n${values}`.replace(/[\u00a0\u202f]/g, " ");
}

async function assertText(needles, excluded = []) {
  const text = await pageText();
  const missing = needles.filter((needle) => !text.includes(needle));
  if (missing.length) throw new Error(`Thiếu: ${missing.join(" | ")} · URL ${page.url()}`);
  const found = excluded.filter((needle) => text.includes(needle));
  if (found.length) throw new Error(`Không được có: ${found.join(" | ")} · URL ${page.url()}`);
  return text;
}

async function pickOpenRoom() {
  const board = page.locator(".night-board");
  await board.waitFor({ timeout: 15000 });
  const stay = board.getByRole("button", { name: "Cả kỳ", exact: true }).first();
  if (!(await stay.count())) throw new Error("Không còn phòng trống cả kỳ");
  const label = await stay.locator("xpath=ancestor::tr[1]").locator("th span").first().innerText();
  const number = (label.match(/P\.(\S+)/) || [])[1] || "";
  await stay.click();
  if (!number) throw new Error("Không đọc được số phòng");
  return number;
}

async function openEdit() {
  const editor = page.locator("details").filter({ has: page.locator("summary", { hasText: "Sửa booking" }) });
  if (!(await editor.locator("summary").count())) throw new Error("Không thấy Sửa booking");
  const open = await editor.evaluate((element) => element.open);
  if (!open) await editor.locator("summary").click();
  await editor.locator('input[name^="checkOut-"]').waitFor({ state: "visible", timeout: 15000 });
  return editor;
}

async function confirmSave(label, urlPattern) {
  const editor = page.locator("details").filter({ has: page.locator("summary", { hasText: "Sửa booking" }) });
  await editor.getByRole("button", { name: label, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Xác nhận lưu booking" });
  await dialog.waitFor({ timeout: 10000 });
  await Promise.all([
    page.waitForResponse((response) => response.request().method() === "POST", { timeout: 30000 }),
    urlPattern ? page.waitForURL(urlPattern, { timeout: 30000 }) : Promise.resolve(),
    dialog.getByRole("button", { name: label, exact: true }).click(),
  ]);
  await ready();
}

async function savedCheckOut() {
  const editor = await openEdit();
  return editor.locator('input[name^="checkOut-"]').inputValue();
}

async function check(id, title, fn) {
  const row = { id, title, result: "fail", evidence: `qa/evidence/${runId}/${id}.png`, note: "" };
  const shot = join(outDir, `${id}.png`);
  try {
    await fn();
    await page.screenshot({ path: shot, fullPage: true });
    row.result = "pass";
  } catch (error) {
    row.note = String(error?.message || error).slice(0, 500);
    await page.screenshot({ path: shot, fullPage: true }).catch(() => {});
    console.error(`FAIL ${id}`, row.note);
  }
  results.push(row);
  console.log(`${row.result.toUpperCase()} ${id}  ${title}`);
}

async function ensureLead() {
  await login(managerUser);
  await go("/staff");
  const existing = page.locator("a").filter({ hasText: leadUser });
  if (await existing.count()) {
    await existing.first().click();
    await ready();
    await page.locator('select[name="role"]').selectOption("reception_lead");
    await page.getByRole("button", { name: "Lưu hồ sơ" }).click();
    await page.getByText("Đã lưu hồ sơ.").waitFor({ timeout: 20000 });
    await page.locator('input[name="password"]').fill(leadPassword);
    await page.getByRole("button", { name: "Đặt lại mật khẩu" }).click();
    await page.getByText("Đã đặt lại mật khẩu.").waitFor({ timeout: 20000 });
    const unlock = page.getByRole("button", { name: "Mở khóa", exact: true });
    if (await unlock.count()) {
      await unlock.click();
      await page.getByText("Hoạt động", { exact: true }).first().waitFor({ timeout: 20000 });
    }
    return;
  }
  await page.locator('input[name="fullName"]').fill("E2E Trưởng lễ tân");
  await page.locator('input[name="username"]').fill(leadUser);
  await page.locator('input[name="email"]').fill(`${leadUser}@example.com`);
  await page.locator('input[name="password"]').fill(leadPassword);
  await page.locator('select[name="role"]').selectOption("reception_lead");
  await Promise.all([
    page.waitForURL(/\/staff\/.+/, { timeout: 30000 }),
    page.getByRole("button", { name: "Tạo nhân viên" }).click(),
  ]);
  await ready();
  const error = new URL(page.url()).searchParams.get("error");
  if (error) throw new Error(error);
  await assertText(["E2E Trưởng lễ tân", "Trưởng lễ tân"]);
}

async function cleanupBooking() {
  if (!bookingUrl) return;
  await login(managerUser);
  await go(bookingUrl);
  const trigger = page.getByRole("button", { name: "Hủy booking", exact: true });
  if (!(await trigger.count())) return;
  await trigger.click();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor({ timeout: 10000 });
  const refund = dialog.getByRole("checkbox", { name: /Đã hoàn cọc/ });
  if (await refund.count()) await refund.check();
  await dialog.getByRole("button", { name: "Hủy booking", exact: true }).click();
  await page.getByText("Hủy", { exact: true }).first().waitFor({ timeout: 30000 });
}

try {
  await check("LEAD-1", "Quản lý tạo hoặc mở tài khoản Trưởng lễ tân", async () => {
    await ensureLead();
  });

  await check("LEAD-2", "Trưởng lễ tân vào doanh thu OTA và xuất Excel, không vào báo cáo tổng", async () => {
    await login(leadUser, leadPassword);
    await go("/more");
    await assertText(["Doanh thu OTA"], ["Sổ cái", "Chi phí", "Nhật ký", "Hạng phòng"]);
    await go("/reports/ota");
    await assertText(["Doanh thu khách OTA", "Xuất Excel", "Booking.com"]);
    const [response] = await Promise.all([
      page.waitForResponse((item) => item.url().includes("/api/reports/ota/export"), { timeout: 30000 }),
      page.getByRole("button", { name: "Xuất Excel" }).click(),
    ]);
    if (response.status() !== 200) throw new Error(`Xuất Excel trả ${response.status()}`);
    const type = response.headers()["content-type"] || "";
    if (!type.includes("spreadsheetml")) throw new Error(`File không phải Excel: ${type}`);
    await go("/reports/sales");
    await page.waitForURL(/\/more/, { timeout: 15000 });
    if (page.url().includes("/reports/sales")) throw new Error("Trưởng lễ tân vẫn ở báo cáo doanh thu tổng");
  });

  await check("LEAD-3", "Lễ tân không vào doanh thu OTA", async () => {
    await login(receptionUser);
    await go("/reports/ota");
    await page.waitForURL(/\/more/, { timeout: 15000 });
    await assertText([], ["Doanh thu khách OTA", "Xuất Excel"]);
  });

  await check("LEAD-4", "Lễ tân tạo booking và gửi đổi ngày để duyệt", async () => {
    await login(receptionUser);
    await go("/sales/new");
    await page.locator('select[name="source"]').selectOption("walk_in");
    room = await pickOpenRoom();
    await page.locator('input[name="guestName"]').fill(guest);
    await page.locator('input[name="guestPhone"]').fill("0900000611");
    await page.locator('input[name="deposit"]').fill("100000");
    const checkinNow = page.locator('input[name="checkinNow"]');
    if (await checkinNow.count()) await checkinNow.uncheck();
    await page.getByRole("button", { name: /Lưu/ }).click();
    const dialog = page.getByRole("dialog", { name: "Xác nhận lưu booking" });
    await dialog.waitFor({ timeout: 10000 });
    await Promise.all([
      page.waitForURL(/\/sales\/bookings\//, { timeout: 30000 }),
      dialog.getByRole("button", { name: /Lưu/ }).click(),
    ]);
    await ready();
    bookingUrl = new URL(page.url()).pathname;
    await assertText([guest, `P.${room}`, "Đã đặt cọc 100.000₫"]);
    const editor = await openEdit();
    const checkout = editor.locator('input[name^="checkOut-"]');
    const current = await checkout.inputValue();
    nextCheckOut = addDaysVN(current, 1);
    await checkout.fill(nextCheckOut);
    await editor.getByRole("button", { name: "Gửi phê duyệt", exact: true }).waitFor();
    await confirmSave("Gửi phê duyệt", /approval=requested/);
    await assertText(["Đã gửi quản lý duyệt. Booking chưa thay đổi.", "Chờ duyệt", "đổi ngày ở", "Ngày trả"]);
    if ((await savedCheckOut()) !== current) throw new Error("Ngày trả đổi trước khi được duyệt");
  });

  await check("LEAD-5", "Trưởng lễ tân duyệt đề nghị của lễ tân và ngày được áp dụng", async () => {
    await login(leadUser, leadPassword);
    await go(bookingUrl);
    const pending = page.locator("article").filter({ hasText: "Chờ duyệt" }).first();
    await pending.waitFor({ timeout: 15000 });
    const actions = (await pending.getByRole("button").allTextContents()).map((value) => value.trim()).filter(Boolean);
    if (JSON.stringify(actions) !== JSON.stringify(["Chấp nhận", "Từ chối"])) {
      throw new Error(`Nút duyệt không đúng: ${actions.join(", ")}`);
    }
    await Promise.all([
      page.waitForURL(/approval=approved/, { timeout: 30000 }),
      pending.getByRole("button", { name: "Chấp nhận", exact: true }).click(),
    ]);
    await ready();
    await assertText(["Đã duyệt và áp dụng thay đổi vào booking."]);
    await go(bookingUrl);
    if ((await savedCheckOut()) !== nextCheckOut) throw new Error(`Ngày trả sau duyệt là ${await savedCheckOut()}, cần ${nextCheckOut}`);
    await assertText(["Đã duyệt"], ["Chờ duyệt"]);
  });

  await check("LEAD-6", "Trưởng lễ tân đổi phòng thì lưu thẳng, không gửi duyệt", async () => {
    await login(leadUser, leadPassword);
    await go(bookingUrl);
    const editor = await openEdit();
    await assertText(["Đổi phòng, giá bán và hoa hồng áp dụng ngay."]);
    const select = editor.locator('select[name^="room-"]');
    const choice = await select.evaluate((element) => {
      const next = [...element.options].find((option) => !option.disabled && option.value !== element.value);
      if (!next) return null;
      const number = (next.textContent || "").match(/P\.(\S+)/)?.[1] || "";
      return { value: next.value, number };
    });
    if (!choice?.number) throw new Error("Không có phòng khác để đổi");
    nextRoom = choice.number;
    await select.selectOption(choice.value);
    await editor.getByRole("button", { name: "Lưu booking", exact: true }).waitFor();
    await confirmSave("Lưu booking");
    await go(bookingUrl);
    await assertText([`P.${nextRoom}`], ["Đã gửi quản lý duyệt", "Chờ duyệt", "approval=requested"]);
    const selected = await page.locator('select[name^="room-"]').evaluate((element) => element.selectedOptions[0]?.textContent || "");
    if (!selected.includes(`P.${nextRoom}`)) throw new Error(`Phòng sau khi lưu là ${selected.trim()}`);
  });

  await check("LEAD-7", "Trưởng lễ tân không tự duyệt đổi ngày của mình và không hủy booking", async () => {
    await login(leadUser, leadPassword);
    await go(bookingUrl);
    if (await page.getByRole("button", { name: "Hủy booking", exact: true }).count()) {
      throw new Error("Trưởng lễ tân thấy nút hủy booking");
    }
    const editor = await openEdit();
    const checkout = editor.locator('input[name^="checkOut-"]');
    const current = await checkout.inputValue();
    const later = addDaysVN(current, 1);
    await checkout.fill(later);
    await editor.getByRole("button", { name: "Gửi phê duyệt", exact: true }).waitFor();
    await confirmSave("Gửi phê duyệt", /approval=requested/);
    const pending = page.locator("article").filter({ hasText: "Chờ duyệt" }).first();
    await pending.waitFor({ timeout: 15000 });
    if (await pending.getByRole("button", { name: "Chấp nhận", exact: true }).count()) {
      throw new Error("Trưởng lễ tân duyệt được đề nghị của chính mình");
    }
    await assertText(["Đã gửi quản lý duyệt. Booking chưa thay đổi.", "đổi ngày ở", "Ngày trả"]);
    if ((await savedCheckOut()) !== current) throw new Error("Ngày trả của trưởng lễ tân áp dụng trước khi quản lý duyệt");
  });

  await check("LEAD-8", "Quản lý từ chối đề nghị ngày và hủy booking kiểm thử", async () => {
    await login(managerUser);
    await go(bookingUrl);
    const pending = page.locator("article").filter({ hasText: "Chờ duyệt" }).first();
    await pending.getByRole("button", { name: "Từ chối", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Từ chối thay đổi?" });
    await dialog.locator('textarea[name="reviewNote"]').fill("E2E giữ ngày gốc");
    await Promise.all([
      page.waitForURL(/approval=rejected/, { timeout: 30000 }),
      dialog.getByRole("button", { name: "Xác nhận từ chối" }).click(),
    ]);
    await ready();
    await assertText(["Đã từ chối đề nghị thay đổi.", "E2E giữ ngày gốc", "Đã từ chối"]);
    if ((await savedCheckOut()) !== nextCheckOut) throw new Error("Ngày trả đổi sau khi quản lý từ chối");
    await cleanupBooking();
    bookingUrl = "";
  });
} finally {
  await cleanupBooking().catch((error) => {
    console.error("WARN cleanup booking", String(error?.message || error).slice(0, 240));
  });
  await browser.close();
}

const pass = results.filter((row) => row.result === "pass").length;
const fail = results.filter((row) => row.result === "fail").length;
const rate = results.length ? Math.round((pass / results.length) * 100) : 0;
writeFileSync(
  join(outDir, "manifest.json"),
  JSON.stringify(
    {
      runId,
      date: new Date().toISOString(),
      commit: gitCommit(),
      env: base,
      guest,
      room,
      nextRoom,
      nextCheckOut,
      pass,
      fail,
      total: results.length,
      passRate: `${rate}%`,
      results,
    },
    null,
    2,
  ),
);
console.log(`\nRUN ${runId}  ${pass}/${results.length} = ${rate}%`);
console.log(`EVIDENCE ${outDir.replace(`${root}/`, "")}`);
if (fail) process.exitCode = 1;
