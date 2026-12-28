const { CANNON, createWorld, drivePlayer } = require('./physics');
const ph = createWorld();
const dt = 1 / 60;

// 1) bounce: drop from 3m, ball should bounce back up (restitution .52)
ph.ball.position.set(0, 3, 0);
let maxAfter = 0, hitGround = false;
for (let i = 0; i < 240; i++) {
  ph.world.step(dt);
  if (ph.ball.position.y < 0.4) hitGround = true;
  if (hitGround) maxAfter = Math.max(maxAfter, ph.ball.position.y);
}
console.log('bounce peak after drop:', maxAfter.toFixed(2), '(expect ~1.0-1.4)');

// 2) rolling friction: flat kick along x should slow down and stop
ph.ball.position.set(-20, 0.35, 0); ph.ball.velocity.set(12, 0, 0); ph.ball.angularVelocity.set(0, 0, -12);
for (let i = 0; i < 60 * 6; i++) ph.world.step(dt);
console.log('roll speed after 6s:', Math.hypot(ph.ball.velocity.x, ph.ball.velocity.z).toFixed(2), 'x=', ph.ball.position.x.toFixed(1));

// 3) spin curve: ball with side spin should bend in the air
ph.ball.position.set(0, 1.2, 0); ph.ball.velocity.set(22, 3, 0); ph.ball.angularVelocity.set(0, 0, 0); ph.ball.angularVelocity.y = 40;
let zDrift = 0;
for (let i = 0; i < 40; i++) { ph.world.step(dt); zDrift = ph.ball.position.z; }
console.log('side spin drift z:', zDrift.toFixed(2));

// 4) player weight + pushing: two players driven into each other
const [p0, p1] = ph.players;
p0.position.set(-1.2, .85, 0); p1.position.set(1.2, .85, 0);
p0.velocity.set(0, 0, 0); p1.velocity.set(0, 0, 0);
let minDist = 99;
for (let i = 0; i < 120; i++) {
  drivePlayer(p0, 6.3, 0, 6.3, 24);
  drivePlayer(p1, 0, 0, 6.3, 24);
  ph.world.step(dt);
  minDist = Math.min(minDist, p0.position.distanceTo(p1.position));
}
console.log('closest player distance:', minDist.toFixed(2), '(must stay >= ~0.6, they cannot overlap)');
console.log('p0 moved to x=', p0.position.x.toFixed(2), 'p1 pushed to x=', p1.position.x.toFixed(2));
