// سيرفر اللعبة: الغرف + الفيزياء + حكم الماتش (هو المرجع الوحيد للكورة والنتيجة)
const express = require('express'), http = require('http'), { WebSocketServer } = require('ws'), crypto = require('crypto');
const app = express();
const zlib=require('zlib'),fsp=require('fs'),pmod=require('path');
app.use((req,res,next)=>{
  if(!/\.(glb|js)$/.test(req.path)||!/gzip/.test(req.headers['accept-encoding']||''))return next();
  fsp.readFile(pmod.join(__dirname,'public',req.path),(e,buf)=>{ if(e)return next();
    zlib.gzip(buf,(e2,z)=>{ if(e2)return next();
      res.setHeader('Content-Encoding','gzip');res.setHeader('Vary','Accept-Encoding');
      res.setHeader('Content-Type',/\.glb$/.test(req.path)?'model/gltf-binary':'application/javascript');
      res.end(z);});});});
app.use(express.static(__dirname + '/public'));
// فحص سريع للسيرفر: بيرجع فورًا عشان يفضل صاحي (keepalive)
app.get('/health', (req, res) => { res.set('Cache-Control', 'no-store'); res.type('text/plain').send('ok ka1'); });
const server = http.createServer(app), wss = new WebSocketServer({ server, maxPayload: 1024 });
const HALF = +process.env.HALF_SECONDS || 120, DT = 1 / 60, rooms = new Map();
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), num = v => Number.isFinite(v) ? clamp(v, -1, 1) : 0;
const send = (ws, m) => ws && ws.readyState === 1 && ws.send(JSON.stringify(m));

// ---- فيزياء الكورة ----
const R = .225;         // نص قطر الكورة المرئية (45 سم) - مطابق للرسم
const G = 22;           // الجاذبية
const AIR = .16;        // مقاومة الهوا (لكل ثانية)
const ROLLFR = 2.6;     // احتكاك التدحرج على النجيلة
const REST = .52;       // ارتداد الأرض
const CURVE = .16;      // تأثير اللفة (الكرڤ) على مسار الكورة
const POST_R = .15;     // نص قطر القايم
const GOAL_H = 3.3;     // ارتفاع المرمى
const GOAL_Z = 4.4;     // نص عرض المرمى
const PX = 57, PZ = 36;                 // نص طول وعرض الملعب (114 × 72)
const FORM = [[0,0],[-34.7,-24.4],[-34.7,-8.5],[-34.7,8.5],[-34.7,24.4],[-17.4,-18],[-17.4,0],[-17.4,18],[-4.3,-14.8],[-4.3,0],[-4.3,14.8]];
const CLUBS = 40;                       // عدد الأندية اللي في اللعبة (نفس ترتيب القايمة عند العميل)
const newPlayer = () => ({ num: 10, name: 'ياسين', club: null, picked: false, token: crypto.randomUUID(), ws: null, x: 0, z: 0, a: 0, vx: 0, vz: 0, v: 0, st: 100, stun: 0, cd: 0, kick: 0, tk: 0, lost: 0, touch: 0, r2: 0, in: { x: 0, z: 0, s: false } });

