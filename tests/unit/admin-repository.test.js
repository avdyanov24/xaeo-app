import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { openDatabase } from '../../src/server/db/database.js';
import * as admin from '../../src/server/repositories/admin-repository.js';
import * as team from '../../src/server/repositories/team-repository.js';
import * as users from '../../src/server/repositories/user-repository.js';
import * as workspaces from '../../src/server/repositories/workspace-repository.js';

let db;
let brightline;
let second;
let olive;
let max;

const addUser = (email, name) => users.insertUser(db, { email, name, passwordHash: 'x' });
const addClient = (workspaceId, name, archived = false) =>
  db
    .prepare('INSERT INTO clients (workspace_id, name, domain, archived_at) VALUES (?, ?, ?, ?)')
    .run(
      workspaceId,
      name,
      `${name.toLowerCase()}.example`,
      archived ? '2026-11-01T00:00:00Z' : null,
    );

beforeEach(() => {
  db = openDatabase(':memory:');
  brightline = workspaces.insertWorkspace(db, 'Brightline Digital');
  second = workspaces.insertWorkspace(db, 'Second Agency');
  olive = addUser('olive@brightline.test', 'Olive Owner');
  max = addUser('max@brightline.test', 'Max Member');
  workspaces.insertMembership(db, { workspaceId: brightline, userId: olive, role: 'owner' });
  workspaces.insertMembership(db, { workspaceId: brightline, userId: max, role: 'member' });
  workspaces.insertMembership(db, { workspaceId: second, userId: max, role: 'member' });
});

describe('admin repository', () => {
  it('lists every account with its workspace count and first workspace', () => {
    const list = admin.listUsers(db);
    assert.deepEqual(
      list.map((u) => [u.email, u.workspaceCount, u.workspaceName]),
      [
        ['olive@brightline.test', 1, 'Brightline Digital'],
        ['max@brightline.test', 2, 'Brightline Digital'],
      ],
    );
    assert.equal('passwordHash' in list[0], false);
  });

  it('shows an account that belongs to no workspace with a null workspace name', () => {
    addUser('lone@example.test', 'Lone User');
    const lone = admin.listUsers(db).find((u) => u.email === 'lone@example.test');
    assert.equal(lone.workspaceCount, 0);
    assert.equal(lone.workspaceName, null);
  });

  it('counts members and clients that are not archived for each workspace', () => {
    addClient(brightline, 'Alpha');
    addClient(brightline, 'Beta', true);
    addClient(second, 'Gamma');
    assert.deepEqual(
      admin.listWorkspaces(db).map((w) => [w.name, w.memberCount, w.clientCount]),
      [
        ['Brightline Digital', 2, 1],
        ['Second Agency', 1, 1],
      ],
    );
  });

  it('finds one workspace by id and reports a pending deletion', () => {
    workspaces.setDeletion(db, second, {
      requestedAt: '2026-11-20T00:00:00Z',
      executeAfter: '2026-12-20T00:00:00Z',
    });
    assert.equal(admin.findWorkspace(db, second).deletionExecuteAfter, '2026-12-20T00:00:00Z');
    assert.equal(admin.findWorkspace(db, brightline).deletionExecuteAfter, null);
    assert.equal(admin.findWorkspace(db, 999), undefined);
  });

  it('lists the open invitations of every workspace, newest first', () => {
    team.insertInvitation(db, {
      workspaceId: brightline,
      email: 'a@example.test',
      role: 'member',
      invitedBy: olive,
    });
    team.insertInvitation(db, {
      workspaceId: second,
      email: 'b@example.test',
      role: 'owner',
      invitedBy: null,
    });
    assert.deepEqual(
      admin.listInvitations(db).map((i) => [i.workspaceName, i.email, i.role]),
      [
        ['Second Agency', 'b@example.test', 'owner'],
        ['Brightline Digital', 'a@example.test', 'member'],
      ],
    );
  });
});
