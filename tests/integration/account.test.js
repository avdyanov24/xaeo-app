import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { openDatabase } from '../../src/server/db/database.js';
import * as workspaces from '../../src/server/repositories/workspace-repository.js';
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

/** An owner and a member of the same workspace; the member's own workspace is removed. */
async function workspaceWithMember(t) {
  const { request, db } = await startTestServer(t);
  const owner = await request('POST', '/api/signup', { json: SIGNUP });
  const ownerCookie = sessionCookie(owner);
  const { workspace } = (await request('GET', '/api/app/me', { headers: { cookie: ownerCookie } }))
    .json;
  const other = await request('POST', '/api/signup', {
    json: {
      name: 'Max Member',
      email: 'max@brightline.example',
      password: SIGNUP.password,
      workspaceName: 'Max own agency',
    },
  });
  const memberId = other.json.user.id;
  db.prepare('INSERT INTO memberships (workspace_id, user_id, role) VALUES (?, ?, ?)').run(
    workspace.id,
    memberId,
    'member',
  );
  db.prepare('DELETE FROM memberships WHERE user_id = ? AND workspace_id <> ?').run(
    memberId,
    workspace.id,
  );
  const login = await request('POST', '/api/login', {
    json: { email: 'max@brightline.example', password: SIGNUP.password },
  });
  return { request, db, ownerCookie, memberCookie: sessionCookie(login) };
}

describe('account API', () => {
  it('every endpoint answers 401 without a session', async (t) => {
    const { request } = await startTestServer(t);
    for (const [method, path] of [
      ['POST', '/api/account/password'],
      ['POST', '/api/account/sessions/revoke-others'],
      ['GET', '/api/account/export'],
      ['GET', '/api/account/deletion'],
      ['POST', '/api/account/deletion-request'],
      ['POST', '/api/account/deletion-cancel'],
    ]) {
      const res = await request(method, path, { json: method === 'POST' ? {} : undefined });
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

  it('the owner downloads the workspace and a member gets 403', async (t) => {
    const { request, ownerCookie, memberCookie } = await workspaceWithMember(t);
    const res = await request('GET', '/api/account/export', { headers: { cookie: ownerCookie } });
    assert.equal(res.status, 200);
    assert.match(res.headers['content-disposition'], /attachment/);
    assert.equal(res.json.workspace.name, 'Brightline Digital');
    const denied = await request('GET', '/api/account/export', {
      headers: { cookie: memberCookie },
    });
    assert.equal(denied.status, 403);
  });

  it('workspace deletion is asked, kept on repeat, cancelled, and owner only', async (t) => {
    const { request, db, ownerCookie, memberCookie } = await workspaceWithMember(t);
    const call = (method, path, cookie = ownerCookie) =>
      request(method, `/api/account/${path}`, { headers: { cookie } });
    assert.deepEqual((await call('GET', 'deletion')).json, { deletion: null });

    const asked = await call('POST', 'deletion-request');
    assert.equal(asked.status, 200);
    const { requestedAt, executeAfter } = asked.json.deletion;
    assert.ok(Date.parse(executeAfter) > Date.parse(requestedAt));
    assert.deepEqual((await call('POST', 'deletion-request')).json.deletion, asked.json.deletion);
    assert.deepEqual((await call('GET', 'deletion')).json.deletion, asked.json.deletion);
    // The workspace is still there and usable while the grace period runs.
    assert.equal(
      db.prepare('SELECT COUNT(*) AS n FROM workspaces WHERE name = ?').get('Brightline Digital').n,
      1,
    );

    for (const [method, path] of [
      ['GET', 'deletion'],
      ['POST', 'deletion-request'],
      ['POST', 'deletion-cancel'],
    ]) {
      assert.equal((await call(method, path, memberCookie)).status, 403, path);
    }

    assert.deepEqual((await call('POST', 'deletion-cancel')).json, { deletion: null });
    assert.deepEqual((await call('POST', 'deletion-cancel')).json, { deletion: null });
    assert.deepEqual((await call('GET', 'deletion')).json, { deletion: null });
  });

  it('deletes a workspace whose grace period ended when the server starts', async (t) => {
    const db = openDatabase(':memory:');
    const due = workspaces.insertWorkspace(db, 'Past due');
    const kept = workspaces.insertWorkspace(db, 'Still here');
    workspaces.setDeletion(db, due, {
      requestedAt: '2026-01-01T00:00:00.000Z',
      executeAfter: '2026-01-08T00:00:00.000Z',
    });
    workspaces.setDeletion(db, kept, {
      requestedAt: '2999-01-01T00:00:00.000Z',
      executeAfter: '2999-01-08T00:00:00.000Z',
    });
    await startTestServer(t, {}, { db });
    const names = db
      .prepare('SELECT name FROM workspaces')
      .all()
      .map((row) => row.name);
    assert.deepEqual(names, ['Still here']);
  });
});