function mkMem(side, idx) { const m = newPlayer(); m.side = side; m.idx = idx; m.ctl = false; return m; }
function buildTeams(r) {
  if (r.t) return;
  const old = [r.p[0], r.p[1]];
  r.t = [0, 1].map(side => { const t = []; for (let i = 1; i < 11; i++) t.push(mkMem(side, i)); return t; });
  for (const side of [0, 1]) {
    const m = r.t[side][8], o = old[side] || {};
    m.ws = o.ws || null; m.token = o.token; m.club = o.club; m.picked = o.picked;
    m.ai = o.ai; m.num = o.num; m.name = o.name; m.lost = o.lost || 0;
    m.ctl = true; r.p[side] = m;
  }
}
function kickoff(r, side) {
  buildTeams(r);
  for (const t of r.t) for (const m of t) {
    const f = FORM[m.idx];
    m.x = m.side ? -f[0] : f[0]; m.z = m.side ? -f[1] : f[1];
    m.vx = m.vz = m.v = 0; m.stun = 0; m.a = m.side ? -Math.PI / 2 : Math.PI / 2;
  }
  if (side !== undefined) { const m = r.p[side]; m.x = side ? 1.6 : -1.6; m.z = 0; m.vx = m.vz = 0; }
  r.k = [{ x: -PX + 1.5, z: 0, hold: 0 }, { x: PX - 1.5, z: 0, hold: 0 }];
  r.b = { x: 0, y: R, z: 0, vx: 0, vy: 0, vz: 0, spin: 0, lock: 0, by: -1 };
}
function phase(r, ph, t) { r.phase = ph; r.wait = t; }
// ضربة: السرعة من قوة الشوت، واللفة من الضربة على جنب الكورة
function kick(r, p, i, dx, dz, speed, lift, spin) {
  const l = Math.hypot(dx, dz) || 1;
  Object.assign(r.b, { vx: dx / l * speed, vz: dz / l * speed, vy: lift, spin: spin || 0, lock: .32, by: i, y: Math.max(r.b.y, R + .02) });
  p.kick = .3; r.ev = 'kick';
}
function action(r, m, act, power, mod) {
  const p = m, b = r.b; if (r.phase !== 'play' || p.stun > 0 || p.cd > 0) return;
  const near = Math.hypot(b.x - p.x, b.z - p.z) < 1.9 && b.y < 1.8;
  const fx = Math.sin(p.a), fz = Math.cos(p.a), gx = m.side ? -PX : PX;
  if (act === 'shoot' && near) {
    const pw = clamp(Number.isFinite(power) ? power : .55, .1, 1);      // قوة من مدة الضغط
    let dx = fx, dz = fz;
    const ax = gx - p.x, az = clamp(p.z + fz * 8, -3.2, 3.2) - p.z, l = Math.hypot(ax, az) || 1;
    if ((ax * fx + az * fz) / l > .5) { dx = ax / l; dz = az / l; }      // مساعدة تصويب ناحية المرمى
    let speed = 13 + 21 * pw;                                            // 13..34
    let lift = pw < .32 ? 1.1 + 2.6 * pw                                 // ضربة أرضية قوية
      : 2.2 + 8.8 * ((pw - .32) / .68);                                  // رفعة (تشيب) مع الضغط الطويل
    const lat = p.in.x * fz - p.in.z * fx;                               // الضربة على جنب = لفة
    let spin = clamp(lat * 2.4 + (dx * fz - dz * fx) * 4, -2.2, 2.2) * (.35 + pw * .65);
    if (mod) {                                                           // R2: ضربة مقصوصة (فينيس) - أهدى وأكتر لفة
      speed *= .76; lift *= .62; spin = clamp(spin * 1.9 + (p.z > 0 ? -.8 : .8), -3, 3); p.cd = .38;
    }
    kick(r, p, m.side * 100 + m.idx, dx, dz, speed, lift, spin); p.cd = mod ? .38 : .42;
  } else if (act === 'pass' && near) {
    const own = r.k[m.side], kx = own.x - p.x, kz = own.z - p.z, kd = Math.hypot(kx, kz) || 1;
    const toKeeper = (kx * fx + kz * fz) / kd > .6;
    const tx = toKeeper ? own.x : p.x + fx * 14, tz = toKeeper ? own.z : clamp(p.z + fz * 14, -PZ + 1, PZ - 1);
    const d = Math.hypot(tx - p.x, tz - p.z) || 1;
    let spd = clamp(Math.sqrt(2 * ROLLFR * d) * 1.15, 7, 21);            // الباس على قد المسافة
    let lf = d > 15 ? 1.5 : .35;
    if (mod) { spd = Math.min(26, spd * 1.3); lf = .15; }                 // R2: باصة مشدودة على الأرض
    kick(r, p, m.side * 100 + m.idx, (tx - p.x) / d, (tz - p.z) / d, spd, lf, 0); p.cd = .3;
  } else if (act === 'through' && near) {                                // بينية: في المسافة قدامه
    const pw = clamp(Number.isFinite(power) ? power : .55, .1, 1);
    const d = 15 + 13 * pw;
    const tx = clamp(p.x + fx * d, -PX + 1, PX - 1), tz = clamp(p.z + fz * d, -PZ + 1, PZ - 1);
    const dd = Math.hypot(tx - p.x, tz - p.z) || 1;
    kick(r, p, m.side * 100 + m.idx, (tx - p.x) / dd, (tz - p.z) / dd, 15 + 9 * pw, .55, 0); p.cd = .34;
  } else if (act === 'tackle') {
    p.tk = .4; p.cd = 1.1;
    const opp = (r.t ? r.t[1 - m.side] : []).concat(r.k && r.k[1 - m.side] ? [r.k[1 - m.side]] : []);
    let best = null, bd = 1e9;
    for (const o of opp) { const d = Math.hypot(o.x - p.x, o.z - p.z); if (d < bd) { bd = d; best = o; } }
    if (best && bd < 2.2) { best.stun = .8; best.vx *= .3; best.vz *= .3; }
    if (Math.hypot(b.x - p.x, b.z - p.z) < 2.4) kick(r, p, m.side * 100 + m.idx, fx, fz, 9, .8, 0);
  }
}
// تصادم كورة مع أسطوانة (قايم/حارس)
function hitCylinder(b, cx, cz, rad, top, rest) {
  const dx = b.x - cx, dz = b.z - cz, d = Math.hypot(dx, dz), min = R + rad;
  if (d >= min || b.y > top || d === 0) return false;
  const nx = dx / d, nz = dz / d;
  b.x = cx + nx * min; b.z = cz + nz * min;
  const vn = b.vx * nx + b.vz * nz;
  if (vn < 0) { b.vx -= (1 + rest) * vn * nx; b.vz -= (1 + rest) * vn * nz; }
  return true;
}

