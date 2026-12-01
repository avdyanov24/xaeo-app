import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { openDatabase } from '../../src/server/db/database.js';
import * as users from '../../src/server/repositories/user-repository.js';
import * as workspaces from '../../src/server/repositories/workspace-repository.js';
import { createAdminService } from '../../src/server/services/admin-service.js';
import { createTeamService } from '../../src/server/services/team-service.js';

let db;
let service;
let ws;
let admin;
let owner;

const addUser = (email, name) => users.insertUser(db, { email, name, passwordHash: 'x' });
const rejectsWith = (fn, status) =>
  assert.throws(fn, (error) => error.status === status, `expected a ${status}`);

beforeEach(() => {
  db = openDatabase(':memory:');
  service = createAdminService({ db, teamService: createTeamService({ db }) });
  ws = workspaces.insertWorkspace(db, 'Brightline Digital');
  admin = addUser('admin@brightline.test', 'Ada Admin');
  owner = addUser('owner@brightline.test', 'Olive Owner');
  workspaces.insertMembership(db, { workspaceId: ws, userId: owner, role: 'owner' });
});

describe('admin service: workspace detail', () => {
  it('returns the workspace with its members and open invitations', () => {
    service.invite({ workspaceId: ws, email: 'new@x.test', role: 'member' }, admin);
    const detail = service.workspaceDetail(ws);
    assert.equal(detail.name, 'Brightline Digital');
    assert.equal(detail.memberCount, 1);
    assert.deepEqual(
      detail.members.map((m) => m.userId),
      [owner],
    );
    assert.deepEqual(
      detail.invitations.map((i) => i.email),
      ['new@x.test'],
    );
  });

  it('answers 404 for a workspace that does not exist', () => {
    rejectsWith(() => service.workspaceDetail(9999), 404);
  });
});

describe('admin service: invitations', () => {
  it('names the workspace on the invitation it creates', () => {
    const invitation = service.invite({ workspaceId: ws, email: 'New@X.test' }, admin);
    assert.equal(invitation.email, 'new@x.test');
    assert.equal(invitation.role, 'member');
    assert.equal(invitation.workspaceId, ws);
    assert.equal(invitation.workspaceName, 'Brightline Digital');
    assert.equal(invitation.invitedBy, admin);
  });

  it('answers 404 for an unknown workspace before it checks the address', () => {
    rejectsWith(() => service.invite({ workspaceId: 9999, email: 'new@x.test' }, admin), 404);
  });

  it('answers 409 for a current member and for a second open invitation', () => {
    rejectsWith(
      () => service.invite({ workspaceId: ws, email: 'OWNER@brightline.test' }, admin),
      409,
    );
    service.invite({ workspaceId: ws, email: 'new@x.test' }, admin);
    rejectsWith(() => service.invite({ workspaceId: ws, email: 'new@x.test' }, admin), 409);
  });

  it('lists the open invitations of every workspace, newest first', () => {
    const other = workspaces.insertWorkspace(db, 'Second Agency');
    service.invite({ workspaceId: ws, email: 'first@x.test' }, admin);
    service.invite({ workspaceId: other, email: 'second@x.test' }, admin);
    const rows = service.listInvitations();
    assert.deepEqual(
      rows.map((row) => [row.email, row.workspaceName]),
      [
        ['second@x.test', 'Second Agency'],
        ['first@x.test', 'Brightline Digital'],
      ],
    );
  });
});

describe('admin service: listings', () => {
  it('counts members and workspaces for each account', () => {
    const rows = service.listUsers();
    const byEmail = Object.fromEntries(rows.map((row) => [row.email, row]));
    assert.equal(byEmail['owner@brightline.test'].workspaceCount, 1);
    assert.equal(byEmail['owner@brightline.test'].workspaceName, 'Brightline Digital');
    assert.equal(byEmail['admin@brightline.test'].workspaceCount, 0);
    assert.equal(byEmail['admin@brightline.test'].workspaceName, null);
  });

  it('counts members and leaves the deletion date empty for a live workspace', () => {
    const [row] = service.listWorkspaces();
    assert.equal(row.memberCount, 1);
    assert.equal(row.clientCount, 0);
    assert.equal(row.deletionExecuteAfter, null);
  });
});
