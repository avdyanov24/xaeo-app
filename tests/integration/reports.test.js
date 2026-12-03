import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { startTestServer } from '../helpers/server.js';

async function setup(t) {
  const server = await startTestServer(t);
  const cookie = await server.signIn();
  const call = (method, path, json) => server.request(method, path, { headers: { cookie }, json });
  const sample = (await call('POST', '/api/app/sample')).json.id;
  return { ...server, call, sample };
}

const save = (call, clientId, scanId, extra = {}) =>
  call('POST', `/api/app/clients/${clientId}/reports`, {
    type: 'fix',
    reviewed: true,
    reviewedScanId: scanId,
    ...extra,
  });

describe('report routes', () => {
  it('require a session', async (t) => {
    const { request } = await startTestServer(t);
    assert.equal((await request('GET', '/api/app/clients/1/reports')).status, 401);
    assert.equal((await request('POST', '/api/app/clients/1/reports')).status, 401);
    assert.equal((await request('GET', '/api/app/clients/1/report')).status, 401);
    assert.equal((await request('GET', '/api/app/reports/1')).status, 401);
  });

  it('serves the report page without a session so it can send the browser to /login itself', async (t) => {
    const { request } = await startTestServer(t);
    const res = await request('GET', '/report');
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /text\/html/);
  });

  it("previews Northside's report with 2 of 10 answers and four fixes", async (t) => {
    const { call, sample } = await setup(t);
    const { status, json } = await call('GET', `/api/app/clients/${sample}/report?type=fix`);
    assert.equal(status, 200);
    assert.equal(json.client.name, 'Northside Plumbing');
    assert.deepEqual([json.summary.mentioned, json.summary.ok], [2, 10]);
    assert.equal(json.fixes.length, 4);
    assert.equal(json.progress, null);
    assert.equal((await call('GET', `/api/app/clients/${sample}/report?type=bogus`)).status, 422);
  });

  it('says a report is ready, and lists none before one is saved', async (t) => {
    const { call, sample } = await setup(t);
    const check = await call('GET', `/api/app/clients/${sample}/reports?check=1&type=progress`);
    assert.deepEqual(check.json, { ready: true });
    const list = await call('GET', `/api/app/clients/${sample}/reports`);
    assert.deepEqual(list.json, { reports: [] });
  });

  it('refuses an unknown type on the readiness check', async (t) => {
    const { call, sample } = await setup(t);
    const check = await call('GET', `/api/app/clients/${sample}/reports?check=1&type=bogus`);
    assert.equal(check.status, 422);
    assert.equal(check.json.error.issues[0].field, 'type');
  });

  it('defaults the preview to the fix report when no type is given', async (t) => {
    const { call, sample } = await setup(t);
    const preview = await call('GET', `/api/app/clients/${sample}/report`);
    assert.equal(preview.status, 200);
    assert.equal(preview.json.fixes.length, 4);
  });

  it('saves a reviewed report, lists it on the client and reopens it', async (t) => {
    const { call, sample } = await setup(t);
    const scanId = (await call('GET', `/api/app/clients/${sample}/report`)).json.source.scanId;
    const saved = await save(call, sample, scanId, { type: 'progress', answers: true });
    assert.equal(saved.status, 201);
    const { id } = saved.json;

    const reopened = await call('GET', `/api/app/reports/${id}`);
    assert.equal(reopened.status, 200);
    assert.equal(reopened.json.reportType, 'progress');
    assert.deepEqual(reopened.json.reportOptions, { answers: true, estimates: false });

    const detail = await call('GET', `/api/app/clients/${sample}`);
    assert.deepEqual(
      detail.json.reportsList.map((report) => [report.id, report.type]),
      [[id, 'progress']],
    );
  });

  it('refuses an unreviewed report or a review of a different scan', async (t) => {
    const { call, sample } = await setup(t);
    const scanId = (await call('GET', `/api/app/clients/${sample}/report`)).json.source.scanId;
    assert.equal((await save(call, sample, scanId, { reviewed: false })).status, 422);
    assert.equal((await save(call, sample, scanId + 99)).status, 409);
  });

  it('answers 404 for a report or client that does not exist', async (t) => {
    const { call } = await setup(t);
    assert.equal((await call('GET', '/api/app/reports/999')).status, 404);
    assert.equal((await call('GET', '/api/app/clients/999/report')).status, 404);
    assert.equal((await call('GET', '/api/app/reports/abc')).status, 404);
  });
});
