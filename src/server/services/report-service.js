import { conflict, notFound } from '../lib/errors.js';
import * as answers from '../repositories/answer-repository.js';
import * as clients from '../repositories/client-repository.js';
import * as reports from '../repositories/report-repository.js';
import * as scans from '../repositories/scan-repository.js';
import * as workspaces from '../repositories/workspace-repository.js';
import { ENGINES } from './engines/engine.js';
import { compareScans, competitorsOf, kpisOf, sourcesOf } from './overview-metrics.js';
import { compareToPrevious, describeConfiguration } from './scan-comparison.js';
import { publicWorkspace } from './workspace-service.js';

export const REPORT_TYPES = Object.freeze(['fix', 'progress']);

const NO_SCAN = 'Run a scan first: a report is built from the answers of a finished scan.';

const METHOD =
  'Each saved buyer question was asked of ChatGPT and Claude once per scan. The answers in this build come from a scripted sample answer set. An answer counts as a mention when it names the business.';

const toMs = (iso) => Date.parse(iso);

/** Answers that came back, how many of those name the client, and the same split per engine. */
function totalsOf(rows) {
  const ok = rows.filter((row) => row.status === 'ok');
  return {
    ok: ok.length,
    mentioned: ok.filter((row) => row.mentioned).length,
    perEngine: Object.fromEntries(
      Object.keys(ENGINES).map((id) => [
        id,
        ok.filter((row) => row.engine === id && row.mentioned).length,
      ]),
    ),
  };
}

/**
 * The buyer questions down the side and one cell per engine across, in the order the questions were
 * first answered. A failed or missing answer leaves its cell empty.
 */
function gridOf(rows) {
  const byQuestion = new Map();
  for (const row of rows) {
    const cells = byQuestion.get(row.questionId) ?? { question: row.questionText, answers: {} };
    if (row.status === 'ok') cells.answers[row.engine] = { label: row.label };
    byQuestion.set(row.questionId, cells);
  }
  return [...byQuestion.values()].map(({ question, answers: byEngine }) => ({
    question,
    cells: Object.keys(ENGINES).map((id) => byEngine[id] ?? null),
  }));
}

/**
 * White-label reports: the fix report and the progress report for one client, built from the
 * answers of one finished scan, and the saved copies an agency has printed. Every method takes the
 * workspace id first, so a report, client or scan of another agency is never found.
 * @param {{ db: import('node:sqlite').DatabaseSync, fixService: ReturnType<import('./fixes/fix-service.js').createFixService> }} deps
 */
