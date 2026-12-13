// Constantes e funcoes compartilhadas entre servidor (Node) e cliente (navegador).
// Unidades: metros e segundos. Eixos: x = comprimento da quadra, z = largura, y = altura.
// Time 0 defende o gol em x = -20 e ataca em +x. Time 1 defende x = +20 e ataca em -x.
// Direcao frontal de um jogador com angulo "yaw": (sin(yaw), cos(yaw)) em (x, z).

export const C = {
  HL: 20,            // meia-quadra (comprimento 40 m)
  HW: 10,            // meia-largura (20 m)
  GOAL_HW: 1.5,      // meia-largura do gol (gol de 3 m)
  GOAL_H: 2.0,       // altura do gol
  GOAL_D: 1.3,       // profundidade da rede
  AREA_R: 6,         // raio da area (6 m)
  BALL_R: 0.11,
  PLAYER_R: 0.38,
  PLAYER_H: 1.75,
  CEIL: 7.5,
  TICK: 60,
  SNAP: 30,
  MAX_HUMANS: 8,
  TEAM_SIZE: 4,      // 1 goleiro + 3 de linha
};

// Estados de animacao / acao (codigos curtos nos snapshots)
export const ST = {
  MOVE: 0, KICK: 1, PASS: 2, LOB: 3, TACKLE: 4, SLIDE: 5, SPIN: 6, ELASTICO: 7, CHAPEU: 8,
  STUN: 9, DIVE: 10, CATCH: 11, SPREAD: 12, PUNCH: 13, THROW: 14, HOLD: 15, CELEBRATE: 16,
  GETUP: 17, GKKICK: 18,
};

export const ST_NAMES = Object.fromEntries(Object.entries(ST).map(([k, v]) => [v, k]));

// Duracao (s) de cada estado
export const ST_DUR = {
  [ST.KICK]: 0.42, [ST.PASS]: 0.34, [ST.LOB]: 0.42, [ST.TACKLE]: 0.55, [ST.SLIDE]: 0.95,
  [ST.SPIN]: 0.62, [ST.ELASTICO]: 0.55, [ST.CHAPEU]: 0.5, [ST.STUN]: 0.9, [ST.DIVE]: 1.15,
  [ST.CATCH]: 0.55, [ST.SPREAD]: 0.7, [ST.PUNCH]: 0.5, [ST.THROW]: 0.55, [ST.GETUP]: 0.7,
  [ST.GKKICK]: 0.5,
};

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;

export function angDiff(a, b) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

// Posicao x do gol que o time defende
export const ownGoalX = (team) => (team === 0 ? -C.HL : C.HL);
export const attackDir = (team) => (team === 0 ? 1 : -1);

// Ponto esta dentro da grande area do time? (area de futsal: raio 6 m a partir da linha do gol entre as traves)
export function inArea(team, x, z) {
  const gx = ownGoalX(team);
  const dx = (x - gx) * attackDir(team); // distancia para dentro da quadra
  if (dx < -0.5) return false;
  const dz = Math.max(Math.abs(z) - C.GOAL_HW, 0);
  return Math.hypot(Math.max(dx, 0), dz) <= C.AREA_R;
}

// Posicoes iniciais (formacao 1-2-1) por slot dentro do time
export function formationSpot(team, slot) {
  const d = attackDir(team);
  const spots = [
    [-18.5, 0],  // goleiro
    [-9, -5.2],  // ala esquerda
    [-9, 5.2],   // ala direita
    [-4.5, 0],   // pivo
  ];
  const [x, z] = spots[slot];
  return { x: x * d, z: z * d };
}

export const TEAM_NAMES = ['AZUL', 'VERMELHO'];
