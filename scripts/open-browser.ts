import puppeteer from "puppeteer-core";
import { existsSync, rmSync } from "fs";

const PROFILE = "/home/sephuan/vibeOC/cfapp/.chrome-profile";
const URL = process.env.OPEN_URL ?? "http://localhost:3000/";

// Clear stale singleton locks so launch doesn't fail.
for (const f of ["SingletonLock", "SingletonCookie", "SingletonSocket"]) {
  const p = `${PROFILE}/${f}`;
  if (existsSync(p)) rmSync(p, { force: true });
}

const browser = await puppeteer.launch({
  headless: false,
  executablePath: "/usr/bin/google-chrome",
  userDataDir: PROFILE,
  defaultViewport: null,
  args: [
    "--no-first-run",
    "--no-default-browser-check",
    "--start-maximized",
    "--disable-blink-features=AutomationControlled",
    "--password-store=gnome-libsecret",
    `--remote-debugging-port=9222`,
  ],
  ignoreDefaultArgs: [
    "--enable-automation",
    "--password-store=basic",
    "--use-mock-keychain",
  ],
});

const page = (await browser.pages())[0] ?? (await browser.newPage());
await page.goto(URL, { waitUntil: "domcontentloaded" });

console.log(`[open-browser] opened ${URL}`);
console.log(`[open-browser] CDP endpoint: http://127.0.0.1:9222`);
console.log(`[open-browser] browser staying open — waiting for stop signal (.stop-browser)`);

// Keep the process (and browser) alive until a stop file appears.
const STOP = "/home/sephuan/vibeOC/cfapp/.stop-browser";
if (existsSync(STOP)) rmSync(STOP, { force: true });
await new Promise<void>((resolve) => {
  const timer = setInterval(() => {
    if (existsSync(STOP)) {
      clearInterval(timer);
      rmSync(STOP, { force: true });
      resolve();
    }
  }, 500);
});

console.log("[open-browser] stop signal received — closing browser");
await browser.close();
