// Sala de jogo: simulacao autoritativa de futsal 4x4 (ate 8 humanos, bots completam os times).
import {
  C, ST, ST_DUR, clamp, angDiff, ownGoalX, attackDir, inArea, formationSpot,
} from '../public/js/shared.js';

const DT = 1 / C.TICK;
const G = 9.8;
const rnd = (a = 0, b = 1) => a + Math.random() * (b - a);
const hyp = Math.hypot;
const fwdOf = (yaw) => [Math.sin(yaw), Math.cos(yaw)];
const yawOf = (dx, dz) => Math.atan2(dx, dz);
const r2 = (v) => Math.round(v * 100) / 100;

// instante (s) do impacto na bola, contado a partir do inicio da acao
const IMPACT = {
  [ST.KICK]: 0.17, [ST.PASS]: 0.13, [ST.LOB]: 0.17, [ST.GKKICK]: 0.22, [ST.THROW]: 0.24,
  [ST.PUNCH]: 0.14, [ST.CHAPEU]: 0.16,
};

function makeEnt(slot) {
  const team = slot < C.TEAM_SIZE ? 0 : 1;
  const idx = slot % C.TEAM_SIZE;
  return {
    id: slot, team, idx, role: idx === 0 ? 'gk' : 'fp', ctrl: null, active: false, name: 'Bot',
    x: 0, z: 0, vx: 0, vz: 0, yaw: team === 0 ? Math.PI / 2 : -Math.PI / 2,
    mx: 0, mz: 0, sprint: false,
    st: ST.MOVE, stT: 0, stDur: 0, sdx: 0, sdz: 1, sSide: 1, pend: null, tkHit: false,
    stamina: 1, noTouch: 0, cool: 0, dribPh: 0, boostT: 0, holdT: 0, dribCool: 0,
    goals: 0, bot: { think: 0, tkCool: 0, act: 0 },
  };
}

export class Room {
  constructor(code, onClose) {
    this.code = code;
    this.onClose = onClose;
    this.clients = new Map();
    this.ents = Array.from({ length: C.TEAM_SIZE * 2 }, (_, i) => makeEnt(i));
    this.ball = { x: 0, y: C.BALL_R, z: 0, vx: 0, vy: 0, vz: 0, spin: 0, owner: -1, held: -1, last: -1 };
    this.phase = 'lobby'; // lobby (treino) | countdown | play | goal | ended
    this.phaseT = 0;
    this.duration = 300;
    this.timeLeft = this.duration;
    this.score = [0, 0];
    this.botsOn = true;
    this.hostId = null;
    this.tick = 0;
    this.events = [];
    this.kickoffTeam = 0;
    this.lastResult = null;
    this.resetKickoff();
    this.timer = setInterval(() => this.step(), 1000 / C.TICK);
    this.snapAcc = 0;
  }

  // ------------------------------------------------------------ clientes / lobby
  humans() { return [...this.clients.values()]; }

  join(c, pref) {
    if (this.clients.size >= C.MAX_HUMANS) return 'Sala cheia (maximo 8 jogadores).';
    this.clients.set(c.id, c);
    c.room = this;
    if (!this.hostId) this.hostId = c.id;
    const team = pref.team === 0 || pref.team === 1 ? pref.team : this.autoTeam();
    if (!this.claim(c, team, pref.role === 'gk' ? 'gk' : 'fp')) {
      this.clients.delete(c.id); c.room = null;
      return 'Nao ha vaga disponivel.';
    }
    this.send(c, { t: 'welcome', id: c.id, ent: c.ent.id, room: this.code });
    this.broadcastRoom();
    this.pushEvent({ k: 'join', n: c.name });
    return null;
  }

  leave(c) {
    if (!this.clients.has(c.id)) return;
    if (c.ent) { c.ent.ctrl = null; c.ent.name = 'Bot'; this.refreshActive(); }
    this.clients.delete(c.id);
    c.room = null;
    if (this.hostId === c.id) this.hostId = this.clients.size ? this.clients.keys().next().value : null;
    if (!this.clients.size) { clearInterval(this.timer); this.onClose?.(this.code); return; }
    this.broadcastRoom();
  }

  autoTeam() {
    const n = [0, 0];
    for (const c of this.clients.values()) if (c.ent) n[c.ent.team]++;
    return n[0] <= n[1] ? 0 : 1;
  }

  freeSlot(team, role) {
    const cand = role === 'gk' ? [0] : [1, 2, 3];
    for (const i of cand) { const e = this.ents[team * C.TEAM_SIZE + i]; if (!e.ctrl) return e; }
    return null;
  }

  claim(c, team, role) {
    const prev = c.ent;
    const order = [[team, role], [team, role === 'gk' ? 'fp' : 'gk'], [1 - team, role], [1 - team, role === 'gk' ? 'fp' : 'gk']];
    for (const [t, r] of order) {
      const e = this.freeSlot(t, r);
      if (!e) continue;
      if (prev) { prev.ctrl = null; prev.name = 'Bot'; }
      e.ctrl = c; c.ent = e; e.name = c.name;
      e.mx = e.mz = 0; e.sprint = false;
      this.refreshActive();
      if (prev && prev !== e && this.phase === 'lobby') this.resetPositions();
      return true;
    }
    return false;
  }

  refreshActive() {
    for (const e of this.ents) {
      e.active = !!e.ctrl || this.botsOn;
      if (!e.ctrl && !e.name) e.name = 'Bot';
    }
  }

  roomInfo() {
    return {
      t: 'room', code: this.code, phase: this.phase, host: this.hostId, bots: this.botsOn,
      duration: this.duration,
      players: this.ents.filter((e) => e.active).map((e) => ({
        id: e.id, name: e.name, team: e.team, role: e.role, human: !!e.ctrl, cid: e.ctrl?.id ?? null, goals: e.goals,
      })),
    };
  }

  broadcastRoom() { this.broadcast(this.roomInfo()); }
  send(c, m) { if (c.ws && c.ws.readyState === 1) c.ws.send(JSON.stringify(m)); }
  broadcast(m) { const s = JSON.stringify(m); for (const c of this.clients.values()) if (c.ws.readyState === 1) c.ws.send(s); }
  pushEvent(e) { this.events.push(e); }

  handle(c, m) {
    const e = c.ent;
    switch (m.t) {
      case 'in':
        if (!e) return;
        { const l = hyp(m.mx || 0, m.mz || 0); const k = l > 1 ? 1 / l : 1;
          e.mx = (m.mx || 0) * k; e.mz = (m.mz || 0) * k; e.sprint = !!m.sp; }
        break;
      case 'act': if (e) this.act(e, m); break;
      case 'switch': {
        if (this.phase === 'countdown') return;
        const ok = this.claim(c, m.team === 1 ? 1 : 0, m.role === 'gk' ? 'gk' : 'fp');
        if (!ok) this.send(c, { t: 'msg', m: 'Sem vaga nessa posicao.' });
        this.broadcastRoom();
        break;
      }
      case 'start': if (c.id === this.hostId && this.phase === 'lobby') this.startMatch(); break;
      case 'stop': if (c.id === this.hostId && this.phase !== 'lobby') this.toLobby(); break;
      case 'cfg':
        if (c.id !== this.hostId) return;
        if (typeof m.bots === 'boolean') this.botsOn = m.bots;
        if (m.duration) this.duration = clamp(m.duration | 0, 60, 900);
        this.refreshActive();
        if (this.phase === 'lobby') { this.timeLeft = this.duration; this.resetPositions(); }
        this.broadcastRoom();
        break;
      case 'chat': this.broadcast({ t: 'chat', n: c.name, m: String(m.m || '').slice(0, 120), team: e?.team }); break;
      case 'ping': this.send(c, { t: 'pong', ts: m.ts }); break;
      default: break;
    }
  }