// ---- الكمبيوتر: بيجري ورا الكورة، بيقف بينها وبين مرماه، بيباصي لما يتزنق وبيشوط لما يلاقي زاوية ----
const AI_LEVELS = [
  { spd: .58, react: .34, shotR: 13, tackle: .35, err: .45, name: 'easy' },   // سهل: بطيء ورد فعله متأخر
  { spd: .80, react: .17, shotR: 20, tackle: .95, err: .18, name: 'normal' }, // عادي
  { spd: .97, react: .08, shotR: 27, tackle: 1.6, err: .06, name: 'hard' }    // صعب: ضغط وسرعة ودقة
];
function aiAim(p, ax, az, rate) {
  const want = Math.atan2(ax, az);
  const d = ((want - p.a + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  p.a += clamp(d, -rate * DT, rate * DT);
  return Math.abs(d);
}
function teamAI(r, side) {
  const t = r.t[side], b = r.b;
  let i1 = -1, d1 = 1e9, i2 = -1, d2 = 1e9;
  for (let i = 0; i < t.length; i++) {
    const m = t[i]; if (m.ctl && !m.ai) continue;   // لاعبه هو اللي بيتحكم فيه؛ لاعيبه الكمبيوتر بيلعب بذكاء
    const d = Math.hypot(m.x - b.x, m.z - b.z);
    if (d < d1) { d2 = d1; i2 = i1; d1 = d; i1 = i; } else if (d < d2) { d2 = d; i2 = i; }
  }
  const goalX = side ? -PX : PX;
  const lvl = (r.ai && AI_LEVELS[r.ai.level | 0]) || AI_LEVELS[1];
  for (let i = 0; i < t.length; i++) {
    const m = t[i];
    if (m.ctl && !m.ai) continue;
    const key = side * 100 + m.idx, own = b.by === key;
    let tx, tz;
    if (own) { tx = goalX; tz = clamp(b.z * .35, -9, 9); }
    else if (i === i1) { tx = b.x; tz = b.z; }
    else if (i === i2) { tx = b.x * .6 + goalX * .25; tz = b.z * .6; }
    else {
      const f = FORM[m.idx], push = clamp(b.x * (side ? -1 : 1) * .34, -10, 18), slide = clamp(b.z * .3, -12, 12);
      tx = clamp((side ? -f[0] : f[0]) + (side ? -push : push), -PX + 2, PX - 2);
      tz = clamp((side ? -f[1] : f[1]) + slide, -PZ + 2, PZ - 2);
    }
    const dx = tx - m.x, dz = tz - m.z, dl = Math.hypot(dx, dz) || 1;
    const mag = Math.min(1, dl / 1.6) * (own ? 1 : (dl > 5 ? .95 : .78)) * lvl.spd;
    m.in = { x: dx / dl * mag, z: dz / dl * mag, s: dl > 7 && m.st > 22 };
    // ---- قرارات بالكورة ----
    if (own && b.lock <= 0 && m.cd <= 0 && (m.aiT = (m.aiT || 0) - DT) <= 0) {
      m.aiT = .18;
      const dg = Math.hypot(goalX - m.x, b.z), gdx = goalX - m.x, gdz = -b.z;
      const gl = Math.hypot(gdx, gdz) || 1;
      m.a = Math.atan2(gdx / gl, gdz / gl);
      const shootP = lvl.name === 'easy' ? .10 : lvl.name === 'hard' ? .40 : .24;
      if (dg < lvl.shotR && Math.random() < shootP) action(r, m, 'shoot', clamp(.4 + dg / 70, .3, .95));
      else if (Math.random() < .05) action(r, m, 'pass', .55);
    }
    // ---- استخلاص ----
    const opp = r.t[1 - side];
    for (const o of opp) {
      if (b.by === (1 - side) * 100 + o.idx && Math.hypot(o.x - m.x, o.z - m.z) < 1.5 && m.cd <= 0 && Math.random() < .02) {
        action(r, m, 'tackle');
        break;
      }
    }
  }
}
function memMove(r, m) {
  const b = r.b, dt = DT;
  m.cd -= dt; m.kick -= dt; m.tk -= dt; m.stun -= dt;
  let { x, z, s } = m.in; const l0 = Math.hypot(x, z); if (l0 > 1) { x /= l0; z /= l0; }
  const l = Math.min(1, l0);
  const sprint = s && m.st > 1 && l > .15;
  m.st = clamp(m.st + (sprint ? -19 : 12) * dt, 0, 100);
  // ---- وزن حقيقي: تعجيل وتتباطؤ، ونصف قطر لف بيعتمد على السرعة ----
  const maxSp = m.stun > 0 ? 0 : (sprint ? 9.2 : 6.6);
  const sp0 = Math.hypot(m.vx, m.vz);
  const accel = m.stun > 0 ? 0 : (sprint ? 14.5 : 18);          // استجابة أسرع بكتير: السرعة القصوى في ~0.35 ثانية
  const decel = m.stun > 0 ? 26 : 17;                           // ووقفة حاسمة من غير ما يزحلق
  let ax = x * maxSp - m.vx, az = z * maxSp - m.vz;
  const am = Math.hypot(ax, az), mx = (l > .1 ? accel : decel) * dt;
  if (am > mx && am > 0) { ax = ax / am * mx; az = az / am * mx; }
  m.vx += ax; m.vz += az;
  if (l > .1) {
    const target = Math.atan2(x, z);
    const d = ((target - m.a + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    const fast = Math.min(1, sp0 / Math.max(.001, maxSp));
    let rate = (10.5 - 5.2 * fast) * (m.tk > 0 ? .35 : 1);       // كل ما تجري أسرع، اللف أوسع
    if (Math.abs(d) > 1.9) rate *= .72;                          // لف ١٨٠ درجة: لازم تهدى الأول
    m.a += clamp(d, -rate * dt, rate * dt);
    if (Math.abs(d) > 1.9 && sp0 > 3.5) {                        // بيفرمّل بدل ما يلف زي الصاروخ
      const ns = Math.max(0, sp0 - 11 * dt);
      if (sp0 > 0) { m.vx *= ns / sp0; m.vz *= ns / sp0; }
    }
  }
  let mvx = m.vx * dt, mvz = m.vz * dt;
  if (m.tk > 0) { mvx += Math.sin(m.a) * 7 * dt; mvz += Math.cos(m.a) * 7 * dt; }
  m.x = clamp(m.x + mvx, -PX, PX); m.z = clamp(m.z + mvz, -PZ, PZ);
  m.v = Math.hypot(m.vx, m.vz);
  const key = m.side * 100 + m.idx;
  const dx = b.x - m.x, dz = b.z - m.z, d = Math.hypot(dx, dz);
  const push = m.r2 ? 1.5 : (m.in.s ? 1.02 : .78);
  if (b.lock <= 0 && m.stun <= 0 && b.y < 1.3 && d < (m.r2 ? 1.95 : 1.3)) {
    const tx = m.x + Math.sin(m.a) * push, tz = m.z + Math.cos(m.a) * push;
    const g = m.r2 ? 7.5 : 10.5;
    b.vx = (tx - b.x) * g + m.vx * (m.r2 ? 1.4 : 1.12); b.vz = (tz - b.z) * g + m.vz * (m.r2 ? 1.4 : 1.12);
    b.by = key; b.spin *= .5; m.touch = .12;
  } else if (b.lock <= 0 && m.stun <= 0 && b.by !== key && b.y < 1.7 && d < 2.05) {
    const sp = Math.hypot(b.vx, b.vz);
    if (sp > 6) {
      b.vx = b.vx * .32 + Math.sin(m.a) * 1.5; b.vz = b.vz * .32 + Math.cos(m.a) * 1.5;
      b.vy *= .25; b.y = Math.min(b.y, R + .05); b.by = key; m.touch = .18;
    }
  }
}

function switchTo(r, side, idx) {
  const t = r.t && r.t[side], cur = r.p[side];
  if (!t || idx < 0 || idx >= t.length) return false;
  const nm = t[idx];
  if (!nm || nm === cur) return false;
  nm.ws = cur.ws; nm.token = cur.token; nm.club = cur.club; nm.picked = cur.picked;
  nm.ai = cur.ai; nm.num = cur.num; nm.name = cur.name; nm.lost = cur.lost || 0;
  nm.ctl = true; nm.in = { x: 0, z: 0, s: false };
  cur.ctl = false; cur.ws = null; cur.token = undefined; cur.in = { x: 0, z: 0, s: false };
  r.p[side] = nm;
  r.noAuto = r.noAuto || [0, 0]; r.noAuto[side] = Date.now() + 2500;
  return true;
}
function autoSwitch(r, side) {
  const t = r.t && r.t[side], cur = r.p[side], b = r.b;
  if (!t || !cur || cur.ai) return;
  if (r.noAuto && Date.now() < r.noAuto[side]) return;
  const ownerSide = b.by >= 0 ? Math.floor(b.by / 100) : -1;
  if (ownerSide === side) return;
  let best = null, bd = 1e9;
  for (const m of t) { const d = Math.hypot(m.x - b.x, m.z - b.z); if (d < bd) { bd = d; best = m; } }
  const cd = Math.hypot(cur.x - b.x, cur.z - b.z);
  if (best && best !== cur && bd < cd - 4) switchTo(r, side, t.indexOf(best));
}
function step(r) {
  if (r.p.some(p => !p || (!p.ws && !p.ai))) return;   // الماتش يقف لو لاعب فصل (الكمبيوتر مش محتاج اتصال)
  if (r.phase === 'end') return;
  if (r.phase === 'lobby' || r.phase === 'select') {           // الماتش مايبدأش غير لما الاتنين يختاروا فريقهم
    if (r.p[0] && r.p[1] && r.p[0].picked && r.p[1].picked) { kickoff(r, 0); phase(r, 'kickoff', 3); }
    return;
  }
  if (r.phase === 'goal') {                                    // الكورة تكمّل للشبكة، وبعد 3 ثواني نبدأ من النص
    ballStep(r, true);
    if ((r.wait -= DT) <= 0) { kickoff(r, r.next); phase(r, 'kickoff', 1.5); r.ev = 'whistle'; }
    return;
  }
  if (r.phase !== 'play') {
    if ((r.wait -= DT) > 0) return;
    if (r.phase === 'half') { r.half = 2; r.time = HALF; kickoff(r, 1); phase(r, 'kickoff', 2); }
    else if (r.phase === 'goal') { kickoff(r, r.next); phase(r, 'kickoff', 1.5); }
    else { r.phase = 'play'; r.ev = 'whistle'; }
    return;
  }

  if ((r.time -= DT) <= 0) { r.time = 0; r.ev = 'whistle'; return r.half === 1 ? phase(r, 'half', 5) : phase(r, 'end', 0); }
  const b = r.b;

  // ---- 22 لاعب: اللي بيتحكم فيهم المستخدم بالإنبوت، والباقي ذكاء الفريق ----
  if ((r.swT = (r.swT || 0) + 1) % 20 === 0) { autoSwitch(r, 0); autoSwitch(r, 1); }
  for (const side of [0, 1]) teamAI(r, side);
  for (const side of [0, 1]) for (const m of r.t[side]) memMove(r, m);

  // ---- الحراس ----
  r.k.forEach((k, i) => {
    const side = i ? 1 : -1;
    if (k.hold > 0) {
      b.x = k.x - side * .7; b.z = k.z; b.y = 1.1; b.vx = b.vy = b.vz = 0; b.spin = 0;
      if ((k.hold -= DT) <= 0) { const p = r.p[i], dx = p.x - b.x, dz = p.z - b.z, l = Math.hypot(dx, dz) || 1;
        Object.assign(b, { vx: dx / l * 15, vz: dz / l * 15, vy: 6, lock: .5 }); r.ev = 'kick'; }
      return;
    }
    const coming = b.vx * side > 4, t = coming ? clamp((k.x - b.x) / b.vx, 0, 1) : 0;
    const tz = clamp(coming ? b.z + b.vz * t : b.z * .5, -GOAL_Z + .4, GOAL_Z - .4);
    k.z += clamp(tz - k.z, -7 * DT, 7 * DT);
    const deep = Math.abs(b.x - side * PX) < 12 && Math.abs(b.z) < 8;
    const tx = side * (deep ? PX - 2.5 : PX - 1.2);
    k.x += clamp(tx - k.x, -4 * DT, 4 * DT);
    if (b.lock <= 0 && hitCylinder(b, k.x, k.z, .55, 2.5, .55)) {
      b.vx += side * 2.5; b.vy = Math.max(b.vy, 1.5);
      if (Math.hypot(b.vx, b.vz) < 9 && Math.hypot(b.x - k.x, b.z - k.z) < 1.2) k.hold = 1.2;
      r.ev = 'kick';
    }
  });
  if (r.k.some(k => k.hold > 0)) { b.lock -= DT; return; }

  ballStep(r, false);
}

// فيزياء الكورة لوحدها (بتشتغل كمان بعد الجون لحد ما الكورة تهدى في الشبكة)
const GOAL_D = 1.25;
function ballStep(r, inGoal) {
  const b = r.b;
  b.lock -= DT;
  b.vy -= G * DT;
  const drag = 1 - AIR * DT; b.vx *= drag; b.vz *= drag; b.vy *= 1 - AIR * .5 * DT;
  if (b.spin) {
    const sp = Math.hypot(b.vx, b.vz);
    if (b.y > R + .05 && sp > 1) {                     // اللفة تلف الكورة في الهوا
      const nx = -b.vz / sp, nz = b.vx / sp;
      b.vx += nx * b.spin * sp * CURVE * DT; b.vz += nz * b.spin * sp * CURVE * DT;
    }
    b.spin *= 1 - (b.y > R + .05 ? .7 : 4) * DT;
    if (Math.abs(b.spin) < .02) b.spin = 0;
  }
  b.x += b.vx * DT; b.y += b.vy * DT; b.z += b.vz * DT;
  if (b.y < R) {                                       // ارتداد الأرض
    b.y = R;
    if (b.vy < 0) {
      const fast = Math.abs(b.vy) > 2.2;
      b.vy = fast ? -b.vy * REST : 0;
      b.vx *= .84; b.vz *= .84; b.spin *= .8;
    }
  }
  if (b.y <= R + .01 && Math.abs(b.vy) < .6) {         // احتكاك التدحرج
    const sp = Math.hypot(b.vx, b.vz);
    if (sp > 0) { const ns = Math.max(0, sp - ROLLFR * DT * (1 + sp * .015)); b.vx *= ns / sp; b.vz *= ns / sp; }
  }
  if (Math.abs(b.z) > PZ) { b.z = Math.sign(b.z) * PZ; b.vz *= -.6; b.vx *= .9; }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) hitCylinder(b, sx * PX, sz * GOAL_Z, POST_R, GOAL_H + .2, .5);
  for (const sx of [-1, 1]) {
    if (Math.abs(b.x - sx * PX) < R + POST_R && Math.abs(b.z) < GOAL_Z && Math.abs(b.y - GOAL_H) < R + POST_R) {
      b.y = GOAL_H + (b.y > GOAL_H ? R + POST_R : -(R + POST_R)); b.vy *= -.5;
    }
  }
  // الشبكة: الكورة تتصادم معاها وتحركها (والحدث بيتبعت للاتنين عشان نفس الحركة)
  const side = b.x > 0 ? 1 : -1, ax = Math.abs(b.x);
  if (ax > PX && ax < PX + GOAL_D + .6) {
    const inMouth = Math.abs(b.z) < GOAL_Z && b.y < GOAL_H;
    const hit = (kind, py, pz) => {
      const v = Math.hypot(b.vx, b.vy, b.vz);
      if (v > 1.5) r.nh = { s: side, k: kind, y: +py.toFixed(2), z: +pz.toFixed(2), v: Math.min(40, v) };
    };
    if (inMouth && ax > PX + GOAL_D) {                       // الشبكة الخلفية
      hit('back', b.y, b.z); b.x = side * (PX + GOAL_D); b.vx *= -.18; b.vy *= .35; b.vz *= .35;
    } else if (!inMouth && Math.abs(b.z) > GOAL_Z) {         // شبكة الجنب
      if (Math.abs(b.z) < GOAL_Z + .5) { hit('side', b.y, b.z); b.z = Math.sign(b.z) * GOAL_Z; b.vz *= -.2; b.vx *= .5; }
    } else if (inMouth && b.y > GOAL_H) {                    // شبكة فوق
      hit('top', b.y, b.z); b.y = GOAL_H; b.vy *= -.2; b.vx *= .6;
    }
  }
  if (!inGoal && Math.abs(b.x) > PX) {
    if (Math.abs(b.z) < GOAL_Z && b.y < GOAL_H) { const who = b.x > 0 ? 0 : 1; r.score[who]++; r.next = 1 - who; r.ev = 'goal';
      const sc = r.p[who]; r.gs = { n: sc.num, name: sc.name }; phase(r, 'goal', 3); }
    else { b.x = Math.sign(b.x) * PX; b.vx *= -.6; b.vz *= .9; }
  }
}
const state = r => ({ t: 's', ph: r.phase, h: r.half, time: Math.ceil(r.time), sc: r.score, ev: r.ev, mi: (r.t && r.p[0]) ? r.p[0].side * 10 + r.p[0].idx - 1 : 0,
  on: r.p.map(p => !!(p && (p.ws || p.ai))), mode: r.solo ? 'solo' : 'online', lvl: r.ai ? r.ai.level : -1, cl: r.p.map(p => p ? p.club : null), pk: r.p.map(p => !!(p && p.picked)), b: r.b, k: r.k, nh: r.nh || null, gs: r.gs || null,
  p: r.t ? [].concat(r.t[0], r.t[1]).map(m => [+m.x.toFixed(2), +m.z.toFixed(2), +m.a.toFixed(2), +m.v.toFixed(1), m.st | 0]) : [] });

let n = 0;
setInterval(() => {
  n++;
  for (const [code, r] of rooms) {
    step(r);
    if (n % 2 === 0 || r.ev || r.nh) { const m = state(r); r.p.forEach(p => p && send(p.ws, Object.assign({}, m, { mi: p.side * 10 + p.idx - 1 }))); r.ev = null; r.nh = null; }
    if (r.p.some(p => p && !p.ws && !p.ai && Date.now() - p.lost > 240000)) { r.p.forEach(p => p && send(p.ws, { t: 'closed' })); rooms.delete(code); }
  }
}, 1000 * DT);

wss.on('connection', ws => {
  let r, i;
  const join = (room, idx, code) => { r = room; i = idx; const p = r.p[i]; if (p.ws && p.ws !== ws) p.ws.close(); p.ws = ws; send(ws, { t: 'joined', code, i, token: p.token }); };
  const err = m => send(ws, { t: 'error', m });
  ws.alive = true; ws.miss = 0; ws.on('pong', () => { ws.alive = true; ws.miss = 0; }); ws.on('error', () => {});
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; } if (!m) return;
    if (r && ![...rooms.values()].includes(r)) { r = null; i = undefined; }   // الغرفة اتقفلت: نفضّي الجلسة
    if (m.t === 'create' && !r) {
      if (rooms.size > 200) return err('السيرفر مليان');
      let code; do code = String(crypto.randomInt(100000, 1000000)); while (rooms.has(code));
      const room = { p: [newPlayer(), null], score: [0, 0], half: 1, time: HALF }; rooms.set(code, room); join(room, 0, code);
      room.k = [{ x: -28.5, z: 0 }, { x: 28.5, z: 0 }]; room.b = { x: 0, y: R, z: 0, vx: 0, vy: 0, vz: 0, spin: 0, lock: 0, by: -1 }; phase(room, 'lobby', 0);
    } else if (m.t === 'solo' && !r) {
      let code; do code = String(crypto.randomInt(100000, 1000000)); while (rooms.has(code));
      const lvl = Math.max(0, Math.min(2, m.lvl | 0));
      const room = { p: [newPlayer(), newPlayer()], score: [0, 0], half: 1, time: HALF, ai: { level: lvl }, solo: true };
      room.p[0].num = 10; room.p[0].name = 'ياسين'; room.p[1].num = 9; room.p[1].name = 'الحاسوب';
      room.p[1].ai = true; room.p[1].level = lvl; room.p[1].in = { x: 0, z: 0, s: false };
      rooms.set(code, room); join(room, 0, code);
      room.k = [{ x: -28.5, z: 0 }, { x: 28.5, z: 0 }]; room.b = { x: 0, y: R, z: 0, vx: 0, vy: 0, vz: 0, spin: 0, lock: 0, by: -1 }; phase(room, 'select', 0);
    } else if (m.t === 'leave' && r) {
      r.p.forEach(p => p && send(p.ws, { t: 'closed' })); rooms.delete([...rooms.entries()].find(([, x]) => x === r)[0]);
      r = null; i = undefined;   // بعد الخروج لازم نقدر نبدأ غرفة/ماتش فردي على نفس الاتصال
    } else if (m.t === 'join' && !r) {
      const room = rooms.get(String(m.code)); if (!room) return err('الكود غلط أو الغرفة اتقفلت');
      if (room.p[1]) return err('الغرفة كاملة');
      room.p[1] = newPlayer(); join(room, 1, String(m.code)); phase(room, 'select', 0);
    } else if (m.t === 'rejoin' && !r) {
      const room = rooms.get(String(m.code)), idx = room ? room.p.findIndex(p => p && p.token === m.token) : -1;
      if (idx < 0) return send(ws, { t: 'closed' }); join(room, idx, String(m.code));
    } else if (r && m.t === 'club') {
      r.p[i].club = Math.max(0, Math.min(CLUBS - 1, m.c | 0)); r.p[i].picked = true;
      if (r.ai && r.p[1] && !r.p[1].picked) {           // الكمبيوتر بيختار فريقه لوحده (مش نفس فريقك)
        let c = Math.floor(Math.random() * CLUBS); if (c === r.p[i].club) c = (c + 1 + Math.floor(Math.random() * 7)) % CLUBS;
        r.p[1].club = c; r.p[1].picked = true;
      }
      if (r.p[0] && r.p[1] && r.p[0].picked && r.p[1].picked) { kickoff(r, 0); phase(r, 'kickoff', 3); }
    } else if (r && m.t === 'in') { r.p[i].in = { x: num(m.x), z: num(m.z), s: !!m.s }; r.p[i].r2 = m.r2 ? 1 : 0; }
    else if (r && m.t === 'act') action(r, r.p[i], m.a, m.p, m.m);
    else if (r && m.t === 'switch') { const sd = r.p[i] ? r.p[i].side : i; switchTo(r, sd, Number.isFinite(m.i) ? (m.i | 0) : -1); }
  });
  ws.on('close', () => { if (r && r.p[i].ws === ws) Object.assign(r.p[i], { ws: null, lost: Date.now(), in: { x: 0, z: 0, s: false }, vx: 0, vz: 0 }); });
});
setInterval(() => wss.clients.forEach(ws => {
  if (!ws.alive) { ws.miss = (ws.miss || 0) + 1; if (ws.miss >= 3) return ws.terminate(); }
  else ws.miss = 0;
  ws.alive = false; try { ws.ping(); } catch (e) {}
}), 25000);
server.listen(process.env.PORT || 3000, () => console.log('SHABAH FOOTBALL http://localhost:' + (process.env.PORT || 3000)));

// ---- إبقاء الخدمة صاحية: Render بينيّم الخدمة المجانية بعد 15 دقيقة من غير زيارات،
// فالسيرفر بيزور رابطه العام كل 10 دقايق (ده بيحسب زيارة واردة) - ومش بيعمل حاجة لو الخدمة نايمة أصلاً
const SELF_URL = process.env.KEEPALIVE_URL || 'https://shabah-football.onrender.com/health';
if (process.env.KEEPALIVE !== '0') {
  const lib = SELF_URL.indexOf('https:') === 0 ? require('https') : require('http');
  const ping = () => { try { lib.get(SELF_URL, r => { r.resume(); }).on('error', () => {}); } catch (e) {} };
  setTimeout(ping, 60 * 1000);
  setInterval(ping, 10 * 60 * 1000).unref();
}
