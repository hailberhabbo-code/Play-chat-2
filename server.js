'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const pong = require('./pong');

const PORT = process.env.PORT || 8080;
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');
const WWW = path.join(__dirname, '..', 'www');
const NAME_RE = /^[\p{L}\p{N}_\- ]{2,20}$/u;
const MAX_TEXT = 2000;
const MAX_HISTORY = 300;
const RECONNECT_GRACE_MS = 10000;

/* ------------------------------------------------------------------ */
/* Persistencia simple en un archivo JSON                              */
/* ------------------------------------------------------------------ */
const db = { tokens: {}, history: {} };
try {
  const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  db.tokens = raw.tokens || {};
  db.history = raw.history || {};
} catch {
  /* primera ejecución */
}
let saveTimer = null;
function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    fs.writeFile(DATA_FILE, JSON.stringify(db), () => {});
  }, 1000);
}

/* ------------------------------------------------------------------ */
/* HTTP: health check + (opcional) sirve la app web para probar        */
/* ------------------------------------------------------------------ */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

const server = http.createServer((req, res) => {
  if (req.url === '/healthz') {
    res.writeHead(200);
    return res.end('ok');
  }
  if (!fs.existsSync(WWW)) {
    res.writeHead(200);
    return res.end('ChatPlay server OK');
  }
  let rel;
  try {
    rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  } catch {
    res.writeHead(400);
    return res.end();
  }
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(WWW, rel));
  if (!file.startsWith(WWW + path.sep)) {
    res.writeHead(403);
    return res.end();
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404);
      return res.end('Not found');
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
});

/* ------------------------------------------------------------------ */
/* Estado en memoria                                                   */
/* ------------------------------------------------------------------ */
const online = new Map(); // nombre -> ws
const invites = new Map(); // id -> { id, from, to, game }
const games = new Map(); // id -> partida
const userGame = new Map(); // nombre -> id de partida

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const pairKey = (a, b) => [a, b].sort().join('|');
const gameOf = (name) => {
  const id = userGame.get(name);
  return id ? games.get(id) : null;
};
const otherOf = (g, name) => (g.players[0] === name ? g.players[1] : g.players[0]);
const r1 = (v) => Math.round(v * 10) / 10;

function send(ws, obj) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
}

function addMessage(a, b, msg) {
  const k = pairKey(a, b);
  const arr = db.history[k] || (db.history[k] = []);
  arr.push(msg);
  if (arr.length > MAX_HISTORY) arr.splice(0, arr.length - MAX_HISTORY);
  save();
}

function contactList(forName) {
  return Object.keys(db.tokens)
    .filter((n) => n !== forName)
    .map((n) => {
      const h = db.history[pairKey(forName, n)];
      const last = h && h.length ? h[h.length - 1] : null;
      return {
        name: n,
        online: online.has(n),
        last: last ? { text: last.text, ts: last.ts, from: last.from } : null,
      };
    });
}

function broadcastUsers() {
  for (const [name, ws] of online) send(ws, { t: 'users', users: contactList(name) });
}

/* ------------------------------------------------------------------ */
/* Partidas                                                            */
/* ------------------------------------------------------------------ */
function startMsg(g, name) {
  return {
    t: 'game_start',
    id: g.id,
    game: g.type,
    role: g.players[0] === name ? 'host' : 'guest',
    opponent: otherOf(g, name),
    cfg: pong.CFG,
  };
}

function startGame(type, a, b) {
  const g = {
    id: crypto.randomUUID(),
    type,
    players: [a, b],
    state: pong.newPong(),
    tick: 0,
    paused: null,
    timer: null,
  };
  games.set(g.id, g);
  userGame.set(a, g.id);
  userGame.set(b, g.id);
  send(online.get(a), startMsg(g, a));
  send(online.get(b), startMsg(g, b));
}

function broadcastState(g) {
  const s = g.state;
  const b = s.ball;
  const msg = {
    t: 'game_state',
    id: g.id,
    b: [r1(b.x), r1(b.y), r1(b.vx), r1(b.vy)],
    p: s.p.map(r1),
    s: s.score,
    w: Math.round(s.wait * 100) / 100,
  };
  g.players.forEach((p) => send(online.get(p), msg));
}

function endGame(g, winner, reason) {
  if (!games.has(g.id)) return;
  clearTimeout(g.timer);
  games.delete(g.id);
  g.players.forEach((p) => userGame.delete(p));

  const [a, b] = g.players;
  const sc = g.state.score;
  const payload = { t: 'game_over', id: g.id, winner: winner || null, reason: reason || '', score: sc, players: g.players };
  g.players.forEach((p) => send(online.get(p), payload));

  const text =
    `🏓 Pong: ${a} ${sc[0]} – ${sc[1]} ${b}. ` +
    (winner ? `Ganó ${winner}` : 'Empate') +
    (reason ? ` (${reason})` : '');
  const msg = { from: 'system', text, ts: Date.now(), sys: true };
  addMessage(a, b, msg);
  send(online.get(a), { t: 'msg', with: b, msg });
  send(online.get(b), { t: 'msg', with: a, msg });
}

let lastTick = Date.now();
setInterval(() => {
  const now = Date.now();
  const dt = Math.min((now - lastTick) / 1000, 0.05);
  lastTick = now;
  for (const g of games.values()) {
    if (g.paused) continue;
    const ev = pong.step(g.state, dt);
    if (ev && ev.over) {
      endGame(g, g.players[ev.point]);
      continue;
    }
    if (++g.tick % 2 === 0) broadcastState(g);
  }
}, 1000 / 60);

