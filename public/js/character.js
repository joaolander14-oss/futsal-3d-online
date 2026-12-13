// Personagem: carrega o modelo "Roblox-Boy" (malha unica, sem ossos), cria um ESQUELETO HUMANO COMPLETO
// (65 ossos, estilo Mixamo: quadril, coluna, pescoco, cabeca, olhos, clavicula, braco, antebraco, mao,
// 15 ossos de dedos por mao, coxa, canela, pe, antepe) e calcula os pesos de pele (skin weights)
// automaticamente por proximidade das capsulas de cada osso. A animacao e procedural (cinematica direta).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { ST } from './shared.js';

const MODEL_H = 5.03;                       // altura do modelo original (unidades do modelo)
export const CHAR_SCALE = 1.78 / MODEL_H;   // jogador com ~1,78 m

// ---------------------------------------------------------------- definicao do esqueleto
// Posicoes em coordenadas do modelo (pose de bind, A-pose). +x = lado esquerdo do personagem, +z = frente.
const J = {
  Hips: [0, 1.95, 0, null],
  Spine: [0, 2.4, 0, 'Hips'], Spine1: [0, 2.9, 0, 'Spine'], Spine2: [0, 3.4, 0, 'Spine1'],
  Neck: [0, 3.85, 0, 'Spine2'], Head: [0, 4.05, 0, 'Neck'], HeadTop_End: [0, 5.03, 0, 'Head'],
  LeftEye: [0.24, 4.55, 0.5, 'Head'], RightEye: [-0.24, 4.55, 0.5, 'Head'],
};
const BONE_ORDER = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'HeadTop_End', 'LeftEye', 'RightEye'];

function addSide(S, sx) {
  const L = (n) => S + n;
  const P = (x, y, z) => [x * sx, y, z];
  const def = (name, pos, parent) => { J[name] = [...P(...pos), parent]; BONE_ORDER.push(name); };
  def(L('Shoulder'), [0.3, 3.65, 0], 'Spine2');
  def(L('Arm'), [1.05, 3.6, 0], L('Shoulder'));
  def(L('ForeArm'), [1.3, 2.95, 0], L('Arm'));
  def(L('Hand'), [1.5, 2.3, 0], L('ForeArm'));
  // dedos: base na palma, 3 falanges cada
  const fingers = { Index: 0.2, Middle: 0.07, Ring: -0.07, Pinky: -0.2 };
  for (const [f, z] of Object.entries(fingers)) {
    def(L(`Hand${f}1`), [1.55, 2.12, z], L('Hand'));
    def(L(`Hand${f}2`), [1.57, 1.86, z], L(`Hand${f}1`));
    def(L(`Hand${f}3`), [1.59, 1.64, z], L(`Hand${f}2`));
  }
  def(L('HandThumb1'), [1.38, 2.18, 0.2], L('Hand'));
  def(L('HandThumb2'), [1.38, 2.0, 0.36], L('HandThumb1'));
  def(L('HandThumb3'), [1.4, 1.84, 0.44], L('HandThumb2'));
  def(L('UpLeg'), [0.45, 1.95, 0], 'Hips');
  def(L('Leg'), [0.45, 1.0, 0], L('UpLeg'));
  def(L('Foot'), [0.45, 0.32, 0], L('Leg'));
  def(L('ToeBase'), [0.45, 0.12, 0.38], L('Foot'));
  def(L('Toe_End'), [0.45, 0.08, 0.78], L('ToeBase'));
}
addSide('Left', 1);
addSide('Right', -1);

export const BONE_NAMES = BONE_ORDER.slice();

// Segmentos (capsulas) para calcular pesos: [osso, A, B, raio]
function segs(sx) {
  const S = sx > 0 ? 'Left' : 'Right';
  const P = (x, y, z = 0) => new THREE.Vector3(x * sx, y, z);
  return {
    arm: [
      [S + 'Shoulder', P(0.25, 3.65), P(0.95, 3.62), 0.42],
      [S + 'Arm', P(1.05, 3.6), P(1.3, 2.95), 0.45],
      [S + 'ForeArm', P(1.3, 2.95), P(1.5, 2.3), 0.42],
      [S + 'Hand', P(1.5, 2.3), P(1.62, 1.3), 0.45],
    ],
    leg: [
      [S + 'UpLeg', P(0.45, 1.95), P(0.45, 1.0), 0.46],
      [S + 'Leg', P(0.45, 1.0), P(0.45, 0.32), 0.44],
      [S + 'Foot', P(0.45, 0.32), P(0.45, 0.12, 0.38), 0.42],
      [S + 'ToeBase', P(0.45, 0.12, 0.38), P(0.45, 0.08, 0.78), 0.34],
    ],
  };
}
const V = (x, y, z = 0) => new THREE.Vector3(x, y, z);
const CORE = [
  ['Hips', V(0, 1.75), V(0, 2.2), 0.95],
  ['Spine', V(0, 2.2), V(0, 2.65), 0.9],
  ['Spine1', V(0, 2.65), V(0, 3.15), 0.95],
  ['Spine2', V(0, 3.15), V(0, 3.7), 1.0],
  ['Neck', V(0, 3.7), V(0, 3.95), 0.42],
];
const HEAD_SEGS = [['Neck', V(0, 3.6), V(0, 3.9), 0.45], ['Head', V(0, 4.05), V(0, 4.95), 0.8]];

