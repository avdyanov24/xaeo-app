import { transaction } from '../db/database.js';
import { conflict, notFound } from '../lib/errors.js';
import * as team from '../repositories/team-repository.js';
import * as workspaces from '../repositories/workspace-repository.js';

export const TEAM_ROLES = Object.freeze(['owner', 'member']);

/**
 * Who is in a workspace and who has been invited. Every method takes the workspace id first; who
 * may invite or remove (owners) is decided by the routes, the rules that protect the workspace
 * itself (it always keeps an owner, nobody is left without a workspace) are decided here.
 * @param {{ db: import('node:sqlite').DatabaseSync }} deps
 */
export function createTeamService({ db }) {
  /** Takes a person out of the workspace; the last owner cannot go, or nobody could manage it. */
  function removeMember(workspaceId, userId) {
    return transaction(db, () => {
      const member = team.findMember(db, workspaceId, userId);
      if (!member) throw notFound('That person is not in this workspace.');
      if (member.role === 'owner' && team.countOwners(db, workspaceId) === 1)
        throw conflict('A workspace needs an owner. Make someone else an owner first.');
      team.deleteMembership(db, workspaceId, userId);
      // Someone who belonged to nothing else gets a workspace of their own, so they can still sign in.
      if (team.countMemberships(db, userId) === 0) {
        const ownWorkspace = workspaces.insertWorkspace(db, `${member.name}'s workspace`);
        workspaces.insertMembership(db, { workspaceId: ownWorkspace, userId, role: 'owner' });
      }
    });
  }

  return {
    /**
     * The member list, and for an owner the open invitations too: a member only sees who they work with.
     * @returns {{ members: Array<team.MemberRow & { you: boolean }>, invitations: team.InvitationRow[] }}
     */
    list(workspaceId, { userId, role }) {
      return {
        members: team.listMembers(db, workspaceId).map((m) => ({ ...m, you: m.userId === userId })),
        invitations: role === 'owner' ? team.listInvitations(db, workspaceId) : [],
      };
    },

    /**
     * Records an invitation for an email address. The address is stored in lower case.
     * @throws 409 when that person is already a member or already has an open invitation
     */
    invite(workspaceId, { email, role = 'member' }, invitedBy) {
      const address = email.toLowerCase();
      if (team.findMemberByEmail(db, workspaceId, address))
        throw conflict('That person is already in this workspace.');
      if (team.findInvitationByEmail(db, workspaceId, address))
        throw conflict('That address already has an open invitation.');
      const id = team.insertInvitation(db, { workspaceId, email: address, role, invitedBy });
      return team.findInvitation(db, workspaceId, id);
    },

    /** @throws 404 when the invitation is not in this workspace */
    revokeInvitation(workspaceId, id) {
      if (!team.deleteInvitation(db, workspaceId, id)) throw notFound('Invitation not found.');
    },

    /** @throws 404 when the person is not a member; 409 when they are the last owner */
    removeMember,
  };
}
