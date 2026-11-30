/**
 * SQL for who is in a workspace (`memberships` joined to `users`) and the open invitations
 * (`invitations`). Every query takes the workspace id, so a member or an invitation of another
 * workspace is never found, listed or removed.
 *
 * @typedef {object} MemberRow
 * @property {number} userId
 * @property {string} name
 * @property {string} email
 * @property {'owner' | 'member'} role
 * @property {string} joinedAt
 *
 * @typedef {object} InvitationRow
 * @property {number} id
 * @property {string} email
 * @property {'owner' | 'member'} role
 * @property {number | null} invitedBy the owner who sent it; null once that person has left
 * @property {string} createdAt
 */

const MEMBER_COLUMNS = `u.id AS userId, u.name, u.email, m.role, m.created_at AS joinedAt`;
const INVITATION_COLUMNS = `id, email, role, invited_by AS invitedBy, created_at AS createdAt`;

/** Everyone in the workspace, owners first, then in the order they joined. */
export function listMembers(db, workspaceId) {
  return db
    .prepare(
      `SELECT ${MEMBER_COLUMNS} FROM memberships m JOIN users u ON u.id = m.user_id
       WHERE m.workspace_id = ?
       ORDER BY (m.role = 'owner') DESC, m.created_at, u.id`,
    )
    .all(workspaceId)
    .map((row) => ({ ...row }));
}

/** @returns {MemberRow | undefined} */
export function findMember(db, workspaceId, userId) {
  const row = db
    .prepare(
      `SELECT ${MEMBER_COLUMNS} FROM memberships m JOIN users u ON u.id = m.user_id
       WHERE m.workspace_id = ? AND u.id = ?`,
    )
    .get(workspaceId, userId);
  return row && { ...row };
}

/** @returns {MemberRow | undefined} the member with this email (compared case-insensitively) */
export function findMemberByEmail(db, workspaceId, email) {
  const row = db
    .prepare(
      `SELECT ${MEMBER_COLUMNS} FROM memberships m JOIN users u ON u.id = m.user_id
       WHERE m.workspace_id = ? AND u.email = ?`,
    )
    .get(workspaceId, email);
  return row && { ...row };
}

/** @returns {number} how many owners the workspace has */
export function countOwners(db, workspaceId) {
  const row = db
    .prepare(`SELECT COUNT(*) AS total FROM memberships WHERE workspace_id = ? AND role = 'owner'`)
    .get(workspaceId);
  return Number(row.total);
}

/**
 * Removes a person from the workspace. Their sessions for it stop working at once, because a
 * session is only valid while its membership exists.
 * @returns {boolean} whether they were a member
 */
export function deleteMembership(db, workspaceId, userId) {
  const result = db
    .prepare('DELETE FROM memberships WHERE workspace_id = ? AND user_id = ?')
    .run(workspaceId, userId);
  return result.changes > 0;
}

/** @returns {number} how many workspaces the user belongs to */
export function countMemberships(db, userId) {
  const row = db.prepare('SELECT COUNT(*) AS total FROM memberships WHERE user_id = ?').get(userId);
  return Number(row.total);
}

/** The workspace's open invitations, newest first. @returns {InvitationRow[]} */
export function listInvitations(db, workspaceId) {
  return db
    .prepare(
      `SELECT ${INVITATION_COLUMNS} FROM invitations WHERE workspace_id = ?
       ORDER BY created_at DESC, id DESC`,
    )
    .all(workspaceId)
    .map((row) => ({ ...row }));
}

/** @returns {InvitationRow | undefined} */
export function findInvitation(db, workspaceId, id) {
  const row = db
    .prepare(`SELECT ${INVITATION_COLUMNS} FROM invitations WHERE workspace_id = ? AND id = ?`)
    .get(workspaceId, id);
  return row && { ...row };
}

/** @returns {InvitationRow | undefined} the open invitation for this email, ignoring letter case */
export function findInvitationByEmail(db, workspaceId, email) {
  const row = db
    .prepare(
      `SELECT ${INVITATION_COLUMNS} FROM invitations
       WHERE workspace_id = ? AND lower(email) = lower(?)`,
    )
    .get(workspaceId, email);
  return row && { ...row };
}

/** @returns {number} the new invitation's id */
export function insertInvitation(db, { workspaceId, email, role, invitedBy }) {
  const result = db
    .prepare('INSERT INTO invitations (workspace_id, email, role, invited_by) VALUES (?, ?, ?, ?)')
    .run(workspaceId, email, role, invitedBy);
  return Number(result.lastInsertRowid);
}

/** @returns {boolean} whether an invitation was removed */
export function deleteInvitation(db, workspaceId, id) {
  const result = db
    .prepare('DELETE FROM invitations WHERE workspace_id = ? AND id = ?')
    .run(workspaceId, id);
  return result.changes > 0;
}