/* ------------------------------------------------------------------ */
/* WebSocket                                                           */
/* ------------------------------------------------------------------ */
const wss = new WebSocketServer({ server, maxPayload: 16 * 1024 });

setInterval(() => {
  wss.clients.forEach((ws) => {
    if (ws.isAlive === false) return ws.terminate();
    ws.isAlive = false;
    ws.ping();
  });
}, 30000);

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.user = null;
  ws.on('pong', () => {
    ws.isAlive = true;
  });
  ws.on('message', (raw) => {
    let m;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    if (!m || typeof m !== 'object') return;
    handle(ws, m);
  });
  ws.on('close', () => onClose(ws));
  ws.on('error', () => {});
});

function onClose(ws) {
  const name = ws.user;
  if (!name || online.get(name) !== ws) return; // conexión reemplazada
  online.delete(name);
  const g = gameOf(name);
  if (g) {
    g.paused = name;
    clearTimeout(g.timer);
    g.timer = setTimeout(() => endGame(g, otherOf(g, name), 'desconexión'), RECONNECT_GRACE_MS);
    send(online.get(otherOf(g, name)), { t: 'game_paused', id: g.id, who: name });
  }
  broadcastUsers();
}

function login(ws, m) {
  const raw = String(m.name || '').trim();
  const token = String(m.token || '');
  if (!NAME_RE.test(raw)) {
    return send(ws, { t: 'login_err', error: 'Nombre inválido: usa 2–20 letras, números, espacios, - o _' });
  }
  if (token.length < 8) return send(ws, { t: 'login_err', error: 'Token inválido' });

  const existing = Object.keys(db.tokens).find((n) => n.toLowerCase() === raw.toLowerCase());
  const name = existing || raw;
  const hash = sha(token);
  if (existing && db.tokens[existing] !== hash) {
    return send(ws, { t: 'login_err', error: 'Ese nombre ya lo usa otro dispositivo. Elige otro.' });
  }
  if (!existing) {
    db.tokens[name] = hash;
    save();
  }

  const old = online.get(name);
  if (old && old !== ws) {
    old.user = null;
    old.close();
  }
  ws.user = name;
  online.set(name, ws);
  send(ws, { t: 'login_ok', name });

  const g = gameOf(name);
  if (g) {
    if (g.paused === name) {
      g.paused = null;
      clearTimeout(g.timer);
      send(online.get(otherOf(g, name)), { t: 'game_resumed', id: g.id });
    }
    send(ws, startMsg(g, name));
  }
  broadcastUsers();
}

function handle(ws, m) {
  if (m.t === 'login') return login(ws, m);
  if (!ws.user) return;
  const me = ws.user;

  switch (m.t) {
    case 'msg': {
      const to = String(m.to || '');
      const text = String(m.text || '').trim().slice(0, MAX_TEXT);
      if (!text || !db.tokens[to] || to === me) return;
      const msg = { from: me, text, ts: Date.now() };
      addMessage(me, to, msg);
      send(ws, { t: 'msg', with: to, msg });
      send(online.get(to), { t: 'msg', with: me, msg });
      break;
    }

    case 'history': {
      const other = String(m.with || '');
      const msgs = db.history[pairKey(me, other)] || [];
      send(ws, { t: 'history', with: other, msgs: msgs.slice(-100) });
      break;
    }

    case 'invite': {
      const to = String(m.to || '');
      if (m.game !== 'pong') return send(ws, { t: 'invite_err', error: 'Juego desconocido' });
      const target = online.get(to);
      if (!target) return send(ws, { t: 'invite_err', error: `${to} no está conectado` });
      if (gameOf(me) || gameOf(to)) return send(ws, { t: 'invite_err', error: 'Alguno de los dos ya está en una partida' });
      const id = crypto.randomUUID();
      invites.set(id, { id, from: me, to, game: m.game });
      send(target, { t: 'invite', id, from: me, game: m.game });
      send(ws, { t: 'invite_sent', id, to, game: m.game });
      setTimeout(() => {
        if (invites.delete(id)) {
          send(ws, { t: 'invite_expired', id });
          send(target, { t: 'invite_expired', id });
        }
      }, 30000);
      break;
    }

    case 'invite_reply': {
      const inv = invites.get(m.id);
      if (!inv || inv.to !== me) return;
      invites.delete(m.id);
      const from = online.get(inv.from);
      if (!m.accept) return send(from, { t: 'invite_declined', id: inv.id, by: me });
      if (!from || gameOf(inv.from) || gameOf(inv.to)) {
        return send(ws, { t: 'invite_err', error: 'La partida ya no está disponible' });
      }
      startGame(inv.game, inv.from, inv.to);
      break;
    }

    case 'paddle': {
      const g = gameOf(me);
      if (!g || g.id !== m.id) return;
      const x = Number(m.x);
      if (!Number.isFinite(x)) return;
      pong.setPaddle(g.state, g.players.indexOf(me), x);
      break;
    }

    case 'game_leave': {
      const g = gameOf(me);
      if (g && g.id === m.id) endGame(g, otherOf(g, me), 'abandono');
      break;
    }

    default:
      break;
  }
}

server.listen(PORT, () => console.log(`ChatPlay server escuchando en el puerto ${PORT}`));
