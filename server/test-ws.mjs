// Smoke test: 2 clientes (goleiro + linha) disparam todas as acoes.
import WebSocket from 'ws';
const mk = (name, role, team) => new Promise((res) => { const ws = new WebSocket('ws://localhost:3000/ws'); ws.on('open', () => ws.send(JSON.stringify({ t: 'join', name, room: 'TESTE', role, team }))); let snaps = 0, ev = {}; ws.on('message', (d) => { const m = JSON.parse(d); if (m.t === 's') { snaps++; (m.ev || []).forEach((e) => ev[e.k] = (ev[e.k] || 0) + 1); } if (m.t === 'error') console.log('erro', m.m); }); res({ ws, get snaps() { return snaps; }, ev }); });
const a = await mk('Goleiro', 'gk', 0), b = await mk('Linha', 'fp', 1);
await new Promise((r) => setTimeout(r, 500));
a.ws.send(JSON.stringify({ t: 'start' }));
const acts = ['shoot', 'pass', 'lob', 'tackle', 'slide', 'spin', 'elastico', 'chapeu', 'dive', 'catch', 'spread', 'punch'];
for (let i = 0; i < 40; i++) {
  for (const c of [a, b]) { c.ws.send(JSON.stringify({ t: 'in', mx: Math.sin(i), mz: Math.cos(i), sp: 1 })); c.ws.send(JSON.stringify({ t: 'act', a: acts[i % acts.length], p: 0.7, dir: i * 0.5, side: 1 })); }
  await new Promise((r) => setTimeout(r, 120));
}
console.log('snaps', a.snaps, b.snaps, 'eventos', a.ev);
process.exit(0);
