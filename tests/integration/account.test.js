import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { startTestServer } from '../helpers/server.js';

const SIGNUP = {
  name: 'Alex Morgan',
  email: 'alex@brightline.example',
  password: 'a long sample password',
  workspaceName: 'Brightline Digital',
};
const NEW_PASSWORD = 'another long sample password';

const sessionCookie = (res) => res.headers['set-cookie']?.[0]?.split(';')[0];

/** Signs up, then signs in a second time so the user has two sessions. */
async function twoSessions(request) {
  const first = sessionCookie(await request('POST', '/api/signup', { json: SIGNUP }));
  const login = await request('POST', '/api/login', {
    json: { email: SIGNUP.email, password: SIGNUP.password },
  });
  // Logging in again replaces the cookie sent with it, so send none to keep `first` alive.
  return { first, second: sessionCookie(login) };
}

describe('account API', () => {
  it('both endpoints answer 401 without a session', async (t) => {
    const { request } = await startTestServer(t);
    for (const path of ['/api/account/password', '/api/account/sessions/revoke-others']) {
      const res = await request('POST', path, { json: {} });
      assert.equal(res.status, 401, path);
    }
  });

  it('changing the password ends other sessions and the old password stops working', async (t) => {
    const { request } = await startTestServer(t);
    const { first, second } = await twoSessions(request);
    const res = await request('POST', '/api/account/password', {
      headers: { cookie: second },
      json: { currentPassword: SIGNUP.password, newPassword: NEW_PASSWORD },
    });
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, { otherSessionsEnded: 1 });
    assert.equal(
      (await request('GET', '/api/session', { headers: { cookie: first } })).status,
      401,
    );
    assert.equal(
      (await request('GET', '/api/session', { headers: { cookie: second } })).status,
      200,
    );
    const old = await request('POST', '/api/login', {
      json: { email: SIGNUP.email, password: SIGNUP.password },
    });
    assert.equal(old.status, 401);
    const fresh = await request('POST', '/api/login', {
      json: { email: SIGNUP.email, password: NEW_PASSWORD },
    });
    assert.equal(fresh.status, 200);
  });

  it('rejects a wrong current password and a bad new one with 422', async (t) => {
    const { request } = await startTestServer(t);
    const { second } = await twoSessions(request);
    const wrong = await request('POST', '/api/account/password', {
      headers: { cookie: second },
      json: { currentPassword: 'not the password', newPassword: NEW_PASSWORD },
    });
    assert.equal(wrong.status, 422);
    assert.deepEqual(wrong.json.error.issues, [
      { field: 'currentPassword', message: 'is incorrect' },
    ]);
    const short = await request('POST', '/api/account/password', {
      headers: { cookie: second },
      json: { currentPassword: SIGNUP.password, newPassword: 'short' },
    });
    assert.equal(short.status, 422);
    assert.deepEqual(short.json.error.issues, [
      { field: 'newPassword', message: 'must be at least 10 characters' },
    ]);
  });

  it('slows down guessing the current password', async (t) => {
    const { request } = await startTestServer(t);
    const { second } = await twoSessions(request);
    const attempt = () =>
      request('POST', '/api/account/password', {
        headers: { cookie: second },
        json: { currentPassword: 'not the password', newPassword: NEW_PASSWORD },
      });
    for (let i = 0; i < 5; i += 1) assert.equal((await attempt()).status, 422);
    const blocked = await attempt();
    assert.equal(blocked.status, 429);
    assert.ok(blocked.headers['retry-after']);
  });

  it('revoke-others keeps the calling session', async (t) => {
    const { request } = await startTestServer(t);
    const { first, second } = await twoSessions(request);
    const res = await request('POST', '/api/account/sessions/revoke-others', {
      headers: { cookie: second },
    });
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, { ended: 1 });
    assert.equal(
      (await request('GET', '/api/session', { headers: { cookie: first } })).status,
      401,
    );
    assert.equal(
      (await request('GET', '/api/session', { headers: { cookie: second } })).status,
      200,
    );
  });
});
