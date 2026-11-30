import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRouter } from './http/router.js';
import { createSessionHttp } from './http/session.js';
import { createStaticFiles } from './http/static.js';
import { sendError, sendJson, setSecurityHeaders } from './http/respond.js';
import { HttpError, notFound } from './lib/errors.js';
import { createFailureLimiter } from './lib/rate-limit.js';
import { registerRoutes } from './routes/index.js';
import { createAdminService } from './services/admin-service.js';
import { createAnswerService } from './services/answer-service.js';
import { createAuthService } from './services/auth-service.js';
import { createClientOverview } from './services/client-overview.js';
import { createClientService } from './services/client-service.js';
import { createFixExportService } from './services/fixes/fix-export.js';
import { createFixService } from './services/fixes/fix-service.js';
import { createReportService } from './services/report-service.js';
import { createLifecycleService } from './services/lifecycle-service.js';
import { createTeamService } from './services/team-service.js';
import { createWorkspaceService } from './services/workspace-service.js';
import { createStatsService } from './services/stats-service.js';
import { createSampleEngines } from './services/engines/sample-engine.js';
import { loadAnswerSet } from './services/engines/sample-answers.js';
import { createScanRunner } from './services/scans/scan-runner.js';
import { createArtifactService } from './services/xo/artifact-service.js';
import { createChatService } from './services/xo/chat-service.js';

const { version } = JSON.parse(
  readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
);

const DEFAULT_WEB_ROOT = fileURLToPath(new URL('../web', import.meta.url));

/**
 * Builds the request handler. Route handlers receive a context object and either
 * return a value (sent as 200 JSON), return `{ status, body }`, or write to `ctx.res` themselves.
 * Requests that match no route and are not under `/api` fall through to the static files in `webRoot`.
 * Scans run inside this process, asking the sample engines; `scanStepDelayMs` is the pause before
 * each answer, so the web app's progress state is visible (tests pass 0). `xoWordDelayMs` is the pause
 * between the words of one of Xo's replies, for the same reason.
 * @param {{ config: ReturnType<import('./config.js').loadConfig>, logger: ReturnType<import('./lib/logger.js').createLogger>, db: import('node:sqlite').DatabaseSync, webRoot?: string, scanStepDelayMs?: number, xoWordDelayMs?: number }} deps
 */
export function createApp({
  config,
  logger,
  db,
  webRoot = DEFAULT_WEB_ROOT,
  scanStepDelayMs = 300,
  xoWordDelayMs = 25,
}) {
  const auth = createAuthService({ db, sessionTtlMs: config.sessionTtlMs });
  const sessionHttp = createSessionHttp({ auth, config });
  const clientService = createClientService({ db });
  const answerService = createAnswerService({ db });
  const statsService = createStatsService({ db });
  const fixService = createFixService({ db });
  const clientOverview = createClientOverview({ db, fixService });
  const reportService = createReportService({ db, fixService });
  const fixExportService = createFixExportService({ db });
  const workspaceService = createWorkspaceService({ db });
  const lifecycleService = createLifecycleService({ db });
  const teamService = createTeamService({ db });
  const adminService = createAdminService({ db, teamService });
  const answerSet = loadAnswerSet();
  const artifactService = createArtifactService({ db });
  const chatService = createChatService({
    db,
    clientService,
    artifactService,
    competitors: answerSet.competitors,
  });
  const scanRunner = createScanRunner({
    db,
    engines: createSampleEngines(answerSet),
    competitors: answerSet.competitors,
    logger,
    stepDelayMs: scanStepDelayMs,
  });
  // Scans that were running when the last process stopped can never finish; mark them failed.
  const recovered = scanRunner.recover();
  if (recovered) logger.info('scans_recovered', { count: recovered });
  // Clients and workspaces whose deletion grace period has ended are deleted now and then hourly.
  // The timer never keeps the process alive.
  const purgeDue = () => {
    const clientsDeleted = lifecycleService.purgeDue();
    if (clientsDeleted) logger.info('clients_deleted', { count: clientsDeleted });
    const workspacesDeleted = lifecycleService.purgeDueWorkspaces();
    if (workspacesDeleted) logger.info('workspaces_deleted', { count: workspacesDeleted });
  };
  purgeDue();
  setInterval(purgeDue, 60 * 60 * 1000).unref();
  // Five wrong passwords per address and email, then a 15-minute wait.
  const loginLimiter = createFailureLimiter({ limit: 5, windowMs: 15 * 60 * 1000 });
  const router = createRouter();
  const staticFiles = createStaticFiles({ root: webRoot });
  registerRoutes(router, {
    config,
    logger,
    version,
    startedAt: Date.now(),
    db,
    auth,
    sessionHttp,
    clientService,
    clientOverview,
    answerService,
    fixService,
    fixExportService,
    reportService,
    workspaceService,
    lifecycleService,
    teamService,
    adminService,
    statsService,
    scanRunner,
    artifactService,
    chatService,
    xoWordDelayMs,
    loginLimiter,
    staticFiles,
  });

  async function handle(req, res) {
    const started = process.hrtime.bigint();
    const requestId = randomUUID();
    res.setHeader('X-Request-Id', requestId);
    setSecurityHeaders(res);

    const url = new URL(req.url ?? '/', 'http://localhost');
    try {
      const found = router.match(req.method ?? 'GET', url.pathname);
      if (!found) {
        const isFileRequest = req.method === 'GET' || req.method === 'HEAD';
        if (!isFileRequest || url.pathname.startsWith('/api/')) throw notFound();
        await staticFiles.serve(req, res, url.pathname);
        return;
      }

      const result = await found.handler({ req, res, url, params: found.params, requestId });
      if (!res.headersSent) {
        if (result && typeof result === 'object' && 'status' in result && 'body' in result)
          sendJson(res, result.status, result.body);
        else if (result === undefined) res.writeHead(204).end();
        else sendJson(res, 200, result);
      }
    } catch (error) {
      if (error instanceof HttpError) {
        sendError(res, error.status, error.code, error.message, error.details);
      } else {
        logger.error('unhandled_error', { requestId, error: error?.stack ?? String(error) });
        if (!res.headersSent) sendError(res, 500, 'internal_error', 'Something went wrong.');
        else res.destroy();
      }
    } finally {
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      logger.info('request', {
        requestId,
        method: req.method,
        path: url.pathname,
        status: res.statusCode,
        ms: Math.round(ms * 10) / 10,
      });
    }
  }

  /** Resolves when no scan is running in this process any more. For shutdown and tests. */
  handle.scansIdle = () => scanRunner.idle();
  return handle;
}
