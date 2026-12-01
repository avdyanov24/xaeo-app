// npm run docs:walkthrough: seeds a temporary database, starts the server on it and walks through
// the app (login -> clients -> Northside -> answers -> fixes -> ask Xo -> approve -> report),
// saving a numbered PNG frame every FRAME_MS. The frames are then assembled by ffmpeg into
// docs/media/walkthrough.gif and docs/media/walkthrough.mp4.
// Chrome is found through CHROME_BIN and ffmpeg through PATH; the script stops with a message when
// either is missing.
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { assemble, GIF_LIMIT_BYTES } from './lib/walkthrough-video.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'docs', 'media');
const chromePath = process.env.CHROME_BIN;
if (!chromePath) {
  console.error('Set CHROME_BIN to the path of a Chrome or Chromium executable.');
  process.exit(1);
}

const user = { email: 'user@brightline.test', password: 'brightline-user-1' };
const FRAME_MS = 100;
const VIEWPORT = { width: 1280, height: 720 };

/**
 * Runs `node <args>` in the project folder and resolves when it exits with 0.
 * @param {string[]} args
 * @param {NodeJS.ProcessEnv} env
 * @returns {Promise<void>}
 */
function runNode(args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: root, env, stdio: 'inherit' });
    child.on('error', reject);
    child.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`node ${args.join(' ')} exited with ${code}`)),
    );
  });
}

/**
 * Starts the server and resolves with `{ url, stop }` once it logs its address. PORT=0 in `env`
 * lets the system pick a free port, so the address is read from the server's first log line.
 * @param {NodeJS.ProcessEnv} env
 * @returns {Promise<{ url: string, stop: () => boolean }>}
 */
function startServer(env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['src/server/index.js'], {
      cwd: root,
      env,
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    let buffer = '';
    child.on('error', reject);
    child.on('exit', (code) => reject(new Error(`the server exited early with ${code}`)));
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      const match = buffer.match(/"url":"(http:\/\/[^"]+)"/);
      if (!match) return;
      child.removeAllListeners('exit');
      resolve({ url: match[1], stop: () => child.kill('SIGTERM') });
    });
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Saves numbered frames for the whole run; `hold` keeps filming while the page is doing something. */
function createRecorder(page, framesDir) {
  let count = 0;
  const snap = async () => {
    const name = String(count++).padStart(5, '0');
    await page.screenshot({ path: join(framesDir, `${name}.png`) });
  };
  return {
    snap,
    count: () => count,
    /** Films for `ms` milliseconds: one frame every FRAME_MS, counting the time each shot takes. */
    async hold(ms) {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        const started = Date.now();
        await snap();
        await sleep(Math.max(0, FRAME_MS - (Date.now() - started)));
      }
    },
  };
}

/** Types into the focused field one key at a time so the typing is visible in the frames. */
async function typeSlowly(rec, page, selector, text) {
  await page.click(selector);
  for (const char of text) {
    await page.keyboard.type(char);
    await rec.hold(FRAME_MS);
  }
}

/**
 * The scripted tour: sign in, open the first client and its answers and fixes tabs, ask Xo for a draft, fill its blanks and approve it, then open the
 * progress report. Every wait goes through `rec.hold`, so the pauses show up as frames.
 * @param {import('puppeteer-core').Page} page
 * @param {string} url Server address without a trailing slash.
 * @param {ReturnType<typeof createRecorder>} rec
 * @returns {Promise<void>}
 */
async function walkthrough(page, url, rec) {
  await page.goto(`${url}/login`, { waitUntil: 'networkidle0' });
  await rec.hold(1200);
  await typeSlowly(rec, page, '#email', user.email);
  await typeSlowly(rec, page, '#password', user.password);
  await rec.hold(400);
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'networkidle0' }),
    page.click('#login-form button[type="submit"]'),
  ]);

  // The clients list, then the first client (Northside Plumbing) and its tabs.
  await rec.hold(2000);
  const clientId = await page.evaluate(async () => {
    const res = await fetch('/api/app/clients', { credentials: 'same-origin' });
    const body = await res.json();
    return (body.clients ?? body)[0].id;
  });
  const app = `${url}/app`;
  await page.goto(`${app}#/clients/${clientId}`, { waitUntil: 'networkidle0' });
  await rec.hold(2500);
  await page.goto(`${app}#/clients/${clientId}/answers`, { waitUntil: 'networkidle0' });
  await rec.hold(2500);
  await page.goto(`${app}#/clients/${clientId}/fixes`, { waitUntil: 'networkidle0' });
  await rec.hold(2500);

  // Ask Xo for a draft and approve it.
  await page.click('[data-xo-open]:not([hidden])');
  await rec.hold(1000);
  await typeSlowly(
    rec,
    page,
    'textarea.xo-input',
    'Draft the JSON-LD structured data for this client',
  );
  await page.keyboard.press('Enter');
  await page.waitForSelector('button[data-act="approve"]', { timeout: 30_000 });
  await rec.hold(2000);
  // The draft has two blanks Xo cannot know; Approve stays disabled until both are filled in.
  // The phone number is from the range Ofcom reserves for TV and radio drama.
  await typeSlowly(rec, page, 'form.xo-fill input[name$="PHONE"]', '0113 496 0000');
  await typeSlowly(rec, page, 'form.xo-fill input[name$="STREET_ADDRESS"]', '1 Example Street');
  await rec.hold(800);
  await page.click('button[data-act="approve"]:not([disabled])');
  await rec.hold(2500);

  // The progress report, as the agency's client would see it.
  await page.goto(`${url}/report#client=${clientId}&type=progress`, { waitUntil: 'networkidle0' });
  await rec.hold(3000);
}

const workDir = await mkdtemp(join(tmpdir(), 'xaeo-walkthrough-'));
const framesDir = join(workDir, 'frames');
const env = {
  ...process.env,
  NODE_ENV: 'development',
  DATABASE_PATH: join(workDir, 'xaeo.db'),
  PORT: '0',
};
let server;
let browser;
try {
  await mkdir(framesDir, { recursive: true });
  await mkdir(outDir, { recursive: true });
  await runNode(['scripts/db-seed.js'], env);
  server = await startServer(env);
  browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: true,
    args: ['--no-sandbox', '--hide-scrollbars'],
    defaultViewport: VIEWPORT,
  });
  const page = await (await browser.createBrowserContext()).newPage();
  const rec = createRecorder(page, framesDir);
  await walkthrough(page, server.url, rec);
  console.log(`saved ${rec.count()} frames`);
  await browser.close();
  browser = undefined;

  const paths = await assemble({ framesDir, outDir, fps: 1000 / FRAME_MS });
  for (const path of [paths.gif, paths.mp4]) {
    const { size } = await stat(path);
    console.log(`saved ${path} (${(size / 1024 / 1024).toFixed(1)} MB)`);
  }
  const gifSize = (await stat(paths.gif)).size;
  if (gifSize > GIF_LIMIT_BYTES) {
    throw new Error(`walkthrough.gif is over ${GIF_LIMIT_BYTES / 1024 / 1024} MB`);
  }
} finally {
  await browser?.close();
  server?.stop();
  await rm(workDir, { recursive: true, force: true });
}
