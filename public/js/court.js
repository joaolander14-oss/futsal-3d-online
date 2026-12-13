// Ginasio com quadra de futsal (40 x 20 m): piso com marcacoes oficiais, gols com rede, muretas, vidro, arquibancada.
import * as THREE from 'three';
import { C } from './shared.js';

function floorTexture() {
  const PPM = 64, W = 44, H = 24;
  const cv = document.createElement('canvas');
  cv.width = W * PPM; cv.height = H * PPM;
  const g = cv.getContext('2d');
  const X = (x) => (x + W / 2) * PPM, Z = (z) => (z + H / 2) * PPM;
  // area externa (madeira)
  g.fillStyle = '#b98249'; g.fillRect(0, 0, cv.width, cv.height);
  for (let i = 0; i < 70; i++) { g.fillStyle = `rgba(${90 + (i % 5) * 8},50,20,0.06)`; g.fillRect(0, (i / 70) * cv.height, cv.width, 2); }
  // quadra (azul)
  g.fillStyle = '#1e5fa8'; g.fillRect(X(-20), Z(-10), 40 * PPM, 20 * PPM);
  // listras do piso
  for (let i = 0; i < 20; i++) { g.fillStyle = i % 2 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.04)'; g.fillRect(X(-20 + i * 2), Z(-10), 2 * PPM, 20 * PPM); }
  // areas
  g.fillStyle = '#2b7fd0';
  for (const s of [-1, 1]) {
    const gx = X(s * 20);
    g.beginPath(); g.moveTo(gx, Z(-1.5));
    g.arc(gx, Z(-1.5), 6 * PPM, s < 0 ? -Math.PI / 2 : Math.PI, s < 0 ? 0 : Math.PI * 1.5, false);
    g.lineTo(gx, Z(-1.5)); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(gx, Z(1.5));
    g.arc(gx, Z(1.5), 6 * PPM, s < 0 ? 0 : Math.PI / 2, s < 0 ? Math.PI / 2 : Math.PI, false);
    g.lineTo(gx, Z(1.5)); g.closePath(); g.fill();
    g.fillRect(s < 0 ? gx : gx - 6 * PPM, Z(-1.5), 6 * PPM, 3 * PPM);
  }
  // linhas
  g.strokeStyle = '#fff'; g.fillStyle = '#fff'; g.lineWidth = 0.08 * PPM; g.lineCap = 'butt';
  g.strokeRect(X(-20), Z(-10), 40 * PPM, 20 * PPM);
  g.beginPath(); g.moveTo(X(0), Z(-10)); g.lineTo(X(0), Z(10)); g.stroke();
  g.beginPath(); g.arc(X(0), Z(0), 3 * PPM, 0, Math.PI * 2); g.stroke();
  g.beginPath(); g.arc(X(0), Z(0), 0.15 * PPM, 0, Math.PI * 2); g.fill();
  for (const s of [-1, 1]) {
    const gx = X(s * 20);
    g.beginPath(); g.arc(gx, Z(-1.5), 6 * PPM, s < 0 ? -Math.PI / 2 : Math.PI, s < 0 ? 0 : Math.PI * 1.5, false); g.stroke();
    g.beginPath(); g.arc(gx, Z(1.5), 6 * PPM, s < 0 ? 0 : Math.PI / 2, s < 0 ? Math.PI / 2 : Math.PI, false); g.stroke();
    g.beginPath(); g.moveTo(gx + s * -6 * PPM, Z(-1.5)); g.lineTo(gx + s * -6 * PPM, Z(1.5)); g.stroke();
    g.beginPath(); g.arc(X(s * 14), Z(0), 0.15 * PPM, 0, Math.PI * 2); g.fill();     // penal 6 m
    g.beginPath(); g.arc(X(s * 10), Z(0), 0.15 * PPM, 0, Math.PI * 2); g.fill();     // 2o penal 10 m
    // marca de escanteio
    for (const sz of [-1, 1]) { g.beginPath(); g.arc(X(s * 20), Z(sz * 10), 0.25 * PPM, s < 0 ? (sz < 0 ? 0 : -Math.PI / 2) : (sz < 0 ? Math.PI / 2 : Math.PI), s < 0 ? (sz < 0 ? Math.PI / 2 : 0) : (sz < 0 ? Math.PI : Math.PI * 1.5), false); g.stroke(); }
    // marca da substituicao
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  return tex;
}

function netTexture() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const g = cv.getContext('2d'); g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = 3;
  g.beginPath(); g.moveTo(0, 0); g.lineTo(128, 0); g.moveTo(0, 0); g.lineTo(0, 128); g.stroke();
  const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}

