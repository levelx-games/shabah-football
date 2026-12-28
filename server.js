// سيرفر اللعبة: الغرف + الفيزياء + حكم الماتش (هو المرجع الوحيد للكورة والنتيجة)
const express = require('express'), http = require('http'), { WebSocketServer } = require('ws'), crypto = require('crypto');
const app = express(); app.use(express.static(__dirname + '/public'));
const server = http.createServer(app), wss = new WebSocketServer({ server, maxPayload: 1024 });
const HALF = +process.env.HALF_SECONDS || 120, DT = 1 / 60, rooms = new Map();
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), num = v => Number.isFinite(v) ? clamp(v, -1, 1) : 0;
const send = (ws, m) => ws && ws.readyState === 1 && ws.send(JSON.stringify(m));
const newPlayer = () => ({ token: crypto.randomUUID(), ws: null, x: 0, z: 0, a: 0, v: 0, st: 100, stun: 0, cd: 0, kick: 0, tk: 0, lost: 0, in: { x: 0, z: 0, s: false } });

function kickoff(r, side) {
  r.p.forEach((p, i) => p && Object.assign(p, { x: i ? 7 : -7, z: 0, a: i ? -Math.PI / 2 : Math.PI / 2, stun: 0 }));
  if (side !== undefined) r.p[side].x = side ? 1.6 : -1.6;
  r.k = [{ x: -28.5, z: 0, hold: 0 }, { x: 28.5, z: 0, hold: 0 }];
  r.b = { x: 0, y: .35, z: 0, vx: 0, vy: 0, vz: 0, lock: 0, by: -1 };
}
function phase(r, ph, t) { r.phase = ph; r.wait = t; }
function kick(r, p, i, dx, dz, pow, up) {
  const l = Math.hypot(dx, dz) || 1; Object.assign(r.b, { vx: dx / l * pow, vz: dz / l * pow, vy: up, lock: .3, by: i });
  p.kick = .3; r.ev = 'kick';
}
function action(r, i, act) {
  const p = r.p[i], b = r.b; if (r.phase !== 'play' || p.stun > 0 || p.cd > 0) return;
  const near = Math.hypot(b.x - p.x, b.z - p.z) < 1.7 && b.y < 1.6, fx = Math.sin(p.a), fz = Math.cos(p.a), gx = i ? -30 : 30;
  if (act === 'shoot' && near) {
    let dx = fx, dz = fz; const ax = gx - p.x, az = clamp(p.z + fz * 8, -3.5, 3.5) - p.z, l = Math.hypot(ax, az);
    if ((ax * fx + az * fz) / l > .5) { dx = ax / l; dz = az / l; }   // مساعدة تصويب ناحية المرمى
    kick(r, p, i, dx, dz, 24, 4.5); p.cd = .5;
  } else if (act === 'pass' && near) {
    const own = r.k[i], ax = own.x - p.x, az = own.z - p.z, l = Math.hypot(ax, az);
    if ((ax * fx + az * fz) / l > .6) kick(r, p, i, ax, az, clamp(l, 10, 20), 0); else kick(r, p, i, fx, fz, 13, 0);
    p.cd = .35;
  } else if (act === 'tackle') {
    p.tk = .4; p.cd = 1.1; const o = r.p[1 - i];
    if (Math.hypot(o.x - p.x, o.z - p.z) < 2.2) o.stun = .8;
    if (Math.hypot(b.x - p.x, b.z - p.z) < 2.4) kick(r, p, i, fx, fz, 9, 1);
  }
}
function step(r) {
  if (r.p.some(p => !p || !p.ws)) return;            // الماتش يقف لو لاعب فصل
  if (r.phase === 'end') return;
  if (r.phase !== 'play') {
    if ((r.wait -= DT) > 0) return;
    if (r.phase === 'half') { r.half = 2; r.time = HALF; kickoff(r, 1); phase(r, 'kickoff', 2); }
    else if (r.phase === 'goal') { kickoff(r, r.next); phase(r, 'kickoff', 1.5); }
    else { r.phase = 'play'; r.ev = 'whistle'; }
    return;
  }
  if ((r.time -= DT) <= 0) { r.time = 0; r.ev = 'whistle'; return r.half === 1 ? phase(r, 'half', 5) : phase(r, 'end', 0); }
  const b = r.b;
  r.p.forEach((p, i) => {
    p.cd -= DT; p.kick -= DT; p.tk -= DT; p.stun -= DT;
    let { x, z, s } = p.in; const l = Math.hypot(x, z); if (l > 1) { x /= l; z /= l; }
    const sprint = s && p.st > 1 && l > .1; p.st = clamp(p.st + (sprint ? -22 : 11) * DT, 0, 100);
    let sp = sprint ? 10 : 6.5; if (p.stun > 0) sp = 0;
    if (l > .1 && sp) p.a = Math.atan2(x, z);
    p.x = clamp(p.x + x * sp * DT + (p.tk > 0 ? Math.sin(p.a) * 8 * DT : 0), -30, 30);
    p.z = clamp(p.z + z * sp * DT + (p.tk > 0 ? Math.cos(p.a) * 8 * DT : 0), -18, 18);
    p.v = l > .1 ? sp * Math.min(1, l) : 0;
    const d = Math.hypot(b.x - p.x, b.z - p.z);
    if (b.lock <= 0 && p.stun <= 0 && b.y < 1 && d < 1.1) {   // مراوغة: الكورة تفضل قدام رجلك
      const tx = p.x + Math.sin(p.a) * .8, tz = p.z + Math.cos(p.a) * .8;
      b.vx = (tx - b.x) * 12 + x * sp; b.vz = (tz - b.z) * 12 + z * sp; b.by = i;
    }
  });
  r.k.forEach((k, i) => {
    const side = i ? 1 : -1;
    if (k.hold > 0) {
      b.x = k.x - side * .7; b.z = k.z; b.y = 1.1; b.vx = b.vy = b.vz = 0;
      if ((k.hold -= DT) <= 0) { const p = r.p[i], dx = p.x - b.x, dz = p.z - b.z, l = Math.hypot(dx, dz) || 1;
        Object.assign(b, { vx: dx / l * 15, vz: dz / l * 15, vy: 6, lock: .5 }); r.ev = 'kick'; }
      return;
    }
    const coming = b.vx * side > 4, t = coming ? clamp((k.x - b.x) / b.vx, 0, 1) : 0;
    const tz = clamp(coming ? b.z + b.vz * t : b.z * .5, -3.6, 3.6);
    k.z += clamp(tz - k.z, -6.2 * DT, 6.2 * DT);
    const tx = side * (Math.abs(b.x - side * 30) < 8 && Math.abs(b.z) < 6 ? 27.5 : 28.8);
    k.x += clamp(tx - k.x, -4 * DT, 4 * DT);
    if (b.lock <= 0 && Math.hypot(b.x - k.x, b.z - k.z) < 1.3 && b.y < 2.4) { k.hold = 1.2; r.ev = 'kick'; }
  });
  if (r.k.some(k => k.hold > 0)) { b.lock -= DT; return; }
  b.lock -= DT; b.vy -= 18 * DT; b.x += b.vx * DT; b.y += b.vy * DT; b.z += b.vz * DT;
  if (b.y < .35) { b.y = .35; b.vy = Math.abs(b.vy) > 2 ? -b.vy * .55 : 0; }
  const f = 1 - (b.y < .4 ? .9 : .15) * DT; b.vx *= f; b.vz *= f;
  if (Math.abs(b.z) > 18) { b.z = Math.sign(b.z) * 18; b.vz *= -.7; }
  if (Math.abs(b.x) > 30) {
    if (Math.abs(b.z) < 4 && b.y < 3) { const who = b.x > 0 ? 0 : 1; r.score[who]++; r.next = 1 - who; r.ev = 'goal'; phase(r, 'goal', 3); }
    else { b.x = Math.sign(b.x) * 30; b.vx *= -.7; }
  }
}
const state = r => ({ t: 's', ph: r.phase, h: r.half, time: Math.ceil(r.time), sc: r.score, ev: r.ev,
  on: r.p.map(p => !!(p && p.ws)), b: r.b, k: r.k,
  p: r.p.map(p => p && { x: p.x, z: p.z, a: p.a, v: p.v, st: p.st, kick: p.kick > 0, tk: p.tk > 0, stun: p.stun > 0 }) });

