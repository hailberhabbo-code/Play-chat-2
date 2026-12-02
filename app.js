(() => {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const GAMES = window.GAMES || {};
  const CONFIG = window.CONFIG || {};
  const isNative = !!(
    window.Capacitor &&
    typeof window.Capacitor.isNativePlatform === 'function' &&
    window.Capacitor.isNativePlatform()
  );

  const store = {
    get(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* sin almacenamiento */ } },
  };

  const S = {
    ws: null,
    name: '',
    url: '',
    me: null,
    ready: false,
    view: 'login',
    contacts: [],
    chats: {},
    unread: {},
    current: null,
    game: null,
    invite: null,
    reconnectTimer: null,
  };

  /* ---------------------------------------------------------------- */
  /* Utilidades                                                        */
  /* ---------------------------------------------------------------- */
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  const fmtTime = (ts) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  function hue(name) {
    let h = 0;
    for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 360;
    return h;
  }
  function toast(msg, ms) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => t.classList.remove('show'), ms || 2600);
  }
  const setBanner = (on) => $('#conn-banner').classList.toggle('hidden', !on);
  function nav(view) {
    S.view = view;
    document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === 'screen-' + view));
  }
  function sendWS(obj) {
    if (S.ws && S.ws.readyState === 1) {
      S.ws.send(JSON.stringify(obj));
      return true;
    }
    return false;
  }
  function getToken() {
    let t = store.get('token');
    if (!t) {
      t = window.crypto && crypto.randomUUID
        ? crypto.randomUUID()
        : Date.now() + '-' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
      store.set('token', t);
    }
    return t;
  }
  function normUrl(v) {
    v = (v || '').trim();
    if (!v) return '';
    if (/^https?:\/\//i.test(v)) return v.replace(/^http/i, 'ws');
    if (!/^wss?:\/\//i.test(v)) return 'wss://' + v;
    return v;
  }
  function defaultServer() {
    const saved = store.get('server');
    if (saved) return saved;
    if (CONFIG.SERVER_URL) return CONFIG.SERVER_URL;
    if (!isNative && location.protocol.indexOf('http') === 0) {
      return (location.protocol === 'https:' ? 'wss' : 'ws') + '://' + location.host;
    }
    return '';
  }

  /* ---------------------------------------------------------------- */
  /* Conexión                                                          */
  /* ---------------------------------------------------------------- */
  function connect() {
    clearTimeout(S.reconnectTimer);
    if (S.ws) {
      const old = S.ws;
      S.ws = null;
      old.onclose = null;
      try { old.close(); } catch (e) { /* ignorar */ }
    }
    let ws;
    try {
      ws = new WebSocket(S.url);
    } catch (e) {
      return loginFail('Dirección de servidor inválida');
    }
    S.ws = ws;
    ws.onopen = () => ws.send(JSON.stringify({ t: 'login', name: S.name, token: getToken() }));
    ws.onmessage = (e) => {
      let m;
      try { m = JSON.parse(e.data); } catch (err) { return; }
      onMsg(m);
    };
    ws.onclose = () => {
      if (S.ws !== ws) return;
      S.ws = null;
      if (S.ready) {
        setBanner(true);
        S.reconnectTimer = setTimeout(connect, 2000);
      } else {
        loginFail('No se pudo conectar con el servidor. Revisa la dirección.');
      }
    };
    ws.onerror = () => {};
  }

  function loginFail(msg) {
    S.ready = false;
    store.set('auto', '');
    $('#login-error').textContent = msg;
    $('#btn-login').disabled = false;
    $('#btn-login').textContent = 'Entrar';
    if (S.view !== 'login') nav('login');
  }

  /* ---------------------------------------------------------------- */
  /* Mensajes del servidor                                             */
  /* ---------------------------------------------------------------- */
  function onMsg(m) {
    switch (m.t) {
      case 'login_ok':
        S.me = m.name;
        S.ready = true;
        store.set('name', m.name);
        store.set('auto', '1');
        setBanner(false);
        $('#me-label').textContent = m.name;
        $('#login-error').textContent = '';
        if (S.view === 'login') nav('list');
        if (S.current) sendWS({ t: 'history', with: S.current });
        break;

      case 'login_err':
        if (S.ws) {
          const w = S.ws;
          S.ws = null;
          w.onclose = null;
          try { w.close(); } catch (e) { /* ignorar */ }
        }
        loginFail(m.error || 'No se pudo entrar');
        break;

      case 'users':
        S.contacts = m.users;
        renderContacts();
        if (S.current) renderChatHeader();
        break;

      case 'msg': {
        const w = m.with;
        if (!S.chats[w]) S.chats[w] = [];
        S.chats[w].push(m.msg);
        const c = S.contacts.find((x) => x.name === w);
        if (c) c.last = { text: m.msg.text, ts: m.msg.ts, from: m.msg.from };
        if (w === S.current) {
          const box = $('#messages');
          box.append(bubble(m.msg));
          box.scrollTop = box.scrollHeight;
        } else if (m.msg.from !== S.me && !m.msg.sys) {
          S.unread[w] = (S.unread[w] || 0) + 1;
        }
        renderContacts();
        break;
      }

      case 'history':
        S.chats[m.with] = m.msgs;
        if (m.with === S.current) renderMessages();
        break;

      case 'invite':
        if (S.invite) {
          sendWS({ t: 'invite_reply', id: m.id, accept: false });
        } else {
          showInvite(m);
        }
        break;

      case 'invite_sent':
        toast('Invitación enviada a ' + m.to + '…');
        break;
      case 'invite_declined':
        toast(m.by + ' rechazó la partida');
        break;
      case 'invite_expired':
        if (S.invite && S.invite.id === m.id) closeInvite();
        toast('La invitación expiró');
        break;
      case 'invite_err':
        toast(m.error);
        break;

      case 'game_start':
        startGame(m);
        break;
      case 'game_state':
        if (S.game && S.game.id === m.id && S.game.inst) S.game.inst.onState(m);
        break;
      case 'game_paused':
        if (S.game && S.game.id === m.id) {
          S.game.inst.setPaused(true);
          toast(m.who + ' se desconectó. Esperando…');
        }
        break;
      case 'game_resumed':
        if (S.game && S.game.id === m.id) {
          S.game.inst.setPaused(false);
          toast('Rival reconectado');
        }
        break;
      case 'game_over':
        gameOver(m);
        break;

      default:
        break;
    }
  }

  /* ---------------------------------------------------------------- */
  /* Lista de chats                                                    */
  /* ---------------------------------------------------------------- */
  function avatar(name, online) {
    const a = el('div', 'avatar', (name[0] || '?').toUpperCase());
    a.style.background = 'hsl(' + hue(name) + ' 45% 45%)';
    if (online) a.append(el('span', 'dot'));
    return a;
  }

  function renderContacts() {
    const ul = $('#contact-list');
    ul.textContent = '';
    const list = S.contacts.slice().sort(
      (a, b) => ((b.last && b.last.ts) || 0) - ((a.last && a.last.ts) || 0) || a.name.localeCompare(b.name)
    );
    $('#empty-list').classList.toggle('hidden', list.length > 0);
    for (const c of list) {
      const li = el('li', 'contact');
      li.append(avatar(c.name, c.online));

      const mid = el('div', 'mid');
      let preview = c.online ? 'En línea' : 'Desconectado';
      if (c.last) preview = (c.last.from === S.me ? 'Tú: ' : '') + c.last.text;
      mid.append(el('div', 'cname', c.name), el('div', 'preview', preview));

      const meta = el('div', 'meta');
      if (c.last) meta.append(el('span', '', fmtTime(c.last.ts)));
      if (S.unread[c.name] > 0) meta.append(el('span', 'badge', String(S.unread[c.name])));

      li.append(mid, meta);
      li.onclick = () => openChat(c.name);
      ul.append(li);
    }
  }

  /* ---------------------------------------------------------------- */
  /* Chat                                                              */
  /* ---------------------------------------------------------------- */
  function bubble(m) {
    if (m.sys) return el('div', 'sys', m.text);
    const d = el('div', 'bubble ' + (m.from === S.me ? 'me' : 'them'));
    d.append(el('span', 'txt', m.text), el('span', 'time', fmtTime(m.ts)));
    return d;
  }

  function renderMessages() {
    const box = $('#messages');
    box.textContent = '';
    (S.chats[S.current] || []).forEach((m) => box.append(bubble(m)));
    box.scrollTop = box.scrollHeight;
  }

  function renderChatHeader() {
    const c = S.contacts.find((x) => x.name === S.current);
    $('#chat-name').textContent = S.current || '';
    $('#chat-status').textContent = c && c.online ? 'en línea' : 'desconectado';
    const av = $('#chat-avatar');
    av.textContent = ((S.current || '?')[0] || '?').toUpperCase();
    av.style.background = 'hsl(' + hue(S.current || '') + ' 45% 45%)';
  }

  function openChat(name) {
    const was = S.view;
    S.current = name;
    S.unread[name] = 0;
    renderChatHeader();
    renderMessages();
    if (!S.chats[name]) sendWS({ t: 'history', with: name });
    if (was === 'list') history.pushState({ v: 'chat' }, '');
    if (was !== 'game') nav('chat');
    renderContacts();
  }

  /* ---------------------------------------------------------------- */
  /* Juegos                                                            */
  /* ---------------------------------------------------------------- */
  function openGamesModal() {
    const c = S.contacts.find((x) => x.name === S.current);
    if (!c || !c.online) return toast(S.current + ' no está conectado');
    $('#games-with').textContent = S.current;
    const ul = $('#games-list');
    ul.textContent = '';
    Object.values(GAMES).forEach((g) => {
      const li = el('li');
      const info = el('div');
      info.append(el('div', 'gname', g.name), el('div', 'gdesc', g.desc));
      li.append(el('span', 'emoji', g.emoji), info);
      li.onclick = () => {
        $('#modal-games').classList.add('hidden');
        if (!sendWS({ t: 'invite', to: S.current, game: g.id })) toast('Sin conexión');
      };
      ul.append(li);
    });
    $('#modal-games').classList.remove('hidden');
  }

  function showInvite(m) {
    const def = GAMES[m.game];
    S.invite = m;
    $('#invite-title').textContent = (def ? def.emoji + ' ' : '') + m.from + ' te invita a jugar ' + (def ? def.name : m.game);
    $('#modal-invite').classList.remove('hidden');
  }
  function closeInvite() {
    S.invite = null;
    $('#modal-invite').classList.add('hidden');
  }

  function startGame(m) {
    const def = GAMES[m.game];
    if (!def) return toast('Este juego no está disponible en tu versión de la app');
    if (S.game && S.game.id === m.id) {
      S.game.inst.setPaused(false); // reconexión a la misma partida
      return;
    }
    if (S.game && S.game.inst) S.game.inst.destroy();
    S.game = null;
    closeInvite();
    $('#modal-games').classList.add('hidden');
    openChat(m.opponent);

    $('#game-overlay').classList.add('hidden');
    $('#game-title').textContent = def.emoji + ' ' + def.name;
    $('#game-sub').textContent = 'vs ' + m.opponent;
    if (S.view !== 'game') history.pushState({ v: 'game' }, '');
    nav('game');

    S.game = { id: m.id, game: m.game, opponent: m.opponent, over: false, inst: null };
    S.game.inst = def.create($('#game-canvas'), {
      role: m.role,
      cfg: m.cfg,
      sendPaddle: (x) => sendWS({ t: 'paddle', id: m.id, x }),
    });
  }

  function gameOver(m) {
    if (!S.game || S.game.id !== m.id) return;
    S.game.over = true;
    S.game.inst.stop();
    const ov = $('#game-overlay');
    ov.textContent = '';
    const won = m.winner === S.me;
    ov.append(el('h2', '', m.winner ? (won ? '🏆 ¡Ganaste!' : '😅 Perdiste') : 'Empate'));
    ov.append(el('p', 'score', m.players[0] + ' ' + m.score[0] + ' – ' + m.score[1] + ' ' + m.players[1]));
    if (m.reason) ov.append(el('p', 'muted', 'Motivo: ' + m.reason));
    const again = el('button', 'primary', '🔁 Revancha');
    again.onclick = () => {
      if (sendWS({ t: 'invite', to: S.game.opponent, game: S.game.game })) {
        again.disabled = true;
        again.textContent = 'Esperando…';
      }
    };
    const back = el('button', 'secondary', 'Volver al chat');
    back.onclick = () => history.back();
    ov.append(again, back);
    ov.classList.remove('hidden');
  }

  function closeGameUI() {
    if (S.game && S.game.inst) S.game.inst.destroy();
    S.game = null;
    $('#game-overlay').classList.add('hidden');
  }

  /* Botón "atrás" (el de la app y el físico de Android) */
  window.addEventListener('popstate', () => {
    if (S.view === 'game') {
      if (S.game && !S.game.over) {
        if (!window.confirm('¿Abandonar la partida? Perderás por abandono.')) {
          history.pushState({ v: 'game' }, '');
          return;
        }
        S.game.over = true;
        sendWS({ t: 'game_leave', id: S.game.id });
      }
      closeGameUI();
      nav('chat');
    } else if (S.view === 'chat') {
      S.current = null;
      renderContacts();
      nav('list');
    }
  });

  /* ---------------------------------------------------------------- */
  /* Eventos de la interfaz                                            */
  /* ---------------------------------------------------------------- */
  $('#login-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#inp-name').value.trim();
    const url = normUrl($('#inp-server').value);
    if (name.length < 2) return ($('#login-error').textContent = 'Escribe tu nombre (mínimo 2 letras)');
    if (!url) return ($('#login-error').textContent = 'Escribe la dirección del servidor');
    S.name = name;
    S.url = url;
    store.set('server', url);
    $('#login-error').textContent = '';
    $('#btn-login').disabled = true;
    $('#btn-login').textContent = 'Conectando…';
    connect();
  });

  $('#btn-logout').onclick = () => {
    store.set('auto', '');
    location.reload();
  };
  $('#btn-back').onclick = () => history.back();
  $('#btn-game-exit').onclick = () => history.back();
  $('#btn-games').onclick = openGamesModal;
  $('#btn-games-close').onclick = () => $('#modal-games').classList.add('hidden');
  $('#modal-games').addEventListener('click', (e) => {
    if (e.target.id === 'modal-games') e.target.classList.add('hidden');
  });
  $('#btn-invite-yes').onclick = () => {
    if (S.invite) sendWS({ t: 'invite_reply', id: S.invite.id, accept: true });
    closeInvite();
  };
  $('#btn-invite-no').onclick = () => {
    if (S.invite) sendWS({ t: 'invite_reply', id: S.invite.id, accept: false });
    closeInvite();
  };

  $('#composer').addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = $('#inp-msg');
    const text = inp.value.trim();
    if (!text || !S.current) return;
    if (!sendWS({ t: 'msg', to: S.current, text })) return toast('Sin conexión, reintentando…');
    inp.value = '';
    inp.focus();
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && S.ready && !S.ws) {
      clearTimeout(S.reconnectTimer);
      connect();
    }
  });

  /* ---------------------------------------------------------------- */
  /* Arranque                                                          */
  /* ---------------------------------------------------------------- */
  $('#inp-name').value = store.get('name');
  $('#inp-server').value = defaultServer();
  if (store.get('auto') === '1' && store.get('name') && $('#inp-server').value) {
    S.name = store.get('name');
    S.url = normUrl($('#inp-server').value);
    $('#btn-login').disabled = true;
    $('#btn-login').textContent = 'Conectando…';
    connect();
  }
})();
