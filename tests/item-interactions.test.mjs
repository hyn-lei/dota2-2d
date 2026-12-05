import test from 'node:test';
import assert from 'node:assert/strict';
import { arena } from './skill-arena.mjs';
import * as Skills from '../src/hero-runtime.js';
import * as Items from '../src/item-runtime.js';
import {giveItem} from '../src/inventory.js';
import * as Trees from '../src/item-common.js';
import { Navigator } from '../src/navigation.js';
import { calculateHeroStats } from '../src/hero-stats.js';
import {parseMatch,restoreMatch,serializeMatch} from '../src/game-save.js';
import {rebaseMatchTime} from '../src/match-clock.js';
import {statusEffects} from '../src/status-ui.js';
const equip=(g,h,items)=>{h.inventory=items;h.inventoryMeta=[];g._refreshHero(h);h.hp=h.maxHp;h.mana=h.maxMana;};

test('reflected Omnislash ends on non-Juggernaut heroes and does not leave their controls locked',()=>{
 const {g,p,e}=arena('juggernaut');Skills.addStatus(g,e,'lotus',{positive:true,spellReflect:true,duration:6});
 assert.equal(g.cast(3,e).ok,true);g.step(.4);g.step(5);assert.ok(!p.omnislash);assert.ok(!e.omnislash);
});
test('Desolator permanently gains damage immediately after a hero kill',()=>{
 const {g,p,e}=arena('crystal_maiden');equip(g,p,['desolator']);const damage=p.damage;
 g.damage(e,99999,p,'pure');assert.ok(p.inventoryMeta[0].bonusDamage>0);assert.ok(p.damage>damage);
});
test('boots of bearing prevent movement slows while their short immunity lasts',()=>{
 const {g,p}=arena('crystal_maiden');equip(g,p,['boots_of_bearing']);Skills.addStatus(g,p,'testSlow',{duration:10,slowPct:80});
 assert.equal(g.useItem(0,p).ok,true);assert.ok(g.combatStats(p).speed>p.speed);g.step(2);assert.ok(g.combatStats(p).speed<p.speed);
});
test('tree planting and eating opens a blocked tile and grants Tango regeneration',()=>{
 const {g,p}=arena('crystal_maiden');g.navigation=new Navigator({cols:10,rows:10,cellSize:64,origin:{x:10000,y:10000},blocked:'0'.repeat(100)},[]);
 equip(g,p,['branch','tango']);const at={x:10448,y:10400};assert.equal(g.useItem(0,at).ok,true);assert.equal(g.navigation.isWalkable(at),false);
 assert.equal(g.useItem(1,at).ok,true);assert.equal(g.navigation.isWalkable(at),true);assert.ok(p.statuses['itemRegen:tango'].duration>=32);
 Trees.plantTree(g,at);g.step(20.1);assert.equal(g.plantedTrees.length,0);
});
test('evasion combines multiplicatively while Yasha and Kaya family bonuses remain unique',()=>{
 const base=calculateHeroStats('crystal_maiden'),s=calculateHeroStats('crystal_maiden',1,['talisman_of_evasion','talisman_of_evasion','kaya','yasha_and_kaya','yasha','wind_lace','wind_lace']);
 assert.ok(Math.abs(s.evasion-(1-.85**2)*100)<.001);assert.equal(s.spellAmp,10);assert.ok(Math.abs(s.speed-(base.speed+15)*1.10)<.001);
});

test('Ceremonial Robe extends enemy stuns once and the effect ends with its last source',()=>{
 const {g,p,e}=arena('crystal_maiden');
 const other=g._makeHero('axe',e.team,1,false,1);
 Object.assign(other,{x:e.x+100,y:e.y});
 e.neutralItem=other.neutralItem='ceremonial_robe';
 const sample=()=>{
  g.time+=1;
  Items.tickWorld(g,1);
  Skills.applyStun(g,p,2,e);
  const duration=p.statuses.stun.duration;
  Skills.applyDispel(g,p,true);
  return duration;
 };
 assert.ok(Math.abs(sample()-2.2)<1e-9);
 e.x+=2000;
 assert.ok(Math.abs(sample()-2.2)<1e-9);
 g._kill(other,null);
 assert.equal(sample(),2);
});

