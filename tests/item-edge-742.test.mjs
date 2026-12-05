import test from 'node:test';
import assert from 'node:assert/strict';
import {arena} from './skill-arena.mjs';
import {tickUnit,tickWorld} from '../src/item-runtime.js';
import {addStatus} from '../src/hero-runtime.js';
import {giveItem} from '../src/inventory.js';
import {tickAttacks} from '../src/attack-projectiles.js';
import {createIllusions} from '../src/illusions.js';
import {plantTree} from '../src/item-common.js';

test('Dagon executes weak illusions and deals normal magical damage to strong illusions',()=>{
 for(const [type,expectedHealth] of [['weak',0],['strong',1600]]){
  const {g,p,e}=arena('weaver');
  assert.equal(giveItem(g,p,'dagon').ok,true);
  p.mana=p.maxMana;
  const [illusion]=createIllusions(g,e,1,20,100,100,{type});
  Object.assign(illusion,{hp:2000,maxHp:2000,magicResistance:0});
  assert.equal(g.useItem(0,illusion).ok,true);
  assert.equal(illusion.hp,expectedHealth,type);
  assert.equal(illusion.dead,type==='weak',type);
  assert.equal(e.hp,4000);
 }
});

function harpoonArena(){
 const result=arena('weaver'),{g,p,e}=result;
 assert.equal(giveItem(g,p,'harpoon').ok,true);
 p.mana=p.maxMana;
 p.angle=0;
 e.x=p.x+570;
 return result;
}
function advanceItemWorld(g,time){const elapsed=time-g.time;g.time=time;tickWorld(g,elapsed);}
function orderHarpoon(g,target){
 assert.equal(g.useItem(0,target).ok,true);
 g.step(1/30);
 return g.time;
}

test('Harpoon independently pulls an enemy when the caster is rooted',()=>{
 const {g,p,e}=harpoonArena();
 addStatus(g,p,'harpoonRoot',{rooted:true,duration:2});
 const launched=orderHarpoon(g,e);
 advanceItemWorld(g,launched+.3);
 assert.equal(p.forcedMotion,undefined);
 assert.ok(e.forcedMotion.to.x<e.x);
});

test('Harpoon can target debuff immunity and only pulls the caster',()=>{
 const {g,p,e}=harpoonArena();
 addStatus(g,e,'harpoonBkb',{debuffImmune:true,duration:2,positive:true});
 const launched=orderHarpoon(g,e);
 advanceItemWorld(g,launched+.3);
 assert.equal(e.forcedMotion,undefined);
 assert.ok(p.forcedMotion.to.x>p.x);
});

test('Roshan blocks the first Harpoon at impact and only the caster moves while block cools',()=>{
 const {g,p}=harpoonArena();
 g._spawnRoshan();
 const roshan=g.entities.find(unit=>unit.isRoshan);
 Object.assign(roshan,{x:p.x+600,y:p.y});
 g.entities=[p,roshan];g._index();
 const origin=p.x,targetX=roshan.x;
 const first=orderHarpoon(g,roshan);
 advanceItemWorld(g,first+.29);
 assert.deepEqual([p.x,roshan.x],[origin,targetX]);
 advanceItemWorld(g,first+.3);
 assert.equal(p.forcedMotion,undefined);
 assert.equal(roshan.forcedMotion,undefined);

 p.inventoryMeta[0].cooldownRemaining=0;p.itemCooldowns.harpoon=0;p.mana=p.maxMana;
 const second=orderHarpoon(g,roshan);
 advanceItemWorld(g,second+.29);
 assert.equal(p.forcedMotion,undefined);
 advanceItemWorld(g,second+.3);
 assert.ok(p.forcedMotion?.to.x>origin);
 assert.equal(roshan.forcedMotion,undefined);
 advanceItemWorld(g,second+.65);tickUnit(g,p,.35);
 const pulledX=p.x;
 assert.ok(pulledX>origin);
 assert.equal(roshan.x,targetX);
 advanceItemWorld(g,second+1);tickUnit(g,p,.35);
 assert.deepEqual([p.x,roshan.x],[pulledX,targetX]);
});

