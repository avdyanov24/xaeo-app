// Administrator page: workspaces, invitations and accounts across the installation.
// Only an administrator may open it; anyone else is sent back to the app. All text goes through
// textContent; no inline script or style.
const $ = (id) => document.getElementById(id);

async function api(path, { method = 'GET', data } = {}) {
  let response;
  try {
    response = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    });
  } catch {
    throw Object.assign(
      new Error('We couldn’t reach Xaeo. Check your connection, then try again.'),
      { status: 0 },
    );
  }
  const body = await response.json().catch(() => ({}));
  // The session ended while the page was open: back to login, returning here.
  if (response.status === 401 && body.error?.code === 'unauthorized') {
    location.assign('/login');
    throw Object.assign(new Error('Sign in required'), { status: 401 });
  }
  if (!response.ok) {
    const message = body.error?.message;
    throw Object.assign(
      new Error(
        response.status >= 500 || !message
          ? 'Something on our side didn’t work. Try again in a moment.'
          : message,
      ),
      { status: response.status },
    );
  }
  return body;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const day = (iso) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const ROLE_NAMES = { owner: 'Owner', member: 'Member', admin: 'Administrator', user: 'Member' };

function row(values) {
  const tr = document.createElement('tr');
  for (const value of values) {
    const td = document.createElement('td');
    td.textContent = value;
    tr.append(td);
  }
  return tr;
}

let workspaces = [];

function renderWorkspaces() {
  $('workspace-count').textContent = plural(workspaces.length, 'workspace');
  $('workspaces-body').replaceChildren(
    ...workspaces.map((w) =>
      row([
        w.name,
        String(w.memberCount),
        String(w.clientCount),
        day(w.createdAt),
        w.deletionExecuteAfter ? `Deletion on ${day(w.deletionExecuteAfter)}` : 'Active',
      ]),
    ),
  );
  $('invite-workspace').replaceChildren(
    ...workspaces.map((w) => {
      const option = document.createElement('option');
      option.value = String(w.id);
      option.textContent = w.name;
      return option;
    }),
  );
}

async function loadWorkspaces() {
  ({ workspaces } = await api('/api/admin/workspaces'));
  renderWorkspaces();
}

async function loadAccounts() {
  const { users } = await api('/api/admin/users');
  $('account-count').textContent = plural(users.length, 'account');
  $('accounts-body').replaceChildren(
    ...users.map((u) =>
      row([u.name, u.email, u.workspaceName ?? '-', ROLE_NAMES[u.role] ?? u.role]),
    ),
  );
}

async function loadInvitations() {
  const { invitations } = await api('/api/admin/invites');
  $('invite-empty').hidden = invitations.length > 0;
  $('invite-list').replaceChildren(
    ...invitations.map((invitation) => {
      const item = document.createElement('li');
      item.className = 'request-item';
      const details = document.createElement('div');
      const email = document.createElement('strong');
      email.textContent = invitation.email;
      const meta = document.createElement('p');
      meta.className = 'small muted';
      meta.textContent = `${invitation.workspaceName} · ${ROLE_NAMES[invitation.role]} · ${day(invitation.createdAt)}`;
      details.append(email, meta);
      item.append(details);
      return item;
    }),
  );
}

function bindInviteForm() {
  const form = $('invite-form');
  const message = $('invite-message');
  const say = (text, kind = 'error') => {
    message.textContent = text;
    message.dataset.kind = kind;
  };
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    say('', 'normal');
    try {
      const { invitation } = await api('/api/admin/invites', {
        method: 'POST',
        data: {
          workspaceId: Number(form.elements.namedItem('workspaceId').value),
          email: form.elements.namedItem('email').value,
          role: form.elements.namedItem('role').value,
        },
      });
      form.elements.namedItem('email').value = '';
      await loadInvitations();
      say(`Invitation recorded for ${invitation.email} in ${invitation.workspaceName}.`, 'success');
    } catch (error) {
      say(
        error.status === 422 ? 'Enter a full email address, like name@agency.com.' : error.message,
      );
    }
    button.disabled = false;
  });
}

async function start() {
  const { user } = await api('/api/session');
  if (user.role !== 'admin') {
    location.assign('/app');
    return;
  }
  bindInviteForm();
  await Promise.all([loadWorkspaces(), loadAccounts(), loadInvitations()]);
}

start().catch((error) => {
  if (error.status === 401) return;
  $('workspace-count').textContent = 'Not loaded';
  $('account-count').textContent = 'Not loaded';
  $('invite-message').textContent = 'Could not load the administrator page. Refresh and try again.';
  $('invite-message').dataset.kind = 'error';
});
