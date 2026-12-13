// Teste headless: sala com bots simulando uma partida acelerada.
import { Room } from './room.js';
import { ST } from '../public/js/shared.js';
const r = new Room('T', () => {});
clearInterval(r.timer);
const c = { id: 1, name: 'Teste', ws: { readyState: 1, send() {} } };
console.log('join:', r.join(c, { team: 0, role: 'fp' }));
r.duration = 120; r.startMatch();
const stats = {}; let goals = 0, evs = {};
for (let i = 0; i < 60 * 130; i++) {
  r.step();
  for (const e of r.events) { evs[e.k] = (evs[e.k] || 0) + 1; }
  r.events = [];
  if (isNaN(r.ball.x) || isNaN(r.ents[1].x)) { console.log('NaN em', i); break; }
}
console.log('fase', r.phase, 'placar', r.score, 'eventos', evs);
console.log('bola', r.ball);