test('Hivemind cast range stacks with Aether Lens while Dagon still shares the Lens bonus',()=>{
 const {g,p,e}=arena('crystal_maiden');
 p.neutralItem=e.neutralItem='helm_of_the_hivemind';
 equip(g,p,['aether_lens','dagon']);
 assert.equal(p.castRangeBonus,480);
});

test('Headdress, Mekansm and Guardian Greaves regenerate together without duplicate Mekansm',()=>{
 const {g,p}=arena('crystal_maiden');
 const items=['headdress','mekansm','guardian_greaves','mekansm'];
 for(const [slot,item] of items.entries()){
  const source=g._makeHero('axe',p.team,1,false,slot+1);
  Object.assign(source,{x:p.x+100+slot*30,y:p.y,inventory:[item]});
 }
 g.time=1;
 p.hp=100;
 Items.tickWorld(g,1);
 Items.tickUnit(g,p,1);
 assert.equal(p.hp,107);
});

test('Assault, Pipe, Buckler and Vladmir auras briefly persist after their source leaves or dies',()=>{
 const {g,p}=arena('crystal_maiden');
 const assault=g._makeHero('axe',p.team,1,false,1);
 const pipe=g._makeHero('axe',p.team,1,false,2);
 const buckler=g._makeHero('axe',p.team,1,false,3);
 Object.assign(buckler,{x:p.x+100,y:p.y,inventory:['buckler']});
 const sample=(time)=>{g.time=time;Items.tickWorld(g,.25);return g.combatStats(p);};
 const base=g.combatStats(p);
 assert.equal(sample(1).armor,base.armor+1);
 buckler.x+=2000;
 assert.equal(sample(1.25).armor,base.armor+1);
 assert.equal(sample(1.50).armor,base.armor);

 Object.assign(assault,{x:p.x+100,y:p.y,inventory:['assault']});
 Object.assign(pipe,{x:p.x+200,y:p.y,inventory:['pipe','vladmir']});
 const withAuras=sample(2);
 assert.equal(withAuras.attackSpeed,base.attackSpeed+30);
 assert.ok(withAuras.magicResistance>base.magicResistance);
 assert.equal(withAuras.armor,base.armor+6);
 assault.x+=2000;
 g._kill(pipe,null);
 const lingering=sample(2.25);
 assert.equal(lingering.attackSpeed,withAuras.attackSpeed);
 assert.equal(lingering.magicResistance,withAuras.magicResistance);
 assert.equal(lingering.armor,withAuras.armor);
 const expired=sample(2.50);
 assert.equal(expired.attackSpeed,base.attackSpeed);
 assert.equal(expired.magicResistance,base.magicResistance);
 assert.equal(expired.armor,base.armor);
});

test('Assault reaches a hero whose hull touches the 1200 range',()=>{
 const {g,p}=arena('weaver');
 const source=g._makeHero('axe',p.team,1,false,1);
 Object.assign(source,{x:p.x+1225,y:p.y,inventory:['assault']});
 const base=g.combatStats(p).attackSpeed;
 Items.tickWorld(g,.25);
 assert.equal(g.combatStats(p).attackSpeed,base);
 source.x=p.x+1224;
 g.time=.25;
 Items.tickWorld(g,.25);
 assert.equal(g.combatStats(p).attackSpeed,base+30);
});

test('Robe multiplies Pipe-protected magic damage and debuff immunity suppresses its effects',()=>{
 const {g,p,e}=arena('weaver');
 const pipe=g._makeHero('axe',p.team,1,false,1);
 Object.assign(pipe,{x:p.x-150,y:p.y,inventory:['pipe']});
 equip(g,p,['cloak','sange_and_yasha','black_king_bar']);
 const sample=()=>{
  g.time+=1;
  Items.tickWorld(g,1);
  p.hp=p.maxHp;
  g.damage(p,100,e,'magical');
  return p.maxHp-p.hp;
 };
 assert.ok(Math.abs(sample()-54.694)<1e-3);
 e.neutralItem='ceremonial_robe';
 assert.ok(Math.abs(sample()-60.1634)<1e-3);
 assert.ok(Math.abs(Skills.statusResistance(g,p)-.076)<1e-9);
 p.mana=p.maxMana;
 assert.equal(g.useItem(2,p).ok,true);
 assert.ok(Math.abs(sample()-21.8776)<1e-3);
 assert.ok(Math.abs(Skills.statusResistance(g,p)-.16)<1e-9);
});