test('Harpoon clears trees on the pull path to a selected tree',()=>{
 const {g,p}=harpoonArena();
 p.y=10336;
 const target={x:p.x+350,y:p.y};
 const onPath={x:p.x+165,y:p.y};
 const besidePath={x:p.x+165,y:p.y+165};
 for(const tree of [target,onPath,besidePath])plantTree(g,tree);
 const launched=orderHarpoon(g,target);
 advanceItemWorld(g,launched+.16);
 assert.equal(g.plantedTrees.length,3);
 g.step(.35);
 assert.deepEqual(g.plantedTrees.map(({x,y})=>({x,y})),[besidePath]);
 assert.ok(Math.hypot(p.x-target.x,p.y-target.y)<50);
});

test('Defiant Shell still counters when its attacker cancels the attack windup',()=>{
 const {g,p,e}=arena('weaver');
 e.neutralItem='defiant_shell';g._refreshHero(e);
 const sourceHealth=p.hp,holderHealth=e.hp;
 p.attackCooldown=0;
 assert.equal(g._attack(p,e),true);
 assert.equal(p.hp,sourceHealth);
 g.stop();g.step(.4);
 assert.ok(p.hp<sourceHealth);
 assert.equal(e.hp,holderHealth);
});

test('Defiant Shell melee counter can kill the attacker before their attack is released',()=>{
 const {g,p,e}=arena('axe');
 p.neutralItem='defiant_shell';g._refreshHero(p);
 const holderHealth=p.hp;
 e.hp=1;e.attackCooldown=0;
 assert.equal(g._attack(e,p),true);
 assert.equal(e.dead,true);
 g.time+=.5;tickAttacks(g);
 assert.equal(p.hp,holderHealth);
});

test('Defiant Shell ignores an attack that started outside the holder range',()=>{
 const {g,p,e}=arena('drow_ranger');
 e.neutralItem='defiant_shell';g._refreshHero(e);
 e.range=250;e.x=p.x+400;
 const sourceHealth=p.hp,holderHealth=e.hp;
 p.attackCooldown=0;
 assert.equal(g._attack(p,e),true);
 p.x=e.x-140;g.step(.8);
 assert.ok(e.hp<holderHealth);
 assert.equal(p.hp,sourceHealth);
});

test('Defiant Shell counters an attacker only within Drow Glacier’s extended range',()=>{
 const {g,p,e}=arena('drow_ranger');
 p.neutralItem='defiant_shell';p.consumedShard=true;g._refreshHero(p);
 assert.equal(giveItem(g,e,'dragon_lance').ok,true);
 e.x=p.x+690;
 assert.ok(p.range<690);
 assert.equal(g.castExtra('drow_ranger_glacier',p).ok,true);
 g.step(.15);
 assert.ok(g.combatStats(p,e).range>=690);
 const sourceHealth=e.hp;
 e.attackCooldown=0;
 assert.equal(g._attack(e,p),true);
 g.time+=1;tickAttacks(g);
 assert.ok(e.hp<sourceHealth);
});

test('Defiant Shell can counter while disarmed and ignores instant attacks',()=>{
 const {g,p,e}=arena('axe');
 p.neutralItem='defiant_shell';g._refreshHero(p);
 addStatus(g,p,'disarm',{disarmed:true,duration:2});
 const sourceHealth=e.hp;
 e.attackCooldown=0;
 assert.equal(g._attack(e,p,{omni:true}),true);
 g.time+=.5;tickAttacks(g);
 assert.equal(e.hp,sourceHealth);
 e.attackCooldown=0;
 assert.equal(g._attack(e,p),true);
 assert.ok(e.hp<sourceHealth);
});

test('Defiant Shell crafted with Dormant Curio returns 104 percent of normal attack damage',()=>{
 const {g,p,e}=arena('crystal_maiden');
 Object.assign(p,{neutralTier:1,neutralItem:'dormant_curio',madstone:100});
 p.neutralArtifactOptions[2]=['defiant_shell'];
 g.time=1200;
 const {enchantments}=g.neutralCraftState();
 assert.equal(g.craftNeutral('defiant_shell',enchantments[0]).ok,true);
 const health=e.hp, normalDamage=g.combatStats(p,e).damage;
 e.attackCooldown=0;
 assert.equal(g._attack(e,p),true);
 g.time+=.25;
 tickAttacks(g);
 const afterCounter=e.hp;
 g.time+=.25;
 tickAttacks(g);
 assert.ok(Math.abs(health-afterCounter-normalDamage*1.04)<1e-7,`counter dealt ${health-afterCounter}, normal attack deals ${normalDamage}`);
 assert.equal(e.hp,afterCounter);
});