function distSeg(p, a, b, tmp) {
  tmp.subVectors(b, a);
  const l2 = tmp.lengthSq();
  let t = l2 > 0 ? p.clone().sub(a).dot(tmp) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return p.distanceTo(a.clone().addScaledVector(tmp, t));
}

function computeSkin(geometry, boneIndex) {
  const pos = geometry.attributes.position;
  const n = pos.count;
  const sIdx = new Uint16Array(n * 4), sW = new Float32Array(n * 4);
  const p = new THREE.Vector3(), tmp = new THREE.Vector3();
  const sL = segs(1), sR = segs(-1);

  // classifica componentes conectados da malha (cabeca / torso+bracos / perna esq. / perna dir.)
  const idx = geometry.index.array;
  const key = (i) => `${Math.round(pos.getX(i) * 500)},${Math.round(pos.getY(i) * 500)},${Math.round(pos.getZ(i) * 500)}`;
  const map = new Map(); const wid = new Int32Array(n);
  for (let i = 0; i < n; i++) { const k = key(i); if (!map.has(k)) map.set(k, map.size); wid[i] = map.get(k); }
  const par = Array.from({ length: map.size }, (_, i) => i);
  const find = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  for (let i = 0; i < idx.length; i += 3) {
    const a = find(wid[idx[i]]), b = find(wid[idx[i + 1]]), c = find(wid[idx[i + 2]]);
    par[b] = a; par[c] = a;
  }
  const comp = new Map();
  for (let i = 0; i < n; i++) {
    const r = find(wid[i]);
    let c = comp.get(r); if (!c) { c = { sy: 0, sx: 0, n: 0, maxY: -1e9 }; comp.set(r, c); }
    c.sy += pos.getY(i); c.sx += pos.getX(i); c.n++; c.maxY = Math.max(c.maxY, pos.getY(i));
  }
  const kind = new Map();
  for (const [r, c] of comp) {
    const my = c.sy / c.n, mx = c.sx / c.n;
    if (my > 3.9) kind.set(r, 'head');
    else if (my < 1.6 && Math.abs(mx) > 0.2) kind.set(r, mx > 0 ? 'legL' : 'legR');
    else kind.set(r, 'body');
  }

  for (let i = 0; i < n; i++) {
    p.fromBufferAttribute(pos, i);
    const k = kind.get(find(wid[i]));
    let cand;
    if (k === 'head') cand = HEAD_SEGS;
    else if (k === 'legL') cand = [...CORE.slice(0, 1), ...sL.leg];
    else if (k === 'legR') cand = [...CORE.slice(0, 1), ...sR.leg];
    else cand = [...CORE, ...sL.arm, ...sR.arm];
    const arr = cand.map(([name, a, b, r]) => {
      const d = distSeg(p, a, b, tmp);
      return { name, w: Math.pow(r / (d + 0.04), 5) };
    });
    arr.sort((x, y) => y.w - x.w);
    const top = arr.slice(0, 4);
    const sum = top.reduce((s, o) => s + o.w, 0);
    for (let j = 0; j < 4; j++) {
      const o = top[j];
      sIdx[i * 4 + j] = o ? boneIndex[o.name] : 0;
      sW[i * 4 + j] = o ? o.w / sum : 0;
    }
  }
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(sIdx, 4));
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sW, 4));
}

// ---------------------------------------------------------------- carregamento do modelo
let proto = null; // { geometry, texture }

export async function loadCharacterModel(url = '/models/scene.gltf') {
  const gltf = await new GLTFLoader().loadAsync(url);
  let mesh = null;
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((o) => { if (o.isMesh && !mesh) mesh = o; });
  const geometry = mesh.geometry.clone();
  geometry.applyMatrix4(mesh.matrixWorld); // orienta: y para cima, +z para frente
  geometry.computeBoundingBox();
  const texture = mesh.material.map;
  const boneIndex = {}; BONE_ORDER.forEach((n, i) => { boneIndex[n] = i; });
  computeSkin(geometry, boneIndex);
  proto = { geometry, texture };
  return proto;
}

