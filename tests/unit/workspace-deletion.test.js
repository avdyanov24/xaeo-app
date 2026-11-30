import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { openDatabase } from '../../src/server/db/database.js';
import * as users from '../../src/server/repositories/user-repository.js';
import * as workspaces from '../../src/server/repositories/workspace-repository.js';
import {
  createLifecycleService,
  GRACE_PERIOD_MS,
} from '../../src/server/services/lifecycle-service.js';

const T0 = Date.parse('2026-11-30T10:00:00Z');

let db;
let ws;
let clock;
let lifecycle;

const addUser = (email) => users.insertUser(db, { email, name: email, passwordHash: 'x' });

beforeEach(() => {
  db = openDatabase(':memory:');
  ws = workspaces.insertWorkspace(db, 'Mine');
  clock = T0;
  lifecycle = createLifecycleService({ db, now: () => clock });
});

describe('workspace deletion', () => {
  it('has nothing pending to begin with', () => {
    assert.deepEqual(lifecycle.getWorkspaceDeletion(ws), { deletion: null });
  });

  it('schedules the deletion one grace period ahead', () => {
    const { deletion } = lifecycle.requestWorkspaceDeletion(ws);
    assert.equal(deletion.requestedAt, new Date(T0).toISOString());
    assert.equal(deletion.executeAfter, new Date(T0 + GRACE_PERIOD_MS).toISOString());
    assert.deepEqual(lifecycle.getWorkspaceDeletion(ws), { deletion });
  });

  it('keeps the first date when asked again', () => {
    const first = lifecycle.requestWorkspaceDeletion(ws);
    clock += 60 * 60 * 1000;
    assert.deepEqual(lifecycle.requestWorkspaceDeletion(ws), first);
  });

  it('cancels, and cancelling twice is safe', () => {
    lifecycle.requestWorkspaceDeletion(ws);
    assert.deepEqual(lifecycle.cancelWorkspaceDeletion(ws), { deletion: null });
    assert.deepEqual(lifecycle.cancelWorkspaceDeletion(ws), { deletion: null });
    assert.deepEqual(lifecycle.getWorkspaceDeletion(ws), { deletion: null });
  });

  it('only changes the workspace it was asked about', () => {
    const other = workspaces.insertWorkspace(db, 'Theirs');
    lifecycle.requestWorkspaceDeletion(ws);
    assert.deepEqual(lifecycle.getWorkspaceDeletion(other), { deletion: null });
  });

  it('does not purge before the grace period ends', () => {
    lifecycle.requestWorkspaceDeletion(ws);
    clock += GRACE_PERIOD_MS - 1;
    assert.equal(lifecycle.purgeDueWorkspaces(), 0);
    assert.ok(workspaces.findWorkspaceSettings(db, ws));
  });

  it('purges a due workspace and the accounts that belonged to nothing else', () => {
    const only = addUser('only@brightline.test');
    const shared = addUser('shared@brightline.test');
    const other = workspaces.insertWorkspace(db, 'Theirs');
    workspaces.insertMembership(db, { workspaceId: ws, userId: only, role: 'owner' });
    workspaces.insertMembership(db, { workspaceId: ws, userId: shared, role: 'member' });
    workspaces.insertMembership(db, { workspaceId: other, userId: shared, role: 'owner' });

    lifecycle.requestWorkspaceDeletion(ws);
    clock += GRACE_PERIOD_MS;

    assert.equal(lifecycle.purgeDueWorkspaces(), 1);
    assert.equal(workspaces.findWorkspaceSettings(db, ws), undefined);
    assert.equal(users.findUserById(db, only), undefined);
    assert.ok(users.findUserById(db, shared));
    assert.ok(workspaces.findWorkspaceSettings(db, other));
  });

  it('leaves a workspace whose deletion was cancelled alone', () => {
    lifecycle.requestWorkspaceDeletion(ws);
    lifecycle.cancelWorkspaceDeletion(ws);
    clock += GRACE_PERIOD_MS * 2;
    assert.equal(lifecycle.purgeDueWorkspaces(), 0);
    assert.ok(workspaces.findWorkspaceSettings(db, ws));
  });
});
