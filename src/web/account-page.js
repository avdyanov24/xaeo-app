// Account page: sign-in settings (password, other sessions), the workspace data download and,
// for owners, deleting the workspace.
// All text goes through textContent; no inline script or style.
const $ = (id) => document.getElementById(id);

async function api(path, data) {
  let response;
  try {
    response = await fetch(path, {
      method: data === undefined ? 'GET' : 'POST',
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
    location.assign('/login?next=%2Faccount');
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

const say = (id, text, kind = 'error') => {
  const node = $(id);
  node.textContent = text;
  node.dataset.kind = kind;
};
const limitedText = 'Too many attempts. Try again in 15 minutes.';

async function main() {
  const { user, workspace } = await api('/api/session');
  $('status').hidden = true;
  $('account-email').textContent = user.email;
  $('signin').hidden = false;
  $('data').hidden = false;
  const owner = workspace.role === 'owner';
  $('download-workspace').hidden = !owner;
  $('data-owner-note').hidden = owner;

  $('password-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    say('password-message', '', 'normal');
    if (form.elements.newPassword.value !== form.elements.confirmPassword.value) {
      form.elements.confirmPassword.setAttribute('aria-invalid', 'true');
      say('password-message', 'Passwords do not match.');
      form.elements.confirmPassword.focus();
      return;
    }
    form.elements.confirmPassword.removeAttribute('aria-invalid');
    button.disabled = true;
    try {
      await api('/api/account/password', {
        currentPassword: form.elements.currentPassword.value,
        newPassword: form.elements.newPassword.value,
      });
      form.reset();
      say('password-message', 'Password changed. Your other sessions were signed out.', 'success');
    } catch (error) {
      say('password-message', error.status === 429 ? limitedText : error.message);
    }
    button.disabled = false;
  });

  $('revoke-others').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const { ended } = await api('/api/account/sessions/revoke-others', {});
      say(
        'revoke-message',
        ended
          ? `Signed out ${ended} other ${ended === 1 ? 'session' : 'sessions'}.`
          : 'No other sessions were signed in.',
        'success',
      );
    } catch (error) {
      say('revoke-message', error.message);
    }
    button.disabled = false;
  });

  if (owner) await deletionControls();
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dateOf = (iso) => {
  const d = new Date(iso);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
};

/** Owners only: ask for the workspace deletion in two clicks, and cancel it while it is pending. */
async function deletionControls() {
  const { deletion } = await api('/api/account/deletion');
  const show = (state) => {
    $('delete-pending').hidden = !state.pending;
    if (state.pending) {
      $('delete-pending').textContent = `The workspace will be deleted on ${dateOf(
        state.pending.executeAfter,
      )}. Until then you can keep using it.`;
    }
    $('delete-request').hidden = state.pending || state.confirming;
    $('delete-confirm').hidden = !state.confirming;
    $('delete-keep').hidden = !state.confirming;
    $('delete-cancel').hidden = !state.pending;
  };
  show({ pending: deletion, confirming: false });
  $('delete').hidden = false;
  if (location.hash === '#delete') $('delete').scrollIntoView();

  const act = async (button, path, onDone) => {
    button.disabled = true;
    say('delete-message', '', 'normal');
    try {
      onDone((await api(path, {})).deletion);
    } catch (error) {
      say('delete-message', error.message);
    }
    button.disabled = false;
  };
  $('delete-request').addEventListener('click', () => {
    show({ pending: null, confirming: true });
    $('delete-keep').focus();
  });
  $('delete-keep').addEventListener('click', () => {
    show({ pending: null, confirming: false });
    $('delete-request').focus();
  });
  $('delete-confirm').addEventListener('click', (event) =>
    act(event.currentTarget, '/api/account/deletion-request', (pending) => {
      show({ pending, confirming: false });
      say('delete-message', 'Deletion scheduled.', 'success');
    }),
  );
  $('delete-cancel').addEventListener('click', (event) =>
    act(event.currentTarget, '/api/account/deletion-cancel', () => {
      show({ pending: null, confirming: false });
      say('delete-message', 'Deletion cancelled. Nothing was removed.', 'success');
    }),
  );
}

main().catch((error) => {
  const node = $('status');
  node.hidden = false;
  node.textContent = error.status === 401 ? 'Log in to see your account.' : error.message;
});