// ---------------------------------------------------------------- uniforme (kit) por jogador
const KIT_FRAG_HEAD = `
varying vec3 vBind;
uniform vec3 uShirt, uShirt2, uShorts, uSock, uSkin, uShoe, uHair;
vec3 kitColor(vec3 p) {
  float y = p.y, ax = abs(p.x);
  if (y > 3.82 && ax < 0.75) { if (y > 4.72 || (p.z < -0.05 && y > 4.3)) return uHair; return uSkin; }
  bool arm = ax > 0.9 && y > 1.15;
  if (arm) { if (y > 3.1) return (y < 3.24 && y > 3.1) ? uShirt2 : uShirt; return uSkin; }
  if (y > 2.15) return (y < 2.3 && y > 2.15 && false) ? uShirt2 : uShirt;
  if (y > 1.45) return uShorts;
  if (y > 1.0) return uSkin;
  if (y > 0.34) return (y > 0.9 && y < 1.0) ? uShirt2 : uSock;
  return uShoe;
}
`;

export function makeKitMaterial(kit) {
  const m = new THREE.MeshStandardMaterial({ map: proto.texture, roughness: 0.65, metalness: 0.0, side: THREE.DoubleSide });
  const u = {
    uShirt: { value: new THREE.Color(kit.shirt) }, uShirt2: { value: new THREE.Color(kit.trim) },
    uShorts: { value: new THREE.Color(kit.shorts) }, uSock: { value: new THREE.Color(kit.sock) },
    uSkin: { value: new THREE.Color(kit.skin) }, uShoe: { value: new THREE.Color(kit.shoe) },
    uHair: { value: new THREE.Color(kit.hair) },
  };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = 'varying vec3 vBind;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvBind = position;');
    sh.fragmentShader = KIT_FRAG_HEAD + sh.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb *= kitColor(vBind) * 1.25;');
  };
  m.customProgramCacheKey = () => 'kit';
  m.userData.uniforms = u;
  return m;
}

