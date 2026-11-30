import { notFound } from '../lib/errors.js';
import * as admin from '../repositories/admin-repository.js';
import * as team from '../repositories/team-repository.js';

/**
 * What an administrator sees across workspaces: accounts, workspaces and open invitations. It never
 * returns a client's data, only who is in each workspace and how much is in it.
 * @param {{ db: import('node:sqlite').DatabaseSync, teamService: ReturnType<import('./team-service.js').createTeamService> }} deps
 */
export function createAdminService({ db, teamService }) {
  /** @throws 404 when there is no such workspace */
  function requireWorkspace(id) {
    const workspace = admin.findWorkspace(db, id);
    if (!workspace) throw notFound('Workspace not found.');
    return workspace;
  }

  return {
    listUsers: () => admin.listUsers(db),
    listWorkspaces: () => admin.listWorkspaces(db),
    listInvitations: () => admin.listInvitations(db),

    /**
     * One workspace with its members and open invitations.
     * @throws 404 when there is no such workspace
     */
    workspaceDetail(id) {
      return {
        ...requireWorkspace(id),
        members: team.listMembers(db, id),
        invitations: team.listInvitations(db, id),
      };
    },

    /**
     * Invites an address into any workspace, with the same rules as an owner's invitation.
     * @throws 404 when there is no such workspace; 409 for a member or an open invitation
     */
    invite({ workspaceId, email, role }, adminId) {
      const workspace = requireWorkspace(workspaceId);
      const invitation = teamService.invite(workspaceId, { email, role }, adminId);
      return { ...invitation, workspaceId, workspaceName: workspace.name };
    },
  };
}
