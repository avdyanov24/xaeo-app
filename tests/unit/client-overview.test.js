import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { openDatabase } from '../../src/server/db/database.js';
import * as answers from '../../src/server/repositories/answer-repository.js';
import * as scans from '../../src/server/repositories/scan-repository.js';
import * as workspaces from '../../src/server/repositories/workspace-repository.js';
import { createClientOverview } from '../../src/server/services/client-overview.js';
import { createClientService } from '../../src/server/services/client-service.js';
import { createFixService } from '../../src/server/services/fixes/fix-service.js';
import { addSampleClient } from '../../src/server/services/sample-client.js';
import { applyEvent, createScan } from '../../src/server/services/scans/scan-state.js';

const T0 = Date.parse('2026-11-29T09:00:00Z');
const HOUR_MS = 60 * 60 * 1000;

let db;
let ws;
let clientId;
let overview;
let clientService;
let baseline;

beforeEach(async () => {
  db = openDatabase(':memory:');
  ws = workspaces.insertWorkspace(db, 'Brightline Digital');
  ({ id: clientId } = await addSampleClient(db, ws, { now: T0 }));
  baseline = scans.listScans(db, ws, clientId)[0];
  clientService = createClientService({ db, now: () => T0 });
  overview = createClientOverview({ db, fixService: createFixService({ db, now: () => T0 }) });
});

const extend = (workspaceId = ws) =>
  overview.extend(workspaceId, clientService.get(workspaceId, clientId));

/** Inserts a scan for the client that has run `events` and carries one ChatGPT answer. */
function addScan(events, { mentioned }) {
  const created = T0 + HOUR_MS;
  const queued = createScan({ total: 1, now: created });
  const id = scans.insertScan(db, { workspaceId: ws, clientId, scan: queued });
  let scan = queued;
  for (const event of events) scan = applyEvent(scan, event, { now: created + HOUR_MS });
  scans.saveScan(db, ws, id, scan);
  const old = answers.listAnswers(db, ws, baseline.id).find((a) => a.engine === 'chatgpt');
  answers.insertAnswer(db, {
    workspaceId: ws,
    scanId: id,
    questionId: old.questionId,
    questionText: old.questionText,
    engine: 'chatgpt',
    status: 'ok',
    mentioned,
    position: mentioned ? 1 : null,
    label: mentioned ? 'Mentioned' : 'Not mentioned',
  });
  return id;
}

describe('client overview', () => {
  it('reports the Northside baseline as 2 of 10 with one scan and no comparison', () => {
    const detail = extend();
    assert.equal(detail.scans.length, 1);
    assert.equal(detail.latestScanId, baseline.id);
    assert.equal(detail.kpis.ok, 10);
    assert.equal(detail.kpis.mentioned, 2);
    assert.equal(detail.comparison, null);
    assert.deepEqual(detail.changes, { gained: [], lost: [] });
  });

  it('adds the fix suggestion and the estimate the page shows', () => {
    const detail = extend();
    assert.equal(detail.topFix.status, 'todo');
    assert.equal(detail.estimate.current, 2);
    assert.equal(detail.estimate.total, 10);
  });

  it('plots finished scans oldest first with their times in milliseconds', () => {
    const next = addScan(['start', 'complete'], { mentioned: true });
    const detail = extend();
    assert.deepEqual(
      detail.scans.map((scan) => scan.id),
      [baseline.id, next],
    );
    for (const scan of detail.scans) assert.equal(typeof scan.finishedAt, 'number');
    assert.ok(detail.scans[1].finishedAt > detail.scans[0].finishedAt);
  });

  it('charts a cancelled scan but leaves it out of the result tiles', () => {
    const cancelled = addScan(['start', 'cancel'], { mentioned: true });
    const detail = extend();
    assert.ok(detail.scans.some((scan) => scan.id === cancelled));
    assert.equal(detail.latestScanId, baseline.id);
    assert.equal(detail.kpis.mentioned, 2);
  });

  it('does not chart a scan that is still running', () => {
    addScan(['start'], { mentioned: true });
    const detail = extend();
    assert.deepEqual(
      detail.scans.map((scan) => scan.id),
      [baseline.id],
    );
  });

  it('takes the result tiles from the latest finished scan', () => {
    const next = addScan(['start', 'complete'], { mentioned: true });
    const detail = extend();
    assert.equal(detail.latestScanId, next);
    assert.equal(detail.kpis.ok, 1);
    assert.equal(detail.kpis.mentioned, 1);
  });

  it('answers 404 for a workspace that does not own the client', () => {
    const other = workspaces.insertWorkspace(db, 'Another agency');
    assert.throws(() => overview.extend(other, clientService.get(ws, clientId)), { status: 404 });
  });
});