test('Ceremonial Robe affects fighters and their HUD while leaving towers unaffected',()=>{
 const {g,p,e}=arena('weaver');
 const tower=g._unit('tower',p.team,p.x+70,p.y,{magicResistance:.25});
 g.entities.push(tower);
 e.neutralItem='ceremonial_robe';
 Items.tickWorld(g,.25);
 assert.equal(g.combatStats(tower).magicResistance,.25);
 const robe=effect=>effect.id==='itemAura:ceremonial_robe:enemy'&&!effect.positive;
 assert.equal(statusEffects(tower,g.time,g).some(robe),false);
 assert.ok(statusEffects(p,g.time,g).some(robe));
});

test('Assault affects towers while Shiva attack speed reduction is limited to fighters',()=>{
 const {g,p,e}=arena('crystal_maiden');
 const tower=g._unit('tower',p.team,p.x+70,p.y,{armor:12,attackSpeed:110});
 g.entities.push(tower);
 equip(g,p,['assault']);
 equip(g,e,['assault','shivas_guard']);
 g.time=1;
 Items.tickWorld(g,1);
 const stats=g.combatStats(tower);
 assert.equal(stats.armor,12);
 assert.equal(stats.attackSpeed,140);
});

test('The first active Sange bonus amplifies both base and external item regeneration',()=>{
 const recovery=order=>{
  const {g,p}=arena('weaver');
  const ally=g._makeHero('axe',p.team,1,false,1);
  Object.assign(ally,{x:p.x-150,y:p.y,inventory:['headdress','mekansm','guardian_greaves']});
  equip(g,p,order);
  p.hp=100;
  g.time=1;
  Items.tickWorld(g,1);
  Items.tickUnit(g,p,1);
  Items.regenerate(g,p,p.hpRegen);
  return p.hp-100;
 };
 assert.ok(Math.abs(recovery(['sange','sange_and_yasha'])-15.138)<1e-3);
 assert.ok(Math.abs(recovery(['sange_and_yasha','sange'])-15.66)<1e-3);
});

test('An older match save recovers Sange amplification for active regeneration auras',()=>{
 const {g,p}=arena('weaver');
 const ally=g._makeHero('axe',p.team,1,false,1);
 Object.assign(ally,{x:p.x-150,y:p.y,inventory:['headdress','mekansm','guardian_greaves']});
 equip(g,p,['sange']);
 p.hp=100;
 Items.tickWorld(g,.25);
 const record=parseMatch(serializeMatch(g));
 const savedPlayer=record.state.entities.find(unit=>unit.id===p.id);
 delete savedPlayer.healthRegenAmp;
 delete savedPlayer.sangeRegenOrder;
 savedPlayer.itemAura.hpRegen=7;
 const restored=restoreMatch(record);
 Items.tickUnit(restored,restored.player,1);
 assert.ok(Math.abs(restored.player.hp-108.12)<1e-9);
 restored.time=1;
 Items.tickWorld(restored,1);
 Items.tickUnit(restored,restored.player,1);
 assert.ok(Math.abs(restored.player.hp-116.24)<1e-9);
});

test('A time rebase preserves Sange priority when Sange and Yasha is equipped afterward',()=>{
 const {g,p}=arena('weaver');
 assert.equal(giveItem(g,p,'sange').ok,true);
 rebaseMatchTime(g,300);
 assert.equal(giveItem(g,p,'sange_and_yasha').ok,true);
 assert.ok(Math.abs(p.hpRegen-7.018)<1e-9);
});

test('Bloodstone uses its active total and Satanic adds the current numeric bonus',()=>{
 const {g,p,e}=arena('crystal_maiden');equip(g,p,['bloodstone']);p.hp=100;p.hpRegen=0;g.useItem(0,p);
 const hp=p.hp;g.damage(e,100,p,'pure');assert.ok(Math.abs(p.hp-hp-70)<.01);
 equip(g,p,['satanic']);p.hp=100;p.attackCooldown=0;e.hp=e.maxHp;e.armor=0;e.x=p.x+100;
 g.useItem(0,p);const before=e.hp;g._attack(p,e);assert.ok(Math.abs(p.hp-100-(before-e.hp)*1.70)<.01);
});
