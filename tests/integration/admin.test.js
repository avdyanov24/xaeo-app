import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { startTestServer } from '../helpers/server.js';

const sessionCookie = (res) => res.headers['set-cookie']?.[0]?.split(';')[0];

/** A server with an administrator, an ordinary agency owner and their workspace. */
async function adminAndOwner(t) {
  const { request, db } = await startTestServer(t);
  const signup = (name, email, workspaceName) =>
    request('POST', '/api/signup', {
      json: { name, email, password: 'a long sample password', workspaceName },
    });
  const adminRes = await signup('Ada Admin', 'ada@xaeo.test', 'Xaeo admin');
  db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(adminRes.json.user.id);
  const ownerRes = await signup('Olive Owner', 'olive@brightline.test', 'Brightline Digital');
  const { workspace } = (
    await request('GET', '/api/app/me', { headers: { cookie: sessionCookie(ownerRes) } })
  ).json;
  return {
    request,
    db,
    adminCookie: sessionCookie(adminRes),
    ownerCookie: sessionCookie(ownerRes),
    workspaceId: workspace.id,
  };
}

const ROUTES = [
  ['GET', '/api/admin/users'],
  ['GET', '/api/admin/workspaces'],
  ['GET', '/api/admin/workspaces/1'],
  ['GET', '/api/admin/invites'],
  ['POST', '/api/admin/invites'],
];

describe('admin API', () => {
  it('answers 401 without a session', async (t) => {
    const { request } = await startTestServer(t);
    for (const [method, path] of ROUTES) {
      assert.equal((await request(method, path)).status, 401, `${method} ${path}`);
    }
  });

  it('answers 403 to a signed-in user who is not an administrator', async (t) => {
    const { request, ownerCookie } = await adminAndOwner(t);
    for (const [method, path] of ROUTES) {
      const res = await request(method, path, { headers: { cookie: ownerCookie } });
      assert.equal(res.status, 403, `${method} ${path}`);
      assert.equal(res.json.error.code, 'forbidden');
    }
  });

  it('lists accounts without any password data', async (t) => {
    const { request, adminCookie } = await adminAndOwner(t);
    const res = await request('GET', '/api/admin/users', { headers: { cookie: adminCookie } });
    assert.equal(res.status, 200);
    assert.deepEqual(
      res.json.users.map((u) => [u.email, u.role, u.workspaceName]),
      [
        ['ada@xaeo.test', 'admin', 'Xaeo admin'],
        ['olive@brightline.test', 'user', 'Brightline Digital'],
      ],
    );
    assert.doesNotMatch(res.body, /password/i);
  });

  it('lists workspaces with their member and client counts', async (t) => {
    const { request, adminCookie, ownerCookie } = await adminAndOwner(t);
    await request('POST', '/api/app/sample', { headers: { cookie: ownerCookie } });
    const res = await request('GET', '/api/admin/workspaces', {
      headers: { cookie: adminCookie },
    });
    assert.equal(res.status, 200);
    const brightline = res.json.workspaces.find((w) => w.name === 'Brightline Digital');
    assert.equal(brightline.memberCount, 1);
    assert.equal(brightline.clientCount, 1);
    assert.equal(brightline.deletionExecuteAfter, null);
  });

  it('shows one workspace with its members, and 404 for an unknown or malformed id', async (t) => {
    const { request, adminCookie, workspaceId } = await adminAndOwner(t);
    const headers = { cookie: adminCookie };
    const res = await request('GET', `/api/admin/workspaces/${workspaceId}`, { headers });
    assert.equal(res.status, 200);
    assert.equal(res.json.workspace.name, 'Brightline Digital');
    assert.deepEqual(
      res.json.workspace.members.map((m) => [m.email, m.role]),
      [['olive@brightline.test', 'owner']],
    );
    assert.equal((await request('GET', '/api/admin/workspaces/999', { headers })).status, 404);
    assert.equal((await request('GET', '/api/admin/workspaces/abc', { headers })).status, 404);
  });

  it('creates an invitation in any workspace and lists it', async (t) => {
    const { request, adminCookie, ownerCookie, workspaceId } = await adminAndOwner(t);
    const headers = { cookie: adminCookie };
    const created = await request('POST', '/api/admin/invites', {
      headers,
      json: { workspaceId, email: 'New@Example.com', role: 'owner' },
    });
    assert.equal(created.status, 201);
    assert.equal(created.json.invitation.email, 'new@example.com');
    assert.equal(created.json.invitation.workspaceName, 'Brightline Digital');

    const list = await request('GET', '/api/admin/invites', { headers });
    assert.deepEqual(
      list.json.invitations.map((i) => [i.workspaceName, i.email, i.role]),
      [['Brightline Digital', 'new@example.com', 'owner']],
    );
    // The workspace's owner sees the same offer on the team page.
    const team = await request('GET', '/api/app/team', { headers: { cookie: ownerCookie } });
    assert.equal(team.json.invitations.length, 1);
  });

  it('refuses a second open invitation, a current member and an unknown workspace', async (t) => {
    const { request, adminCookie, workspaceId } = await adminAndOwner(t);
    const headers = { cookie: adminCookie };
    const invite = (json) => request('POST', '/api/admin/invites', { headers, json });
    assert.equal((await invite({ workspaceId, email: 'a@example.test' })).status, 201);
    assert.equal((await invite({ workspaceId, email: 'A@example.test' })).status, 409);
    assert.equal((await invite({ workspaceId, email: 'olive@brightline.test' })).status, 409);
    assert.equal((await invite({ workspaceId: 999, email: 'b@example.test' })).status, 404);
  });

  it('validates the invitation body', async (t) => {
    const { request, adminCookie, workspaceId } = await adminAndOwner(t);
    const res = await request('POST', '/api/admin/invites', {
      headers: { cookie: adminCookie },
      json: { workspaceId, email: 'not-an-email', role: 'boss' },
    });
    assert.equal(res.status, 422);
    assert.deepEqual(res.json.error.issues.map((i) => i.field).sort(), ['email', 'role']);
  });
});
