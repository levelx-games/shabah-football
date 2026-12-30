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

  const G_GROUND = 1, G_PLAYER = 2, G_BALL = 4, G_POST = 8;

  // الأرض: بتصادم الكورة بس (اللاعبين مش بيمسوها، عشان الاحتكاك ميمسكهمش في مكانهم)
  const ground = new CANNON.Body({ mass: 0, material: matGround, shape: new CANNON.Plane() });
  ground.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
  ground.collisionFilterGroup = G_GROUND; ground.collisionFilterMask = G_BALL;
  world.addBody(ground);

  // الكورة
  const ball = new CANNON.Body({ mass: .43, material: matBall, shape: new CANNON.Sphere(R), linearDamping: .06, angularDamping: .30 });
  ball.position.set(0, R, 0);
  ball.collisionFilterGroup = G_BALL; ball.collisionFilterMask = G_GROUND | G_PLAYER | G_POST;
  world.addBody(ball);

  // القوايم والعارضة (ثابتة)
  const posts = [];
  for (const s of [-1, 1]) {
    for (const z of [-4, 4]) {
      const p = new CANNON.Body({ mass: 0, material: matPost, shape: new CANNON.Cylinder(.15, .15, 3, 8) });
      p.position.set(s * 30, 1.5, z); p.collisionFilterGroup = G_POST; p.collisionFilterMask = G_BALL;
      world.addBody(p); posts.push(p);
    }
    const bar = new CANNON.Body({ mass: 0, material: matPost, shape: new CANNON.Cylinder(.15, .15, 8.2, 8) });
    bar.position.set(s * 30, 3, 0); bar.quaternion.setFromEuler(Math.PI / 2, 0, 0);
    bar.collisionFilterGroup = G_POST; bar.collisionFilterMask = G_BALL;
    world.addBody(bar); posts.push(bar);
  }

  // اللاعبين: أسطوانات بتدفع بعض، من غير دوران حر
  const players = [0, 1].map(() => {
    const b = new CANNON.Body({
      mass: PLAYER_MASS, material: matPlayer, fixedRotation: true,
      shape: new CANNON.Cylinder(PLAYER_R, PLAYER_R, 1.7, 8), linearDamping: .55
    });
    b.position.set(0, .85, 0);
    b.collisionFilterGroup = G_PLAYER; b.collisionFilterMask = G_PLAYER | G_BALL;
    b.linearDamping = 0; b.angularDamping = 1;
    world.addBody(b);
    return b;
  });

  // الحراس: أجسام كينماتيكية بتتحرك مع منطق الحارس
  const keepers = [0, 1].map(() => {
    const b = new CANNON.Body({ mass: 0, type: CANNON.Body.KINEMATIC, shape: new CANNON.Cylinder(.55, .55, 2.2, 8) });
    b.position.set(0, 1.1, 0);
    b.collisionFilterGroup = G_PLAYER; b.collisionFilterMask = G_BALL;
    world.addBody(b);
    return b;
  });

  return { world, ball, players, keepers, posts, mats: { matBall, matPlayer } };
}

// حركة اللاعب: بنحدد السرعة الأفقية على طول (زي ما الموديل بيحسبها)، والجاذبية مش بتأثر عليه
// لأنه مش لامس الأرض في المحرك - التصادم مع اللاعبين التانيين والكورة هو اللي بيتحل بالفيزياء
function drivePlayer(body, vx, vz, maxSpeed) {
  const sp = Math.hypot(vx, vz);
  const k = sp > maxSpeed && sp > 0 ? maxSpeed / sp : 1;
  body.velocity.x = vx * k; body.velocity.z = vz * k; body.velocity.y = 0;
  body.position.y = PLAYER_H / 2;
  body.angularVelocity.set(0, 0, 0);
  body.wakeUp();
}
const PLAYER_H = 1.7;

// تأثير اللفة (ماغنوس): قوة عمودية على اتجاه الحركة، عشان الكورة تتقوس في الهوا
function magnus(body, k) {
  const s = body.angularVelocity;
  const v = body.velocity;
  const fx = k * (s.y * v.z - s.z * v.y);
  const fy = k * (s.z * v.x - s.x * v.z);
  const fz = k * (s.x * v.y - s.y * v.x);
  body.applyForce(new CANNON.Vec3(fx, fy, fz));
}

module.exports = { CANNON, createWorld, drivePlayer, magnus, R, PLAYER_MASS, PLAYER_H };
