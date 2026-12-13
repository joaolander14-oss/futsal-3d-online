// Cliente: renderizacao Three.js, entrada, rede e interface.
import * as THREE from 'three';
import { C, ST, ST_DUR, clamp, angDiff } from './shared.js';
import { loadCharacterModel, Character } from './character.js';
import { buildCourt } from './court.js';
import { initAudio, sfx } from './audio.js';

const $ = (id) => document.getElementById(id);
const canvas = $('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(48, 1, 0.1, 300);
const court = buildCourt(scene, renderer);

const KITS = {
  0: { shirt: '#2b6fe0', trim: '#ffffff', shorts: '#16337a', sock: '#2b6fe0', shoe: '#111111' },
  1: { shirt: '#d9322e', trim: '#ffffff', shorts: '#7a1613', sock: '#d9322e', shoe: '#111111' },
  g0: { shirt: '#b8f01c', trim: '#222222', shorts: '#222222', sock: '#b8f01c', shoe: '#111111' },
  g1: { shirt: '#ff8a1f', trim: '#222222', shorts: '#222222', sock: '#ff8a1f', shoe: '#111111' },
};
const SKINS = ['#e8b48c', '#c98e65', '#8d5a3b', '#f1c9a5', '#6b4226'];
const HAIRS = ['#3a2612', '#111111', '#7a4a1e', '#d8b24a', '#2a1a0a'];
function kitFor(team, role, id) {
  const k = KITS[role === 'gk' ? `g${team}` : team];
  return { ...k, skin: SKINS[id % SKINS.length], hair: HAIRS[(id * 3) % HAIRS.length] };
}

// ---------------------------------------------------------------- estado
const S = {
  myCid: null, myEnt: -1, room: null, players: [], host: null, phase: 'lobby', connected: false,
  ws: null, snapT: 0, snap: null, score: [0, 0], timeLeft: 0,
  chars: new Map(),       // ent id -> { ch, tag, net, r }
  ball: { x: 0, y: .11, z: 0, vx: 0, vy: 0, vz: 0, owner: -1, held: -1, rx: 0, ry: .11, rz: 0 },
  cam: 'follow', camYaw: Math.PI / 2, camPitch: 0.38, camDist: 6.5, showBones: false, charge: { j: 0, k: 0, l: 0 }, shake: 0, pingMs: 0,
  rolling: new THREE.Quaternion(),
};
let modelReady = false;

// ---------------------------------------------------------------- personagens
function makeTag(name) {
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 64;
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  sp.scale.set(1.5, 0.375, 1); sp.renderOrder = 10; sp.userData = { cv, tex, key: '' };
  return sp;
}
function drawTag(sp, name, team, me, role) {
  const key = `${name}|${team}|${me}|${role}`; if (sp.userData.key === key) return; sp.userData.key = key;
  const g = sp.userData.cv.getContext('2d'); g.clearRect(0, 0, 256, 64);
  g.font = 'bold 30px Segoe UI, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  const label = (role === 'gk' ? '🧤 ' : '') + name;
  const w = Math.min(250, g.measureText(label).width + 28);
  g.fillStyle = team === 0 ? 'rgba(43,111,224,.85)' : 'rgba(217,50,46,.85)';
  g.beginPath(); g.roundRect(128 - w / 2, 8, w, 46, 12); g.fill();
  if (me) { g.strokeStyle = '#ffd23f'; g.lineWidth = 4; g.stroke(); }
  g.fillStyle = '#fff'; g.fillText(label, 128, 32);
  sp.userData.tex.needsUpdate = true;
}

function ensureChar(p) {
  const id = p[0];
  let c = S.chars.get(id);
  const info = S.players.find((x) => x.id === id);
  const team = info ? info.team : id < 4 ? 0 : 1, role = info ? info.role : id % 4 === 0 ? 'gk' : 'fp';
  if (!c) {
    const ch = new Character(kitFor(team, role, id));
    scene.add(ch.root);
    const tag = makeTag('');
    scene.add(tag);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.62, 32), new THREE.MeshBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0.9, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.02; ring.visible = false; scene.add(ring);
    c = { ch, tag, ring, team, role, net: {}, rx: p[1], rz: p[2], ryaw: p[3], speed: 0 };
    S.chars.set(id, c);
    ch.showBones(S.showBones);
  }
  if (c.team !== team || c.role !== role) { c.team = team; c.role = role; c.ch.setKit(kitFor(team, role, id)); }
  return c;
}

