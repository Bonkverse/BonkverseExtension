/**
 * Bonkverse — remember-tap.js  (MAIN world, bonk.io game frame)
 *
 * Notices bonk.io's sign-in tokens where bonk itself handles them
 * (docs: github.com/WolfRichie/Demystify-Bonk, "Account Endpoints"):
 *
 *   login_legacy.php / register_legacy.php  → `token` (the session token,
 *                                              every login) and, when
 *                                              "Remember me" was ticked,
 *                                              `rememberToken` in the answer
 *   login_auto.php                          → `rememberToken` in the request
 *                                              (bonk's automatic login on a
 *                                              later visit) and `token` in
 *                                              the answer, if it succeeds
 *
 * and hands them to core/remember-relay.js (isolated world, same frame),
 * which passes them to the background (background/identity.js). Any login
 * proves who's playing (site measurement, 2026-11-30): the background signs
 * in with the remember-me token when there is one, else the session token,
 * and sends Bonkverse every newer token after that (the freshest wins). bonk sends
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
  const usable = (token, max) => (typeof token === 'string' && token && token.length <= max ? token : null);
  function hand({ remember, session, name, typed }) {
    remember = usable(remember, 512);
    session = usable(session, 2000);
    if (!remember && !session) return;
    window.postMessage({ channel: CHANNEL, remember, session, name: name || null, typed }, location.origin);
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
        hand({
          remember: script === 'login_auto' ? sent : answer.rememberToken,
          session: answer.token,
          name,
          typed: script !== 'login_auto',
        });
      });
    }
    return send.apply(this, arguments);
  };
})();
