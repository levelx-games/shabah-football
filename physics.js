// محرّك الفيزياء (cannon-es) — عالم لكل غرفة، الكورة واللاعبين أجسام حقيقية
// السيرفر هو المرجع: نفس الحالة بتوصل للاتنين زي ما هي.
const CANNON = require('cannon-es');

const R = .35;                       // نص قطر الكورة
const G = 22;                        // الجاذبية
const PLAYER_MASS = 78;
const PLAYER_R = .34;                // نص قطر جسم اللاعب (أسطوانة)

function createWorld() {
  const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -G, 0) });
  world.broadphase = new CANNON.SAPBroadphase(world);
  world.solver.iterations = 10;
  world.allowSleep = false;

  const matGround = new CANNON.Material('ground');
  const matBall = new CANNON.Material('ball');
  const matPlayer = new CANNON.Material('player');
  const matPost = new CANNON.Material('post');

  world.addContactMaterial(new CANNON.ContactMaterial(matGround, matBall, { friction: .42, restitution: .52 }));
  world.addContactMaterial(new CANNON.ContactMaterial(matBall, matPost, { friction: .2, restitution: .62 }));
  world.addContactMaterial(new CANNON.ContactMaterial(matPlayer, matBall, { friction: .3, restitution: .22 }));
  world.addContactMaterial(new CANNON.ContactMaterial(matPlayer, matPlayer, { friction: .2, restitution: .05 }));
  world.addContactMaterial(new CANNON.ContactMaterial(matGround, matPlayer, { friction: .6, restitution: 0 }));

  // الأرض
  const ground = new CANNON.Body({ mass: 0, material: matGround, shape: new CANNON.Plane() });
  ground.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
  world.addBody(ground);

  // الكورة
  const ball = new CANNON.Body({ mass: .43, material: matBall, shape: new CANNON.Sphere(R), linearDamping: .06, angularDamping: .30 });
  ball.position.set(0, R, 0);
  world.addBody(ball);

  // القوايم والعارضة (ثابتة)
  const posts = [];
  for (const s of [-1, 1]) {
    for (const z of [-4, 4]) {
      const p = new CANNON.Body({ mass: 0, material: matPost, shape: new CANNON.Cylinder(.15, .15, 3, 8) });
      p.position.set(s * 30, 1.5, z); world.addBody(p); posts.push(p);
    }
    const bar = new CANNON.Body({ mass: 0, material: matPost, shape: new CANNON.Cylinder(.15, .15, 8.2, 8) });
    bar.position.set(s * 30, 3, 0); bar.quaternion.setFromEuler(Math.PI / 2, 0, 0); world.addBody(bar); posts.push(bar);
  }

  // اللاعبين: أسطوانات بتدفع بعض، من غير دوران حر
  const players = [0, 1].map(() => {
    const b = new CANNON.Body({
      mass: PLAYER_MASS, material: matPlayer, fixedRotation: true,
      shape: new CANNON.Cylinder(PLAYER_R, PLAYER_R, 1.7, 8), linearDamping: .55
    });
    b.position.set(0, .85, 0);
    world.addBody(b);
    return b;
  });

  // الحراس: أجسام كينماتيكية بتتحرك مع منطق الحارس
  const keepers = [0, 1].map(() => {
    const b = new CANNON.Body({ mass: 0, type: CANNON.Body.KINEMATIC, shape: new CANNON.Cylinder(.55, .55, 2.2, 8) });
    b.position.set(0, 1.1, 0);
    world.addBody(b);
    return b;
  });

  return { world, ball, players, keepers, posts, mats: { matBall, matPlayer } };
}

// تدفع اللاعب ناحية سرعة هدف (قوة محدودة، فالوزن والعزم بيحصلوا لوحدهم)
function drivePlayer(body, vx, vz, maxSpeed, accel) {
  const wantX = vx, wantZ = vz;
  const dx = wantX - body.velocity.x, dz = wantZ - body.velocity.z;
  const d = Math.hypot(dx, dz);
  const cap = accel * PLAYER_MASS * .06;
  if (d > 1e-4) {
    const f = Math.min(cap, d * PLAYER_MASS * 6);
    body.applyForce(new CANNON.Vec3(dx / d * f, 0, dz / d * f));
  }
  const sp = Math.hypot(body.velocity.x, body.velocity.z);
  if (sp > maxSpeed) { const k = maxSpeed / sp; body.velocity.x *= k; body.velocity.z *= k; }
}

module.exports = { CANNON, createWorld, drivePlayer, R, PLAYER_MASS };
