/**
 * Bonkverse — remember-tap.js  (MAIN world, bonk.io game frame)
 *
 * Notices bonk.io's remember-me token where bonk itself handles it
 * (docs: github.com/WolfRichie/Demystify-Bonk, "Account Endpoints"):
 *
 *   login_legacy.php / register_legacy.php  → `rememberToken` in the answer,
 *                                              when "Remember me" was ticked
 *   login_auto.php                          → `rememberToken` in the request
 *                                              (bonk's automatic login on a
 *                                              later visit), if it succeeds
 *
 * and hands it to core/remember-relay.js (isolated world, same frame),
 * which passes it to the background (background/identity.js). bonk sends
 * these with XMLHttpRequest and a form-encoded body. Passwords are never
 * read. Wraps the prototype once, alongside any other mod's wrapper.
 */
(function () {
  if (window.__bonkverseRememberTap) return;
  window.__bonkverseRememberTap = true;

  const SCRIPT = /\/scripts\/(login_legacy|register_legacy|login_auto|login_clearauto)\.php(\?|$)/;
  const CHANNEL = 'bonkverse:remember';
  const SESSION = 'bonkverse:bonk-session';

  // Who's logged in on bonk.io: nobody when the page starts, a name after
  // a login, nobody after bonk's logout (login_clearauto.php).
  function session(name, loading) {
    try {
      window.postMessage({ channel: SESSION, name: name || null, loading: Boolean(loading) }, location.origin);
    } catch (_) {
      /* no page to tell (tests) */
    }
  }
  session(null, true);

  // `typed`: from a password the player just typed (login_legacy /
  // register_legacy), not bonk's automatic login. After a Sign out, only a
  // typed login signs the extension back in.
  function hand(token, typed) {
    if (typeof token !== 'string' || !token || token.length > 512) return;
    window.postMessage({ channel: CHANNEL, token, typed }, location.origin);
  }

  function field(body, name) {
    try {
      if (typeof body === 'string') {
        // Form-encoded, as bonk sends it; JSON just in case that changes.
        if (/^\s*\{/.test(body)) {
          const value = JSON.parse(body)[name];
          return typeof value === 'string' ? value : null;
        }
        return new URLSearchParams(body).get(name);
      }
      if (body && typeof body.get === 'function') return body.get(name);
    } catch (_) {
      /* not a body we can read */
    }
    return null;
  }

  const XHR = window.XMLHttpRequest && window.XMLHttpRequest.prototype;
  if (!XHR) return;
  const open = XHR.open;
  const send = XHR.send;

  XHR.open = function (method, url) {
    try {
      const m = SCRIPT.exec(String(url));
      this.__bvRemember = m ? m[1] : null;
    } catch (_) {
      this.__bvRemember = null;
    }
    return open.apply(this, arguments);
  };

  XHR.send = function (body) {
    const script = this.__bvRemember;
    if (script === 'login_clearauto') {
      session(null, false);
    } else if (script) {
      const sent = script === 'login_auto' ? field(body, 'rememberToken') : null;
      this.addEventListener('load', () => {
        let answer;
        try {
          answer = JSON.parse(this.responseText);
        } catch (_) {
          return;
        }
        if (!answer || answer.r !== 'success') return;
        const name = typeof answer.username === 'string' ? answer.username.slice(0, 40) : '';
        if (name) session(name, false);
        // Logged in on bonk.io (never the token): the sign-in card's cue.
        try {
          window.bonkverse?.emit?.('bonkLogin', { name, remembered: Boolean(sent || answer.rememberToken) });
        } catch (_) {
          /* no bonkverse here (tests) */
        }
        if (script === 'login_auto') hand(sent, false);
        else hand(answer.rememberToken, true);
      });
    }
    return send.apply(this, arguments);
  };
})();
