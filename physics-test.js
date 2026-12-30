const {createWorld,drivePlayer,magnus}=require('./physics');
const ph=createWorld(); ph.keepers.forEach((k,i)=>k.position.set(i?40:-40,1.1,0));
const dt=1/60;
// 1 bounce
ph.ball.position.set(0,3,0); ph.ball.velocity.set(0,0,0); ph.ball.angularVelocity.set(0,0,0);
let peak=0,hit=false;
for(let i=0;i<300;i++){ph.world.step(dt);if(ph.ball.position.y<0.45)hit=true;if(hit)peak=Math.max(peak,ph.ball.position.y)}
console.log('bounce peak',peak.toFixed(2),'(want 1.0-1.4)');
// 2 roll then stop
ph.ball.position.set(-20,0.35,10);ph.ball.velocity.set(12,0,0);ph.ball.angularVelocity.set(0,0,-12);
for(let i=0;i<360;i++)ph.world.step(dt);
console.log('roll 6s: v=',Math.hypot(ph.ball.velocity.x,ph.ball.velocity.z).toFixed(2),'x=',ph.ball.position.x.toFixed(1));
// 3 magnus curve: right-foot shot with side spin should bend
ph.ball.position.set(0,1.0,20);ph.ball.velocity.set(22,4,0);ph.ball.angularVelocity.set(0,60,0);
let z=20;
for(let i=0;i<50;i++){magnus(ph.ball,0.0009);ph.world.step(dt);}
console.log('curve drift z',(ph.ball.position.z-20).toFixed(2),'(want >0.3)');
// 4 players cannot overlap
const [p0,p1]=ph.players;p0.position.set(-1.2,.85,0);p1.position.set(1.2,.85,0);p0.velocity.set(0,0,0);p1.velocity.set(0,0,0);
let minD=99;
for(let i=0;i<150;i++){drivePlayer(p0,6.3,0,6.3);drivePlayer(p1,0,0,6.3);ph.world.step(dt);
 minD=Math.min(minD,Math.hypot(p0.position.x-p1.position.x,p0.position.z-p1.position.z))}
console.log('closest',minD.toFixed(2),'(>=0.60) p0 x=',p0.position.x.toFixed(2),'p1 x=',p1.position.x.toFixed(2));
// 5 player pushes the ball
ph.ball.position.set(0,0.35,-6);ph.ball.velocity.set(0,0,0);ph.ball.angularVelocity.set(0,0,0);
p0.position.set(0,.85,-9);p0.velocity.set(0,0,0);
for(let i=0;i<120;i++){drivePlayer(p0,0,6.3,6.3);ph.world.step(dt)}
console.log('ball pushed to z=',ph.ball.position.z.toFixed(2),'v=',Math.hypot(ph.ball.velocity.x,ph.ball.velocity.z).toFixed(2),'(want ball moved forward)');
console.log('player y stays',p0.position.y.toFixed(2));
