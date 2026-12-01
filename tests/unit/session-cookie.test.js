import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createSessionHttp, SESSION_COOKIE } from '../../src/server/http/session.js';

const NOW = Date.parse('2026-12-01T12:00:00.000Z');

const httpFor = (secureCookies) =>
  createSessionHttp({ auth: { getSession: () => null }, config: { secureCookies } });

/** A response double that records the headers set on it. */
const fakeRes = () => {
  const headers = {};
  return { headers, setHeader: (name, value) => (headers[name] = value) };
};

describe('session cookie', () => {
  it('readToken returns the session cookie among others, or undefined', () => {
    const http = httpFor(false);
    const req = (cookie) => ({ headers: cookie === undefined ? {} : { cookie } });
    assert.equal(http.readToken(req(`theme=dark; ${SESSION_COOKIE}=abc123; lang=en`)), 'abc123');
    assert.equal(http.readToken(req('theme=dark')), undefined);
    assert.equal(http.readToken(req(undefined)), undefined);
  });

  it('setSessionCookie sets an HttpOnly, SameSite=Lax cookie that lasts until the session expires', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: NOW });
    const res = fakeRes();
    httpFor(false).setSessionCookie(res, {
      token: 'abc123',
      expiresAt: new Date(NOW + 3600 * 1000).toISOString(),
    });
    const cookie = res.headers['Set-Cookie'];
    assert.ok(cookie.startsWith(`${SESSION_COOKIE}=abc123;`));
    assert.match(cookie, /; HttpOnly/);
    assert.match(cookie, /; SameSite=Lax/);
    assert.match(cookie, /; Max-Age=3600(;|$)/);
    assert.doesNotMatch(cookie, /Secure/);
  });

  it('adds Secure only when the config asks for secure cookies', () => {
    const session = { token: 'abc123', expiresAt: new Date(Date.now() + 60_000).toISOString() };
    const plain = fakeRes();
    const secure = fakeRes();
    httpFor(false).setSessionCookie(plain, session);
    httpFor(true).setSessionCookie(secure, session);
    assert.doesNotMatch(plain.headers['Set-Cookie'], /Secure/);
    assert.match(secure.headers['Set-Cookie'], /; Secure/);
  });

  it('clearSessionCookie empties the value and expires it at once, keeping the same flags', () => {
    const res = fakeRes();
    httpFor(true).clearSessionCookie(res);
    const cookie = res.headers['Set-Cookie'];
    assert.ok(cookie.startsWith(`${SESSION_COOKIE}=;`));
    assert.match(cookie, /; Max-Age=0(;|$)/);
    assert.match(cookie, /; HttpOnly/);
    assert.match(cookie, /; Secure/);
  });
});
