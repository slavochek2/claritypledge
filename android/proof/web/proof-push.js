// P1738 Part 0, criterion 5 only: tells which shell the page runs in, and registers that shell's push
// token to the signed-in person's TEST account (user metadata, a throwaway that Part A replaces).
// The two values below are filled in by build-test-host.sh from .env.test.local; the anon key is
// the public one the site's own bundle already carries.
(function () {
  'use strict';
  var SUPABASE_URL = '__P1738_SUPABASE_URL__';
  var ANON_KEY = '__P1738_ANON_KEY__';
  // The whole package name, then the end or a slash: a package whose name merely starts with it does not count.
  var TWA_REFERRER = /^android-app:\/\/com\.claritypledge\.app\.proof\.twa(\/|$)/;

  var facts = document.getElementById('facts');
  var verdict = document.getElementById('verdict');
  function fact(name, value) {
    var dt = document.createElement('dt'); dt.textContent = name;
    var dd = document.createElement('dd'); dd.textContent = value == null ? '—' : String(value);
    dd.id = 'fact-' + name.toLowerCase().replace(/[^a-z]+/g, '-');
    facts.appendChild(dt); facts.appendChild(dd);
  }
  function say(text, cls) { verdict.textContent = text; verdict.className = cls || ''; }
  // After Accept, every failure points to a new ring: in the TWA a reload loses what the app handed
  // over, and a new ring is the one retry that works in both apps.
  function after(text) {
    if (!answered) return text;
    var m = /(?:;|\.)?\s*(sign in in the app, then )?reopen (?:this page|it)\.?$/i.exec(text);
    var base = m ? text.slice(0, m.index) : text.replace(/\.$/, '');
    return base + '; ' + (m && m[1] ? 'sign in in the app, then ' : '') + 'send another ring to check the answer again.';
  }
  function tail(token) { return typeof token === 'string' && token ? '…' + token.slice(-6) : null; }

  // The TWA hands its values over in the fragment of the launch address. Read them once, then drop
  // the fragment so the token does not stay in the address bar or the history entry.
  var frag = new URLSearchParams(location.hash.slice(1));
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  var query = new URLSearchParams(location.search);
  var answered = query.get('answered') === '1';
  // The id the sender gave this call, added by the call screen's Accept. The page cannot tell a
  // ring's id from one typed into the address by hand: the record compares it with the id
  // send-ring.mjs printed and with the app's log for that call.
  var callId = /^[A-Za-z0-9-]{8,64}$/.test(query.get('call') || '') ? query.get('call') : null;
  // The TEST user the ring was sent for. A pass needs that user to be the one signed in here, not
  // just any account this phone's token is also registered to.
  var forUser = /^[0-9a-f-]{36}$/.test(query.get('for') || '') ? query.get('for') : null;

  function shellInfo() {
    var cap = window.Capacitor;
    if (cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform() &&
        cap.Plugins && cap.Plugins.ProofShell) {
      return cap.Plugins.ProofShell.getInfo().then(function (i) {
        return { shell: 'capacitor', version: i.version, token: i.token || null, tokenError: i.tokenError,
                 notifications: i.notificationsEnabled };
      });
    }
    // Chrome sets this referrer only for a launch from the TWA app itself; a home-screen web app or a
    // browser tab cannot produce it.
    if (TWA_REFERRER.test(document.referrer) && frag.get('p1738') === '1') {
      return Promise.resolve({ shell: 'twa', version: frag.get('v'), token: frag.get('t'),
                               notifications: frag.get('n') === '1' });
    }
    // Opened by the TWA but without its values: a reload, after the page dropped the fragment.
    if (TWA_REFERRER.test(document.referrer)) {
      return Promise.reject(new Error('the app hands its values over only as it opens this page, and a reload does not repeat that; close the app, then open the proof link again from outside it'));
    }
    return Promise.resolve({ shell: null });
  }

  // The site's client keeps its session under a key named from this server's host
  // (supabase-js: sb-<first label of the host>-auth-token). A session saved for a server whose first
  // host label differs (the hosted TEST project) is never used; the key cannot tell apart two servers
  // that share a first label.
  var SESSION_KEY = 'sb-' + new URL(SUPABASE_URL).hostname.split('.')[0] + '-auth-token';
  function session() {
    try {
      var s = JSON.parse(localStorage.getItem(SESSION_KEY));
      return s && s.access_token && s.user ? s : null;
    } catch (e) { return null; }
  }

  // An expired session is refreshed here rather than sending the person away, because sending them
  // to sign in usually costs that answer a new ring. It waits until the page is shown, like every request here, and works
  // from the session saved at that moment. The new session is saved under the same key the site's
  // client reads, so the site carries on with it (this exchange uses up the old refresh token), but
  // only if the saved session is still the one refreshed: a sign-out or another sign-in during the
  // request wins, and the page stops.
  // Another tab of the site may refresh the same account while this page does: its saved session is
  // used when it is for the same account and still valid, whether this page's refresh worked or not.
  function adopted(cur) {
    var now = session();
    return now && now.refresh_token !== cur.refresh_token && now.user.id === cur.user.id
      && now.expires_at * 1000 > Date.now() + 30000 ? now : null;
  }
  function fresh(s) {
    return whenVisible().then(function () {
      var cur = session();
      if (!cur || cur.user.id !== s.user.id) throw new Error('the signed-in account changed while this page was hidden; reopen it');
      if (!cur.expires_at || cur.expires_at * 1000 > Date.now() + 30000) return cur;
      if (typeof cur.refresh_token !== 'string' || !cur.refresh_token) {
        throw new Error('the saved session has expired and holds no refresh token; sign in in the app, then reopen this page');
      }
      say('Refreshing the saved session…');
      var ctl = new AbortController();
      var timer = setTimeout(function () { ctl.abort(); }, 20000);
      return fetch(SUPABASE_URL + '/auth/v1/token?grant_type=refresh_token', {
        method: 'POST',
        headers: { apikey: ANON_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: cur.refresh_token }),
        redirect: 'error', // never resend the refresh token to another address
        signal: ctl.signal,
      }).then(function (r) {
        if (!r.ok) throw new Error('the saved session has expired and the TEST server refused to refresh it (' + r.status + '); sign in in the app, then reopen this page');
        return r.json();
      }).then(function (next) {
        clearTimeout(timer);
        var other = adopted(cur);
        if (other) return other;
        if (!next || typeof next.access_token !== 'string' || !next.user || next.user.id !== cur.user.id) {
          throw new Error('the TEST server answered the refresh without a session for this account; reopen this page');
        }
        var now = session();
        if (!now || now.refresh_token !== cur.refresh_token) {
          throw new Error('the signed-in account changed during the session refresh; reopen this page');
        }
        if (!next.expires_at && next.expires_in) next.expires_at = Math.floor(Date.now() / 1000) + next.expires_in;
        localStorage.setItem(SESSION_KEY, JSON.stringify(next));
        return next;
      }, function (e) {
        clearTimeout(timer);
        var other = adopted(cur);
        if (other) return other;
        throw e && e.name === 'AbortError' ? new Error('the TEST server did not answer the session refresh within 20 seconds; reopen this page') : e;
      });
    });
  }

  // A hidden page makes no requests (docs/technical/metered-services.md rule 3). The call screen
  // asks for this page only after the unlock succeeds; if it is hidden anyway, it registers or checks
  // once it is shown.
  function whenVisible() {
    if (document.visibilityState !== 'hidden') return Promise.resolve();
    say('Waiting until this page is on screen…');
    return new Promise(function (resolve) {
      document.addEventListener('visibilitychange', function onShow() {
        if (document.visibilityState === 'hidden') return;
        document.removeEventListener('visibilitychange', onShow);
        resolve();
      });
    });
  }

  // Each request waits until the page is shown, then refreshes the session if it is about to expire,
  // in the same step as the request: no wait sits between the expiry check and the send. If the page
  // was hidden again during a refresh, it waits and checks again. The account signed in here can
  // change meanwhile, so the session is read again right before sending.
  // Each request, answer body included, gets 20 seconds, so a stalled TEST server ends in a verdict.
  function auth(method, s, body) {
    return fresh(s).then(function () {
      if (document.visibilityState === 'hidden') return auth(method, s, body);
      var now = session();
      if (!now || now.user.id !== s.user.id) throw new Error('the signed-in account changed while this page was hidden; reopen it');
      var ctl = new AbortController();
      var timer = setTimeout(function () { ctl.abort(); }, 20000);
      return fetch(SUPABASE_URL + '/auth/v1/user', {
        method: method,
        headers: { apikey: ANON_KEY, Authorization: 'Bearer ' + now.access_token, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
        redirect: 'error', // never resend the access token to another address
        signal: ctl.signal,
      }).then(function (r) {
        if (!r.ok) throw new Error('auth server answered ' + r.status);
        return r.json();
      }).then(function (user) {
        clearTimeout(timer);
        return user;
      }, function (e) {
        clearTimeout(timer);
        throw e && e.name === 'AbortError' ? new Error('the TEST server did not answer within 20 seconds; reopen this page') : e;
      });
    }).then(function (user) {
      // And once more before any verdict: an answer that arrives after a switch is not shown.
      var now = session();
      if (!now || now.user.id !== s.user.id) throw new Error('the signed-in account changed during the request; reopen this page');
      return user;
    });
  }

  // Wait until shown before asking the app for anything: the Capacitor plugin may fetch a push token,
  // which can stall, so the app's answer also gets 20 seconds.
  function shellInfoWithin() {
    return Promise.race([shellInfo(), new Promise(function (_, reject) {
      setTimeout(function () { reject(new Error('the app did not report its push token within 20 seconds; reopen this page')); }, 20000);
    })]);
  }
  whenVisible().then(shellInfoWithin).then(function (info) {
    fact('Shell', info.shell || 'not the store app');
    fact('App version', info.version);
    fact('Push token', tail(info.token) || info.tokenError);
    fact('Notifications', info.shell ? (info.notifications ? 'allowed' : 'off') : null);
    fact('Call', answered ? callId || '(no call id)' : null);
    fact('Rang for', answered ? forUser || '(not named)' : null);
    fact('Referrer', document.referrer || '(none)');
    var s = session();
    fact('Signed in as', s ? s.user.id : null);
    if (!info.shell) return say('Not inside the store app: nothing registered.', 'fail');
    if (!s) return say(after('Not signed in on this page. Sign in in the app, then reopen this page.'), 'fail');
    // One slot per shell, so registering one app does not replace the other's token.
    var slot = 'p1738_push_' + info.shell;
    if (answered) {
      if (!callId || !forUser) return say('Opened as an answer, but without the ring’s call id and user: this was not opened from a ring.', 'fail');
      return auth('GET', s).then(function (user) {
        var reg = (user.user_metadata || {})[slot] || {};
        fact('Registered token', tail(reg.token));
        var same = Boolean(reg.token) && Object.is(reg.token, info.token);
        if (user.id !== forUser) return say('Answered call ' + callId + ', but signed in as ' + user.id + ', not ' + forUser + ', the person it rang for. Sign in in the app as that person, then send another ring to check the answer again.', 'fail');
        say(same ? 'Answered call ' + callId + ': signed in as ' + user.id + ', the person it rang for, whose token this app holds.'
                 : 'Answered call ' + callId + ', but this app’s token is not the one registered to ' + user.id + '. Open the proof link in this app to register it, then send another ring to check the answer again.',
            same ? 'pass' : 'fail');
      });
    }
    if (!info.token) {
      return say(info.shell === 'twa'
        ? 'The app had no push token yet when it opened this page. Close the app, then open the proof link again from outside it (the app hands its token over only as it opens the page; reloading here does not).'
        : 'The app has no push token yet. Open this proof link in the app again.', 'fail');
    }
    if (!info.notifications) return say('Notifications are off for this app, so a ring would be silent: nothing registered.', 'fail');
    var registration = {};
    registration[slot] = { token: info.token, version: info.version, registered_at: new Date().toISOString() };
    return auth('PUT', s, { data: registration }).then(function (user) {
      // The answer carries the stored metadata: a pass needs this exact registration in it.
      var stored = (user.user_metadata || {})[slot] || {};
      if (stored.token !== info.token || stored.registered_at !== registration[slot].registered_at) {
        return say('The TEST server answered, but its record does not hold this app’s new token: nothing confirmed registered.', 'fail');
      }
      say('Registered this app’s push token to ' + user.id + ' (' + info.shell + ').', 'pass');
    });
  }).catch(function (e) {
    say('Failed: ' + after(String(e && e.message ? e.message : e)), 'fail');
  });
})();
