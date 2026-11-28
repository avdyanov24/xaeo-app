import { readJson } from '../http/body.js';
import { validationFailed } from '../lib/errors.js';
import { validate } from '../lib/validate.js';
import { REPORT_TYPES } from '../services/report-service.js';
import { idParam } from './clients.js';

const TYPE = { type: { type: 'enum', values: REPORT_TYPES, default: 'fix' } };

const SAVE = {
  type: { type: 'enum', values: REPORT_TYPES, required: true },
  answers: { type: 'boolean', default: false },
  estimates: { type: 'boolean', default: false },
  reviewed: { type: 'boolean', required: true },
  reviewedScanId: { type: 'integer', required: true, min: 1 },
};

/** The white-label fix and progress reports: preview, save the reviewed one, reopen it. */
export function registerReportRoutes(router, { sessionHttp, reportService }) {
  router.get(
    '/api/app/clients/:id/reports',
    sessionHttp.requireUser((ctx) => {
      const workspaceId = ctx.session.workspace.id;
      const clientId = idParam(ctx.params);
      // The Reports tab asks first whether a report can be built; the list of saved ones is the default.
      if (ctx.url.searchParams.get('check') === '1') {
        validate(TYPE, { type: ctx.url.searchParams.get('type') ?? undefined });
        return reportService.check(workspaceId, clientId);
      }
      return { reports: reportService.list(workspaceId, clientId) };
    }),
  );

  router.post(
    '/api/app/clients/:id/reports',
    sessionHttp.requireUser(async (ctx) => {
      const input = validate(SAVE, await readJson(ctx.req));
      if (!input.reviewed)
        throw validationFailed([{ field: 'reviewed', message: 'must be confirmed' }]);
      const body = reportService.save(
        ctx.session.workspace.id,
        idParam(ctx.params),
        ctx.session.user.id,
        input,
      );
      return { status: 201, body };
    }),
  );

  router.get(
    '/api/app/clients/:id/report',
    sessionHttp.requireUser((ctx) => {
      validate(TYPE, { type: ctx.url.searchParams.get('type') ?? undefined });
      return reportService.preview(ctx.session.workspace.id, idParam(ctx.params));
    }),
  );

  router.get(
    '/api/app/reports/:id',
    sessionHttp.requireUser((ctx) =>
      reportService.get(ctx.session.workspace.id, idParam(ctx.params)),
    ),
  );
}
