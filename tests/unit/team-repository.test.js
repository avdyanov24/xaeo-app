import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { openDatabase } from '../../src/server/db/database.js';
import * as team from '../../src/server/repositories/team-repository.js';
import * as users from '../../src/server/repositories/user-repository.js';
import * as workspaces from '../../src/server/repositories/workspace-repository.js';

let db;
let ws;
let other;
let owner;
let member;

const addUser = (email, name) => users.insertUser(db, { email, name, passwordHash: 'x' });

beforeEach(() => {
  db = openDatabase(':memory:');
  ws = workspaces.insertWorkspace(db, 'Mine');
  other = workspaces.insertWorkspace(db, 'Theirs');
  owner = addUser('owner@mine.test', 'Olive Owner');
  member = addUser('member@mine.test', 'Max Member');
  workspaces.insertMembership(db, { workspaceId: ws, userId: member, role: 'member' });
  workspaces.insertMembership(db, { workspaceId: ws, userId: owner, role: 'owner' });
});

describe('team repository: members', () => {
  it('lists owners first and only the people in that workspace', () => {
    const stranger = addUser('stranger@theirs.test', 'Sam Stranger');
    workspaces.insertMembership(db, { workspaceId: other, userId: stranger, role: 'owner' });
    const list = team.listMembers(db, ws);
    assert.deepEqual(
      list.map((m) => [m.email, m.role]),
      [
        ['owner@mine.test', 'owner'],
        ['member@mine.test', 'member'],
      ],
    );
  });

  it('finds a member by id or by email in any letter case, only inside the workspace', () => {
    assert.equal(team.findMember(db, ws, member).name, 'Max Member');
    assert.equal(team.findMemberByEmail(db, ws, 'MEMBER@mine.test').userId, member);
    assert.equal(team.findMember(db, other, member), undefined);
    assert.equal(team.findMemberByEmail(db, other, 'member@mine.test'), undefined);
  });

  it('counts owners and removes a membership once', () => {
    assert.equal(team.countOwners(db, ws), 1);
    assert.equal(team.deleteMembership(db, ws, member), true);
    assert.equal(team.deleteMembership(db, ws, member), false);
    assert.equal(team.countMemberships(db, member), 0);
    assert.equal(team.countMemberships(db, owner), 1);
  });

  it('does not remove a member through another workspace', () => {
    assert.equal(team.deleteMembership(db, other, member), false);
    assert.ok(team.findMember(db, ws, member));
  });
});

describe('team repository: invitations', () => {
  it('stores an invitation and lists the newest first', () => {
    const first = team.insertInvitation(db, {
      workspaceId: ws,
      email: 'a@x.test',
      role: 'member',
      invitedBy: owner,
    });
    const second = team.insertInvitation(db, {
      workspaceId: ws,
      email: 'b@x.test',
      role: 'owner',
      invitedBy: owner,
    });
    assert.deepEqual(
      team.listInvitations(db, ws).map((i) => i.id),
      [second, first],
    );
    assert.equal(team.findInvitation(db, ws, second).role, 'owner');
  });

  it('allows one open invitation per address in a workspace, ignoring letter case on lookup', () => {
    team.insertInvitation(db, {
      workspaceId: ws,
      email: 'a@x.test',
      role: 'member',
      invitedBy: owner,
    });
    assert.throws(() =>
      team.insertInvitation(db, {
        workspaceId: ws,
        email: 'a@x.test',
        role: 'member',
        invitedBy: owner,
      }),
    );
    assert.ok(team.findInvitationByEmail(db, ws, 'A@X.test'));
    // The same address can be invited to a different workspace.
    team.insertInvitation(db, {
      workspaceId: other,
      email: 'a@x.test',
      role: 'member',
      invitedBy: null,
    });
  });

  it('never reads or removes an invitation through another workspace', () => {
    const id = team.insertInvitation(db, {
      workspaceId: ws,
      email: 'a@x.test',
      role: 'member',
      invitedBy: owner,
    });
    assert.equal(team.findInvitation(db, other, id), undefined);
    assert.equal(team.deleteInvitation(db, other, id), false);
    assert.equal(team.deleteInvitation(db, ws, id), true);
    assert.deepEqual(team.listInvitations(db, ws), []);
  });
});