let n = 0;
setInterval(() => {
  n++;
  for (const [code, r] of rooms) {
    step(r);
    if (n % 2 === 0 || r.ev) { const m = state(r); r.p.forEach(p => p && send(p.ws, m)); r.ev = null; }
    if (r.p.some(p => p && !p.ws && Date.now() - p.lost > 60000)) { r.p.forEach(p => p && send(p.ws, { t: 'closed' })); rooms.delete(code); }
  }
}, 1000 * DT);

wss.on('connection', ws => {
  let r, i;
  const join = (room, idx, code) => { r = room; i = idx; const p = r.p[i]; if (p.ws && p.ws !== ws) p.ws.close(); p.ws = ws; send(ws, { t: 'joined', code, i, token: p.token }); };
  const err = m => send(ws, { t: 'error', m });
  ws.alive = true; ws.on('pong', () => ws.alive = true); ws.on('error', () => {});
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; } if (!m) return;
    if (m.t === 'create' && !r) {
      if (rooms.size > 200) return err('السيرفر مليان');
      let code; do code = String(crypto.randomInt(100000, 1000000)); while (rooms.has(code));
      const room = { p: [newPlayer(), null], score: [0, 0], half: 1, time: HALF }; rooms.set(code, room); join(room, 0, code);
      room.k = [{ x: -28.5, z: 0 }, { x: 28.5, z: 0 }]; room.b = { x: 0, y: .35, z: 0 }; phase(room, 'lobby', 0);
    } else if (m.t === 'join' && !r) {
      const room = rooms.get(String(m.code)); if (!room) return err('الكود غلط أو الغرفة اتقفلت');
      if (room.p[1]) return err('الغرفة كاملة');
      room.p[1] = newPlayer(); join(room, 1, String(m.code)); kickoff(room, 0); phase(room, 'kickoff', 3);
    } else if (m.t === 'rejoin' && !r) {
      const room = rooms.get(String(m.code)), idx = room ? room.p.findIndex(p => p && p.token === m.token) : -1;
      if (idx < 0) return send(ws, { t: 'closed' }); join(room, idx, String(m.code));
    } else if (r && m.t === 'in') r.p[i].in = { x: num(m.x), z: num(m.z), s: !!m.s };
    else if (r && m.t === 'act') action(r, i, m.a);
  });
  ws.on('close', () => { if (r && r.p[i].ws === ws) Object.assign(r.p[i], { ws: null, lost: Date.now(), in: { x: 0, z: 0, s: false } }); });
});
setInterval(() => wss.clients.forEach(ws => { if (!ws.alive) return ws.terminate(); ws.alive = false; ws.ping(); }), 5000);
server.listen(process.env.PORT || 3000, () => console.log('SHABAH FOOTBALL http://localhost:' + (process.env.PORT || 3000)));
