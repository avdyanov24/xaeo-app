import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { createApp } from '../../src/server/app.js';
import { loadConfig } from '../../src/server/config.js';
import { openDatabase } from '../../src/server/db/database.js';
import * as clients from '../../src/server/repositories/client-repository.js';
import * as scans from '../../src/server/repositories/scan-repository.js';
import * as workspaces from '../../src/server/repositories/workspace-repository.js';
import { addSampleClient } from '../../src/server/services/sample-client.js';

let db;
let ws;
let clientId;
let lines;

const logger = {
  debug() {},
  info: (message, fields) => lines.push([message, fields]),
  warn() {},
  error() {},
};

const start = () =>
  createApp({
    config: loadConfig({ NODE_ENV: 'test', PORT: '0' }),
    logger,
    db,
    scanStepDelayMs: 0,
    xoWordDelayMs: 0,
  });

beforeEach(async () => {
  db = openDatabase(':memory:');
  ws = workspaces.insertWorkspace(db, 'Brightline Digital');
  ({ id: clientId } = await addSampleClient(db, ws));
  lines = [];
});

describe('app start-up', () => {
  it('says nothing when there is nothing to recover or delete', () => {
    start();
    assert.deepEqual(lines, []);
  });

  it('marks a scan left running by a stopped process as failed and logs how many', () => {
    const stuck = scans.insertScan(db, {
      workspaceId: ws,
      clientId,
      scan: { state: 'queued', total: 10, completed: 0, createdAt: '2026-11-29T08:00:00.000Z' },
    });
    start();
    assert.deepEqual(lines, [['scans_recovered', { count: 1 }]]);
    assert.equal(scans.findScan(db, ws, stuck).state, 'failed');
  });

  it('deletes a client whose grace period has ended and logs how many', () => {
    clients.setDeletion(db, ws, clientId, {
      requestedAt: '2026-11-20T09:00:00.000Z',
      executeAfter: '2026-11-27T09:00:00.000Z',
    });
    start();
    assert.deepEqual(lines, [['clients_deleted', { count: 1 }]]);
    assert.equal(clients.findClient(db, ws, clientId), undefined);
  });

  it('deletes a workspace whose grace period has ended and logs how many', () => {
    const other = workspaces.insertWorkspace(db, 'Closed Agency');
    workspaces.setDeletion(db, other, {
      requestedAt: '2026-11-20T09:00:00.000Z',
      executeAfter: '2026-11-27T09:00:00.000Z',
    });
    start();
    assert.deepEqual(lines, [['workspaces_deleted', { count: 1 }]]);
    assert.equal(workspaces.findDeletion(db, other), null);
    assert.ok(clients.findClient(db, ws, clientId), 'the other workspace keeps its client');
  });

  it('keeps a client whose grace period is still running', () => {
    clients.setDeletion(db, ws, clientId, {
      requestedAt: '2026-11-29T09:00:00.000Z',
      executeAfter: '2999-01-01T00:00:00.000Z',
    });
    start();
    assert.deepEqual(lines, []);
    assert.ok(clients.findClient(db, ws, clientId));
  });
});