  // ------------------------------------------------------------ fases da partida
  resetPositions() {
    for (const e of this.ents) {
      const f = formationSpot(e.team, e.idx);
      Object.assign(e, { x: f.x, z: f.z, vx: 0, vz: 0, st: ST.MOVE, stT: 0, pend: null, noTouch: 0, boostT: 0, holdT: 0, stamina: 1 });
      e.yaw = e.team === 0 ? Math.PI / 2 : -Math.PI / 2;
    }
    const b = this.ball;
    Object.assign(b, { x: 0, y: C.BALL_R, z: 0, vx: 0, vy: 0, vz: 0, spin: 0, owner: -1, held: -1, last: -1 });
    // pivo do time que saca fica junto da bola
    const k = this.ents[this.kickoffTeam * C.TEAM_SIZE + 3];
    k.x = -0.9 * attackDir(k.team); k.z = 0;
  }
  resetKickoff() { this.resetPositions(); }

  startMatch() {
    this.score = [0, 0];
    for (const e of this.ents) e.goals = 0;
    this.timeLeft = this.duration;
    this.kickoffTeam = Math.random() < 0.5 ? 0 : 1;
    this.resetKickoff();
    this.phase = 'countdown'; this.phaseT = 3.2;
    this.pushEvent({ k: 'countdown' });
    this.broadcastRoom();
  }

  toLobby() {
    this.phase = 'lobby'; this.timeLeft = this.duration; this.score = [0, 0];
    this.resetKickoff(); this.broadcastRoom();
  }

  goal(teamScored) {
    const b = this.ball;
    const last = this.ents[b.last];
    if (this.phase === 'lobby') {
      this.pushEvent({ k: 'goal', team: teamScored, n: last?.name || '', practice: true });
      this.phase = 'goal'; this.phaseT = 2.5; this.practiceGoal = true;
    } else {
      this.score[teamScored]++;
      if (last && last.team === teamScored) last.goals++;
      this.pushEvent({ k: 'goal', team: teamScored, n: last && last.team === teamScored ? last.name : 'Contra', og: last && last.team !== teamScored });
      this.phase = 'goal'; this.phaseT = 4.2; this.practiceGoal = false;
      this.broadcastRoom();
    }
    this.kickoffTeam = 1 - teamScored;
    for (const e of this.ents) {
      if (e.team === teamScored) this.setState(e, ST.CELEBRATE, 99);
    }
    b.owner = -1; b.held = -1;
  }

  endMatch() {
    this.phase = 'ended'; this.phaseT = 12;
    const [a, b] = this.score;
    this.lastResult = a === b ? -1 : a > b ? 0 : 1;
    this.pushEvent({ k: 'end', win: this.lastResult, score: [a, b] });
    for (const e of this.ents) this.setState(e, ST.MOVE, 0);
    this.broadcastRoom();
  }

  // ------------------------------------------------------------ loop principal
  step() {
    this.tick++;
    const dt = DT;
    this.refreshActive();
    for (const e of this.ents) {
      if (!e.active && (this.ball.owner === e.id || this.ball.held === e.id)) { this.ball.owner = -1; this.ball.held = -1; }
    }

    if (this.phase === 'countdown') {
      this.phaseT -= dt;
      for (const e of this.ents) { e.vx = e.vz = 0; }
      if (this.phaseT <= 0) { this.phase = 'play'; this.pushEvent({ k: 'whistle' }); this.broadcastRoom(); }
    } else if (this.phase === 'goal') {
      this.phaseT -= dt;
      for (const e of this.ents) this.stepEnt(e, dt, true);
      this.stepBall(dt);
      if (this.phaseT <= 0) {
        this.resetKickoff();
        if (this.practiceGoal) this.phase = 'lobby';
        else { this.phase = 'countdown'; this.phaseT = 2.2; }
      }
    } else {
      if (this.phase === 'play') {
        this.timeLeft -= dt;
        if (this.timeLeft <= 0) { this.timeLeft = 0; this.endMatch(); }
      } else if (this.phase === 'ended') {
        this.phaseT -= dt;
        if (this.phaseT <= 0) this.toLobby();
      }
      this.updateBots(dt);
      for (const e of this.ents) this.stepEnt(e, dt, false);
      this.separate();
      this.stepBall(dt);
    }

    this.snapAcc += dt;
    if (this.snapAcc >= 1 / C.SNAP - 1e-6) { this.snapAcc = 0; this.sendSnapshot(); }
  }

  sendSnapshot() {
    const b = this.ball;
    const snap = {
      t: 's', k: this.tick, ph: this.phase, tm: r2(this.phase === 'countdown' ? this.phaseT : this.timeLeft),
      sc: this.score,
      b: [r2(b.x), r2(b.y), r2(b.z), r2(b.vx), r2(b.vy), r2(b.vz), b.owner, b.held],
      p: this.ents.filter((e) => e.active).map((e) => [
        e.id, r2(e.x), r2(e.z), r2(e.yaw), r2(e.vx), r2(e.vz), e.st,
        e.stDur > 0 ? r2(clamp(1 - e.stT / e.stDur, 0, 1)) : 0, Math.round(e.stamina * 100), e.sSide,
      ]),
    };
    if (this.events.length) { snap.ev = this.events; this.events = []; }
    const s = JSON.stringify(snap);
    for (const c of this.clients.values()) if (c.ws.readyState === 1) c.ws.send(s);
  }

  // ------------------------------------------------------------ jogadores
  setState(e, st, dur, dx, dz) {
    e.st = st; e.stDur = dur; e.stT = dur; e.tkHit = false;
    if (dx !== undefined) { e.sdx = dx; e.sdz = dz; }
  }

  endState(e) {
    this.endState0(e);
    if (e.st === ST.MOVE && this.ball.held === e.id) this.setState(e, ST.HOLD, 99);
  }

  endState0(e) {
    const prev = e.st;
    e.pend = null;
    if (prev === ST.SLIDE) this.setState(e, ST.GETUP, ST_DUR[ST.GETUP]);
    else if (prev === ST.DIVE) this.setState(e, ST.GETUP, ST_DUR[ST.GETUP]);
    else if (prev === ST.SPIN) { e.boostT = 0.45; this.setState(e, ST.MOVE, 0); }
    else if (prev === ST.ELASTICO) { e.boostT = 0.5; this.setState(e, ST.MOVE, 0); }
    else if (prev === ST.CHAPEU) { e.boostT = 0.9; this.setState(e, ST.MOVE, 0); }
    else this.setState(e, ST.MOVE, 0);
  }

