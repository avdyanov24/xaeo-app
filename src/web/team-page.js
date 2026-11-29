// Team page: members, open invitations, and who may change them. Owners see the invitation list,
// the invite form and a remove button per member; members see the list and can leave.
// All text goes through textContent; no inline script or style.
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
    location.assign('/login?next=%2Fteam');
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

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (name === 'onclick') node.addEventListener('click', value);
    else node.setAttribute(name, value);
  }
  node.append(...children.filter(Boolean));
  return node;
}

const say = (id, text, kind = 'error') => {
  const node = $(id);
  node.textContent = text;
  node.dataset.kind = kind;
};

/** Asks "are you sure" in the page's dialog; resolves true when confirmed. */
function confirmDialog({ title, text, label }) {
  const dialog = $('team-dialog');
  $('dialog-title').textContent = title;
  $('dialog-text').textContent = text;
  $('dialog-confirm').textContent = label;
  return new Promise((resolve) => {
    const finish = (answer) => {
      dialog.close();
      resolve(answer);
    };
    dialog.querySelector('[data-cancel]').onclick = () => finish(false);
    $('dialog-form').onsubmit = (event) => {
      event.preventDefault();
      finish(true);
    };
    dialog.onclose = () => resolve(false);
    dialog.showModal();
  });
}

const roleLabel = (role) => (role === 'owner' ? 'Owner' : 'Member');
const rolePill = (role) =>
  el('span', { class: `role-pill ${role === 'owner' ? 'owner' : ''}` }, roleLabel(role));

async function main() {
  const { user, workspace } = await api('/api/session');
  const owner = user.workspaceRole === 'owner';
  if (workspace?.name) $('team-lead').textContent = `Who can open ${workspace.name}.`;

  async function load() {
    const team = await api('/api/app/team');
    drawMembers(team.members);
    drawInvitations(team.invitations);
  }

  const ask = async (options, run, messageId) => {
    if (!(await confirmDialog(options))) return;
    try {
      await run();
    } catch (error) {
      say(messageId, error.message);
    }
  };

  function drawMembers(members) {
    const body = $('members');
    body.replaceChildren();
    for (const m of members) {
      const actions = el('div', { class: 'row-actions' });
      if (m.you) {
        actions.append(
          el(
            'button',
            {
              type: 'button',
              class: 'text-button danger',
              onclick: () =>
                ask(
                  {
                    title: 'Leave this workspace?',
                    text: 'You lose access to its clients. You can still log in: you get a workspace of your own.',
                    label: 'Leave workspace',
                  },
                  async () => {
                    await api('/api/app/team/leave', { method: 'POST', data: {} });
                    location.assign('/login');
                  },
                  'members-message',
                ),
            },
            'Leave workspace',
          ),
        );
      } else if (owner) {
        actions.append(
          el(
            'button',
            {
              type: 'button',
              class: 'text-button danger',
              onclick: () =>
                ask(
                  {
                    title: `Remove ${m.name}?`,
                    text: 'They lose access to this workspace and its clients. Their account stays.',
                    label: 'Remove member',
                  },
                  async () => {
                    await api(`/api/app/team/members/${m.userId}`, { method: 'DELETE' });
                    say('members-message', `${m.name} was removed.`, 'success');
                    await load();
                  },
                  'members-message',
                ),
            },
            'Remove',
          ),
        );
      }
      body.append(
        el(
          'tr',
          {},
          el(
            'td',
            { class: 'team-member' },
            el('strong', {}, m.name),
            el('span', { class: 'email' }, m.email),
            m.you ? el('span', {}, 'You') : null,
          ),
          el('td', {}, rolePill(m.role)),
          el('td', {}, actions),
        ),
      );
    }
    $('members-table').hidden = false;
    $('status').textContent = owner
      ? `${members.length} ${members.length === 1 ? 'member' : 'members'}. As an owner, you can invite and remove people.`
      : 'Only owners can change the team. Ask an owner to invite or remove people.';
  }

  function drawInvitations(invitations) {
    if (!owner) return;
    $('pending-card').hidden = false;
    $('add-card').hidden = false;
    const body = $('pending');
    body.replaceChildren();
    for (const invitation of invitations) {
      body.append(
        el(
          'tr',
          {},
          el('td', { class: 'team-member' }, el('strong', {}, invitation.email)),
          el('td', {}, rolePill(invitation.role)),
          el(
            'td',
            {},
            el(
              'div',
              { class: 'row-actions' },
              el(
                'button',
                {
                  type: 'button',
                  class: 'text-button danger',
                  onclick: () =>
                    ask(
                      {
                        title: `Withdraw the invitation for ${invitation.email}?`,
                        text: 'You can invite them again later.',
                        label: 'Withdraw invitation',
                      },
                      async () => {
                        await api(`/api/app/invitations/${invitation.id}`, { method: 'DELETE' });
                        say(
                          'pending-message',
                          `Invitation for ${invitation.email} withdrawn.`,
                          'success',
                        );
                        await load();
                      },
                      'pending-message',
                    ),
                },
                'Withdraw',
              ),
            ),
          ),
        ),
      );
    }
    $('pending-table').hidden = !invitations.length;
    $('pending-empty').hidden = invitations.length > 0;
  }

  $('add-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const input = $('add-email');
    const button = event.currentTarget.querySelector('button');
    button.disabled = true;
    say('add-message', '', 'normal');
    try {
      await api('/api/app/invitations', { method: 'POST', data: { email: input.value.trim() } });
      say('add-message', `Invitation recorded for ${input.value.trim().toLowerCase()}.`, 'success');
      input.value = '';
      await load();
    } catch (error) {
      say('add-message', error.message);
    }
    button.disabled = false;
  });

  await load();
}

main().catch((error) => {
  $('status').textContent = error.status === 401 ? 'Log in to see your team.' : error.message;
});