export function createReportService({ db, fixService }) {
  const mustFindClient = (workspaceId, id) => {
    const client = clients.findClient(db, workspaceId, id);
    if (!client) throw notFound('Client not found.');
    return client;
  };

  /** The client's finished scans, oldest first. */
  const finishedScans = (workspaceId, clientId) =>
    scans
      .listScans(db, workspaceId, clientId)
      .filter((scan) => scan.state === 'done')
      .reverse();

  /** Everything the report page draws, for the client's finished scans up to and including `scan`. */
  function build(workspaceId, client, history) {
    const scan = history.at(-1);
    const rows = answers.listAnswers(db, workspaceId, scan.id);
    const { fixes, estimate, definitions } = fixService.list(workspaceId, client.id);
    const kpis = kpisOf(rows, { done: 0, total: 0 });
    const totals = totalsOf(rows);
    const engines = Object.values(ENGINES).map(({ id, name }) => ({
      id,
      name,
      ok: rows.filter((row) => row.engine === id && row.status === 'ok').length,
      mentioned: totals.perEngine[id],
    }));

    const baseline = history.length > 1 ? history[0] : null;
    const baselineRows = baseline ? answers.listAnswers(db, workspaceId, baseline.id) : undefined;
    const point = (item, itemRows) => ({ date: toMs(item.finishedAt), ...totalsOf(itemRows) });
    const progress = baseline
      ? {
          scans: history.map((item) => {
            const { date, ok, mentioned } = point(
              item,
              item === scan ? rows : answers.listAnswers(db, workspaceId, item.id),
            );
            return { date, ok, mentioned };
          }),
          baseline: point(baseline, baselineRows),
          latest: point(scan, rows),
          matchedPairs: compareScans(rows, baselineRows).comparison.matchedPairs,
          done: fixes
            .filter((fix) => fix.status === 'done' && fix.doneAt)
            .map((fix) => ({ title: fix.title, doneAt: toMs(fix.doneAt) })),
        }
      : null;

    return {
      date: toMs(scan.finishedAt),
      client: { name: client.name, domain: client.domain, city: client.city },
      workspace: publicWorkspace(workspaces.findWorkspaceSettings(db, workspaceId)),
      source: {
        scanId: scan.id,
        clientId: client.id,
        sample: client.sample,
        configuration: describeConfiguration(rows),
        comparisonAvailability: compareToPrevious(rows, baselineRows),
      },
      method: METHOD,
      definitions,
      coverage: {
        ok: totals.ok,
        total: rows.length,
        failed: rows.length - totals.ok,
        skipped: 0,
      },
      engines,
      engineNames: engines.map((engine) => engine.name),
      summary: { ok: kpis.ok, mentioned: kpis.mentioned, cited: kpis.cited },
      grid: gridOf(rows),
      competitors: competitorsOf(rows),
      sources: sourcesOf(rows, client.domain),
      fixes,
      estimate,
      progress,
      answers: rows
        .filter((row) => row.status === 'ok')
        .map((row) => ({
          engine: ENGINES[row.engine]?.name ?? row.engine,
          question: row.questionText,
          label: row.label,
          text: row.text,
          citations: row.citations.map(({ url, domain }) => ({ url, domain })),
        })),
    };
  }

  return {
    /**
     * A report built from the client's latest finished scan, without saving anything.
     * @returns the payload the report page reads
     * @throws 404 when the client is not in this workspace, 409 before the first finished scan
     */
    preview(workspaceId, clientId) {
      const client = mustFindClient(workspaceId, clientId);
      const history = finishedScans(workspaceId, clientId);
      if (!history.length) throw conflict(NO_SCAN);
      return build(workspaceId, client, history);
    },

    /**
     * Whether a report can be built now, so the Reports tab can say why not before a tab opens.
     * @returns {{ ready: true } | { ready: false, error: string }}
     */
    check(workspaceId, clientId) {
      mustFindClient(workspaceId, clientId);
      return finishedScans(workspaceId, clientId).length
        ? { ready: true }
        : { ready: false, error: NO_SCAN };
    },

    /**
     * Saves the report the person just reviewed. It points at the scan it was built from, so
     * opening it later shows the same numbers.
     * @param {number} workspaceId
     * @param {number} clientId
     * @param {number} userId who confirmed the review
     * @param {{ type: 'fix' | 'progress', answers: boolean, estimates: boolean, reviewedScanId: number }} input
     * @returns {{ id: number }}
     * @throws 409 when a newer scan finished since the preview opened
     */
    save(workspaceId, clientId, userId, input) {
      mustFindClient(workspaceId, clientId);
      const latest = finishedScans(workspaceId, clientId).at(-1);
      if (!latest) throw conflict(NO_SCAN);
      if (latest.id !== input.reviewedScanId)
        throw conflict('A newer scan finished since this report was reviewed.');
      return {
        id: reports.insertReport(db, {
          workspaceId,
          clientId,
          scanId: latest.id,
          type: input.type,
          includeAnswers: input.answers,
          includeEstimates: input.estimates,
          createdBy: userId,
        }),
      };
    },

    /**
     * A saved report, rebuilt from the scan it was saved with and the options chosen then.
     * @throws 404 when the report is not in this workspace
     */
    get(workspaceId, id) {
      const saved = reports.findReport(db, workspaceId, id);
      if (!saved) throw notFound('Report not found.');
      const client = mustFindClient(workspaceId, saved.clientId);
      const history = finishedScans(workspaceId, saved.clientId);
      const upTo = history.findIndex((scan) => scan.id === saved.scanId);
      if (upTo === -1) throw notFound('Report not found.');
      return {
        ...build(workspaceId, client, history.slice(0, upTo + 1)),
        reportType: saved.type,
        reportOptions: { answers: saved.includeAnswers, estimates: saved.includeEstimates },
      };
    },

    /** @returns {{ id: number, type: 'fix' | 'progress', createdAt: number }[]} the client's saved reports, newest first */
    list(workspaceId, clientId) {
      mustFindClient(workspaceId, clientId);
      return reports
        .listReports(db, workspaceId, clientId)
        .map(({ id, type, createdAt }) => ({ id, type, createdAt: toMs(createdAt) }));
    },
  };
}