  stepEnt(e, dt, frozen) {
    if (!e.active) return;
    e.noTouch = Math.max(0, e.noTouch - dt);
    e.cool = Math.max(0, e.cool - dt);
    e.dribCool = Math.max(0, e.dribCool - dt);
    e.boostT = Math.max(0, e.boostT - dt);
    e.dashT = Math.max(0, (e.dashT || 0) - dt); e.dashCool = Math.max(0, (e.dashCool || 0) - dt);

    if (e.st !== ST.MOVE && e.st !== ST.HOLD && e.st !== ST.CELEBRATE) {
      e.stT -= dt;
      if (e.pend) {
        e.pend.t -= dt;
        if (e.pend.t <= 0) { const p = e.pend; e.pend = null; this.impact(e, p); }
      }
      if (e.stT <= 0) this.endState(e);
    }

    const hasBall = this.ball.owner === e.id;
    const [fx, fz] = fwdOf(e.yaw);
    let mx = frozen ? 0 : e.mx, mz = frozen ? 0 : e.mz;
    let dvx = 0, dvz = 0;
    let turn = true;
    const prog = e.stDur > 0 ? 1 - e.stT / e.stDur : 0;
    const maxRun = (e.sprint && e.stamina > 0.02 ? 7.0 : 4.9) * (e.role === 'gk' ? 0.92 : 1) * (e.boostT > 0 ? 1.28 : 1) * (e.dashT > 0 ? 1.5 : 1) * (0.78 + 0.22 * Math.min(1, e.stamina * 3));
    let sp = maxRun * (hasBall ? 0.93 : 1);
    let accel = 24;

    switch (e.st) {
      case ST.TACKLE: { const k = prog < 0.45 ? 6.4 : 1.2; dvx = e.sdx * k; dvz = e.sdz * k; turn = false; accel = 60; this.tackleContact(e, false); break; }
      case ST.SLIDE: { const k = 9.8 * (0.2 + 0.8 * (e.stT / e.stDur)); dvx = e.sdx * k; dvz = e.sdz * k; turn = false; accel = 40; this.tackleContact(e, true); break; }
      case ST.SPIN: { dvx = e.sdx * 4.6; dvz = e.sdz * 4.6; turn = false; accel = 40; break; }
      case ST.ELASTICO: {
        const px = -e.sdz * e.sSide, pz = e.sdx * e.sSide; // perpendicular lateral
        if (prog < 0.38) { dvx = px * 5.4 + e.sdx * 1.2; dvz = pz * 5.4 + e.sdz * 1.2; }
        else { dvx = -px * 7.0 + e.sdx * 3.4; dvz = -pz * 7.0 + e.sdz * 3.4; }
        turn = false; accel = 70; break;
      }
      case ST.DIVE: { const k = prog < 0.5 ? 6.8 : 1.8; dvx = e.sdx * k; dvz = e.sdz * k; turn = false; accel = 80; break; }
      case ST.STUN: case ST.GETUP: dvx = 0; dvz = 0; turn = false; accel = 12; break;
      case ST.CELEBRATE: dvx = 0; dvz = 0; turn = false; accel = 6; break;
      case ST.KICK: case ST.PASS: case ST.LOB: case ST.CHAPEU: case ST.GKKICK: case ST.THROW:
        sp *= 0.55; dvx = mx * sp; dvz = mz * sp; turn = false; break;
      case ST.CATCH: case ST.PUNCH: sp *= 0.45; dvx = mx * sp; dvz = mz * sp; turn = false; break;
      case ST.SPREAD: sp *= 0.3; dvx = mx * sp; dvz = mz * sp; break;
      case ST.HOLD: sp *= 0.62; dvx = mx * sp; dvz = mz * sp; break;
      default: dvx = mx * sp; dvz = mz * sp; break;
    }

    // acelera em direcao a velocidade desejada
    const ddx = dvx - e.vx, ddz = dvz - e.vz;
    const dl = hyp(ddx, ddz);
    const maxd = accel * dt * (hyp(dvx, dvz) < hyp(e.vx, e.vz) ? 1.25 : 1);
    if (dl > maxd) { e.vx += (ddx / dl) * maxd; e.vz += (ddz / dl) * maxd; } else { e.vx = dvx; e.vz = dvz; }

    // giro do corpo
    const inLen = hyp(mx, mz);
    if (turn && inLen > 0.12) {
      const target = yawOf(mx, mz);
      const rate = (hasBall ? 9 : 12) * dt;
      const d = angDiff(e.yaw, target);
      e.yaw += clamp(d, -rate, rate);
    } else if (!turn && (e.st === ST.SLIDE || e.st === ST.TACKLE || e.st === ST.DIVE)) {
      e.yaw = yawOf(e.sdx, e.sdz);
    } else if (!turn && e.st === ST.SPIN) {
      /* o giro e puramente visual; o servidor mantem o yaw */
    }

    e.x += e.vx * dt; e.z += e.vz * dt;
    const lim = C.PLAYER_R;
    // dentro do gol nao entra
    e.x = clamp(e.x, -C.HL + lim, C.HL - lim);
    e.z = clamp(e.z, -C.HW + lim, C.HW - lim);

    const speed = hyp(e.vx, e.vz);
    e.dribPh += speed * dt * 1.7;

    // stamina
    if (e.sprint && inLen > 0.3 && speed > 5.2 && e.stamina > 0) e.stamina = Math.max(0, e.stamina - 0.19 * dt);
    else e.stamina = Math.min(1, e.stamina + (speed < 1 ? 0.16 : 0.07) * dt);

    // goleiro segurando a bola
    if (e.st === ST.HOLD) {
      e.holdT -= dt;
      if (this.ball.held !== e.id) this.setState(e, ST.MOVE, 0);
      else if (!inArea(e.team, e.x, e.z)) this.dropBall(e);
      else if (e.holdT <= 0) this.act(e, { a: 'throw', p: 0.6, dir: e.yaw });
    }
  }

