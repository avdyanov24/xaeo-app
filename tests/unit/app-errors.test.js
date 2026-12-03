import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { describe, it } from 'node:test';
import { createApp } from '../../src/server/app.js';
import { loadConfig } from '../../src/server/config.js';
import { openDatabase } from '../../src/server/db/database.js';

/** Starts the app on a database that starts failing once `broken.on` is set. */
async function startBrokenApp(t) {
  const real = openDatabase(':memory:');
  const broken = { on: false };
  const db = new Proxy(real, {
    get(target, name) {
      const value = target[name];
      if (typeof value !== 'function') return value;
      return (...args) => {
        if (broken.on && name === 'prepare') throw new Error('disk on fire');
        return value.apply(target, args);
      };
    },
  });
  const logged = [];
  const logger = {
    debug() {},
    info: (message, fields) => logged.push({ level: 'info', message, fields }),
    warn() {},
    error: (message, fields) => logged.push({ level: 'error', message, fields }),
  };
  const app = createApp({
    config: loadConfig({ NODE_ENV: 'test', PORT: '0' }),
    logger,
    db,
    scanStepDelayMs: 0,
    xoWordDelayMs: 0,
  });
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    real.close();
  });
  const { port } = server.address();
  const get = (path, headers = {}) =>
    fetch(`http://127.0.0.1:${port}${path}`, { headers: { connection: 'close', ...headers } });
  return { broken, get, logged };
}

describe('app: unexpected errors', () => {
  it('answers 500 with a plain message and keeps the cause out of the response', async (t) => {
    const { broken, get } = await startBrokenApp(t);
    broken.on = true;
    const res = await get('/api/app/me', { cookie: 'xaeo_session=anything' });
    const text = await res.text();
    assert.equal(res.status, 500);
    assert.deepEqual(JSON.parse(text), {
      error: { code: 'internal_error', message: 'Something went wrong.' },
    });
    assert.ok(!text.includes('disk on fire'), 'the cause stays in the log');
  });

  it('logs the cause with the request id and the 500 in the request line', async (t) => {
    const { broken, get, logged } = await startBrokenApp(t);
    broken.on = true;
    const res = await get('/api/app/me', { cookie: 'xaeo_session=anything' });
    await res.text();
    const requestId = res.headers.get('x-request-id');
    const failure = logged.find((entry) => entry.message === 'unhandled_error');
    assert.equal(failure.level, 'error');
    assert.equal(failure.fields.requestId, requestId);
    assert.match(failure.fields.error, /disk on fire/);
    const line = logged.find((entry) => entry.message === 'request');
    assert.equal(line.fields.status, 500);
    assert.equal(line.fields.requestId, requestId);
  });

  it('keeps answering after one request failed', async (t) => {
    const { broken, get } = await startBrokenApp(t);
    broken.on = true;
    await (await get('/api/app/me', { cookie: 'xaeo_session=anything' })).text();
    broken.on = false;
    const res = await get('/api/health');
    assert.equal(res.status, 200);
    assert.equal((await res.json()).status, 'ok');
  });
});
