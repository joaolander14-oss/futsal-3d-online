// Servidor proprio: HTTP (arquivos do jogo) + WebSocket (partida online, ate 8 jogadores por sala).
// Uso: node server/server.js   (porta padrao 3000, ou PORT=xxxx)
import http from 'node:http';
import os from 'node:os';
import { WebSocketServer } from 'ws';
import { staticHandler } from './static.js';
import { Room } from './room.js';

const PORT = Number(process.env.PORT) || 3000;
const server = http.createServer((req, res) => {
  if (req.url === '/health') { res.writeHead(200); return res.end('ok'); }
  if (req.url === '/rooms') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify([...rooms.values()].map((r) => ({ code: r.code, players: r.clients.size, phase: r.phase }))));
  }
  staticHandler(req, res);
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });
const rooms = new Map();
let nextId = 1;

function sanitizeName(n) {
  return String(n || 'Jogador').replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, 14) || 'Jogador';
}
function sanitizeCode(c) {
  return String(c || 'SALA1').toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 10) || 'SALA1';
}

wss.on('connection', (ws) => {
  const c = { id: nextId++, ws, name: 'Jogador', room: null, ent: null, msgs: 0, t0: Date.now() };
  ws.on('message', (raw) => {
    // limitacao simples contra flood (max ~120 msg/s)
    const now = Date.now();
    if (now - c.t0 > 1000) { c.t0 = now; c.msgs = 0; }
    if (++c.msgs > 120) return;
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m.t !== 'string') return;
    if (m.t === 'join') {
      if (c.room) return;
      c.name = sanitizeName(m.name);
      const code = sanitizeCode(m.room);
      let room = rooms.get(code);
      if (!room) { room = new Room(code, (cd) => rooms.delete(cd)); rooms.set(code, room); }
      const err = room.join(c, { team: m.team, role: m.role });
      if (err) { ws.send(JSON.stringify({ t: 'error', m: err })); if (!room.clients.size) { clearInterval(room.timer); rooms.delete(code); } }
      return;
    }
    c.room?.handle(c, m);
  });
  ws.on('close', () => c.room?.leave(c));
  ws.on('error', () => c.room?.leave(c));
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n  FUTSAL 3D - servidor rodando na porta ${PORT}`);
  console.log(`  Local:  http://localhost:${PORT}`);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal) console.log(`  Rede:   http://${i.address}:${PORT}   (amigos na mesma rede entram por aqui)`);
  }
  console.log('');
});