  separate() {
    const list = this.ents.filter((e) => e.active);
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        const dx = b.x - a.x, dz = b.z - a.z;
        const d = hyp(dx, dz);
        const min = C.PLAYER_R * 1.9;
        if (d < min && d > 1e-4) {
          const push = (min - d) * 0.5;
          const nx = dx / d, nz = dz / d;
          a.x -= nx * push; a.z -= nz * push; b.x += nx * push; b.z += nz * push;
        }
      }
    }
  }

  // ------------------------------------------------------------ acoes
  isDodging(e) { return e.st === ST.SPIN || e.st === ST.ELASTICO || e.st === ST.CHAPEU; }

  canAct(e) { return e.active && (e.st === ST.MOVE || e.st === ST.HOLD) && this.phase !== 'ended' && this.phase !== 'goal' && this.phase !== 'countdown'; }

  ballReachable(e, r = 1.05) {
    const b = this.ball;
    return b.owner === e.id || b.held === e.id || (b.owner === -1 && b.held === -1 && hyp(b.x - e.x, b.z - e.z) < r && b.y < 0.9);
  }

  act(e, m) {
    if (!this.canAct(e)) return;
    const a = m.a;
    const p = clamp(typeof m.p === 'number' ? m.p : 0.5, 0, 1);
    const dir = typeof m.dir === 'number' && isFinite(m.dir) ? m.dir : e.yaw;
    const holding = this.ball.held === e.id;
    const [fx, fz] = fwdOf(dir);
    const base = { dir, p, curve: clamp(m.curve || 0, -1, 1) };
    const face = () => { e.yaw = dir; };

    switch (a) {
      case 'shoot':
        if (holding) { face(); this.begin(e, ST.GKKICK, base); break; }
        if (e.cool > 0) break;
        face(); this.begin(e, ST.KICK, base); e.cool = 0.25; break;
      case 'pass':
        if (holding) { face(); this.begin(e, ST.THROW, base); break; }
        if (e.cool > 0) break;
        face(); this.begin(e, ST.PASS, base); e.cool = 0.2; break;
      case 'lob':
        if (holding) { face(); this.begin(e, ST.THROW, { ...base, lob: true }); break; }
        if (e.cool > 0) break;
        face(); this.begin(e, ST.LOB, base); e.cool = 0.3; break;
      case 'dash':
        if (e.dashCool > 0 || e.stamina < 0.15) break;
        e.dashT = 0.6; e.dashCool = 2.4; e.stamina = Math.max(0, e.stamina - 0.12); e.sprint = true;
        if (hyp(e.mx, e.mz) > 0.1) { e.vx += e.mx * 3; e.vz += e.mz * 3; }
        this.pushEvent({ k: 'dash', id: e.id });
        break;
      case 'tackle':
        if (holding || e.cool > 0 || this.ball.owner === e.id) break;
        this.setState(e, ST.TACKLE, ST_DUR[ST.TACKLE], fx, fz); e.yaw = dir; e.cool = 0.9; e.stamina = Math.max(0, e.stamina - 0.03);
        this.pushEvent({ k: 'tackle', id: e.id });
        break;
      case 'slide':
        if (holding || e.cool > 0 || e.stamina < 0.05) break;
        this.setState(e, ST.SLIDE, ST_DUR[ST.SLIDE], fx, fz); e.yaw = dir; e.cool = 1.6; e.stamina = Math.max(0, e.stamina - 0.1);
        this.pushEvent({ k: 'slide', id: e.id });
        break;
      case 'spin': case 'elastico': case 'chapeu': {
        if (e.role === 'gk' || this.ball.owner !== e.id || e.dribCool > 0) break;
        const side = m.side === -1 ? -1 : 1;
        e.sSide = side; e.dribCool = 0.7;
        let d = dir;
        if (hyp(e.mx, e.mz) > 0.2) d = yawOf(e.mx, e.mz);
        const [dx, dz] = fwdOf(d);
        if (a === 'spin') { e.yaw = d; this.setState(e, ST.SPIN, ST_DUR[ST.SPIN], dx, dz); e.sSide = side; }
        else if (a === 'elastico') { e.yaw = d; this.setState(e, ST.ELASTICO, ST_DUR[ST.ELASTICO], dx, dz); e.sSide = side; }
        else { e.yaw = d; this.setState(e, ST.CHAPEU, ST_DUR[ST.CHAPEU], dx, dz); e.pend = { t: IMPACT[ST.CHAPEU], dir: d, p, curve: 0 }; }
        this.pushEvent({ k: 'dribble', id: e.id, d: a });
        break;
      }
      // ---- goleiro
      case 'dive': {
        if (e.role !== 'gk' || e.cool > 0 || holding) break;
        // dir ja vem como direcao do mergulho
        const dd = typeof m.dir === 'number' ? m.dir : e.yaw;
        const [dx, dz] = fwdOf(dd);
        this.setState(e, ST.DIVE, ST_DUR[ST.DIVE], dx, dz);
        e.sSide = m.side === -1 ? -1 : 1; e.yaw = dd; e.cool = 1.8; e.stamina = Math.max(0, e.stamina - 0.06);
        this.pushEvent({ k: 'dive', id: e.id });
        break;
      }
      case 'catch':
        if (e.role !== 'gk' || e.cool > 0 || holding) break;
        this.setState(e, ST.CATCH, ST_DUR[ST.CATCH]); e.cool = 0.9; face(); break;
      case 'spread':
        if (e.role !== 'gk' || e.cool > 0 || holding) break;
        this.setState(e, ST.SPREAD, ST_DUR[ST.SPREAD]); e.cool = 1.2; break;
      case 'punch':
        if (e.role !== 'gk' || e.cool > 0 || holding) break;
        face(); this.begin(e, ST.PUNCH, base); e.cool = 1.0; break;
      default: break;
    }
  }

  begin(e, st, params) {
    this.setState(e, st, ST_DUR[st]);
    e.pend = { t: IMPACT[st], ...params };
    if (st === ST.PASS || st === ST.KICK || st === ST.LOB || st === ST.GKKICK || st === ST.THROW) e.yaw = params.dir;
  }

  // aplica o contato com a bola no instante do impacto
  impact(e, p) {
    const b = this.ball;
    const st = e.st;
    const [fx, fz] = fwdOf(p.dir);
    const place = () => { b.x = e.x + fx * 0.55; b.z = e.z + fz * 0.55; b.y = Math.max(b.y, C.BALL_R); };
    const release = () => { b.owner = -1; b.held = -1; b.last = e.id; e.noTouch = 0.28; };

    if (st === ST.PUNCH) {
      const reach = 1.7;
      if (hyp(b.x - e.x, b.z - e.z) < reach && b.y < 2.6 && b.held === -1) {
        const away = attackDir(e.team);
        const lat = clamp((b.z - e.z) * 3, -6, 6);
        b.vx = away * 13 + (b.vx * 0.1); b.vz = lat + rnd(-2, 2); b.vy = 4.5; b.owner = -1; b.last = e.id;
        this.pushEvent({ k: 'punch', id: e.id });
      }
      return;
    }

    const held = b.held === e.id;
    if (!(b.owner === e.id || held || (b.owner === -1 && b.held === -1 && hyp(b.x - e.x, b.z - e.z) < 1.05 && b.y < 0.9))) return;

    if (st === ST.CHAPEU) {
      place(); b.vx = fx * 6.8 + e.vx * 0.3; b.vz = fz * 6.8 + e.vz * 0.3; b.vy = 5.4; b.spin = 0;
      release(); e.noTouch = 0.2; this.pushEvent({ k: 'kick', id: e.id, p: 0.3 });
      return;
    }
    if (st === ST.KICK) {
      const power = p.p;
      const err = (Math.random() - 0.5) * (0.025 + 0.07 * power) * (e.stamina < 0.25 ? 1.6 : 1);
      const ang = p.dir + err;
      const spd = 9 + 19.5 * power;
      const lift = 0.025 + 0.16 * power * Math.random() * 0.8 + 0.03 * power;
      place();
      b.vx = Math.sin(ang) * spd + e.vx * 0.2; b.vz = Math.cos(ang) * spd + e.vz * 0.2; b.vy = spd * lift;
      b.spin = p.curve * 1.0 * (0.5 + power);
      release(); this.pushEvent({ k: 'kick', id: e.id, p: power });
      return;
    }
    if (st === ST.PASS) {
      let ang = p.dir, spd = 6.5 + 8.5 * p.p;
      const t = this.passTarget(e, p.dir);
      if (t) {
        const dx = t.x + t.vx * 0.3 - e.x, dz = t.z + t.vz * 0.3 - e.z;
        const dist = hyp(dx, dz);
        ang = yawOf(dx, dz) ; spd = clamp(dist * 1.05 + 3.2, 6, 18.5) * (0.88 + 0.2 * p.p);
      }
      place();
      b.vx = Math.sin(ang) * spd; b.vz = Math.cos(ang) * spd; b.vy = 0.15; b.spin = 0;
      release(); this.pushEvent({ k: 'kick', id: e.id, p: 0.35 });
      return;
    }
    if (st === ST.LOB) {
      let ang = p.dir, spd = 6.5 + 8 * p.p, vy = 4.6 + 3.4 * p.p;
      const t = this.passTarget(e, p.dir);
      if (t) {
        const dx = t.x + t.vx * 0.5 - e.x, dz = t.z + t.vz * 0.5 - e.z;
        const dist = hyp(dx, dz);
        ang = yawOf(dx, dz); vy = clamp(3.6 + dist * 0.18, 4.2, 8.2);
        const air = (2 * vy) / G; spd = clamp(dist / air, 4, 17);
      }
      place();
      b.vx = Math.sin(ang) * spd; b.vz = Math.cos(ang) * spd; b.vy = vy; b.spin = 0;
      release(); this.pushEvent({ k: 'kick', id: e.id, p: 0.5 });
      return;
    }
    if (st === ST.GKKICK) {
      const power = p.p;
      const spd = 11 + 15 * power;
      b.x = e.x + fx * 0.5; b.z = e.z + fz * 0.5; b.y = 0.9;
      b.vx = fx * spd; b.vz = fz * spd; b.vy = 2.8 + 4.5 * power; b.spin = 0;
      release(); this.pushEvent({ k: 'kick', id: e.id, p: power });
      return;
    }
    if (st === ST.THROW) {
      let ang = p.dir; let spd = 9 + 5 * p.p; let vy = p.lob ? 5.5 : 1.0;
      const t = this.passTarget(e, p.dir);
      if (t) {
        const dx = t.x - e.x, dz = t.z - e.z; const dist = hyp(dx, dz);
        ang = yawOf(dx, dz);
        if (p.lob || dist > 12) { vy = clamp(3 + dist * 0.2, 3.5, 8); spd = clamp(dist / ((2 * vy) / G), 4, 16); }
        else spd = clamp(dist * 1.1 + 3, 6, 13);
      }
      b.x = e.x + Math.sin(ang) * 0.5; b.z = e.z + Math.cos(ang) * 0.5; b.y = 0.9;
      b.vx = Math.sin(ang) * spd; b.vz = Math.cos(ang) * spd; b.vy = vy; b.spin = 0;
      release(); this.pushEvent({ k: 'throw', id: e.id });
    }
  }

  passTarget(e, dir) {
    let best = null, bs = 1e9;
    for (const t of this.ents) {
      if (!t.active || t === e || t.team !== e.team) continue;
      const dx = t.x - e.x, dz = t.z - e.z;
      const dist = hyp(dx, dz);
      if (dist < 2.5 || dist > 32) continue;
      const da = Math.abs(angDiff(dir, yawOf(dx, dz)));
      if (da > 0.5) continue;
      const score = da * 5 + dist * 0.04 + (t.role === 'gk' ? 1.5 : 0);
      if (score < bs) { bs = score; best = t; }
    }
    return best;
  }

  tackleContact(e, slide) {
    if (e.tkHit) return;
    const b = this.ball;
    const [fx, fz] = fwdOf(e.yaw);
    const reach = slide ? 1.15 : 0.95;
    // bola livre perto dos pes: da um toque
    if (b.owner === -1 && b.held === -1 && b.y < 0.5) {
      const dx = b.x - e.x, dz = b.z - e.z;
      if (hyp(dx, dz) < reach + 0.2 && dx * fx + dz * fz > -0.2) {
        const k = slide ? 8.5 : 5.5;
        b.vx = fx * k; b.vz = fz * k; b.vy = 0; b.last = e.id; e.tkHit = true;
        this.pushEvent({ k: 'kick', id: e.id, p: 0.3 });
        return;
      }
    }
    const v = b.owner >= 0 ? this.ents[b.owner] : null;
    if (!v || v.team === e.team) return;
    const dx = v.x - e.x, dz = v.z - e.z;
    if (hyp(dx, dz) > reach + 0.15 || dx * fx + dz * fz < -0.15) return;
    e.tkHit = true;
    if (this.isDodging(v)) {
      this.setState(e, ST.STUN, 0.9);
      this.pushEvent({ k: 'beaten', id: v.id, by: e.id });
      return;
    }
    const chance = slide ? 0.82 : 0.62;
    if (Math.random() < chance) {
      b.owner = -1; b.last = e.id;
      b.vx = fx * 4.2 + rnd(-1.2, 1.2); b.vz = fz * 4.2 + rnd(-1.2, 1.2); b.vy = 0;
      v.noTouch = 0.35;
      if (slide) this.setState(v, ST.STUN, 0.8);
      this.pushEvent({ k: 'steal', id: e.id, from: v.id });
    } else {
      if (!slide) this.setState(e, ST.STUN, 0.5);
      this.pushEvent({ k: 'miss', id: e.id });
    }
  }

  dropBall(e) {
    const b = this.ball;
    if (b.held === e.id) { b.held = -1; b.owner = e.id; }
    if (e.st === ST.HOLD) this.setState(e, ST.MOVE, 0);
  }

  // ------------------------------------------------------------ bola
  stepBall(dt) {
    const b = this.ball;

    if (b.held >= 0) {
      const h = this.ents[b.held];
      const [fx, fz] = fwdOf(h.yaw);
      b.x = h.x + fx * 0.32; b.z = h.z + fz * 0.32; b.y = 1.05; b.vx = h.vx; b.vz = h.vz; b.vy = 0;
      return;
    }

    if (b.owner >= 0) {
      const o = this.ents[b.owner];
      const bad = !o.active || o.st === ST.STUN || o.st === ST.GETUP || o.st === ST.DIVE || o.st === ST.SLIDE || o.st === ST.CELEBRATE;
      if (!bad) { this.dribble(o, dt); this.checkPressure(o, dt); return; }
      b.owner = -1;
    }

    // ---- fisica livre
    b.vy -= G * dt;
    const sp = hyp(b.vx, b.vz);
    // efeito (curva): aceleracao perpendicular a velocidade
    if (Math.abs(b.spin) > 0.01 && sp > 2) {
      const k = b.spin * 0.45;
      b.vx += (b.vz) * k * dt; b.vz += (-b.vx) * k * dt;
      b.spin *= Math.exp(-0.45 * dt);
    }
    const drag = Math.exp(-0.12 * dt);
    b.vx *= drag; b.vz *= drag;
    b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;

    const R = C.BALL_R;
    if (b.y < R) {
      b.y = R;
      if (b.vy < -0.8) { b.vy = -b.vy * 0.6; b.vx *= 0.95; b.vz *= 0.95; if (b.vy > 1.3) this.pushEvent({ k: 'bounce', v: Math.min(1, b.vy / 6) }); }
      else b.vy = 0;
    }
    if (b.y <= R + 0.002 && Math.abs(b.vy) < 0.05) {
      const s = hyp(b.vx, b.vz);
      if (s > 0) { const ns = Math.max(0, s - 1.9 * dt - s * 0.12 * dt); b.vx *= ns / s; b.vz *= ns / s; }
    }
    if (b.y > C.CEIL - R) { b.y = C.CEIL - R; b.vy = -Math.abs(b.vy) * 0.5; }

    // traves e travessao
    const gh = C.GOAL_HW, gH = C.GOAL_H, pr = 0.05;
    for (const sx of [-1, 1]) {
      const gx = sx * C.HL;
      for (const pz of [-gh, gh]) {
        if (b.y < gH + 0.05) {
          const dx = b.x - gx, dz = b.z - pz; const d = hyp(dx, dz);
          if (d < R + pr && d > 1e-5) {
            const nx = dx / d, nz = dz / d; const vn = b.vx * nx + b.vz * nz;
            if (vn < 0) { b.vx -= 1.7 * vn * nx; b.vz -= 1.7 * vn * nz; b.vx *= 0.85; b.vz *= 0.85;
              b.x = gx + nx * (R + pr); b.z = pz + nz * (R + pr); this.pushEvent({ k: 'post' }); }
          }
        }
      }
      if (Math.abs(b.z) < gh + 0.05) {
        const dx = b.x - gx, dy = b.y - gH; const d = hyp(dx, dy);
        if (d < R + pr && d > 1e-5) {
          const nx = dx / d, ny = dy / d; const vn = b.vx * nx + b.vy * ny;
          if (vn < 0) { b.vx -= 1.7 * vn * nx; b.vy -= 1.7 * vn * ny; b.vx *= 0.85; b.x = gx + nx * (R + pr); b.y = gH + ny * (R + pr); this.pushEvent({ k: 'post' }); }
        }
      }
    }

    // paredes laterais
    if (b.z > C.HW - R) { b.z = C.HW - R; b.vz = -Math.abs(b.vz) * 0.62; b.vx *= 0.94; this.wallHit(); }
    if (b.z < -C.HW + R) { b.z = -C.HW + R; b.vz = Math.abs(b.vz) * 0.62; b.vx *= 0.94; this.wallHit(); }

    // fundo da quadra / gols
    for (const sx of [-1, 1]) {
      const beyond = b.x * sx - C.HL; // > 0 alem da linha de fundo
      const inMouth = Math.abs(b.z) < gh - 0.02 && b.y < gH - 0.02;
      if (inMouth) {
        if (beyond > R * 0.6 && (this.phase === 'play' || this.phase === 'lobby')) { this.goal(sx === -1 ? 1 : 0); return; }
        if (beyond > C.GOAL_D - R) { b.x = sx * (C.HL + C.GOAL_D - R); b.vx = -b.vx * 0.15; b.vz *= 0.5; b.vy *= 0.5; }
      } else if (beyond > -R && beyond < 0.6) {
        b.x = sx * (C.HL - R); b.vx = -Math.abs(b.vx) * 0.62 * sx * -1 * -1 * 1; // sera corrigido abaixo
        b.vx = -sx * Math.abs(b.vx); b.vz *= 0.94;
      }
    }
    // dentro da rede (apos o gol): paredes laterais e teto da rede
    for (const sx of [-1, 1]) {
      if (b.x * sx > C.HL) {
        if (b.z > gh - R) { b.z = gh - R; b.vz = -Math.abs(b.vz) * 0.2; }
        if (b.z < -gh + R) { b.z = -gh + R; b.vz = Math.abs(b.vz) * 0.2; }
        if (b.y > gH - R) { b.y = gH - R; b.vy = -Math.abs(b.vy) * 0.2; }
      }
    }

    this.ballContacts(dt);
  }

  wallHit() { /* som gerenciado no cliente por velocidade */ }

  // posicao da bola durante a conducao
  dribble(o, dt) {
    const b = this.ball;
    const sp = hyp(o.vx, o.vz);
    let [fx, fz] = fwdOf(o.yaw);
    let tx, tz;
    if (o.st === ST.SPIN) {
      const prog = 1 - o.stT / o.stDur;
      const a = yawOf(o.sdx, o.sdz) + Math.PI * 2 * prog * -o.sSide + 0.6;
      tx = o.x + Math.sin(a) * 0.62; tz = o.z + Math.cos(a) * 0.62;
    } else if (o.st === ST.ELASTICO) {
      const prog = 1 - o.stT / o.stDur;
      const px = -o.sdz * o.sSide, pz = o.sdx * o.sSide;
      const lat = prog < 0.38 ? 0.55 : prog < 0.5 ? 0.55 - (prog - 0.38) * 9 : -0.5;
      tx = o.x + o.sdx * 0.5 + px * lat; tz = o.z + o.sdz * 0.5 + pz * lat;
    } else {
      let dx = fx, dz = fz;
      if (sp > 0.6) { dx = o.vx / sp; dz = o.vz / sp; const m = 0.35; dx = dx * (1 - m) + fx * m; dz = dz * (1 - m) + fz * m; const l = hyp(dx, dz) || 1; dx /= l; dz /= l; }
      const L = 0.5 + 0.1 * Math.min(1, sp / 6) + 0.3 * Math.abs(Math.sin(o.dribPh)) * Math.min(1, sp / 2);
      tx = o.x + dx * L; tz = o.z + dz * L;
    }
    const k = 1 - Math.exp(-26 * dt);
    const nx = b.x + (tx - b.x) * k, nz = b.z + (tz - b.z) * k;
    b.vx = (nx - b.x) / dt; b.vz = (nz - b.z) / dt; b.vy = 0;
    b.x = nx; b.z = nz; b.y = C.BALL_R; b.spin = 0; b.last = o.id;
    b.x = clamp(b.x, -C.HL + C.BALL_R, C.HL - C.BALL_R);
    b.z = clamp(b.z, -C.HW + C.BALL_R, C.HW - C.BALL_R);
    if (hyp(b.x - o.x, b.z - o.z) > 1.7) b.owner = -1;
  }

  // adversario muito colado na bola pode roubar se o dono estiver parado/de costas
  checkPressure(o, dt) {
    const b = this.ball;
    if (this.isDodging(o) || b.owner !== o.id) return;
    for (const e of this.ents) {
      if (!e.active || e.team === o.team || e.st !== ST.MOVE || e.role === 'gk' && !inArea(e.team, e.x, e.z)) continue;
      if (hyp(e.x - b.x, e.z - b.z) < 0.48 && hyp(o.vx, o.vz) < 2.2 && Math.random() < 1.4 * dt) {
        b.owner = -1; b.vx = (e.x - o.x) * 0 + rnd(-2, 2); b.vz = rnd(-2, 2); b.last = e.id; o.noTouch = 0.3;
        this.pushEvent({ k: 'steal', id: e.id, from: o.id });
        return;
      }
    }
  }

  // jogadores x bola livre (controle, desvio, defesas)
  ballContacts(dt) {
    const b = this.ball;
    if (b.owner >= 0 || b.held >= 0) return;
    const bs = hyp(b.vx, b.vz, b.vy);
    // goleiros primeiro
    for (const e of this.ents) {
      if (!e.active || e.role !== 'gk' || !inArea(e.team, e.x, e.z)) continue;
      if (this.keeperReach(e, bs)) return;
    }
    const order = this.ents.filter((e) => e.active).sort((a, c) => hyp(a.x - b.x, a.z - b.z) - hyp(c.x - b.x, c.z - b.z));
    for (const e of order) {
      if (e.noTouch > 0 || e.st === ST.STUN || e.st === ST.GETUP || e.st === ST.CELEBRATE || e.st === ST.DIVE) continue;
      if (this.phase === 'ended') break;
      const dx = b.x - e.x, dz = b.z - e.z;
      const d = hyp(dx, dz);
      const rel = hyp(b.vx - e.vx, b.vz - e.vz);
      if (b.y < 1.0) {
        const reach = C.PLAYER_R + 0.22 + (e.st === ST.SLIDE ? 0.45 : 0);
        if (d < reach) {
          if (rel < 9.5 && b.y < 0.55) {
            // domina a bola
            if (e.st === ST.KICK || e.st === ST.PASS || e.st === ST.LOB || e.st === ST.GKKICK || e.st === ST.THROW || e.st === ST.PUNCH) continue;
            b.owner = e.id; b.last = e.id; b.vy = 0; b.y = C.BALL_R; e.dribPh = 0;
            if (rel > 5) this.pushEvent({ k: 'trap', id: e.id });
            return;
          }
          if (rel >= 9.5 || b.y >= 0.55) {
            // bate no corpo e desvia
            const n = d > 1e-4 ? [dx / d, dz / d] : [1, 0];
            const vn = (b.vx - e.vx) * n[0] + (b.vz - e.vz) * n[1];
            if (vn < 0) { b.vx -= 1.45 * vn * n[0]; b.vz -= 1.45 * vn * n[1]; b.vx = b.vx * 0.6 + e.vx * 0.4; b.vz = b.vz * 0.6 + e.vz * 0.4; b.last = e.id; e.noTouch = 0.15; this.pushEvent({ k: 'deflect', v: Math.min(1, rel / 20) }); return; }
          }
        }
      } else if (b.y < 1.85 && d < 0.5 && e.role !== 'gk') {
        // peito/cabeca: amortece a bola
        if (b.vy < 0 || hyp(b.vx, b.vz) > 4) { b.vx *= 0.35; b.vz *= 0.35; b.vy = Math.min(b.vy, 0) * 0.3 - 0.5; b.last = e.id; e.noTouch = 0.2; this.pushEvent({ k: 'deflect', v: 0.3 }); return; }
      }
    }
  }

  keeperReach(e, bs) {
    const b = this.ball;
    const dx = b.x - e.x, dz = b.z - e.z;
    const d = hyp(dx, dz);
    let reach = 0.8, hMax = 2.1;
    if (e.st === ST.CATCH) reach = 1.2;
    else if (e.st === ST.SPREAD) reach = 1.45;
    else if (e.st === ST.DIVE) { reach = e.stT > e.stDur * 0.3 ? 1.85 : 0; }
    else if (e.st === ST.PUNCH) return false;
    else if (e.st !== ST.MOVE) return false;
    if (e.noTouch > 0) return false;
    if (d > reach || b.y > hMax) return false;
    const away = attackDir(e.team);
    const catchMax = e.st === ST.CATCH ? 21 : e.st === ST.SPREAD ? 15 : e.st === ST.DIVE ? 17 : 5.5;
    if (e.st === ST.MOVE && b.y > 0.6 && bs > 5.5) {
      // bola forte no corpo sem acao: rebate
      if (d > 0.62) return false;
    }
    if (bs <= catchMax && (e.st !== ST.MOVE || (b.y < 0.55))) {
      b.held = e.id; b.owner = -1; b.last = e.id; b.vx = b.vy = b.vz = 0;
      if (e.st !== ST.DIVE) { this.setState(e, ST.HOLD, 99); }
      else { /* continua o mergulho com a bola */ b.held = e.id; e.stT = Math.min(e.stT, 0.5); e.holdAfter = true; }
      e.holdT = 4.2;
      this.pushEvent({ k: 'save', id: e.id, caught: true });
      return true;
    }
    if (e.st === ST.MOVE && bs <= catchMax) return false;
    // espalma
    const lat = Math.sign(b.z - e.z || (Math.random() - 0.5)) * rnd(2, 5);
    b.vx = away * (2.5 + bs * 0.22) + rnd(-1, 1); b.vz = lat + b.vz * -0.2; b.vy = rnd(1.5, 3.5); b.owner = -1; b.last = e.id;
    e.noTouch = 0.35;
    this.pushEvent({ k: 'save', id: e.id, caught: false });
    return true;
  }

  // ------------------------------------------------------------ bots
  updateBots(dt) {
    const b = this.ball;
    // quem e o perseguidor de cada time
    const chaser = [null, null];
    for (const t of [0, 1]) {
      let best = 1e9;
      for (const e of this.ents) {
        if (!e.active || e.team !== t || e.role === 'gk') continue;
        const d = hyp(e.x - b.x, e.z - b.z) + (e.st !== ST.MOVE ? 4 : 0) + (e.ctrl ? -1.5 : 0);
        if (d < best) { best = d; chaser[t] = e; }
      }
    }
    for (const e of this.ents) {
      if (!e.active || e.ctrl) continue;
      if (this.phase === 'ended') { e.mx = e.mz = 0; continue; }
      e.bot.think -= dt; e.bot.tkCool -= dt;
      if (e.role === 'gk') this.gkBrain(e, dt);
      else this.fieldBrain(e, dt, chaser[e.team]);
    }
  }

  moveTo(e, tx, tz, arrive = 0.4) {
    const dx = tx - e.x, dz = tz - e.z, d = hyp(dx, dz);
    if (d < arrive) { e.mx = 0; e.mz = 0; return d; }
    const k = Math.min(1, d / 2.2);
    e.mx = (dx / d) * k; e.mz = (dz / d) * k; return d;
  }

  fieldBrain(e, dt, chaser) {
    const b = this.ball;
    const d = attackDir(e.team);
    const goalX = d * C.HL;
    const opps = this.ents.filter((o) => o.active && o.team !== e.team);
    const mates = this.ents.filter((o) => o.active && o.team === e.team && o !== e);
    const hasBall = b.owner === e.id;
    const oppHasBall = b.owner >= 0 && this.ents[b.owner].team !== e.team;
    const toBallD = hyp(b.x - e.x, b.z - e.z);
    e.sprint = false;
    if (!this.canAct(e) && e.st !== ST.MOVE) { if (e.st === ST.SPIN || e.st === ST.ELASTICO) { /* continua */ } return; }

    if (hasBall) {
      const dg = hyp(goalX - e.x, 0 - e.z);
      // pressao
      let near = null, nd = 99;
      for (const o of opps) { const dd = hyp(o.x - e.x, o.z - e.z); if (dd < nd) { nd = dd; near = o; } }
      // chute
      const front = (goalX - e.x) * d;
      if (front > 0 && dg < 11.5 && e.bot.think <= 0) {
        const cz = (Math.random() < 0.5 ? -1 : 1) * rnd(0.6, 1.2);
        const ang = yawOf(goalX - e.x, cz - e.z);
        if (Math.abs(angDiff(e.yaw, ang)) < 0.35) {
          this.act(e, { a: 'shoot', dir: ang, p: rnd(0.65, 1), curve: rnd(-0.4, 0.4) });
          e.bot.think = rnd(0.5, 1.0); return;
        }
        e.mx = Math.sin(ang); e.mz = Math.cos(ang); return;
      }
      // drible
      if (near && nd < 2.2 && e.dribCool <= 0 && Math.random() < 1.6 * dt) {
        const a = ['spin', 'elastico', 'chapeu'][(Math.random() * 3) | 0];
        this.act(e, { a, side: Math.random() < 0.5 ? -1 : 1, dir: yawOf(goalX - e.x, -e.z) }); return;
      }
      // passe
      if (near && nd < 1.7 && e.bot.think <= 0) {
        let best = null, bs = -1e9;
        for (const m of mates) {
          if (m.role === 'gk') continue;
          const adv = (m.x - e.x) * d; const dd = hyp(m.x - e.x, m.z - e.z);
          let free = 5; for (const o of opps) free = Math.min(free, hyp(o.x - m.x, o.z - m.z));
          const sc = adv * 0.4 + free * 1.2 - dd * 0.15;
          if (dd > 3 && dd < 16 && sc > bs) { bs = sc; best = m; }
        }
        if (best && bs > 1.5) { this.act(e, { a: 'pass', dir: yawOf(best.x - e.x, best.z - e.z), p: 0.6 }); e.bot.think = 0.8; return; }
      }
      // conduz para o gol desviando do adversario mais proximo
      let tx = goalX, tz = clamp(-e.z * 0.15, -3, 3);
      let mx = tx - e.x, mz = tz - e.z; const l = hyp(mx, mz) || 1; mx /= l; mz /= l;
      if (near && nd < 3) { const ax = e.x - near.x, az = e.z - near.z; const al = hyp(ax, az) || 1; mx += (ax / al) * 0.8; mz += (az / al) * 0.8; }
      const ml = hyp(mx, mz) || 1; e.mx = mx / ml; e.mz = mz / ml; e.sprint = e.stamina > 0.4 && dg > 6;
      return;
    }

    if (chaser === e) {
      const lead = 0.18;
      const tx = b.x + b.vx * lead, tz = b.z + b.vz * lead;
      const dd = this.moveTo(e, tx, tz, 0.1);
      e.sprint = e.stamina > 0.3 && dd > 2.5;
      if (oppHasBall) {
        const o = this.ents[b.owner];
        const dd2 = hyp(o.x - e.x, o.z - e.z);
        // tenta desarme
        if (dd2 < 1.15 && e.bot.tkCool <= 0 && e.cool <= 0) {
          e.bot.tkCool = rnd(0.9, 1.8);
          if (Math.random() < 0.55) this.act(e, { a: 'tackle', dir: yawOf(o.x - e.x, o.z - e.z) });
        } else if (dd2 > 1.8 && dd2 < 2.6 && e.bot.tkCool <= 0 && Math.random() < 0.6 * dt) {
          e.bot.tkCool = 3; this.act(e, { a: 'slide', dir: yawOf(o.x - e.x, o.z - e.z) });
        }
      } else if (this.phase === 'play' && b.owner === -1) {
        // chute se ja esta perto da bola e de frente pro gol
        if (toBallD < 0.9 && Math.abs(angDiff(e.yaw, yawOf(goalX - e.x, -e.z))) < 0.5 && hyp(goalX - e.x, e.z) < 12 && e.bot.think <= 0) {
          this.act(e, { a: 'shoot', dir: yawOf(goalX - e.x, rnd(-1, 1) - e.z), p: rnd(0.6, 1) }); e.bot.think = 0.8;
        }
      }
      return;
    }

    // posicionamento
    const f = formationSpot(e.team, e.idx);
    const shift = clamp((b.x - 0) * 0.45, -9, 9);
    let tx = f.x + shift * (e.idx === 3 ? 1 : 0.8) + (this.ents[b.owner]?.team === e.team ? d * 4 : 0);
    let tz = f.z + clamp(b.z * 0.3, -3, 3);
    tx = clamp(tx, -C.HL + 6, C.HL - 6); tz = clamp(tz, -C.HW + 1.5, C.HW - 1.5);
    // sem bola: nao entra na area propria
    this.moveTo(e, tx, tz, 0.6);
    e.sprint = false;
  }

  gkBrain(e, dt) {
    const b = this.ball;
    const d = attackDir(e.team);
    const gx = ownGoalX(e.team);
    e.sprint = false;
    if (e.st === ST.HOLD) {
      // decide o que fazer com a bola
      e.mx = e.mz = 0;
      if (e.holdT < 3.0 && e.bot.think <= 0) {
        let best = null, bs = -1e9;
        for (const m of this.ents) {
          if (!m.active || m.team !== e.team || m === e || m.role === 'gk') continue;
          let free = 6; for (const o of this.ents) if (o.active && o.team !== e.team) free = Math.min(free, hyp(o.x - m.x, o.z - m.z));
          const sc = free * 1.5 - hyp(m.x - e.x, m.z - e.z) * 0.05;
          if (sc > bs) { bs = sc; best = m; }
        }
        if (best) this.act(e, { a: 'throw', dir: yawOf(best.x - e.x, best.z - e.z), p: 0.7, lob: hyp(best.x - e.x, best.z - e.z) > 13 });
        else this.act(e, { a: 'shoot', dir: yawOf(d, 0), p: 0.8 });
        e.bot.think = 1;
      }
      return;
    }
    if (!this.canAct(e) && e.st !== ST.MOVE) return;
    const bx = (b.x - gx) * d; // distancia da bola a linha do gol
    const sp = hyp(b.vx, b.vz);
    // chute a gol a caminho: tenta defender
    const towards = -(b.vx * d);
    if (sp > 6 && towards > 4 && b.owner === -1 && b.held === -1 && e.cool <= 0) {
      const t = bx / towards;
      const zp = b.z + b.vz * t;
      const yp = b.y + b.vy * t - 0.5 * G * t * t;
      if (t < 0.5 && Math.abs(zp) < C.GOAL_HW + 0.7 && yp < C.GOAL_H + 0.3) {
        const gz = zp - e.z;
        if (Math.abs(gz) > 0.95 || bx > 3.5 && Math.random() < 0.5) {
          // mergulha na direcao de zp
          this.act(e, { a: 'dive', dir: Math.atan2(0.25 * d, Math.sign(gz) || 1), side: 1 });
          return;
        }
        this.act(e, { a: Math.random() < 0.5 ? 'catch' : 'spread', dir: yawOf(d, 0) }); return;
      }
    }
    // bola livre e lenta na area: sai e agarra
    const ballInArea = inArea(e.team, b.x, b.z);
    if (ballInArea && b.owner === -1 && b.held === -1 && sp < 6) {
      const dd = this.moveTo(e, b.x, b.z, 0.1);
      e.sprint = true;
      if (dd < 1.1 && e.cool <= 0) this.act(e, { a: 'catch', dir: yawOf(b.x - e.x, b.z - e.z) });
      return;
    }
    // atacante adversario dominando perto: fecha o angulo
    if (b.owner >= 0 && this.ents[b.owner].team !== e.team && ballInArea) {
      const o = this.ents[b.owner]; const dd = hyp(o.x - e.x, o.z - e.z);
      this.moveTo(e, e.x + (o.x - e.x) * 0.5, o.z * 0.6, 0.2);
      if (dd < 1.9 && e.cool <= 0) { this.act(e, { a: Math.random() < 0.5 ? 'spread' : 'catch', dir: yawOf(o.x - e.x, o.z - e.z) }); }
      if (dd < 3.2 && dd > 2.0 && e.cool <= 0 && Math.random() < 1.2 * dt) this.act(e, { a: 'dive', dir: yawOf(o.x - e.x, o.z - e.z), side: 1 });
      return;
    }
    // posicao padrao: na linha entre a bola e o centro do gol
    const dist = clamp(1.0 + bx * 0.07, 1.0, 3.4);
    const tz = clamp(b.z * (1.8 / Math.max(bx, 2.5)) * 2.2, -1.25, 1.25);
    this.moveTo(e, gx + d * dist, tz, 0.15);
    const dy = b.x - e.x, dz = b.z - e.z;
    if (hyp(e.mx, e.mz) < 0.1) e.yaw += clamp(angDiff(e.yaw, yawOf(dy, dz)), -4 * dt, 4 * dt);
  }
}
