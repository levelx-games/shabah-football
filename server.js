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
const GOAL_H = 3;       // ارتفاع المرمى
const GOAL_Z = 4;       // نص عرض المرمى
const CLUBS = 40;                       // عدد الأندية اللي في اللعبة (نفس ترتيب القايمة عند العميل)
const newPlayer = () => ({ num: 10, name: 'ياسين', club: null, picked: false, token: crypto.randomUUID(), ws: null, x: 0, z: 0, a: 0, vx: 0, vz: 0, v: 0, st: 100, stun: 0, cd: 0, kick: 0, tk: 0, lost: 0, touch: 0, r2: 0, in: { x: 0, z: 0, s: false } });

function kickoff(r, side) {
  r.p.forEach((p, i) => p && Object.assign(p, { x: i ? 7 : -7, z: 0, a: i ? -Math.PI / 2 : Math.PI / 2, vx: 0, vz: 0, v: 0, stun: 0 }));
  if (side !== undefined) { r.p[side].x = side ? 1.6 : -1.6; r.p[side].vx = 0; r.p[side].vz = 0; }
  r.k = [{ x: -28.5, z: 0, hold: 0 }, { x: 28.5, z: 0, hold: 0 }];
  r.b = { x: 0, y: R, z: 0, vx: 0, vy: 0, vz: 0, spin: 0, lock: 0, by: -1 };
}
function phase(r, ph, t) { r.phase = ph; r.wait = t; }
// ضربة: السرعة من قوة الشوت، واللفة من الضربة على جنب الكورة
function kick(r, p, i, dx, dz, speed, lift, spin) {
  const l = Math.hypot(dx, dz) || 1;
  Object.assign(r.b, { vx: dx / l * speed, vz: dz / l * speed, vy: lift, spin: spin || 0, lock: .32, by: i, y: Math.max(r.b.y, R + .02) });
  p.kick = .3; r.ev = 'kick';
}
function action(r, i, act, power, mod) {
  const p = r.p[i], b = r.b; if (r.phase !== 'play' || p.stun > 0 || p.cd > 0) return;
  const near = Math.hypot(b.x - p.x, b.z - p.z) < 1.9 && b.y < 1.8;
  const fx = Math.sin(p.a), fz = Math.cos(p.a), gx = i ? -30 : 30;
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
    kick(r, p, i, dx, dz, speed, lift, spin); p.cd = mod ? .38 : .42;
  } else if (act === 'pass' && near) {
    const own = r.k[i], kx = own.x - p.x, kz = own.z - p.z, kd = Math.hypot(kx, kz) || 1;
    const toKeeper = (kx * fx + kz * fz) / kd > .6;
    const tx = toKeeper ? own.x : p.x + fx * 14, tz = toKeeper ? own.z : clamp(p.z + fz * 14, -17, 17);
    const d = Math.hypot(tx - p.x, tz - p.z) || 1;
    let spd = clamp(Math.sqrt(2 * ROLLFR * d) * 1.15, 7, 21);            // الباس على قد المسافة
    let lf = d > 15 ? 1.5 : .35;
    if (mod) { spd = Math.min(26, spd * 1.3); lf = .15; }                 // R2: باصة مشدودة على الأرض
    kick(r, p, i, (tx - p.x) / d, (tz - p.z) / d, spd, lf, 0); p.cd = .3;
  } else if (act === 'through' && near) {                                // بينية: في المسافة قدامه
    const pw = clamp(Number.isFinite(power) ? power : .55, .1, 1);
    const d = 15 + 13 * pw;
    const tx = clamp(p.x + fx * d, -29, 29), tz = clamp(p.z + fz * d, -17, 17);
    const dd = Math.hypot(tx - p.x, tz - p.z) || 1;
    kick(r, p, i, (tx - p.x) / dd, (tz - p.z) / dd, 15 + 9 * pw, .55, 0); p.cd = .34;
  } else if (act === 'tackle') {
    p.tk = .4; p.cd = 1.1; const o = r.p[1 - i];
    if (o && Math.hypot(o.x - p.x, o.z - p.z) < 2.2) { o.stun = .8; o.vx *= .3; o.vz *= .3; }
    if (Math.hypot(b.x - p.x, b.z - p.z) < 2.4) kick(r, p, i, fx, fz, 9, .8, 0);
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
function aiThink(r) {
  const p = r.p[1], o = r.p[0], b = r.b;
  if (!p || !o || p.stun > 0) return;
  const L = AI_LEVELS[(r.ai && r.ai.level) | 0] || AI_LEVELS[1];
  const GX = -30, OGX = 30;                       // مرمى الخصم / مرمانا
  const bd = Math.hypot(b.x - p.x, b.z - p.z), od = Math.hypot(b.x - o.x, b.z - o.z);
  const gdx = GX - b.x, gdz = -b.z, gl = Math.hypot(gdx, gdz) || 1;
  p.aiT = (p.aiT || 0) - DT;
  if (p.aiT <= 0) {                               // إعادة تقييم كل فترة (رد الفعل حسب الصعوبة)
    p.aiT = L.react;
    const mine = b.by === 1 || (b.lock <= 0 && bd < 2.2) || od > bd * 1.05;
    p.aiMine = mine;
    if (mine) {                                   // الكورة معايا: أقف وراها في اتجاه المرمى وأجري
      p.aiTx = b.x - gdx / gl * .85; p.aiTz = b.z - gdz / gl * .85;
    } else {                                      // الكورة مع الخصم: بينها وبين مرمانا
      const ux = OGX - b.x, uz = -b.z, ul = Math.hypot(ux, uz) || 1;
      p.aiTx = b.x + ux / ul * 1.7; p.aiTz = b.z + uz / ul * 1.7;
      if (b.x < -2 && bd < od * 1.25) { p.aiTx = b.x - gdx / gl * .85; p.aiTz = b.z - gdz / gl * .85; } // ضغط عالي
    }
    if (b.by === 1) { p.aiTx = GX; p.aiTz = clamp(b.z * .4, -3, 3); }   // معايا الكورة: اتجاه المرمى
  }
  // ---- الحركة ----
  let dx = (p.aiTx === undefined ? b.x : p.aiTx) - p.x, dz = (p.aiTz === undefined ? b.z : p.aiTz) - p.z;
  let dl = Math.hypot(dx, dz);
  if (dl < .35) { dx = 0; dz = 0; dl = 0; }
  const sprint = dl > 4.5 && p.st > 18;
  const mag = L.spd * (p.aiMine ? 1 : .96);
  p.in = { x: dl ? dx / dl * mag : 0, z: dl ? dz / dl * mag : 0, s: sprint };
  // ---- القرارات ----
  const goalAim = () => aiAim(p, GX - p.x, clamp(-b.z * .35, -3, 3) - p.z, 10);
  const distGoal = Math.hypot(GX - p.x, -p.z);
  if (bd < 1.55 && b.y < 1.7 && b.lock <= 0) {
    const aligned = goalAim() < .35;
    if (aligned && distGoal < L.shotR && p.cd <= 0) {
      const pw = clamp(.42 + distGoal / 60 + (Math.random() - .5) * L.err, .3, .95);
      action(r, 1, 'shoot', pw);
      return;
    }
    const blocked = Math.hypot(o.x - p.x, o.z - p.z) < 3 && (o.x - p.x) * gdx + (o.z - p.z) * gdz > 0;
    if (blocked && p.cd <= 0 && Math.random() < L.tackle * .5) {         // يتزنق: يباصي بعيد عن الخصم
      const side = (o.z > p.z) ? -1 : 1;
      aiAim(p, gdx / gl, gdz / gl + side * 1.1, 14);
      action(r, 1, 'pass', .5);
      return;
    }
  }
  if (!p.aiMine && b.by === 0 && Math.hypot(o.x - p.x, o.z - p.z) < 1.9 && p.cd <= 0 && Math.random() < L.tackle * .35) action(r, 1, 'tackle');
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
  if (r.ai) aiThink(r);
  if ((r.time -= DT) <= 0) { r.time = 0; r.ev = 'whistle'; return r.half === 1 ? phase(r, 'half', 5) : phase(r, 'end', 0); }
  const b = r.b;

  // ---- اللاعبين: تعجيل وتباطؤ وعزم ودوران متأخر ----
  r.p.forEach((p, i) => {
    p.cd -= DT; p.kick -= DT; p.tk -= DT; p.stun -= DT;
    let { x, z, s } = p.in; const l = Math.hypot(x, z); if (l > 1) { x /= l; z /= l; }
    const sprint = s && p.st > 1 && l > .15;
    p.st = clamp(p.st + (sprint ? -19 : 12) * DT, 0, 100);
    const maxSp = p.stun > 0 ? 0 : (sprint ? 9.6 : 6.3);
    const accel = p.stun > 0 ? 0 : (sprint ? 14 : 24);          // الجري أسرع بس أقل تحكم
    const dvx = x * maxSp, dvz = z * maxSp;
    let ax = dvx - p.vx, az = dvz - p.vz; const am = Math.hypot(ax, az), maxDv = accel * DT;
    if (am > maxDv && am > 0) { ax = ax / am * maxDv; az = az / am * maxDv; }
    p.vx += ax; p.vz += az;
    if (l < .1) {                                                // العزم: مفيش وقوف فجائي
      const sp = Math.hypot(p.vx, p.vz), ns = Math.max(0, sp - 13 * DT);
      if (sp > 0) { p.vx *= ns / sp; p.vz *= ns / sp; }
    }
    if (l > .1) {                                                // دوران متأخر
      const target = Math.atan2(x, z), rate = (sprint ? 5 : 8.5) * (p.tk > 0 ? .3 : 1);
      const d = ((target - p.a + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      p.a += clamp(d, -rate * DT, rate * DT);
    }
    let mx = p.vx * DT, mz = p.vz * DT;
    if (p.tk > 0) { mx += Math.sin(p.a) * 7 * DT; mz += Math.cos(p.a) * 7 * DT; }
    p.x = clamp(p.x + mx, -30, 30); p.z = clamp(p.z + mz, -18, 18);
    p.v = Math.hypot(p.vx, p.vz);
    // مراوغة: الكورة تفضل قدام رجلك وتاخد من سرعتك
    const dx = b.x - p.x, dz = b.z - p.z, d = Math.hypot(dx, dz);
    const push = p.r2 ? 1.5 : (p.in.s ? 1.02 : .78);                     // R2 مع الجري: الكورة أبعد قدامه
    if (b.lock <= 0 && p.stun <= 0 && b.y < 1.3 && d < (p.r2 ? 1.95 : 1.3)) {
      const tx = p.x + Math.sin(p.a) * push, tz = p.z + Math.cos(p.a) * push;
      const g = p.r2 ? 7.5 : 10.5;
      b.vx = (tx - b.x) * g + p.vx * (p.r2 ? 1.4 : 1.12); b.vz = (tz - b.z) * g + p.vz * (p.r2 ? 1.4 : 1.12);
      b.by = i; b.spin *= .5; p.touch = .12;
    } else if (b.lock <= 0 && p.stun <= 0 && b.by !== i && b.y < 1.7 && d < 2.05) {
      const sp = Math.hypot(b.vx, b.vz);
      if (sp > 6) {                                                       // لمسة أولى: يهدّي الكورة بدل ما ترتد منه
        b.vx = b.vx * .32 + Math.sin(p.a) * 1.5; b.vz = b.vz * .32 + Math.cos(p.a) * 1.5;
        b.vy *= .25; b.y = Math.min(b.y, R + .05); b.by = i; p.touch = .18;
      }
    }
  });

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
    const tz = clamp(coming ? b.z + b.vz * t : b.z * .5, -3.6, 3.6);
    k.z += clamp(tz - k.z, -6.2 * DT, 6.2 * DT);
    const tx = side * (Math.abs(b.x - side * 30) < 8 && Math.abs(b.z) < 6 ? 27.5 : 28.8);
    k.x += clamp(tx - k.x, -4 * DT, 4 * DT);
    // الحارس يصد الكورة (مش بتمر منه)
    if (b.lock <= 0 && hitCylinder(b, k.x, k.z, .55, 2.5, .55)) {
      b.vx += side * 2.5; b.vy = Math.max(b.vy, 1.5);
      if (Math.hypot(b.vx, b.vz) < 9 && Math.hypot(b.x - k.x, b.z - k.z) < 1.2) k.hold = 1.2;   // مسكها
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
  if (Math.abs(b.z) > 18) { b.z = Math.sign(b.z) * 18; b.vz *= -.6; b.vx *= .9; }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) hitCylinder(b, sx * 30, sz * GOAL_Z, POST_R, GOAL_H + .2, .5);
  for (const sx of [-1, 1]) {
    if (Math.abs(b.x - sx * 30) < R + POST_R && Math.abs(b.z) < GOAL_Z && Math.abs(b.y - GOAL_H) < R + POST_R) {
      b.y = GOAL_H + (b.y > GOAL_H ? R + POST_R : -(R + POST_R)); b.vy *= -.5;
    }
  }
  // الشبكة: الكورة تتصادم معاها وتحركها (والحدث بيتبعت للاتنين عشان نفس الحركة)
  const side = b.x > 0 ? 1 : -1, ax = Math.abs(b.x);
  if (ax > 30 && ax < 30 + GOAL_D + .6) {
    const inMouth = Math.abs(b.z) < GOAL_Z && b.y < GOAL_H;
    const hit = (kind, py, pz) => {
      const v = Math.hypot(b.vx, b.vy, b.vz);
      if (v > 1.5) r.nh = { s: side, k: kind, y: +py.toFixed(2), z: +pz.toFixed(2), v: Math.min(40, v) };
    };
    if (inMouth && ax > 30 + GOAL_D) {                       // الشبكة الخلفية
      hit('back', b.y, b.z); b.x = side * (30 + GOAL_D); b.vx *= -.18; b.vy *= .35; b.vz *= .35;
    } else if (!inMouth && Math.abs(b.z) > GOAL_Z) {         // شبكة الجنب
      if (Math.abs(b.z) < GOAL_Z + .5) { hit('side', b.y, b.z); b.z = Math.sign(b.z) * GOAL_Z; b.vz *= -.2; b.vx *= .5; }
    } else if (inMouth && b.y > GOAL_H) {                    // شبكة فوق
      hit('top', b.y, b.z); b.y = GOAL_H; b.vy *= -.2; b.vx *= .6;
    }
  }
  if (!inGoal && Math.abs(b.x) > 30) {
    if (Math.abs(b.z) < GOAL_Z && b.y < GOAL_H) { const who = b.x > 0 ? 0 : 1; r.score[who]++; r.next = 1 - who; r.ev = 'goal';
      const sc = r.p[who]; r.gs = { n: sc.num, name: sc.name }; phase(r, 'goal', 3); }
    else { b.x = Math.sign(b.x) * 30; b.vx *= -.6; b.vz *= .9; }
  }
}
const state = r => ({ t: 's', ph: r.phase, h: r.half, time: Math.ceil(r.time), sc: r.score, ev: r.ev,
  on: r.p.map(p => !!(p && (p.ws || p.ai))), mode: r.solo ? 'solo' : 'online', lvl: r.ai ? r.ai.level : -1, cl: r.p.map(p => p ? p.club : null), pk: r.p.map(p => !!(p && p.picked)), b: r.b, k: r.k, nh: r.nh || null, gs: r.gs || null,
  p: r.p.map(p => p && { x: p.x, z: p.z, a: p.a, v: p.v, st: p.st, kick: p.kick > 0, tk: p.tk > 0, stun: p.stun > 0, tch: p.touch > 0 }) });

let n = 0;
setInterval(() => {
  n++;
  for (const [code, r] of rooms) {
    step(r);
    if (n % 2 === 0 || r.ev || r.nh) { const m = state(r); r.p.forEach(p => p && send(p.ws, m)); r.ev = null; r.nh = null; }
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
    else if (r && m.t === 'act') action(r, i, m.a, m.p, m.m);
  });
  ws.on('close', () => { if (r && r.p[i].ws === ws) Object.assign(r.p[i], { ws: null, lost: Date.now(), in: { x: 0, z: 0, s: false }, vx: 0, vz: 0 }); });
});
setInterval(() => wss.clients.forEach(ws => {
  if (!ws.alive) { ws.miss = (ws.miss || 0) + 1; if (ws.miss >= 3) return ws.terminate(); }
  else ws.miss = 0;
  ws.alive = false; try { ws.ping(); } catch (e) {}
}), 25000);
server.listen(process.env.PORT || 3000, () => console.log('SHABAH FOOTBALL http://localhost:' + (process.env.PORT || 3000)));
