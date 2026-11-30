/**
 * SQL for the administrator pages. These are the only queries that read across workspaces: the
 * routes that call them are behind `requireAdmin`, and they return counts, names and dates, never
 * a client's questions, answers or fixes.
 *
 * @typedef {object} AdminUserRow
 * @property {number} id
 * @property {string} name
 * @property {string} email
 * @property {'user' | 'admin'} role
 * @property {string} createdAt
 * @property {number} workspaceCount how many workspaces the person belongs to
 * @property {string | null} workspaceName the workspace they join on sign-in; null when they have none
 *
 * @typedef {object} AdminWorkspaceRow
 * @property {number} id
 * @property {string} name
 * @property {string} createdAt
 * @property {number} memberCount
 * @property {number} clientCount clients that are not archived
 * @property {string | null} deletionExecuteAfter set while the workspace waits to be deleted
 *
 * @typedef {object} AdminInvitationRow
 * @property {number} id
 * @property {number} workspaceId
 * @property {string} workspaceName
 * @property {string} email
 * @property {'owner' | 'member'} role
 * @property {string} createdAt
 */

const USER_COLUMNS = `
  u.id, u.name, u.email, u.role, u.created_at AS createdAt,
  (SELECT COUNT(*) FROM memberships m WHERE m.user_id = u.id) AS workspaceCount,
  (SELECT w.name FROM memberships m JOIN workspaces w ON w.id = m.workspace_id
    WHERE m.user_id = u.id ORDER BY m.created_at, m.workspace_id LIMIT 1) AS workspaceName`;

const WORKSPACE_COLUMNS = `
  w.id, w.name, w.created_at AS createdAt,
  (SELECT COUNT(*) FROM memberships m WHERE m.workspace_id = w.id) AS memberCount,
  (SELECT COUNT(*) FROM clients c WHERE c.workspace_id = w.id AND c.archived_at IS NULL) AS clientCount,
  w.deletion_execute_after AS deletionExecuteAfter`;

/** Every account, oldest first. @returns {AdminUserRow[]} */
export function listUsers(db) {
  return db
    .prepare(`SELECT ${USER_COLUMNS} FROM users u ORDER BY u.created_at, u.id`)
    .all()
    .map((row) => ({ ...row }));
}

/** Every workspace, oldest first. @returns {AdminWorkspaceRow[]} */
export function listWorkspaces(db) {
  return db
    .prepare(`SELECT ${WORKSPACE_COLUMNS} FROM workspaces w ORDER BY w.created_at, w.id`)
    .all()
    .map((row) => ({ ...row }));
}

/** @returns {AdminWorkspaceRow | undefined} */
export function findWorkspace(db, id) {
  const row = db.prepare(`SELECT ${WORKSPACE_COLUMNS} FROM workspaces w WHERE w.id = ?`).get(id);
  return row && { ...row };
}

/** The open invitations of every workspace, newest first. @returns {AdminInvitationRow[]} */
export function listInvitations(db) {
  return db
    .prepare(
      `SELECT i.id, i.workspace_id AS workspaceId, w.name AS workspaceName, i.email, i.role,
              i.created_at AS createdAt
       FROM invitations i JOIN workspaces w ON w.id = i.workspace_id
       ORDER BY i.created_at DESC, i.id DESC`,
    )
    .all()
    .map((row) => ({ ...row }));
}
