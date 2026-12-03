import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { openDatabase } from '../../src/server/db/database.js';
import * as answers from '../../src/server/repositories/answer-repository.js';
import * as scans from '../../src/server/repositories/scan-repository.js';
import * as users from '../../src/server/repositories/user-repository.js';
import * as workspaces from '../../src/server/repositories/workspace-repository.js';
import { createFixService } from '../../src/server/services/fixes/fix-service.js';
import { createReportService } from '../../src/server/services/report-service.js';
import { addSampleClient } from '../../src/server/services/sample-client.js';
import {
  applyEvent,
  createScan,
  recordAnswer,
} from '../../src/server/services/scans/scan-state.js';

const T0 = Date.parse('2026-11-27T09:00:00Z');

let db;
let ws;
let clientId;
let service;

beforeEach(async () => {
  db = openDatabase(':memory:');
  ws = workspaces.insertWorkspace(db, 'Brightline Digital');
  ({ id: clientId } = await addSampleClient(db, ws, { now: T0 }));
  service = createReportService({ db, fixService: createFixService({ db }) });
});

/** A second finished scan that asked the same questions; ChatGPT names the client on the first one. */
function rescan(finishedAt) {
  const [first] = scans.listScans(db, ws, clientId);
  const asked = answers.listAnswers(db, ws, first.id);
  const scan = applyEvent(createScan({ total: asked.length, now: finishedAt }), 'start', {
    now: finishedAt,
  });
  const id = scans.insertScan(db, { workspaceId: ws, clientId, scan });
  let state = scan;
  for (const [index, row] of asked.entries()) {
    answers.insertAnswer(db, {
      workspaceId: ws,
      scanId: id,
      questionId: row.questionId,
      questionText: row.questionText,
      engine: row.engine,
      status: 'ok',
      text: row.text,
      mentioned: index === 0 || row.mentioned,
      position: row.position,
      label: index === 0 ? 'Mentioned' : row.label,
    });
    state = recordAnswer(state);
  }
  scans.saveScan(db, ws, id, applyEvent(state, 'complete', { now: finishedAt }));
  return id;
}

describe('report service', () => {
  it('builds the fix report from the latest scan with the 2 of 10 story', () => {
    const report = service.preview(ws, clientId);
    assert.equal(report.client.name, 'Northside Plumbing');
    assert.equal(report.workspace.name, 'Brightline Digital');
    assert.equal(report.summary.ok, 10);
    assert.equal(report.summary.mentioned, 2);
    assert.deepEqual(report.engineNames, ['ChatGPT', 'Claude']);
    assert.equal(report.grid.length, 5);
    assert.ok(report.grid.every((row) => row.cells.length === 2));
    assert.equal(report.fixes.length, 4);
    assert.equal(report.answers.length, 10);
    assert.equal(report.coverage.failed, 0);
    assert.equal(report.progress, null);
    assert.equal(report.source.comparisonAvailability.comparable, false);
  });

  it('leaves the grid cell empty and counts the answer as failed when an engine did not answer', () => {
    const [{ id: scanId }] = scans.listScans(db, ws, clientId);
    const [first] = answers.listAnswers(db, ws, scanId);
    db.prepare("UPDATE answers SET status = 'failed' WHERE id = ?").run(first.id);
    const report = service.preview(ws, clientId);
    const row = report.grid.find((item) => item.question === first.questionText);
    const column = report.engineNames.indexOf(
      report.engines.find((e) => e.id === first.engine).name,
    );
    assert.equal(row.cells[column], null);
    assert.equal(report.coverage.ok, 9);
    assert.equal(report.coverage.failed, 1);
    assert.equal(report.summary.ok, 9);
  });

  it('adds the progress block from the second finished scan', () => {
    rescan(T0 + 7 * 24 * 60 * 60 * 1000);
    const { progress, source } = service.preview(ws, clientId);
    assert.equal(progress.scans.length, 2);
    assert.equal(progress.baseline.mentioned, 2);
    assert.equal(progress.latest.mentioned, progress.scans[1].mentioned);
    assert.ok(progress.latest.date > progress.baseline.date);
    assert.equal(progress.matchedPairs, 10);
    assert.equal(source.comparisonAvailability.comparable, true);
  });

  it('says why a client with no finished scan has no report', () => {
    db.prepare('DELETE FROM scans').run();
    assert.equal(service.check(ws, clientId).ready, false);
    assert.throws(() => service.preview(ws, clientId), { status: 409 });
  });

  it('saves a report and reopens the scan it was saved with, not a newer one', () => {
    const [{ id: scanId }] = scans.listScans(db, ws, clientId);
    const userId = users.insertUser(db, {
      email: 'owner@example.test',
      name: 'Owner',
      passwordHash: 'x',
    });
    const { id } = service.save(ws, clientId, userId, {
      type: 'progress',
      answers: true,
      estimates: false,
      reviewedScanId: scanId,
    });
    rescan(T0 + 7 * 24 * 60 * 60 * 1000);
    const saved = service.get(ws, id);
    assert.equal(saved.reportType, 'progress');
    assert.deepEqual(saved.reportOptions, { answers: true, estimates: false });
    assert.equal(saved.source.scanId, scanId);
    assert.equal(saved.progress, null);
    assert.deepEqual(
      service.list(ws, clientId).map((report) => [report.id, report.type]),
      [[id, 'progress']],
    );
  });

  it('refuses to save a review of a scan that is no longer the latest', () => {
    const [{ id: scanId }] = scans.listScans(db, ws, clientId);
    rescan(T0 + 7 * 24 * 60 * 60 * 1000);
    assert.throws(
      () =>
        service.save(ws, clientId, null, {
          type: 'fix',
          answers: false,
          estimates: false,
          reviewedScanId: scanId,
        }),
      { status: 409 },
    );
  });

  it('never finds a report, client or scan of another workspace', () => {
    const other = workspaces.insertWorkspace(db, 'Elsewhere');
    const [{ id: scanId }] = scans.listScans(db, ws, clientId);
    const { id } = service.save(ws, clientId, null, {
      type: 'fix',
      answers: false,
      estimates: false,
      reviewedScanId: scanId,
    });
    assert.throws(() => service.get(other, id), { status: 404 });
    assert.throws(() => service.preview(other, clientId), { status: 404 });
    assert.throws(() => service.list(other, clientId), { status: 404 });
  });
});
