import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { openDatabase } from '../../src/server/db/database.js';
import * as team from '../../src/server/repositories/team-repository.js';
import * as users from '../../src/server/repositories/user-repository.js';
import * as workspaces from '../../src/server/repositories/workspace-repository.js';
import { createTeamService } from '../../src/server/services/team-service.js';

let db;
let service;
let ws;
let owner;
let member;

const addUser = (email, name) => users.insertUser(db, { email, name, passwordHash: 'x' });
const rejectsWith = (fn, status) =>
  assert.throws(fn, (error) => error.status === status, `expected a ${status}`);

beforeEach(() => {
  db = openDatabase(':memory:');
  service = createTeamService({ db });
  ws = workspaces.insertWorkspace(db, 'Mine');
  owner = addUser('owner@mine.test', 'Olive Owner');
  member = addUser('member@mine.test', 'Max Member');
  workspaces.insertMembership(db, { workspaceId: ws, userId: owner, role: 'owner' });
  workspaces.insertMembership(db, { workspaceId: ws, userId: member, role: 'member' });
});

describe('team service: list', () => {
  it('marks the caller and shows invitations to owners only', () => {
    service.invite(ws, { email: 'new@x.test' }, owner);
    const asOwner = service.list(ws, { userId: owner, role: 'owner' });
    assert.deepEqual(
      asOwner.members.map((m) => [m.userId, m.you]),
      [
        [owner, true],
        [member, false],
      ],
    );
    assert.equal(asOwner.invitations.length, 1);
    assert.deepEqual(service.list(ws, { userId: member, role: 'member' }).invitations, []);
  });
});

describe('team service: invitations', () => {
  it('stores the address in lower case and defaults to the member role', () => {
    const invitation = service.invite(ws, { email: 'New.Person@X.test' }, owner);
    assert.equal(invitation.email, 'new.person@x.test');
    assert.equal(invitation.role, 'member');
    assert.equal(invitation.invitedBy, owner);
  });

  it('refuses a current member and a second open invitation, in any letter case', () => {
    rejectsWith(() => service.invite(ws, { email: 'MEMBER@mine.test' }, owner), 409);
    service.invite(ws, { email: 'new@x.test' }, owner);
    rejectsWith(() => service.invite(ws, { email: 'NEW@x.test' }, owner), 409);
  });

  it('revokes an invitation once and answers 404 afterwards', () => {
    const { id } = service.invite(ws, { email: 'new@x.test' }, owner);
    service.revokeInvitation(ws, id);
    rejectsWith(() => service.revokeInvitation(ws, id), 404);
  });
});

describe('team service: removing people', () => {
  it('gives a removed member a workspace of their own so they can still sign in', () => {
    service.removeMember(ws, member);
    assert.equal(team.findMember(db, ws, member), undefined);
    const own = workspaces.findDefaultMembership(db, member);
    assert.equal(own.role, 'owner');
    assert.notEqual(own.workspaceId, ws);
  });

  it('does not create another workspace for someone who belongs to one already', () => {
    const second = workspaces.insertWorkspace(db, 'Other');
    workspaces.insertMembership(db, { workspaceId: second, userId: member, role: 'member' });
    service.removeMember(ws, member);
    assert.equal(team.countMemberships(db, member), 1);
  });

  it('keeps the last owner and lets an owner go once there is another', () => {
    rejectsWith(() => service.removeMember(ws, owner), 409);
    db.prepare("UPDATE memberships SET role = 'owner' WHERE user_id = ?").run(member);
    service.removeMember(ws, owner);
    assert.equal(team.countOwners(db, ws), 1);
  });

  it('answers 404 for someone who is not in this workspace', () => {
    const stranger = addUser('stranger@x.test', 'Sam Stranger');
    rejectsWith(() => service.removeMember(ws, stranger), 404);
  });
});
