/**
 * Bonkverse — popup.js
 *
 * Who the extension is signed in as, with the one action that fits:
 * Sign out, or Connect on bonkverse.io. Everything goes through the
 * background (background.js); the popup never sees a key.
 */
(function () {
  const ext = globalThis.browser?.runtime?.id ? globalThis.browser : globalThis.chrome;
  const box = document.getElementById('account');
  document.getElementById('version').textContent = 'v' + ext.runtime.getManifest().version;

  const ERRORS = {
    not_found: 'Bonkverse sign-in isn’t open yet.',
    unavailable: 'Can’t reach Bonkverse right now.',
    paused: 'bonk.io is busy. Trying again soon.',
    busy: 'Lots of people are signing in. Trying again soon.',
    rate_limited: 'Too many tries. Trying again soon.',
    remember_token_rejected: 'bonk.io didn’t accept your saved login. Log in on bonk.io again.',
    protected_account: 'This account signs in on bonkverse.io. Use Connect.',
  };

  function ask(type) {
    return Promise.resolve(ext.runtime.sendMessage({ type })).catch(() => null);
  }

  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    Object.assign(node, props);
    for (const child of children) node.append(child);
    return node;
  }

  function render(state) {
    box.replaceChildren();
    if (!state) {
      box.append(el('p', { className: 'muted', textContent: 'Something went wrong. Close and open this again.' }));
      return;
    }
    if (state.signedIn) {
      const name = el('strong', { textContent: state.account });
      box.append(el('p', { className: 'status' }, 'Signed in as ', name));
      // The rest of the group, as a count first (a group can be long).
      const others = (state.group || []).filter((n) => n !== state.account);
      if (others.length) {
        const list = el('p', { className: 'muted', textContent: others.join(', '), hidden: true });
        const more = el('button', {
          type: 'button',
          className: 'link',
          textContent: `+ ${others.length} other account${others.length === 1 ? '' : 's'} in your group`,
        });
        more.addEventListener('click', () => {
          list.hidden = !list.hidden;
        });
        box.append(el('p', { className: 'muted' }, more), list);
      }
      const out = el('button', { type: 'button', className: 'btn', textContent: 'Sign out' });
      out.addEventListener('click', async () => {
        out.disabled = true;
        render(await ask('identity:signOut'));
      });
      box.append(out);
      return;
    }
    box.append(el('p', { className: 'status', textContent: 'Not signed in' }));
    if (state.signedOut) {
      box.append(el('p', { className: 'muted', textContent: 'You signed out. Log in on bonk.io again, or connect here, to sign back in.' }));
    } else {
      box.append(el('p', { className: 'muted', textContent: 'Signing in links your bonk.io account to Bonkverse:' }));
      box.append(
        el(
          'ul',
          { className: 'perks' },
          el('li', {}, el('span', { className: 'tag', textContent: 'Now' }), ' Bonkverse knows it’s you, here and on bonkverse.io.'),
          el('li', {}, el('span', { className: 'tag tag--soon', textContent: 'Soon' }), ' Your kills, hit rate and wins saved to your profile.'),
        ),
      );
      box.append(el('p', { className: 'muted', textContent: 'Easiest: log in on bonk.io with “Remember me” ticked. Or:' }));
    }
    const connect = el('button', { type: 'button', className: 'btn btn--primary', textContent: 'Connect on bonkverse.io' });
    connect.addEventListener('click', () => {
      ext.tabs.create({ url: state.connectUrl });
      window.close();
    });
    box.append(connect);
    if (state.error && ERRORS[state.error]) box.append(el('p', { className: 'note', textContent: ERRORS[state.error] }));
  }

  // A newer Bonkverse? One line and the way to get it.
  async function renderUpdate() {
    const u = await ask('updates:get');
    const card = document.getElementById('update');
    if (!u || !u.outdated) return;
    card.replaceChildren(el('p', { className: 'status', textContent: `Version ${u.latest} is out` }), el('p', { className: 'muted', textContent: `You have ${u.current}.` }));
    if (u.canUpdateNow || u.storeUrl) {
      const go = el('button', { type: 'button', className: 'btn btn--primary', textContent: u.canUpdateNow ? 'Update now' : 'Get the update' });
      go.addEventListener('click', async () => {
        if (!u.canUpdateNow) {
          ext.tabs.create({ url: u.storeUrl });
          return window.close();
        }
        go.disabled = true;
        const r = await ask('updates:updateNow');
        if (r && r.ok) go.textContent = 'Updating…';
        else if (r && r.storeUrl) ext.tabs.create({ url: r.storeUrl });
        else go.textContent = 'Your browser will update it soon';
      });
      card.append(go);
    }
    card.hidden = false;
  }

  (async () => {
    renderUpdate();
    render(await ask('identity:get'));
    // Then check with the site, in case the key was signed out in Settings.
    render(await ask('identity:refresh'));
  })();
})();
