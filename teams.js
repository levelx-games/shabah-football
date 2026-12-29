// ---- 11 ضد 11: تشكيلات وذكاء الفريق (بيشتغل جوّه السيرفر) ----
const PX = 52.5, PZ = 34;                     // نص طول وعرض الملعب (105 × 68)
const GX = PX;
const SLOTS = [
  [-PX + 2.5, 0],
  [-30, -22], [-30, -7.5], [-30, 7.5], [-30, 22],
  [-14, -16], [-14, 0], [-14, 16],
  [-2, -13], [-2, 0], [-2, 13]
];
const mirror = (i, side) => side ? [SLOTS[i][0], -SLOTS[i][1]] : [SLOTS[i][0], SLOTS[i][1]];
function slotPos(i, side, ball) {
  const [bx, bz] = mirror(i, side);
  if (i === 0) return [side ? GX - 1.5 : -GX + 1.5, Math.max(-6, Math.min(6, ball.z * .25))];
  const push = Math.max(-8, Math.min(14, (ball.x * (side ? -1 : 1)) * .34));
  const slide = Math.max(-10, Math.min(10, ball.z * .32));
  return [bx + push, Math.max(-PZ + 3, Math.min(PZ - 3, bz + slide))];
}
function assignRoles(team, ball) {
  let first = -1, fd = 1e9, second = -1, sd = 1e9;
  for (let i = 1; i < team.length; i++) {
    const p = team[i], d = Math.hypot(p.x - ball.x, p.z - ball.z);
    if (d < fd) { sd = fd; second = first; fd = d; first = i; }
    else if (d < sd) { sd = d; second = i; }
  }
  return { press: first, cover: second };
}
function drive(p, tx, tz, dt, maxSp, accel) {
  let dx = tx - p.x, dz = tz - p.z; const d = Math.hypot(dx, dz);
  let want = 0;
  if (d > .25) { dx /= d; dz /= d; want = Math.min(1, d / 3); } else { dx = dz = 0; }
  const dvx = dx * maxSp * want, dvz = dz * maxSp * want;
  let ax = dvx - p.vx, az = dvz - p.vz; const am = Math.hypot(ax, az), mx = accel * dt;
  if (am > mx && am > 0) { ax = ax / am * mx; az = az / am * mx; }
  p.vx += ax; p.vz += az;
  const sp = Math.hypot(p.vx, p.vz);
  if (sp > .05) {
    const target = Math.atan2(p.vx, p.vz);
    const dA = ((target - p.a + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    p.a += Math.max(-9 * dt, Math.min(9 * dt, dA));
  }
  p.x = Math.max(-PX - 4, Math.min(PX + 4, p.x + p.vx * dt));
  p.z = Math.max(-PZ - 4, Math.min(PZ + 4, p.z + p.vz * dt));
  p.v = sp;
}
function teamStep(team, side, ball, dt, humanIdx) {
  const { press, cover } = assignRoles(team, ball);
  for (let i = 0; i < team.length; i++) {
    if (humanIdx === i) continue;
    const p = team[i];
    let tx, tz;
    if (i === press) { tx = ball.x; tz = ball.z; }
    else if (i === cover) { tx = ball.x * .6 + (side ? GX : -GX) * .25; tz = ball.z * .6; }
    else { const s = slotPos(i, side, ball); tx = s[0]; tz = s[1]; }
    drive(p, tx, tz, dt, i === 0 ? 6.8 : (i === press ? 8.6 : 7.2), i === 0 ? 30 : 22);
  }
  return { press, cover };
}
module.exports = { PX, PZ, GX, SLOTS, slotPos, assignRoles, drive, teamStep };
