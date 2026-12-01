// npm run docs:screenshots: seeds a temporary database, starts the server on it, signs in and
// saves 1440x900 screenshots of the main screens into docs/media/screenshots/.
// Chrome is found through CHROME_BIN; the script stops with a message when it is not set.
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'docs', 'media', 'screenshots');
const chromePath = process.env.CHROME_BIN;
if (!chromePath) {
  console.error('Set CHROME_BIN to the path of a Chrome or Chromium executable.');
  process.exit(1);
}

const user = { email: 'user@brightline.test', password: 'brightline-user-1' };
const admin = { email: 'admin@brightline.test', password: 'brightline-admin-1' };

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

/**
 * Signs in through the login form, the way a person does, and waits for the redirect to finish.
 * @param {import('puppeteer-core').Page} page
 * @param {string} url Server address without a trailing slash.
 * @param {{ email: string, password: string }} account A seeded test account.
 * @returns {Promise<void>}
 */
async function signIn(page, url, account) {
  await page.goto(`${url}/login`, { waitUntil: 'networkidle0' });
  await page.type('#email', account.email);
  await page.type('#password', account.password);
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'networkidle0' }),
    page.click('#login-form button[type="submit"]'),
  ]);
}

/** Opens `target`, waits for the page to settle and saves `name`.png. */
async function shoot(page, target, name, { before } = {}) {
  await page.goto(target, { waitUntil: 'networkidle0' });
  if (before) await before(page);
  await new Promise((resolve) => setTimeout(resolve, 600));
  await page.screenshot({ path: join(outDir, `${name}.png`) });
  console.log(`saved ${name}.png`);
}

const workDir = await mkdtemp(join(tmpdir(), 'xaeo-shots-'));
const env = {
  ...process.env,
  NODE_ENV: 'development',
  DATABASE_PATH: join(workDir, 'xaeo.db'),
  PORT: '0',
};
let server;
let browser;
try {
  await mkdir(outDir, { recursive: true });
  await runNode(['scripts/db-seed.js'], env);
  server = await startServer(env);
  browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: true,
    args: ['--no-sandbox', '--hide-scrollbars'],
    defaultViewport: { width: 1440, height: 900 },
  });

  const loggedOut = await browser.createBrowserContext();
  const loginPage = await loggedOut.newPage();
  await shoot(loginPage, `${server.url}/login`, 'login');
  await loggedOut.close();

  const agency = await browser.createBrowserContext();
  const page = await agency.newPage();
  await signIn(page, server.url, user);
  const clientId = await page.evaluate(async () => {
    const res = await fetch('/api/app/clients', { credentials: 'same-origin' });
    const body = await res.json();
    return (body.clients ?? body)[0].id;
  });
  const app = `${server.url}/app`;
  await shoot(page, `${app}#/`, 'clients');
  await shoot(page, `${app}#/clients/${clientId}`, 'client-overview');
  await shoot(page, `${app}#/clients/${clientId}/answers`, 'answers');
  await shoot(page, `${app}#/clients/${clientId}/fixes`, 'fixes');
  await shoot(page, `${app}#/clients/${clientId}`, 'xo-panel', {
    before: async (p) => {
      await p.click('[data-xo-open]:not([hidden])');
    },
  });
  await shoot(page, `${server.url}/report#client=${clientId}&type=progress`, 'report');
  await agency.close();

  const administrator = await browser.createBrowserContext();
  const adminPage = await administrator.newPage();
  await signIn(adminPage, server.url, admin);
  await shoot(adminPage, `${server.url}/admin`, 'admin');
  await administrator.close();
} finally {
  await browser?.close();
  server?.stop();
  await rm(workDir, { recursive: true, force: true });
}