// ---------------------------------------------------------------- rede
function connect(join) {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}/ws`);
  S.ws = ws;
  ws.onopen = () => { S.connected = true; ws.send(JSON.stringify({ t: 'join', ...join })); };
  ws.onmessage = (ev) => onMsg(JSON.parse(ev.data));
  ws.onclose = () => {
    S.connected = false;
    if (S.joined) { $('hud').classList.add('hidden'); $('menu').classList.remove('hidden'); $('err').textContent = 'Conexão perdida com o servidor.'; S.joined = false; clearChars(); }
  };
  ws.onerror = () => { $('err').textContent = 'Não foi possível conectar ao servidor.'; };
}
const send = (m) => { if (S.ws && S.ws.readyState === 1) S.ws.send(JSON.stringify(m)); };
function clearChars() { for (const c of S.chars.values()) { scene.remove(c.ch.root, c.tag, c.ring); if (c.ch.helper) scene.remove(c.ch.helper); } S.chars.clear(); }

function onMsg(m) {
  switch (m.t) {
    case 'welcome': S.myCid = m.id; S.joined = true; $('menu').classList.add('hidden'); $('hud').classList.remove('hidden'); $('roomCode').textContent = m.room; setHelp(); break;
    case 'error': $('err').textContent = m.m; S.ws.close(); break;
    case 'room': onRoom(m); break;
    case 's': onSnap(m); break;
    case 'msg': toast(m.m); break;
    case 'pong': S.pingMs = performance.now() - m.ts; $('ping').textContent = `${Math.round(S.pingMs)} ms`; break;
    default: break;
  }
}

function onRoom(m) {
  S.players = m.players; S.host = m.host; S.phase = m.phase;
  const me = m.players.find((p) => p.cid === S.myCid);
  if (me) { S.myEnt = me.id; S.myRole = me.role; S.myTeam = me.team; if (!S.camInit) { S.camInit = true; S.camYaw = me.team === 0 ? Math.PI / 2 : -Math.PI / 2; } }
  const isHost = m.host === S.myCid;
  $('hostCfg').style.display = isHost ? 'flex' : 'none';
  $('startBtn').textContent = m.phase === 'lobby' ? 'Iniciar partida' : 'Voltar ao treino';
  $('bots').checked = m.bots; $('dur').value = String(m.duration);
  $('phaseTxt').textContent = m.phase === 'lobby' ? 'treino' : m.phase === 'ended' ? 'fim' : 'partida';
  $('plist').innerHTML = m.players.map((p) => `<div><span class="dot t${p.team}"></span>${esc(p.name)}${p.cid === S.myCid ? ' (você)' : ''}<em>${p.role === 'gk' ? 'goleiro' : 'linha'}${p.human ? '' : ' · bot'}</em></div>`).join('');
  setHelp();
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function onSnap(m) {
  const now = performance.now();
  S.snapT = now; S.phaseNow = m.ph; S.score = m.sc; S.timeLeft = m.tm;
  const b = S.ball; const bb = m.b;
  b.x = bb[0]; b.y = bb[1]; b.z = bb[2]; b.vx = bb[3]; b.vy = bb[4]; b.vz = bb[5]; b.owner = bb[6]; b.held = bb[7];
  const seen = new Set();
  for (const p of m.p) {
    const c = ensureChar(p); seen.add(p[0]);
    c.net = { x: p[1], z: p[2], yaw: p[3], vx: p[4], vz: p[5], st: p[6], prog: p[7], stam: p[8], side: p[9], t: now };
  }
  for (const [id, c] of S.chars) if (!seen.has(id)) { scene.remove(c.ch.root, c.tag, c.ring); if (c.ch.helper) scene.remove(c.ch.helper); S.chars.delete(id); }
  if (m.ev) for (const e of m.ev) onEvent(e);
  if (S.phase !== m.ph && (m.ph === 'lobby' || m.ph === 'ended' || m.ph === 'play' || m.ph === 'countdown')) { /* room msg cuida */ }
}

// ---------------------------------------------------------------- eventos
let toastT = 0, bannerT = 0;
function toast(t) { const e = $('toast'); e.textContent = t; e.style.opacity = 1; clearTimeout(toastT); toastT = setTimeout(() => { e.style.opacity = 0; }, 1300); }
function banner(html, ms = 2600) { const e = $('banner'); e.innerHTML = html; e.classList.add('show'); clearTimeout(bannerT); bannerT = setTimeout(() => e.classList.remove('show'), ms); }
function feed(t) { const f = $('feed'); const d = document.createElement('div'); d.textContent = t; f.appendChild(d); setTimeout(() => d.remove(), 5000); while (f.children.length > 5) f.firstChild.remove(); }
const nameOf = (id) => S.players.find((p) => p.id === id)?.name || 'Bot';

function onEvent(e) {
  switch (e.k) {
    case 'kick': sfx.kick(e.p ?? 0.5); break;
    case 'throw': sfx.kick(0.2); break;
    case 'bounce': sfx.bounce(e.v); break;
    case 'deflect': sfx.wall(e.v); break;
    case 'post': sfx.post(); toast('NA TRAVE!'); break;
    case 'whistle': sfx.whistle(); banner('APITO!', 900); break;
    case 'countdown': sfx.beep(); break;
    case 'tackle': sfx.tackle(); break;
    case 'slide': sfx.slide(); break;
    case 'dribble': sfx.dribble(); toast({ spin: 'ROLETA!', elastico: 'ELÁSTICO!', chapeu: 'CHAPÉU!' }[e.d] || 'DRIBLE!'); break;
    case 'beaten': toast(`${nameOf(e.id)} ENGANOU ${nameOf(e.by)}!`); feed(`${nameOf(e.id)} deu um drible em ${nameOf(e.by)}`); break;
    case 'steal': feed(`${nameOf(e.id)} roubou a bola de ${nameOf(e.from)}`); sfx.tackle(); break;
    case 'save': sfx.save(); toast(e.caught ? 'DEFENDEU!' : 'ESPALMOU!'); break;
    case 'punch': sfx.save(); toast('SOCO!'); break;
    case 'dive': break;
    case 'join': feed(`${e.n} entrou na sala`); break;
    case 'goal':
      sfx.goal(); court.cheer(1); S.shake = 0.6;
      banner(`GOOOOL!<small>${e.og ? 'Gol contra' : esc(e.n)} · ${e.team === 0 ? 'AZUL' : 'VERMELHO'}${e.practice ? ' (treino)' : ''}</small>`, 3600);
      feed(`GOL do ${e.team === 0 ? 'AZUL' : 'VERMELHO'}! (${e.og ? 'contra' : e.n})`);
      break;
    case 'end': sfx.endWhistle(); showEnd(e); break;
    default: break;
  }
}

function showEnd(e) {
  const el = $('end'); el.classList.remove('hidden');
  const w = e.win === -1 ? 'EMPATE!' : e.win === 0 ? 'AZUL VENCEU!' : 'VERMELHO VENCEU!';
  el.innerHTML = `<h2>${w}</h2><p>${e.score[0]} x ${e.score[1]}</p><p style="font-size:14px;opacity:.6">Voltando ao treino…</p>`;
  setTimeout(() => el.classList.add('hidden'), 11000);
}

// ---------------------------------------------------------------- entrada
const keys = new Set();
const down = { j: 0, k: 0, l: 0 };
function typing(e) { return e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT'); }

addEventListener('keydown', (e) => {
  if (typing(e) || !S.joined) return;
  const k = e.code;
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(k)) e.preventDefault();
  if (e.repeat) return;
  keys.add(k);
  initAudio();
  const now = performance.now();
  if (k === 'KeyJ') down.j = now; if (k === 'KeyK') down.k = now; if (k === 'KeyL') down.l = now;
  if (k === 'KeyV') { S.cam = S.cam === 'tv' ? 'follow' : 'tv';  toast(S.cam === 'tv' ? 'Câmera: TV' : 'Câmera: seguindo o jogador (mouse gira)'); }
  if (k === 'KeyB') { S.showBones = !S.showBones; for (const c of S.chars.values()) c.ch.showBones(S.showBones); toast(S.showBones ? 'Ossos visíveis' : 'Ossos ocultos'); }
  if (k === 'KeyH') $('help').classList.toggle('hidden');
  if (k === 'KeyZ') quick(S.myRole === 'gk' ? 'spread' : 'spin');
  if (k === 'KeyX' && S.myRole !== 'gk') quick('elastico');
  if (k === 'KeyC' && S.myRole !== 'gk') quick('chapeu');
  if (k === 'KeyQ') send({ t: 'act', a: 'dash', dir: aimYaw() });
  if (k === 'KeyE') quick(S.myRole === 'gk' ? 'catch' : 'tackle');
  if (k === 'Space') quick(S.myRole === 'gk' ? 'dive' : 'slide');
});
addEventListener('keyup', (e) => {
  keys.delete(e.code);
  if (typing(e) || !S.joined) return;
  const now = performance.now();
  if (e.code === 'KeyJ' && down.j) { fire('shoot', (now - down.j) / 900); down.j = 0; }
  if (e.code === 'KeyK' && down.k) { fire('pass', (now - down.k) / 700); down.k = 0; }
  if (e.code === 'KeyL' && down.l) { fire(S.myRole === 'gk' && S.ball.held !== S.myEnt ? 'punch' : 'lob', (now - down.l) / 700); down.l = 0; }
});
const locked = () => document.pointerLockElement === canvas;
canvas.addEventListener('click', () => { if (S.joined && !locked()) canvas.requestPointerLock?.(); });
document.addEventListener('mousemove', (e) => {
  if (!locked() || !S.joined) return;
  S.camYaw -= e.movementX * 0.0026;
  S.camPitch = clamp(S.camPitch + e.movementY * 0.0022, 0.08, 1.1);
});
canvas.addEventListener('wheel', (e) => { S.camDist = clamp(S.camDist + Math.sign(e.deltaY) * 0.6, 3.5, 12); e.preventDefault(); }, { passive: false });
canvas.addEventListener('mousedown', (e) => { if (!S.joined || !locked()) return; initAudio(); const now = performance.now(); if (e.button === 0) down.j = now; if (e.button === 2) down.k = now; });
canvas.addEventListener('mouseup', (e) => { if (!S.joined || !locked()) return; const now = performance.now(); if (e.button === 0 && down.j) { fire('shoot', (now - down.j) / 900); down.j = 0; } if (e.button === 2 && down.k) { fire('pass', (now - down.k) / 700); down.k = 0; } });
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
addEventListener('blur', () => { keys.clear(); down.j = down.k = down.l = 0; });

function inputVec() {
  let ix = 0, iy = 0;
  if (keys.has('KeyW') || keys.has('ArrowUp')) iy += 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) iy -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) ix += 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) ix -= 1;
  const l = Math.hypot(ix, iy); if (l > 1) { ix /= l; iy /= l; }
  const fx = Math.sin(S.camYaw), fz = Math.cos(S.camYaw);
  // direita da camera = (-fz, fx)
  return { mx: fx * iy + -fz * ix, mz: fz * iy + fx * ix, raw: [ix, iy], len: l };
}
function me() { return S.chars.get(S.myEnt); }
function aimYaw() {
  const v = inputVec(); const c = me();
  if (v.len > 0.2) return Math.atan2(v.mx, v.mz);
  if (S.cam === 'follow') return S.camYaw;
  return c ? (c.net.yaw ?? 0) : 0;
}
function curveInput() {
  const c = me(); if (!c) return 0; const v = inputVec(); if (v.len < 0.2) return 0;
  // lado do movimento relativo a frente do jogador (negativo/positivo)
  return 0;
}
function fire(a, charge) {
  const p = clamp(charge, 0.12, 1);
  send({ t: 'act', a, p, dir: aimYaw(), curve: curveInput() });
  S.flash = 0;
}
function quick(a) {
  const v = inputVec(); const c = me();
  let dir = aimYaw();
  let side = 1;
  if (c && v.len > 0.2) {
    const yaw = c.net.yaw; const rx = Math.cos(yaw), rz = -Math.sin(yaw); // direita do jogador
    side = (v.mx * rx + v.mz * rz) >= 0 ? -1 : 1;
  } else side = Math.random() < 0.5 ? 1 : -1;
  if (a === 'dive') {
    // mergulha em direcao a bola (ou na direcao pressionada)
    if (v.len < 0.2 && c) dir = Math.atan2(S.ball.x - c.rx, S.ball.z - c.rz);
    else dir = Math.atan2(v.mx, v.mz);
  }
  send({ t: 'act', a, dir, side, p: 0.6 });
}

let lastIn = '', lastInT = 0;
function sendInput(now) {
  const v = inputVec();
  const sp = keys.has('ShiftLeft') || keys.has('ShiftRight');
  const key = `${v.mx.toFixed(2)},${v.mz.toFixed(2)},${sp}`;
  if (key !== lastIn || now - lastInT > 100) { send({ t: 'in', mx: +v.mx.toFixed(3), mz: +v.mz.toFixed(3), sp: sp ? 1 : 0 }); lastIn = key; lastInT = now; }
}

// ---------------------------------------------------------------- UI
function setHelp() {
  const gk = S.myRole === 'gk';
  $('roleTxt').textContent = gk ? '🧤 GOLEIRO' : '⚽ JOGADOR DE LINHA';
  $('help').innerHTML = gk
    ? `<h4>Goleiro</h4><b>Mouse</b>gira a câmera (clique p/ capturar)<br><b>WASD</b>mover (Shift corre, Q arrancada)<br><b>Espaço</b>mergulho (direção / bola)<br><b>E</b>agarrar<br><b>Z</b>fechar ângulo (abrir braços)<br><b>L</b>soco (afastar) / lançar alto<br><b>K</b>lançar com a mão (segure = força)<br><b>J</b>chutão (segure = força)<br><span style="opacity:.6">Mãos só valem dentro da área.<br><b>V</b>câmera · <b>B</b>ossos · <b>H</b>ajuda</span>`
    : `<h4>Jogador de linha</h4><b>Mouse</b>gira a câmera (clique p/ capturar, Esc solta)<br><b>WASD</b>mover (Shift corre, Q arrancada)<br><b>J / clique</b>chute (segure = força)<br><b>K / dir.</b>passe (segure = força)<br><b>L</b>cavadinha<br><b>Z</b>roleta · <b>X</b>elástico · <b>C</b>chapéu<br><b>E</b>desarme · <b>Espaço</b>carrinho<br><span style="opacity:.6">Dribles só com a bola e vencem desarmes.<br><b>V</b>câmera · <b>B</b>ossos · <b>H</b>ajuda</span>`;
}
$('join').onclick = () => {
  initAudio();
  $('err').textContent = '';
  const team = +$('team').value;
  S.joinInfo = { name: $('name').value || 'Jogador', room: $('room').value || 'SALA1', team: team < 0 ? undefined : team, role: $('role').value };
  localStorage.setItem('futsal_name', $('name').value);
  connect(S.joinInfo);
};
document.querySelectorAll('[data-sw]').forEach((b) => b.addEventListener('click', () => {
  const [t, r] = b.dataset.sw.split(','); const cur = S.myTeam ?? 0;
  send({ t: 'switch', team: +t < 0 ? cur : +t, role: r });
}));
$('startBtn').onclick = () => send({ t: S.phase === 'lobby' ? 'start' : 'stop' });
$('dur').onchange = () => send({ t: 'cfg', duration: +$('dur').value });
$('bots').onchange = () => send({ t: 'cfg', bots: $('bots').checked });
$('name').value = localStorage.getItem('futsal_name') || '';

// ---------------------------------------------------------------- loop
function resize() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();

const clock = new THREE.Clock();
const tmpV = new THREE.Vector3();
let camPos = new THREE.Vector3(0, 14, 22), camLook = new THREE.Vector3();
let menuAngle = 0;

function fmt(t) { t = Math.max(0, Math.ceil(t)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; }

function updateWorld(dt, now) {
  const age = Math.min(0.12, (now - S.snapT) / 1000);
  // bola
  const b = S.ball;
  const g = 9.8;
  let ty = b.y + b.vy * age - 0.5 * g * age * age; ty = Math.max(C.BALL_R, b.held >= 0 || b.owner >= 0 ? b.y : ty);
  const tx = b.x + b.vx * age, tz = b.z + b.vz * age;
  const k = 1 - Math.exp(-30 * dt);
  const pbx = b.rx, pbz = b.rz;
  b.rx += (tx - b.rx) * k; b.ry += (ty - b.ry) * k; b.rz += (tz - b.rz) * k;
  const ball = court.ball;
  ball.position.set(b.rx, b.ry, b.rz);
  const mvx = b.rx - pbx, mvz = b.rz - pbz; const ml = Math.hypot(mvx, mvz);
  if (ml > 1e-5) {
    const axis = tmpV.set(mvz, 0, -mvx).normalize();
    ball.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(axis, ml / (C.BALL_R * 1.25)));
  }
  court.ballShadow.position.set(b.rx, 0.012, b.rz);
  court.ballShadow.scale.setScalar(1 / (1 + (b.ry - C.BALL_R) * 0.35));
  court.ballShadow.material.opacity = 0.4 / (1 + (b.ry - C.BALL_R) * 0.5);

  for (const [id, c] of S.chars) {
    const n = c.net; if (n.x === undefined) continue;
    const a = Math.min(0.12, (now - n.t) / 1000);
    const slow = n.st === ST.CELEBRATE || n.st === ST.STUN;
    const tx2 = n.x + (slow ? 0 : n.vx * a), tz2 = n.z + (slow ? 0 : n.vz * a);
    const kk = 1 - Math.exp(-24 * dt);
    c.rx += (tx2 - c.rx) * kk; c.rz += (tz2 - c.rz) * kk;
    const dy = angDiff(c.ryaw, n.yaw) * (1 - Math.exp(-18 * dt)); c.ryaw += dy; c.turn = (c.turn || 0) + ((dy / Math.max(dt, 1e-3)) - (c.turn || 0)) * 0.2;
    const spd = Math.hypot(n.vx, n.vz); c.speed += (spd - c.speed) * (1 - Math.exp(-14 * dt));
    c.ch.root.position.set(c.rx, 0, c.rz);
    c.ch.root.rotation.y = c.ryaw;
    const dur = ST_DUR[n.st] || 0;
    const prog = dur > 0 ? clamp(n.prog + (now - n.t) / 1000 / dur, 0, 1) : 0;
    const dxb = b.rx - c.rx, dzb = b.rz - c.rz;
    const look = angDiff(c.ryaw, Math.atan2(dxb, dzb));
    const pitch = -Math.atan2(b.ry - 1.55, Math.hypot(dxb, dzb) + 0.5);
    c.ch.animate(dt, { st: n.st, prog, speed: c.speed, side: n.side, hasBall: b.owner === id, turn: c.turn || 0, lookYaw: look, lookPitch: -pitch });
    // etiqueta
    const info = S.players.find((p) => p.id === id);
    drawTag(c.tag, info?.name || 'Bot', c.team, id === S.myEnt, c.role);
    const top = (n.st === ST.SLIDE || n.st === ST.DIVE || n.st === ST.GETUP) ? 1.3 : 2.3;
    c.tag.position.set(c.rx, top, c.rz);
    c.ring.visible = id === S.myEnt; c.ring.position.set(c.rx, 0.02, c.rz);
    c.ring.material.color.set(c.team === 0 ? 0x6fa8ff : 0xff7b73);
    if (S.showBones && c.ch.helper && c.ch.helper.parent !== scene) scene.add(c.ch.helper);
  }
}

function updateCamera(dt, t) {
  const mc = me();
  const b = S.ball;
  if (!S.joined) {
    menuAngle += dt * 0.12;
    camPos.set(Math.sin(menuAngle) * 30, 11, Math.cos(menuAngle) * 20);
    camLook.set(0, 1, 0);
  } else if (S.cam === 'tv') {
    S.camYaw += angDiff(S.camYaw, Math.PI) * Math.min(1, dt * 3);
    const fx = clamp(b.rx * 0.78, -15, 15);
    const target = new THREE.Vector3(fx, 12.5, 21.5);
    camPos.lerp(target, 1 - Math.exp(-3.5 * dt));
    camLook.lerp(tmpV.set(clamp(b.rx * 0.9, -17, 17), 0.3, 1.5), 1 - Math.exp(-4 * dt));
  } else if (mc) {
    const f = new THREE.Vector3(Math.sin(S.camYaw), 0, Math.cos(S.camYaw));
    const cp = Math.cos(S.camPitch), sp = Math.sin(S.camPitch);
    const target = new THREE.Vector3(mc.rx - f.x * S.camDist * cp, 1.5 + S.camDist * sp, mc.rz - f.z * S.camDist * cp);
    target.x = clamp(target.x, -27, 27); target.z = clamp(target.z, -14, 14);
    camPos.lerp(target, 1 - Math.exp(-14 * dt));
    camLook.lerp(new THREE.Vector3(mc.rx + f.x * 4, 1.1, mc.rz + f.z * 4), 1 - Math.exp(-16 * dt));
  }
  camera.position.copy(camPos);
  if (S.shake > 0) { S.shake = Math.max(0, S.shake - dt); camera.position.x += (Math.random() - 0.5) * S.shake * 0.3; camera.position.y += (Math.random() - 0.5) * S.shake * 0.3; }
  camera.lookAt(camLook);
  // sombra segue
  court.sun.target.position.set(0, 0, 0);
}

function updateHud(dt) {
  $('s0').textContent = S.score[0]; $('s1').textContent = S.score[1];
  const ph = S.phaseNow;
  $('clock').textContent = ph === 'lobby' ? 'TREINO' : fmt(S.timeLeft);
  const cd = $('countdown');
  cd.textContent = ph === 'countdown' ? (S.timeLeft > 0.2 ? Math.ceil(S.timeLeft) : '') : '';
  const mc = me();
  if (mc) $('st').firstElementChild.style.width = `${mc.net.stam ?? 100}%`;
  const now = performance.now();
  const ch = Math.max(down.j ? (now - down.j) / 900 : 0, down.k ? (now - down.k) / 700 : 0, down.l ? (now - down.l) / 700 : 0);
  $('pw').firstElementChild.style.width = `${clamp(ch, 0, 1) * 100}%`;
}

let pingT = 0;
function frame() {
  const dt = Math.min(0.05, clock.getDelta());
  const now = performance.now();
  const t = clock.elapsedTime;
  if (S.joined) {
    sendInput(now);
    if (now - pingT > 2000) { pingT = now; send({ t: 'ping', ts: now }); }
    updateWorld(dt, now);
    updateHud(dt);
  }
  updateCamera(dt, t);
  court.update(dt, t);
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

(async () => {
  try {
    await loadCharacterModel();
    modelReady = true;
  } catch (e) { $('loading').textContent = 'Erro ao carregar o modelo: ' + e.message; console.error(e); return; }
  $('loading').classList.add('hidden');
  $('menu').classList.remove('hidden');
  frame();
})();

// ganchos para teste
window.__S = S; window.__send = send; window.__cam = camera; window.__scene = scene; window.__r = renderer;