function adTexture(text, bg, fg) {
  const cv = document.createElement('canvas'); cv.width = 512; cv.height = 64;
  const g = cv.getContext('2d'); g.fillStyle = bg; g.fillRect(0, 0, 512, 64);
  g.fillStyle = fg; g.font = 'bold 40px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 256, 34);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export function buildCourt(scene, renderer) {
  const court = new THREE.Group();
  scene.add(court);
  scene.background = new THREE.Color(0x0d1220);
  scene.fog = new THREE.Fog(0x0d1220, 45, 110);

  // ---- piso
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(44, 24), new THREE.MeshStandardMaterial({ map: floorTexture(), roughness: 0.55, metalness: 0.05 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; court.add(floor);
  const hall = new THREE.Mesh(new THREE.PlaneGeometry(160, 120), new THREE.MeshStandardMaterial({ color: 0x1a1d26, roughness: 0.9 }));
  hall.rotation.x = -Math.PI / 2; hall.position.y = -0.02; court.add(hall);

  // ---- muretas (rebatedores) + vidro
  const adMats = [
    adTexture('FUTSAL 3D', '#0b2a55', '#ffffff'), adTexture('BRASIL', '#0a7a3c', '#ffd400'),
    adTexture('QUADRA PRO', '#c1121f', '#ffffff'), adTexture('GOOOL!', '#ffd400', '#111111'),
  ].map((t) => new THREE.MeshStandardMaterial({ map: t, roughness: 0.6 }));
  const boardH = 1.0;
  const addBoard = (len, x, z, ry, adIndex) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(len, boardH, 0.18), adMats[adIndex % adMats.length].clone());
    m.material.map = m.material.map.clone(); m.material.map.needsUpdate = true; m.material.map.repeat.set(Math.round(len / 5), 1); m.material.map.wrapS = THREE.RepeatWrapping;
    m.position.set(x, boardH / 2, z); m.rotation.y = ry; m.castShadow = true; m.receiveShadow = true; court.add(m);
  };
  const glassMat = new THREE.MeshPhysicalMaterial({ color: 0xaad4ff, transparent: true, opacity: 0.12, roughness: 0.05, metalness: 0, side: THREE.DoubleSide, depthWrite: false });
  const addGlass = (len, x, z, ry, y0 = boardH, y1 = 3.6) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(len, y1 - y0), glassMat);
    m.position.set(x, (y0 + y1) / 2, z); m.rotation.y = ry; court.add(m);
  };
  addBoard(40.4, 0, 10.09, 0, 0); addBoard(40.4, 0, -10.09, 0, 1);
  addGlass(40, 0, 10.0, 0); addGlass(40, 0, -10.0, 0);
  for (const s of [-1, 1]) {
    const seg = (10 - 1.5);
    for (const sz of [-1, 1]) {
      addBoard(seg, s * 20.09, sz * (1.5 + seg / 2), Math.PI / 2, 2 + (s > 0 ? 1 : 0));
      addGlass(seg, s * 20, sz * (1.5 + seg / 2), Math.PI / 2);
    }
    // vidro acima do gol
    addGlass(3, s * 20, 0, Math.PI / 2, C.GOAL_H, 3.6);
    // fundo atras dos gols
    const bk = new THREE.Mesh(new THREE.BoxGeometry(0.2, 3.6, 3.2), new THREE.MeshStandardMaterial({ color: 0x0b1530, roughness: 0.8 }));
    bk.position.set(s * (20 + C.GOAL_D + 0.15), 1.8, 0); court.add(bk);
  }

  // ---- gols
  const postMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3, metalness: 0.2 });
  const netMat = new THREE.MeshBasicMaterial({ map: netTexture(), transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false });
  for (const s of [-1, 1]) {
    const gx = s * C.HL;
    const gh = C.GOAL_HW, gH = C.GOAL_H, D = C.GOAL_D;
    for (const sz of [-1, 1]) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, gH, 12), postMat);
      p.position.set(gx, gH / 2, sz * gh); p.castShadow = true; court.add(p);
      const back = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, gH, 8), postMat);
      back.position.set(gx + s * D, gH / 2, sz * gh); court.add(back);
      const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, D, 8), postMat);
      rail.rotation.z = Math.PI / 2; rail.position.set(gx + s * D / 2, gH, sz * gh); court.add(rail);
    }
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, gh * 2, 12), postMat);
    bar.rotation.x = Math.PI / 2; bar.position.set(gx, gH, 0); bar.castShadow = true; court.add(bar);
    const backBar = bar.clone(); backBar.scale.setScalar(0.6); backBar.position.x = gx + s * D; court.add(backBar);
    const mk = (w, h, rx, ry, pos, rep) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), netMat.clone());
      m.material.map = netMat.map.clone(); m.material.map.needsUpdate = true; m.material.map.repeat.set(rep[0], rep[1]);
      m.rotation.set(rx, ry, 0); m.position.copy(pos); court.add(m);
    };
    mk(gh * 2, gH, 0, Math.PI / 2, new THREE.Vector3(gx + s * D, gH / 2, 0), [Math.round(gh * 2 / 0.1), Math.round(gH / 0.1)]);
    mk(gh * 2, D, Math.PI / 2, Math.PI / 2, new THREE.Vector3(gx + s * D / 2, gH, 0), [Math.round(gh * 2 / 0.1), Math.round(D / 0.1)]);
    for (const sz of [-1, 1]) mk(D, gH, 0, 0, new THREE.Vector3(gx + s * D / 2, gH / 2, sz * gh), [Math.round(D / 0.1), Math.round(gH / 0.1)]);
  }

  // ---- arquibancadas + torcida
  const stand = new THREE.MeshStandardMaterial({ color: 0x242a3a, roughness: 0.9 });
  const crowd = [];
  const crowdGeo = new THREE.BoxGeometry(0.4, 0.7, 0.3);
  const spots = [];
  const addStand = (cx, cz, len, ry) => {
    const g = new THREE.Group(); g.position.set(cx, 0, cz); g.rotation.y = ry; court.add(g);
    for (let r = 0; r < 6; r++) {
      const step = new THREE.Mesh(new THREE.BoxGeometry(len, 0.5 + r * 0.5, 1.1), stand);
      step.position.set(0, (0.5 + r * 0.5) / 2, 1.2 + r * 1.1); g.add(step);
      for (let i = 0; i < len / 0.7; i++) {
        const v = new THREE.Vector3(-len / 2 + 0.35 + i * 0.7, 0.5 + r * 0.5 + 0.45, 1.2 + r * 1.1 - 0.1);
        v.applyAxisAngle(new THREE.Vector3(0, 1, 0), ry).add(new THREE.Vector3(cx, 0, cz));
        spots.push(v);
      }
    }
  };
  addStand(0, 11.8, 46, 0); addStand(0, -11.8, 46, Math.PI);
  addStand(-23.6, 0, 26, -Math.PI / 2); addStand(23.6, 0, 26, Math.PI / 2);
  const crowdMesh = new THREE.InstancedMesh(crowdGeo, new THREE.MeshStandardMaterial({ roughness: 0.8 }), spots.length);
  const colors = ['#2b6fe0', '#e03b3b', '#f5d142', '#ffffff', '#3ba85a', '#222222'];
  const dummy = new THREE.Object3D(); const base = [];
  spots.forEach((v, i) => {
    if (Math.random() < 0.25) { dummy.scale.setScalar(0); } else dummy.scale.setScalar(0.85 + Math.random() * 0.3);
    dummy.position.copy(v); dummy.updateMatrix(); crowdMesh.setMatrixAt(i, dummy.matrix);
    crowdMesh.setColorAt(i, new THREE.Color(colors[(Math.random() * colors.length) | 0]));
    base.push({ v, vis: dummy.scale.x > 0 ? dummy.scale.x : 0, ph: Math.random() * 6 });
  });
  crowdMesh.instanceColor.needsUpdate = true; court.add(crowdMesh);

  // ---- teto, trelicas e refletores
  const roof = new THREE.Mesh(new THREE.PlaneGeometry(120, 80), new THREE.MeshStandardMaterial({ color: 0x151a26, roughness: 1, side: THREE.DoubleSide }));
  roof.rotation.x = Math.PI / 2; roof.position.y = 15; court.add(roof);
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xfff3d6 });
  for (let i = -3; i <= 3; i++) for (const z of [-6, 6]) {
    const l = new THREE.Mesh(new THREE.BoxGeometry(3, 0.15, 1.2), lampMat); l.position.set(i * 6, 14.8, z); court.add(l);
  }
  for (let i = -4; i <= 4; i++) {
    const t = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 80), new THREE.MeshStandardMaterial({ color: 0x2a3042 })); t.position.set(i * 6, 14.6, 0); court.add(t);
  }

  // ---- luzes
  const hemi = new THREE.HemisphereLight(0xdfe9ff, 0x3a3326, 1.5); scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff4e0, 2.6);
  sun.position.set(-8, 24, 10); sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera; sc.left = -26; sc.right = 26; sc.top = 16; sc.bottom = -16; sc.near = 5; sc.far = 60;
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  // ---- bola
  const ballTex = (() => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 256; const g = cv.getContext('2d');
    g.fillStyle = '#f4f4f4'; g.fillRect(0, 0, 256, 256); g.fillStyle = '#1b1b1b';
    const pent = (x, y, r) => { g.beginPath(); for (let i = 0; i < 5; i++) { const a = -Math.PI / 2 + i * 2 * Math.PI / 5; g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); } g.closePath(); g.fill(); };
    for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) pent(32 + i * 64 + (j % 2) * 32, 64 + j * 128, 22);
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
  })();
  const ball = new THREE.Mesh(new THREE.SphereGeometry(C.BALL_R * 1.25, 24, 16), new THREE.MeshStandardMaterial({ map: ballTex, roughness: 0.45 }));
  ball.castShadow = true; scene.add(ball);
  const ballShadow = new THREE.Mesh(new THREE.CircleGeometry(0.16, 16), new THREE.MeshBasicMaterial({ color: 0, transparent: true, opacity: 0.35, depthWrite: false }));
  ballShadow.rotation.x = -Math.PI / 2; ballShadow.position.y = 0.012; scene.add(ballShadow);

  let jump = 0;
  return {
    ball, ballShadow, sun,
    cheer(v) { jump = Math.max(jump, v); },
    update(dt, t) {
      jump = Math.max(0, jump - dt * 0.35);
      // torcida pula
      if (jump > 0.01 || Math.floor(t * 2) % 7 === 0) {
        const n = Math.min(base.length, 700); // atualiza so parte por frame
        const off = (Math.floor(t * 60) * 97) % base.length;
        for (let k = 0; k < n; k++) {
          const i = (off + k) % base.length; const b = base[i]; if (!b.vis) continue;
          dummy.position.copy(b.v); dummy.position.y += Math.max(0, Math.sin(t * 9 + b.ph)) * 0.35 * jump;
          dummy.scale.setScalar(b.vis); dummy.updateMatrix(); crowdMesh.setMatrixAt(i, dummy.matrix);
        }
        crowdMesh.instanceMatrix.needsUpdate = true;
      }
    },
  };
}
