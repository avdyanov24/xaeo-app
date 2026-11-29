import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { startTestServer } from '../helpers/server.js';

const sessionCookie = (res) => res.headers['set-cookie']?.[0]?.split(';')[0];

/** Signs up an owner, and a second person who is added to that workspace as a member. */
async function workspaceWithMember(t) {
  const { request, db } = await startTestServer(t);
  const owner = await request('POST', '/api/signup', {
    json: {
      name: 'Olive Owner',
      email: 'olive@brightline.example',
      password: 'a long sample password',
      workspaceName: 'Brightline Digital',
    },
  });
  const ownerCookie = sessionCookie(owner);
  const { workspace } = (await request('GET', '/api/app/me', { headers: { cookie: ownerCookie } }))
    .json;
  const other = await request('POST', '/api/signup', {
    json: {
      name: 'Max Member',
      email: 'max@brightline.example',
      password: 'a long sample password',
      workspaceName: 'Max own agency',
    },
  });
  const memberId = other.json.user.id;
  db.prepare('INSERT INTO memberships (workspace_id, user_id, role) VALUES (?, ?, ?)').run(
    workspace.id,
    memberId,
    'member',
  );
  // A fresh sign-in lands in the workspace the member joined first, so use it for the member's cookie.
  db.prepare('DELETE FROM memberships WHERE user_id = ? AND workspace_id <> ?').run(
    memberId,
    workspace.id,
  );
  const login = await request('POST', '/api/login', {
    json: { email: 'max@brightline.example', password: 'a long sample password' },
  });
  return { request, db, ownerCookie, memberCookie: sessionCookie(login), memberId };
}

describe('team API', () => {
  it('answers 401 without a session', async (t) => {
    const { request } = await startTestServer(t);
    for (const [method, path] of [
      ['GET', '/api/app/team'],
      ['POST', '/api/app/team/leave'],
      ['DELETE', '/api/app/team/members/1'],
      ['POST', '/api/app/invitations'],
      ['DELETE', '/api/app/invitations/1'],
    ]) {
      assert.equal((await request(method, path)).status, 401, `${method} ${path}`);
    }
  });

  it('lists members, and shows invitations to the owner only', async (t) => {
    const { request, ownerCookie, memberCookie } = await workspaceWithMember(t);
    const invite = await request('POST', '/api/app/invitations', {
      headers: { cookie: ownerCookie },
      json: { email: 'New@Example.com' },
    });
    assert.equal(invite.status, 201);
    assert.equal(invite.json.invitation.email, 'new@example.com');

    const asOwner = (await request('GET', '/api/app/team', { headers: { cookie: ownerCookie } }))
      .json;
    assert.deepEqual(
      asOwner.members.map((m) => [m.email, m.role, m.you]),
      [
        ['olive@brightline.example', 'owner', true],
        ['max@brightline.example', 'member', false],
      ],
    );
    assert.equal(asOwner.invitations.length, 1);
    const asMember = (await request('GET', '/api/app/team', { headers: { cookie: memberCookie } }))
      .json;
    assert.equal(asMember.members.length, 2);
    assert.deepEqual(asMember.invitations, []);
  });

  it('only an owner can invite, revoke or remove: a member gets 403', async (t) => {
    const { request, ownerCookie, memberCookie } = await workspaceWithMember(t);
    const invited = await request('POST', '/api/app/invitations', {
      headers: { cookie: ownerCookie },
      json: { email: 'new@example.com' },
    });
    const headers = { cookie: memberCookie };
    const attempts = [
      ['POST', '/api/app/invitations', { email: 'other@example.com' }],
      ['DELETE', `/api/app/invitations/${invited.json.invitation.id}`],
      ['DELETE', '/api/app/team/members/1'],
    ];
    for (const [method, path, json] of attempts)
      assert.equal((await request(method, path, { headers, json })).status, 403, path);
  });

  it('validates the invitation and refuses duplicates', async (t) => {
    const { request, ownerCookie } = await workspaceWithMember(t);
    const headers = { cookie: ownerCookie };
    const bad = await request('POST', '/api/app/invitations', {
      headers,
      json: { email: 'not-an-email', role: 'boss' },
    });
    assert.equal(bad.status, 422);
    assert.equal(
      (
        await request('POST', '/api/app/invitations', {
          headers,
          json: { email: 'MAX@brightline.example' },
        })
      ).status,
      409,
    );
    const body = { email: 'new@example.com' };
    assert.equal(
      (await request('POST', '/api/app/invitations', { headers, json: body })).status,
      201,
    );
    assert.equal(
      (await request('POST', '/api/app/invitations', { headers, json: body })).status,
      409,
    );
  });

  it('revokes an invitation once', async (t) => {
    const { request, ownerCookie } = await workspaceWithMember(t);
    const headers = { cookie: ownerCookie };
    const created = await request('POST', '/api/app/invitations', {
      headers,
      json: { email: 'new@example.com' },
    });
    const path = `/api/app/invitations/${created.json.invitation.id}`;
    assert.equal((await request('DELETE', path, { headers })).status, 200);
    assert.equal((await request('DELETE', path, { headers })).status, 404);
  });

  it('removing a member ends their session for the workspace', async (t) => {
    const { request, ownerCookie, memberCookie, memberId } = await workspaceWithMember(t);
    const res = await request('DELETE', `/api/app/team/members/${memberId}`, {
      headers: { cookie: ownerCookie },
    });
    assert.equal(res.status, 200);
    assert.equal(
      (await request('GET', '/api/app/team', { headers: { cookie: memberCookie } })).status,
      401,
    );
    const again = await request('DELETE', `/api/app/team/members/${memberId}`, {
      headers: { cookie: ownerCookie },
    });
    assert.equal(again.status, 404);
  });

  it('a member can leave, and the last owner cannot', async (t) => {
    const { request, ownerCookie, memberCookie } = await workspaceWithMember(t);
    const stuck = await request('POST', '/api/app/team/leave', {
      headers: { cookie: ownerCookie },
    });
    assert.equal(stuck.status, 409);
    const left = await request('POST', '/api/app/team/leave', {
      headers: { cookie: memberCookie },
    });
    assert.equal(left.status, 200);
    const team = (await request('GET', '/api/app/team', { headers: { cookie: ownerCookie } })).json;
    assert.equal(team.members.length, 1);
    // They can sign in again and land in a workspace of their own.
    const login = await request('POST', '/api/login', {
      json: { email: 'max@brightline.example', password: 'a long sample password' },
    });
    assert.equal(login.status, 200);
  });
});