// ---------------------------------------------------------------- instancia de personagem
const clamp2 = (v, a, b) => Math.max(a, Math.min(b, v));
export class Character {
  constructor(kit) {
    this.root = new THREE.Group();            // posicao/yaw no mundo
    this.rig = new THREE.Group();             // escala do modelo
    this.root.add(this.rig);
    // ossos
    this.bones = {};
    const list = [];
    for (const name of BONE_ORDER) {
      const b = new THREE.Bone(); b.name = name; this.bones[name] = b; list.push(b);
    }
    this.rest = {};
    for (const name of BONE_ORDER) {
      const [x, y, z, parent] = J[name];
      this.rest[name] = new THREE.Vector3(x, y, z);
      if (parent) {
        const pp = J[parent];
        this.bones[name].position.set(x - pp[0], y - pp[1], z - pp[2]);
        this.bones[parent].add(this.bones[name]);
      } else this.bones[name].position.set(x, y, z);
    }
    this.rig.add(this.bones.Hips);
    this.rig.updateMatrixWorld(true);
    this.skeleton = new THREE.Skeleton(list);
    this.material = makeKitMaterial(kit);
    this.mesh = new THREE.SkinnedMesh(proto.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true; this.mesh.receiveShadow = true;
    this.rig.add(this.mesh);
    this.mesh.bind(this.skeleton, new THREE.Matrix4());
    this.rig.scale.setScalar(CHAR_SCALE);

    this.helper = null;
    // animacao
    this.phase = Math.random() * 6; this.t = Math.random() * 10;
    this.targets = {};       // osso -> THREE.Euler alvo
    this.hipsOff = new THREE.Vector3();
    this.spinYaw = 0;
    this.eulerTmp = new THREE.Euler(); this.qTmp = new THREE.Quaternion();
    this.lookYaw = 0; this.lookPitch = 0;
    this.lastState = -1;
    this.stateClock = 0;
  }

  setKit(kit) {
    const u = this.material.userData.uniforms;
    u.uShirt.value.set(kit.shirt); u.uShirt2.value.set(kit.trim); u.uShorts.value.set(kit.shorts);
    u.uSock.value.set(kit.sock); u.uSkin.value.set(kit.skin); u.uShoe.value.set(kit.shoe); u.uHair.value.set(kit.hair);
  }

  showBones(v) {
    if (v && !this.helper) {
      this.helper = new THREE.SkeletonHelper(this.bones.Hips);
      this.helper.material.depthTest = false; this.helper.material.linewidth = 2;
      this.helper.material.transparent = true; this.helper.renderOrder = 999;
      this.helper.frustumCulled = false;
      this.root.parent?.add(this.helper);
      this.helperHost = this.root.parent;
    }
    if (this.helper) this.helper.visible = v;
  }

  // ---- alvo de rotacao (euler em radianos) de um osso
  r(name, x = 0, y = 0, z = 0) {
    const t = this.targets[name] || (this.targets[name] = new THREE.Euler());
    t.set(x, y, z);
  }

  // Atualiza a pose. s = { st, prog, speed, hasBall, side, lookX, lookZ (alvo do olhar relativo), gk, dt }
  animate(dt, s) {
    this.t += dt;
    const speed = s.speed;
    const stChanged = s.st !== this.lastState;
    if (stChanged) { this.lastState = s.st; this.stateClock = 0; }
    this.stateClock += dt;

    // reseta alvos
    for (const k in this.targets) this.targets[k].set(0, 0, 0);
    this.hipsOff.set(0, 0, 0);
    let hipsRot = null;       // [x,y,z] do quadril (rotacao do corpo todo)
    let k = 16;               // rapidez da suavizacao
    let spin = 0;

    const st = s.st, p = s.prog;
    const sd = s.side || 1;
    const run = Math.min(1, speed / 7);
    const moving = speed > 0.35 && (st === ST.MOVE || st === ST.HOLD || st === ST.CATCH || st === ST.SPREAD || st === ST.KICK || st === ST.PASS || st === ST.LOB || st === ST.CHAPEU || st === ST.THROW || st === ST.GKKICK || st === ST.PUNCH);

    // ---- locomocao base (aplicada em movimento; estados especiais sobrescrevem partes)
    const freq = 0.55 + 0.30 * speed;
    if (moving) this.phase += Math.PI * 2 * freq * dt * 0.5;
    const ph = this.phase;
    const A = Math.min(0.9, 0.18 + 0.075 * speed);
    const sw = Math.sin(ph), sw2 = Math.sin(ph + Math.PI);
    const kneeK = Math.min(1.25, 0.25 + 0.1 * speed);
    const kneeL = moving ? kneeK * (0.15 + 0.85 * Math.max(0, Math.cos(ph - 0.3))) : 0;
    const kneeR = moving ? kneeK * (0.15 + 0.85 * Math.max(0, Math.cos(ph + Math.PI - 0.3))) : 0;
    const mv = moving ? 1 : 0;
    const bob = moving ? Math.abs(Math.cos(ph)) * 0.05 * (0.5 + run) : 0;

    this.hipsOff.y = -0.06 * mv * (0.4 + run) + bob - 0.0;
    this.r('LeftUpLeg', -sw * A * mv, 0, 0.04);
    this.r('RightUpLeg', -sw2 * A * mv, 0, -0.04);
    this.r('LeftLeg', kneeL, 0, 0);
    this.r('RightLeg', kneeR, 0, 0);
    this.r('LeftFoot', -0.4 * (-sw * A * mv + kneeL) * 0.0 + 0.5 * (sw * A * mv) - 0.5 * kneeL, 0, 0);
    this.r('RightFoot', 0.5 * (sw2 * A * mv) - 0.5 * kneeR, 0, 0);
    this.r('LeftToeBase', moving ? 0.25 * Math.max(0, -Math.sin(ph + 0.8)) : 0, 0, 0);
    this.r('RightToeBase', moving ? 0.25 * Math.max(0, -Math.sin(ph + Math.PI + 0.8)) : 0, 0, 0);
    const armA = (0.2 + 0.07 * speed) * mv;
    this.r('LeftArm', sw * armA * 1.1, 0, 0.0 - (s.hasBall ? 0.0 : 0));
    this.r('RightArm', sw2 * armA * 1.1, 0, 0);
    this.r('LeftForeArm', -(0.25 + 0.12 * speed) * mv - 0.12, 0, 0);
    this.r('RightForeArm', -(0.25 + 0.12 * speed) * mv - 0.12, 0, 0);
    this.r('LeftHand', -0.1, 0, 0); this.r('RightHand', -0.1, 0, 0);
    const lean = 0.04 + 0.03 * speed * mv + (s.dash ? 0.18 : 0);
    this.r('Spine', lean * 0.5, sw * 0.1 * mv * run, 0);
    this.r('Spine1', lean * 0.3, -sw * 0.08 * mv * run, 0);
    this.r('Spine2', lean * 0.2, -sw * 0.08 * mv * run, 0);
    hipsRot = [0, sw * 0.12 * mv * run, clamp2(-(s.turn || 0) * 0.04, -0.3, 0.3) * mv * (0.4 + run)];
    this.r('Spine', lean * 0.5, sw * 0.1 * mv * run, clamp2((s.turn || 0) * 0.025, -0.2, 0.2) * mv);
    // respiracao / idle
    const br = Math.sin(this.t * 1.7) * 0.012;
    if (!moving) {
      this.r('Spine1', 0.03 + br, 0, 0); this.r('Spine2', 0.03 - br, 0, 0);
      this.r('LeftArm', 0.04, 0, 0.05 + br); this.r('RightArm', 0.04, 0, -0.05 - br);
      this.r('LeftForeArm', -0.2, 0, 0); this.r('RightForeArm', -0.2, 0, 0);
      this.r('LeftUpLeg', 0, 0, 0.05); this.r('RightUpLeg', 0, 0, -0.05);
      this.r('LeftLeg', 0.06, 0, 0); this.r('RightLeg', 0.06, 0, 0);
      this.hipsOff.y = -0.04 + Math.sin(this.t * 1.7) * 0.008;
    }
    // maos relaxadas (dedos levemente curvados)
    let curl = 0.35;

    // ---- com a bola: ombros mais baixos, olhar na bola
    if (s.hasBall && moving) { this.r('Spine', 0.2 + lean * 0.5, sw * 0.1 * run, 0); this.r('LeftArm', sw * armA, 0, 0.25); this.r('RightArm', sw2 * armA, 0, -0.25); }

    // ---- estados
    const ease = (x) => x * x * (3 - 2 * x);
    const clamp01 = (x) => Math.max(0, Math.min(1, x));
    const seg = (a, b) => clamp01((p - a) / (b - a));
    // perna de chute (direita): 0 = recuo ... 1 = impacto
    const kickLeg = (sideLeg, wind, strike, follow) => {
      const w = ease(seg(0, 0.34)), sk = ease(seg(0.32, 0.5)), fl = ease(seg(0.5, 0.85));
      const th = wind * w - (wind + strike) * sk + (strike - follow) * 0 + (strike - follow) * 0;
      return th;
    };

    switch (st) {
      case ST.KICK: case ST.PASS: case ST.LOB: case ST.GKKICK: case ST.CHAPEU: {
        k = 30;
        const power = st === ST.KICK || st === ST.GKKICK ? 1 : st === ST.PASS ? 0.55 : 0.8;
        const w = ease(seg(0, 0.36)), sk = ease(seg(0.34, 0.52)), fl = ease(seg(0.55, 1));
        const swing = (0.85 * power) * w - (1.25 * power + 0.85 * power) * sk * 1.0 + (0.0) ;
        const thigh = (0.9 * power) * w * (1 - sk) - 1.35 * power * sk * (1 - fl * 0.6);
        const knee = (1.5 * power) * w * (1 - sk) + 0.25 * sk * (1 - fl);
        this.r('RightUpLeg', thigh, st === ST.PASS ? -0.3 * sk : 0, -0.05 - (st === ST.PASS ? 0.25 * sk : 0));
        this.r('RightLeg', knee, 0, 0);
        this.r('RightFoot', st === ST.LOB || st === ST.CHAPEU ? -0.6 : -0.25 * sk, 0, 0);
        this.r('LeftUpLeg', -0.12 * w, 0, 0.08); this.r('LeftLeg', 0.35 * (w + sk), 0, 0);
        const arms = 0.55 + 0.4 * w;
        this.r('LeftArm', -0.2 * sk, 0, arms); this.r('RightArm', 0.1, 0, -arms);
        this.r('LeftForeArm', -0.3, 0, 0); this.r('RightForeArm', -0.3, 0, 0);
        const lean2 = (st === ST.LOB || st === ST.CHAPEU) ? -0.15 : 0.18 * sk;
        this.r('Spine', lean2, -0.28 * sk, 0); this.r('Spine1', lean2 * 0.6, -0.15 * sk, 0);
        hipsRot = [0, 0.22 * sk, 0];
        this.hipsOff.y = -0.12 * (w + sk);
        if (st === ST.GKKICK) { this.r('LeftArm', -1.2 * (1 - sk), 0, 0.2); this.r('RightArm', -1.2 * (1 - sk), 0, -0.2); curl = 0.1; }
        if (st === ST.CHAPEU) this.hipsOff.y += Math.sin(p * Math.PI) * 0.2;
        break;
      }
      case ST.TACKLE: {
        k = 22;
        const q = ease(seg(0, 0.35)), r2 = ease(seg(0.55, 1));
        this.r('RightUpLeg', -1.25 * q * (1 - r2), 0, -0.1); this.r('RightLeg', 0.15 * q, 0, 0); this.r('RightFoot', -0.5 * q, 0, 0);
        this.r('LeftUpLeg', 0.45 * q, 0, 0.05); this.r('LeftLeg', 1.3 * q * (1 - r2), 0, 0);
        this.r('Spine', 0.35 * q, 0, 0); this.r('Spine1', 0.25 * q, 0, 0);
        this.r('LeftArm', 0.5 * q, 0, 0.9 * q); this.r('RightArm', 0.5 * q, 0, -0.9 * q);
        this.hipsOff.y = -0.55 * q * (1 - r2);
        hipsRot = [0.12 * q, 0, 0];
        break;
      }
      case ST.SLIDE: {
        k = 18;
        const q = ease(seg(0, 0.22)), r2 = ease(seg(0.82, 1));
        const f = q * (1 - r2);
        hipsRot = [-1.32 * f, 0, 0];
        this.hipsOff.set(0, -1.28 * f, -0.2 * f);
        this.r('RightUpLeg', -0.15 * f, 0, -0.08); this.r('RightLeg', 0.05, 0, 0); this.r('RightFoot', -0.3 * f, 0, 0);
        this.r('LeftUpLeg', 0.2 * f, 0, 0.12); this.r('LeftLeg', 1.5 * f, 0, 0);
        this.r('Spine', 0.4 * f, 0, 0); this.r('Spine1', 0.3 * f, 0, 0); this.r('Spine2', 0.2 * f, 0, 0);
        this.r('LeftArm', 0.9 * f, 0, 0.6 * f); this.r('RightArm', 0.9 * f, 0, -0.6 * f);
        this.r('LeftForeArm', -0.3, 0, 0); this.r('RightForeArm', -0.3, 0, 0);
        break;
      }
      case ST.SPIN: {
        k = 24;
        const e = ease(p);
        spin = -sd * Math.PI * 2 * e;
        const crouch = Math.sin(p * Math.PI);
        this.r('Spine', 0.22 * crouch, 0, 0); this.r('Spine1', 0.12 * crouch, 0, 0);
        this.r('LeftUpLeg', -0.5 * crouch, 0, 0.1); this.r('RightUpLeg', -0.2 * crouch, 0, -0.1);
        this.r('LeftLeg', 0.9 * crouch, 0, 0); this.r('RightLeg', 0.7 * crouch, 0, 0);
        this.r('LeftArm', -0.2, 0, 1.15 * crouch + 0.1); this.r('RightArm', -0.2, 0, -1.15 * crouch - 0.1);
        this.hipsOff.y = -0.35 * crouch;
        break;
      }
      case ST.ELASTICO: {
        k = 28;
        const a = p < 0.38 ? ease(seg(0, 0.38)) : 1 - 2 * ease(seg(0.38, 0.62));
        const side = sd * a;
        // pe de fora "arrasta" a bola e o corpo muda de lado
        this.r('Spine', 0.2, 0, -0.38 * side); this.r('Spine1', 0.1, 0, -0.18 * side);
        hipsRot = [0.05, 0.25 * side, 0.15 * side];
        this.r('RightUpLeg', -0.5 * Math.abs(side), 0.2 * side, -0.25 * side); this.r('RightLeg', 0.7 * Math.abs(side), 0, 0);
        this.r('LeftUpLeg', -0.2, 0, 0.3 * side); this.r('LeftLeg', 0.8, 0, 0);
        this.r('LeftArm', -0.15, 0, 0.9 + 0.3 * side); this.r('RightArm', -0.15, 0, -0.9 + 0.3 * side);
        this.hipsOff.set(0.05 * -side, -0.3, 0);
        break;
      }
      case ST.DIVE: {
        k = 20;
        const up = ease(seg(0, 0.22)), land = ease(seg(0.5, 0.78));
        const rise = Math.sin(clamp01(p / 0.6) * Math.PI) * 0.9;
        hipsRot = [1.5 * up * (1 - 0.0 * land), 0, 0];
        this.hipsOff.set(0, -0.2 - 1.25 * land + rise * 0.8 + 0.0, 0.3 * up);
        this.r('LeftArm', -2.9 * up, 0, 0.1); this.r('RightArm', -2.9 * up, 0, -0.1);
        this.r('LeftForeArm', -0.05, 0, 0); this.r('RightForeArm', -0.05, 0, 0);
        this.r('LeftUpLeg', 0.25 * up, 0, 0.12); this.r('RightUpLeg', 0.15 * up, 0, -0.12);
        this.r('LeftLeg', 0.5 * up, 0, 0); this.r('RightLeg', 0.35 * up, 0, 0);
        this.r('Neck', -0.5 * up, 0, 0); this.r('Head', -0.5 * up, 0, 0);
        curl = 0.05;
        break;
      }
      case ST.CATCH: {
        k = 26;
        const q = ease(seg(0, 0.3)), c = ease(seg(0.3, 0.55));
        this.r('LeftArm', -1.6 * q, 0, 0.18); this.r('RightArm', -1.6 * q, 0, -0.18);
        this.r('LeftForeArm', -0.35 * q - 0.6 * c, 0, 0); this.r('RightForeArm', -0.35 * q - 0.6 * c, 0, 0);
        this.r('Spine', 0.25 * q, 0, 0); this.r('LeftUpLeg', -0.3 * q, 0, 0.18); this.r('RightUpLeg', -0.3 * q, 0, -0.18);
        this.r('LeftLeg', 0.6 * q, 0, 0); this.r('RightLeg', 0.6 * q, 0, 0);
        this.hipsOff.y = -0.3 * q;
        curl = 0.05 + 0.9 * c;
        break;
      }
      case ST.SPREAD: {
        k = 22;
        const q = ease(seg(0, 0.3)), r2 = ease(seg(0.8, 1));
        const f = q * (1 - r2);
        this.r('LeftArm', 0, 0, 1.55 * f + 0.1); this.r('RightArm', 0, 0, -1.55 * f - 0.1);
        this.r('LeftForeArm', -0.15, 0, 0); this.r('RightForeArm', -0.15, 0, 0);
        this.r('LeftUpLeg', 0, 0, 0.55 * f + 0.05); this.r('RightUpLeg', 0, 0, -0.55 * f - 0.05);
        this.r('LeftLeg', 0.55 * f, 0, 0); this.r('RightLeg', 0.55 * f, 0, 0);
        this.r('Spine', 0.2 * f, 0, 0);
        this.hipsOff.y = -0.45 * f;
        curl = 0.0;
        break;
      }
      case ST.PUNCH: {
        k = 30;
        const w = ease(seg(0, 0.25)), sk = ease(seg(0.25, 0.4)), fl = ease(seg(0.55, 1));
        this.r('RightArm', (0.9 * w - 3.1 * sk) * (1 - fl * 0.5), 0, -0.3);
        this.r('RightForeArm', -0.9 * w * (1 - sk) - 0.1, 0, 0);
        this.r('LeftArm', -0.8, 0, 0.5);
        this.r('Spine', -0.15 * w + 0.12 * sk, -0.35 * sk, 0);
        this.r('LeftUpLeg', -0.3 * sk, 0, 0.08); this.r('RightUpLeg', 0.2 * sk, 0, -0.08);
        this.hipsOff.y = Math.sin(Math.min(1, p / 0.7) * Math.PI) * 0.25 - 0.15;
        curl = 0.9;
        break;
      }
      case ST.THROW: {
        k = 28;
        const w = ease(seg(0, 0.34)), sk = ease(seg(0.34, 0.52)), fl = ease(seg(0.55, 1));
        // lancamento por cima / rolada
        this.r('RightArm', (1.1 * w - 2.0 * sk) * (1 - fl * 0.6), 0, -0.25);
        this.r('RightForeArm', -1.0 * w * (1 - sk) - 0.3 * sk, 0, 0);
        this.r('LeftArm', -1.2 * (1 - sk * 0.3), 0, 0.2); this.r('LeftForeArm', -0.5, 0, 0);
        this.r('Spine', -0.1 * w + 0.28 * sk, -0.3 * sk + 0.3 * w, 0);
        this.r('LeftUpLeg', -0.35 * sk, 0, 0.05); this.r('RightUpLeg', 0.2 * sk, 0, -0.05);
        this.r('LeftLeg', 0.2 * sk, 0, 0);
        this.hipsOff.y = -0.12 * sk;
        curl = 0.2;
        break;
      }
      case ST.HOLD: {
        // bola junto ao peito
        this.r('LeftArm', -0.95, 0, 0.18); this.r('RightArm', -0.95, 0, -0.18);
        this.r('LeftForeArm', -1.55, 0, 0.0); this.r('RightForeArm', -1.55, 0, 0);
        this.r('LeftHand', 0, 0.3, 0); this.r('RightHand', 0, -0.3, 0);
        this.r('Spine', 0.12 + lean, 0, 0);
        curl = 0.7;
        break;
      }
      case ST.STUN: {
        k = 14;
        const f = 1 - ease(seg(0.7, 1));
        this.r('Spine', 0.45 * f, 0, 0); this.r('Spine1', 0.3 * f, 0, 0); this.r('Head', 0.3 * f, 0, 0);
        this.r('LeftArm', 0.3 * f, 0, 0.35 * f); this.r('RightArm', 0.3 * f, 0, -0.35 * f);
        this.r('LeftUpLeg', -0.35 * f, 0, 0.1); this.r('RightUpLeg', -0.35 * f, 0, -0.1);
        this.r('LeftLeg', 0.6 * f, 0, 0); this.r('RightLeg', 0.6 * f, 0, 0);
        this.hipsOff.y = -0.3 * f;
        break;
      }
      case ST.GETUP: {
        k = 12;
        const f = 1 - ease(p);
        hipsRot = [-0.9 * f, 0, 0];
        this.hipsOff.set(0, -1.1 * f, -0.1 * f);
        this.r('LeftUpLeg', -0.6 * f, 0, 0.1); this.r('RightUpLeg', -1.0 * f, 0, -0.1);
        this.r('LeftLeg', 1.4 * f, 0, 0); this.r('RightLeg', 1.9 * f, 0, 0);
        this.r('Spine', 0.4 * f, 0, 0);
        this.r('LeftArm', -0.4 * f, 0, 0.5 * f); this.r('RightArm', -0.4 * f, 0, -0.5 * f);
        break;
      }
      case ST.CELEBRATE: {
        k = 14;
        const t = this.t * 7;
        this.hipsOff.y = Math.abs(Math.sin(t)) * 0.65 - 0.05;
        this.r('LeftArm', -0.4, 0, 2.5 + Math.sin(t) * 0.15); this.r('RightArm', -0.4, 0, -2.5 - Math.sin(t) * 0.15);
        this.r('LeftForeArm', -0.3, 0, 0); this.r('RightForeArm', -0.3, 0, 0);
        this.r('Head', -0.25, 0, 0); this.r('Spine', -0.18, 0, 0); this.r('Spine2', -0.1, 0, 0);
        this.r('LeftUpLeg', -0.2 * Math.sin(t), 0, 0.1); this.r('RightUpLeg', 0.2 * Math.sin(t), 0, -0.1);
        this.r('LeftLeg', 0.4 + 0.3 * Math.max(0, Math.sin(t)), 0, 0); this.r('RightLeg', 0.4 + 0.3 * Math.max(0, -Math.sin(t)), 0, 0);
        hipsRot = [0, Math.sin(t * 0.5) * 0.3, 0];
        curl = 0.1;
        break;
      }
      default: break;
    }

    // ---- olhar: cabeca/pescoco/olhos seguem a bola (limitado)
    if (s.lookYaw !== undefined && st !== ST.DIVE && st !== ST.SLIDE && st !== ST.GETUP && st !== ST.CELEBRATE) {
      const ly = Math.max(-0.9, Math.min(0.9, s.lookYaw));
      const lp = Math.max(-0.3, Math.min(0.45, s.lookPitch || 0));
      this.lookYaw += (ly - this.lookYaw) * Math.min(1, dt * 7);
      this.lookPitch += (lp - this.lookPitch) * Math.min(1, dt * 7);
      const tg = this.targets;
      this.r('Neck', (tg.Neck?.x || 0) + this.lookPitch * 0.35, (tg.Neck?.y || 0) + this.lookYaw * 0.4, 0);
      this.r('Head', (tg.Head?.x || 0) + this.lookPitch * 0.65, (tg.Head?.y || 0) + this.lookYaw * 0.6, 0);
    }

    // ---- dedos: curvatura (flexao em x)
    for (const sideName of ['Left', 'Right']) {
      for (const f of ['Index', 'Middle', 'Ring', 'Pinky']) {
        this.r(`${sideName}Hand${f}1`, curl * 1.0, 0, 0);
        this.r(`${sideName}Hand${f}2`, curl * 1.15, 0, 0);
        this.r(`${sideName}Hand${f}3`, curl * 0.9, 0, 0);
      }
      const sg = sideName === 'Left' ? 1 : -1;
      this.r(`${sideName}HandThumb1`, curl * 0.3, 0, -sg * curl * 0.5);
      this.r(`${sideName}HandThumb2`, curl * 0.5, 0, 0);
      this.r(`${sideName}HandThumb3`, curl * 0.5, 0, 0);
    }

    // ---- aplica (suavizando) nos ossos
    const a = 1 - Math.exp(-k * dt);
    for (const name in this.targets) {
      const b = this.bones[name];
      if (!b) continue;
      this.qTmp.setFromEuler(this.targets[name]);
      b.quaternion.slerp(this.qTmp, a);
    }
    // quadril
    const hb = this.bones.Hips;
    this.eulerTmp.set(hipsRot[0], hipsRot[1], hipsRot[2]);
    this.qTmp.setFromEuler(this.eulerTmp);
    hb.quaternion.slerp(this.qTmp, a);
    const hp = this.rest.Hips;
    hb.position.x += (hp.x + this.hipsOff.x - hb.position.x) * a;
    hb.position.y += (hp.y + this.hipsOff.y - hb.position.y) * a;
    hb.position.z += (hp.z + this.hipsOff.z - hb.position.z) * a;
    // giro do corpo inteiro (roleta)
    this.spinYaw += (spin - this.spinYaw) * (spin === 0 && Math.abs(this.spinYaw) > 1 ? 1 : Math.min(1, dt * 40));
    this.rig.rotation.y = this.spinYaw;
  }
}
