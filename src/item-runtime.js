import { ITEM_BY_ID } from './item-data.js';
import * as Inventory from './inventory.js';
import * as Skills from './hero-runtime.js';
import { ACTIVE_ITEM_HANDLERS, findItemTarget } from './item-actives.js';
import * as C from './item-common.js';
import { launchAttack } from './attack-projectiles.js';
import {tickArmlet} from './armlet-runtime.js';
import {startItemChain,queueMeteor,tickItemProjectiles,queueTargetItem} from './item-projectiles.js';
import * as NeutralItems from './item-neutral-runtime.js';
import {enchantmentStats} from './item-neutral-runtime.js';
import {weakIllusion} from './illusions.js';
import {spendMana,restoreMana,expireTemporaryMana} from './mana-runtime.js';
const {alive,distance,value:v,equipped,active,hasFlag,status,heal,enemies,slow,dot,stun}=C;
const reject=reason=>({ok:false,reason});
const statuses=(g,h)=>Object.values(h.statuses||{}).filter(s=>s.startedAt<=g.time&&s.until>g.time);
const owner=(g,e)=>e?.ownerId?g.entities.find(h=>h.id===e.ownerId)||e:e;
const passive=(g,h)=>equipped(g,h).filter(e=>e.area!=='tp');
const LINGERING_AURAS=new Set(['assault','buckler','pipe','vladmir']);
const SANGE_REGEN_BONUSES=new Set(['sange','sange_and_yasha']);
const itemSerial=entry=>Number(entry.meta.uid.split(':').at(-1));
const HARPOON_TURN_ANGLES=[17.5,52.5,102.5,152.5];
const HARPOON_TURN_PROFILES={
 drow_ranger:{angles:[17.5,57.5,117.5,172.5],turnSpeed:11.1},
 windranger:{angles:[17.5,62.5,132.5],turnSpeed:12},
};
const angleDifference=(from,to)=>Math.atan2(Math.sin(to-from),Math.cos(to-from));

function harpoonTurnTime(h,aim){
 // Native orders release on the next 30 Hz frame, plus the frames needed to turn.
 const angle=Math.abs(angleDifference(h.angle||0,aim))*180/Math.PI;
 const thresholds=HARPOON_TURN_PROFILES[h.heroId]?.angles||HARPOON_TURN_ANGLES;
 return (1+thresholds.filter(threshold=>angle>threshold).length)/30;
}

function queueHarpoonWindup(g,h,entry,target,input){
 const aim=Math.atan2(target.y-h.y,target.x-h.x),remaining=harpoonTurnTime(h,aim);
 const targetLock=C.fighter(target)?{targetId:target.id}:{tree:{id:target.id,treeIndex:target.treeIndex,x:target.x,y:target.y}};
 const heldMovement=input?.x||input?.y?input:undefined;
 Object.assign(h,{destination:null,navPath:null,explicitTarget:null,targetId:null,pickupTargetId:null,recallTimer:0});
 g.clearMovement(h);
 h.itemWindup={uid:entry.meta.uid,...targetLock,aim,remaining,heldMovement};
}

function turnHarpoonCaster(h,aim,dt){
 const angle=h.angle||0,turn=angleDifference(angle,aim);
 const speed=HARPOON_TURN_PROFILES[h.heroId]?.turnSpeed||10.5,limit=speed*dt;
 const direction=Math.abs(turn+Math.PI)<1e-7?Math.PI:turn;
 h.angle=angleDifference(0,angle+Math.max(-limit,Math.min(limit,direction)));
 return Math.abs(turn)<=limit+1e-7;
}

export function tickItemWindup(g,h,dt){
 const order=h.itemWindup;
 if(order.facingOnly){
  if(turnHarpoonCaster(h,order.aim,dt))delete h.itemWindup;
  return null;
 }
 const held=Inventory.itemEntries(h,['inventory']).find(e=>e.id==='harpoon'&&e.meta?.uid===order.uid);
 const tree=order.tree;
 let target;
 if(tree?.treeIndex!==undefined)target=g.cutTrees?.has(tree.treeIndex)?null:tree;
 else if(tree)target=g.plantedTrees?.find(t=>t.id===tree.id&&t.until>g.time);
 else{
  target=g.entities.find(e=>e.id===order.targetId);
  if(!alive(target)||target.team===h.team||C.invulnerable(g,target)||!g.canSee(h,target))target=null;
 }
 if(!held||!target){
  delete h.itemWindup;
  return null;
 }
 if(hasFlag(g,h,'muted'))return null;
 dt=Math.min(dt,Math.max(0,g.time-(order.resumeAt??-Infinity)));
 const range=ITEM_BY_ID.harpoon.range+(h.castRangeBonus||0)+(target.radius||0);
 if(distance(h,target)>range){
  g._move(h,target,dt,range-5);
  order.aim=null;
  return null;
 }
 const aim=Math.atan2(target.y-h.y,target.x-h.x);
 if(order.aim===null||Math.abs(angleDifference(order.aim,aim))>Math.PI/12){
  order.aim=aim;
  order.remaining=harpoonTurnTime(h,aim);
 }
 turnHarpoonCaster(h,aim,dt);
 order.remaining-=dt;
 if(order.remaining>1e-7)return null;
 delete h.itemWindup;
 return useItem(g,h,held.index,target,'inventory',{harpoonTarget:target});
}

export function statItems(g,h){
 const entries=passive(g,h);
 const sange=entries.filter(e=>SANGE_REGEN_BONUSES.has(e.id));
 // The order of continuously active items survives match-clock changes.
 if(sange.length){
  const order=(h.sangeRegenOrder||[]).filter(uid=>sange.some(e=>e.meta.uid===uid));
  const newlyActive=sange.filter(e=>!order.includes(e.meta.uid)).sort((a,b)=>itemSerial(a)-itemSerial(b));
  h.sangeRegenOrder=order.concat(newlyActive.map(e=>e.meta.uid));
 }else delete h.sangeRegenOrder;
 const firstSange=h.sangeRegenOrder?.[0];
 if(!entries.some(e=>e.id==='berserkers_sabatons'&&e.meta.mode==='on')){delete h.statuses?.['itemBuff:berserkers_sabatons'];h.itemSlowResistance=0;}
 const key=entries.map(e=>e.id).join('|')+`:${!!h.consumedScepter}:${!!h.consumedShard}`;
 if(h.upgradeEquipmentKey!==key){h.hasScepter=!!h.consumedScepter||entries.some(e=>e.id==='ultimate_scepter');h.hasShard=!!h.consumedShard;h.upgradeEquipmentKey=key;}
 const items=entries.map(e=>{
  const item=e.item,stats={...item.stats},ranged=(h.baseRange??h.range)>300;
  if(SANGE_REGEN_BONUSES.has(e.id)&&e.meta.uid!==firstSange)delete stats.healthRegenAmp;
  if(e.id==='power_treads')stats[e.meta.mode||'strength']=v(item,'bonus_stat');
  if(item.movementGroup==='boots')stats.speed=v(item,ranged?'bonus_movement_speed_ranged':'bonus_movement_speed_melee',stats.speed||0);
  if(['armlet','berserkers_sabatons'].includes(e.id)&&e.meta.mode==='on'){stats.strength=e.meta.armletStrength??v(item,'unholy_bonus_strength');stats.damage+=v(item,'unholy_bonus_damage');stats.armor=(stats.armor||0)+v(item,'unholy_bonus_armor');}
  if(e.id==='rapier'){if(e.meta.mode==='spell')stats.spellAmp=v(item,'bonus_spell_amp');else stats.damage+=v(item,'bonus_damage');}
  if(e.id==='desolator')stats.damage+=(e.meta.bonusDamage||0);
  if(e.id==='holy_locket')stats.healAmp=v(item,'heal_increase_passive');
  if(e.id==='tranquil_boots'&&(e.meta.brokenUntil||0)>g.time){stats.hpRegen=v(item,'broken_health_regen',2);stats.speed=v(item,'broken_movement_speed');}
  if(e.id==='berserkers_sabatons'&&e.meta.mode==='on')stats.moveSpeedPct=v(item,ranged?'phase_movement_speed_range':'phase_movement_speed');
  if(['dragon_lance','hurricane_pike','hydras_breath','harpoon','abyssal_blade'].includes(e.id))stats.attackRange=v(item,ranged?'base_attack_range':'melee_attack_range');
  if(item.enchantment)Object.assign(stats,enchantmentStats(g,h,item,e.meta));
  if(e.id==='stonefeather_satchel'){if(e.meta.mode==='rocks')stats.armor=v(item,'rocks_armor');else stats.speed=v(item,'feather_movespeed');}
  if(e.id==='weighted_dice')stats.damageMaxBonus=v(item,'bonus_max_damage');
  if(e.id==='helm_of_the_hivemind'){const count=g.entities.filter(u=>u.kind==='hero'&&u.neutralItem===e.id).length;stats.castRange=v(item,'cast_range')+count*v(item,'bonus_cast_range');stats.maxHpPercent=-count*v(item,'hp_loss_pct');}
  if(e.id==='harmonizer'){const n=(h.cooldowns||[]).filter(t=>t>0).length;stats.manaCostReduction=(4-n)*v(item,'manacost_reduction');stats.spellLifesteal=n*v(item,'spell_lifesteal');}
  if(e.id==='foragers_stats')stats.speed=v(item,'bonus_move_speed')*(e.meta.charges||1);
  if(['foragers_health','foragers_mana'].includes(e.id))for(const key of Object.keys(stats))stats[key]*=e.meta.charges||1;
  return {...item,stats};
 });
 if(h.moonShard)items.push({stats:{attackSpeed:v(ITEM_BY_ID.moon_shard,'consumed_bonus',60)}});
 if(h.foragersConsumedStats)items.push({stats:{...h.foragersConsumedStats}});
 const agility=statuses(g,h).reduce((n,s)=>n+(s.bonusAgility||0),0);if(agility)items.push({stats:{agility}});
 return items;
}
export function itemState(g,h,index,area='inventory'){
 Inventory.ensureInventory(h);const virtual=Inventory.itemEntries(h,[area]).find(e=>e.index===index),id=virtual?.id,meta=virtual?.meta,item=C.effectiveItem(g,h,ITEM_BY_ID[id],meta);
 const group=item?(item.sharedCooldown||item.id):area==='tp'?'teleport':null;
 return {id,meta,item,area,index,mode:meta?.mode,bountyTrait:meta?.trait,bountyTargets:id==='red_ledger'?(meta?.hitList||[]).map(id=>({id,name:g.entities.find(t=>t.id===id)?.name||id,claimed:meta.closed?.includes(id)||false})):undefined,active:!weakIllusion(h)&&!!ACTIVE_ITEM_HANDLERS[id]&&Inventory.canUseHeldItem(h,id,meta),cooldown:Math.max(meta?.cooldownRemaining||0,h.itemCooldowns?.[group]||0),ready:Math.max(0,(meta?.readyAt||0)-g.time)};
}
export function useItem(g,h,index,point,area='inventory',options={}){
 if(weakIllusion(h))return reject('弱幻象不能使用主动装备');
 const allowed=g._canAct(h);if(!allowed.ok)return allowed;
 if(!['inventory','tp','neutral'].includes(area)&&!(area==='backpack'&&ITEM_BY_ID[h.backpack?.[index]]?.backpackUsable))return reject('该栏位中的物品不能使用');
 const entry=itemState(g,h,index,area),{item,meta}=entry;
 if(!item)return reject('该物品栏为空');
 if(!Inventory.canUseHeldItem(h,entry.id,meta))return reject('不能使用其他英雄的装备');
 if(!entry.active)return reject('这是被动物品，无需施放');
 if(entry.id==='ward_dispenser'&&point?.id===h.id&&point.share!==true)return Inventory.switchWard(entry);
 if(Skills.isStunned(g,h)||g._tauntSource(h)||hasFlag(g,h,'muted')||h.omnislash)return reject('当前状态无法使用物品');
 if(entry.ready>0)return reject('从背包换入后尚未生效');
 if(entry.cooldown>1e-7)return reject('物品尚未冷却');
 if(item.abilityCharges&&meta.charges<=0)return reject('物品充能不足');
 const multicastMeta={...meta};
 const manaCost=item.mana*(1-(h.manaCostReduction||0)/100);
 if(h.mana<manaCost)return reject('魔法不足');
 if(point&&(!Number.isFinite(point.x)||!Number.isFinite(point.y)))return reject('无效目标位置');
 const selection=options.harpoonTarget?{ok:true,point,target:options.harpoonTarget}:findItemTarget(g,h,entry,point);if(!selection.ok)return selection;
 const {handler,target}=selection;
 if(Inventory.isWardItem(entry.id)&&point?.share===true)return Inventory.shareWard(g,h,entry,target,true);
 if(target?.team!==h.team&&target&&C.immune(g,target)&&!['abyssal_blade','nullifier','harpoon'].includes(item.id))return reject('目标处于减益免疫状态');
 const heldMovement=h.itemWindup?.heldMovement??h.movementInput;
 if(!item.behaviors.includes('DOTA_ABILITY_BEHAVIOR_IGNORE_CHANNEL')){Skills.interruptCast(g,h,true);h.itemChannel=null;delete h.statuses.itemChannel;}
 if(entry.id==='harpoon'&&!options.harpoonTarget){queueHarpoonWindup(g,h,entry,target,heldMovement);return {ok:true,queued:true};}
 spendMana(h,manaCost);meta.used=true;
 const travel=item.id==='tpscroll'&&passive(g,h).find(e=>e.id.startsWith('travel_boots'));
 const cooldown=(travel?v(travel.item,'tp_cooldown'):item.id==='holy_locket'?v(item,'use_cooldown'):['armlet','berserkers_sabatons'].includes(item.id)?v(item,'toggle_cooldown'):entry.id==='ward_dispenser'?1:item.cooldown)*(1-(h.cooldownReduction||0)/100);
 meta.cooldownRemaining=cooldown;h.itemCooldowns||={};h.itemCooldowns[item.sharedCooldown||item.id]=cooldown;
 if(item.abilityCharges&&item.id!=='holy_locket'){meta.charges--;meta.rechargeRemaining||=item.chargeRestoreTime*(1-(h.cooldownReduction||0)/100);}
 if(!item.behaviors.includes('DOTA_ABILITY_BEHAVIOR_IGNORE_INVISIBLE'))Skills.breakHeroInvisibility(g,h);
 const outcome=resolveTargetItem(g,h,entry,selection.point,target,options);
 if(!options.reflected)Skills.ogreMulticastItem(g,h,entry,target,multicastMeta);
 meta.uses=(meta.uses||0)+1;return {ok:true,...outcome};
}
export function resolveTargetItem(g,h,entry,point,target,options={}){
 if(!options.impact&&target&&target!==h&&['nullifier','ethereal_blade','harpoon'].includes(entry.id)&&C.fighter(target)){
  queueTargetItem(g,h,entry,target,options);return {blocked:false,projectile:true};
 }
 const handler=ACTIVE_ITEM_HANDLERS[entry.id],hostile=target&&target.team!==h.team;
 const blocked=hostile&&blockTargetSpell(g,h,target,{itemId:entry.id});
 if(hostile&&!options.reflected&&hasFlag(g,target,'spellReflect')&&alive(target)&&alive(h))resolveTargetItem(g,target,{...entry,meta:{...entry.meta}},h,h,{reflected:true});
 if(!blocked)handler.run(g,h,entry,point,target);
 return {blocked:!!blocked};
}
export function blockTargetSpell(g,caster,target,spell){
 if(!target||target.team===caster.team)return false;
 const transfer=statuses(g,target).find(s=>s.spellBlock);
 if(transfer||C.consumeRoshanSpellBlock(g,target)){
  if(transfer)delete target.statuses[transfer.id];
  g._effect('burst',target.x,target.y,{radius:70,life:.5,color:'#92c8df'});return true;
 }
 const sphere=passive(g,target).find(e=>e.id==='sphere'&&(e.meta.cooldownRemaining||0)<=0);
 if(sphere){sphere.meta.cooldownRemaining=v(sphere.item,'block_cooldown');g._effect('text',target.x,target.y-40,{text:'法术抵挡',life:.8,color:'#92c8df'});return true;}
 return false;
}
export function onSpellCast(g,h,skill){
 for(const s of Object.values(h.statuses||{}))if(s.invisible)breakInvisibility(g,h,s);
 NeutralItems.neutralSpellCast(g,h,skill,passive(g,h));
 for(const e of g.entities)if(alive(e)&&e.team!==h.team&&e.kind==='hero'&&distance(e,h)<=1200&&g.canSee(e,h))for(const entry of passive(g,e))if(['magic_stick','magic_wand','holy_locket'].includes(entry.id))entry.meta.charges=Math.min(v(entry.item,'max_charges',20),(entry.meta.charges||0)+1);
}
export function onSpellTarget(g,h,target,skill){
 if(!alive(target))return;
 const ally=target.team===h.team,entries=passive(g,h),e=entries.find(e=>e.id==='caduceus')||(!ally&&entries.find(e=>['phylactery','angels_demise'].includes(e.id)));
 if(e){const key=ally?'allyProcReadyAt':'enemyProcReadyAt';if((e.meta[key]||0)<=g.time){e.meta[key]=g.time+v(e.item,ally?'ally_proc_cooldown':'enemy_proc_cooldown',e.item.cooldown);if(e.id==='caduceus')C.empowerSpell(g,h,target,e.item);else {g.damage(target,v(e.item,'bonus_spell_damage'),h,'magical',{itemProc:true});slow(g,target,e.item,v(e.item,'slow_duration'),v(e.item,'slow'),h);}}}
 const balm=passive(g,h).find(e=>e.id==='balmhook');if(ally&&balm)C.regen(g,target,balm.item,v(balm.item,'buff_duration'),v(balm.item,'bonus_health_regen'),0,h);
}

export function combatStats(g,h,base,target){
 const oath=passive(g,h).find(e=>e.id==='berserkers_sabatons'&&e.meta.mode==='on');if(oath)h.itemSlowResistance=v(oath.item,'unholy_bonus_slow_resistance')*h.hp/h.maxHp;
 const result={...base,slowResistance:Math.max(h.slowResistance||0,h.itemSlowResistance||0),evasion:Math.max(base.evasion||0,h.evasion||0)};let maxMovementSpeed=Infinity;
 for(const s of statuses(g,h)){
  if(s.magicResistancePct)result.magicResistance=1-(1-result.magicResistance)*(1-s.magicResistancePct/100);
  if(s.magicResistanceReduction)result.magicResistance-=s.magicResistanceReduction/100;
  if(s.speedOverride)result.speed=s.speedOverride;
  if(s.moveOverride)result.speed=s.moveOverride;
  if(s.pikeTarget===target?.id&&s.attacksLeft>0)result.range=25000;
  if(s.maxMovementSpeed)maxMovementSpeed=Math.min(maxMovementSpeed,s.maxMovementSpeed);
 }
 const a=h.itemAura||{};result.armor+=a.armor||0;result.speed=Math.min(550,result.speed+(a.speed||0));result.attackSpeed=Math.max(20,Math.min(700,result.attackSpeed+(a.attackSpeed||0)));
 result.damage*=1+(a.damagePct||0)/100;
 if(a.magicResistance)result.magicResistance=1-(1-result.magicResistance)*(1-a.magicResistance/100);
 if(a.magicResistanceReduction&&!C.immune(g,h))result.magicResistance=1-(1-result.magicResistance)*(1+a.magicResistanceReduction/100);

 if(h.baseAttackTime)result.attackInterval=h.baseAttackTime*100/result.attackSpeed;
 result.range??=h.range;result.speed=Math.min(result.speed,maxMovementSpeed);return result;
}
function breakInvisibility(g,h,s){
 if(s.id==='weaverShukuchiInvisible'&&h.weaverShukuchi&&g.time+1e-7<h.weaverShukuchi.fadeAt)return;
 if(s.glimmer){s.fadeStartedAt=g.time;s.fadeDuration=s.secondaryFade||.5;s.startedAt=g.time+s.fadeDuration;}
 else delete h.statuses[s.id];
}
export function attackModifiers(g,h,target,result){
 const entries=passive(g,h),base=g.combatStats(h,target);result.interval=base.attackInterval;result.damage*=base.damage/(Skills.combatStats(g,h,target).damage||1);
 if(target.kind!=='hero'&&C.fighter(target))result.damage+=entries.reduce((best,e)=>Math.max(best,v(e.item,h.range>300?['quelling_bonus_ranged','damage_bonus_ranged']:['quelling_bonus','damage_bonus'])),0);
 let critical=1;for(const e of entries){const i=C.attackItem(g,h,e.item,result);
  if(e.id!=='revenants_brooch'&&v(i,'crit_chance')&&g._random()*100<v(i,'crit_chance'))critical=Math.max(critical,v(i,'crit_multiplier')/100);
 }
 if(critical>(result.criticalMultiplier||1)){result.damage*=critical/(result.criticalMultiplier||1);result.criticalMultiplier=critical;result.itemCritical=true;}
 for(const s of Object.values(h.statuses||{}))if(s.invisible&&!(result.weaverGeminate&&s.smoked)){if(s.startedAt<=g.time){result.damage+=s.attackBonus||0;result.breakDuration=s.breakDuration||0;}breakInvisibility(g,h,s);}
 NeutralItems.neutralAttackModifiers(g,h,target,result,entries);
 if(h.kind==='illusion')result.damage*=h.illusionOutgoing||0;
 const brooch=entries.find(e=>e.id==='revenants_brooch');if(brooch)result.broochDamage=g._random()*100<v(brooch.item,'crit_chance')?result.damage*v(brooch.item,'crit_multiplier')/100:0;
 return result;
}
export function trueStrike(g,h,target,result={}){
 h.itemAttackProcs=new Set();let pierces=false,chainChosen=false;const entries=passive(g,h);
 for(const original of entries){const e={...original,item:C.attackItem(g,h,original.item,result)};
  if((v(e.item,e.id==='bloodthorn'?'proc_chance':'bonus_chance')&&g._random()*100<v(e.item,e.id==='bloodthorn'?'proc_chance':'bonus_chance'))||(['witch_blade','devastator'].includes(e.id)&&(e.meta.procReadyAt||0)<=g.time)){h.itemAttackProcs.add(e.meta.uid);pierces=true;}
  if(v(e.item,'chain_chance')){
   h.itemAttackProcs.add(e.meta.uid+':chainRolled');
   if(!chainChosen&&(e.meta.chainReadyAt||0)<=g.time&&g._random()*100<v(e.item,'chain_chance')){h.itemAttackProcs.add(e.meta.uid+':chain');pierces=chainChosen=true;for(const other of entries)if(v(other.item,'chain_chance'))other.meta.chainReadyAt=g.time+v(e.item,'chain_cooldown');}
  }
 }
 return statuses(g,target).some(s=>s.trueStrike&&(s.itemId!=='bloodthorn'||s.sourceId===h.id||s.sourceId===h.ownerId))||pierces;
}
export function afterAttack(g,h,target,result,dealt){
 if(!C.fighter(target)&&!C.building(target))return;
 if(result.secondary){if(result.secondaryPoison&&alive(target))dot(g,target,ITEM_BY_ID.hydras_breath,result.secondaryPoison.duration,target.maxHp*result.secondaryPoison.percent/100,h);return;}
 if(result.breakDuration&&alive(target))status(g,target,'itemBreak',ITEM_BY_ID.silver_edge,{duration:result.breakDuration*C.itemPotency(h,result)/100,break:true,maxMovementSpeed:v(ITEM_BY_ID.silver_edge,'max_movement_speed')});
 const originalEntries=passive(g,h),entries=originalEntries.map(e=>({...e,item:C.attackItem(g,h,e.item,result)}));
 if(C.building(target)){const e=entries.find(e=>e.id==='devastator');if(e){const i=e.item;dot(g,target,i,v(i,'slow_duration'),h.intelligence*v(i,'int_damage_multiplier')*v(i,'building_effectiveness_pct')/100,h);status(g,target,'devastatorCorrosion',i,{duration:v(i,'reduction_duration'),magicResistanceReduction:v(i,'active_mres_reduction'),sourceId:h.id,itemPotency:C.itemPotency(h,result)});}return;}
 NeutralItems.neutralAfterAttack(g,h,target,result,dealt,originalEntries);
 let lifesteal=(h.lifesteal||0)+(h.itemAura?.lifesteal||0);
 for(const s of statuses(g,h)){lifesteal+=s.lifesteal||0;if(s.pikeTarget===target.id&&s.attacksLeft>0)s.attacksLeft--;}
 if(dealt>0)heal(g,h,dealt*lifesteal/100*(target.kind==='hero'?1:.6),h);
 let bashed=false,chained=false,burned=false,echoHandled=false;const corrosion=entries.filter(e=>v(e.item,'corruption_armor')).sort((a,b)=>v(a.item,'corruption_armor')-v(b.item,'corruption_armor'))[0];
 for(const entry of entries){const i=entry.item;
  const proc=id=>result.itemAttackProcs?result.itemAttackProcs.includes(id):h.itemAttackProcs?.has(id);
  const chain=v(i,'chain_chance')&&!chained&&(proc(entry.meta.uid+':chainRolled')?proc(entry.meta.uid+':chain'):(entry.meta.chainReadyAt||0)<=g.time&&g._random()*100<v(i,'chain_chance'));
  if(chain){chained=true;entry.meta.chainReadyAt=Math.max(entry.meta.chainReadyAt||0,g.time+v(i,'chain_cooldown'));startItemChain(g,h,i,target);}
  if(!alive(target))continue;
  if(!bashed&&v(i,'bash_chance_melee')&&(entry.meta.bashReadyAt||0)<=g.time&&g._random()*100<v(i,h.range>300?'bash_chance_ranged':'bash_chance_melee')){bashed=true;entry.meta.bashReadyAt=g.time+v(i,'bash_cooldown');stun(g,target,v(i,'bash_duration'),h,true);g.damage(target,v(i,'bonus_chance_damage'),h,'physical',{itemProc:true});}
  if(v(i,'bonus_chance')&&(result.itemAttackProcs?result.itemAttackProcs.includes(entry.meta.uid):h.itemAttackProcs?.has(entry.meta.uid)))g.damage(target,v(i,h.kind==='illusion'?'bonus_chance_damage_illu':'bonus_chance_damage'),h,'magical',{itemProc:true});
  if(entry.id==='bloodthorn'&&(result.itemAttackProcs?result.itemAttackProcs.includes(entry.meta.uid):h.itemAttackProcs?.has(entry.meta.uid)))g.damage(target,v(i,'passive_proc_damage'),h,'magical',{itemProc:true});
  if(entry.id==='revenants_brooch'&&result.broochDamage)g.damage(target,result.broochDamage,h,'magical',{itemProc:true});
  if(['witch_blade','devastator'].includes(entry.id)&&(entry.meta.procReadyAt||0)<=g.time){entry.meta.procReadyAt=g.time+v(i,'passive_cooldown',i.cooldown);dot(g,target,i,v(i,'slow_duration'),h.intelligence*v(i,'int_damage_multiplier'),h);slow(g,target,i,v(i,'slow_duration'),v(i,'slow'),h,{itemPotency:C.itemPotency(h,result)});}
  if(entry.id==='devastator'&&(!active(g,target,'devastatorCorrosion')||active(g,target,'devastatorCorrosion').itemPotency<=C.itemPotency(h,result)))status(g,target,'devastatorCorrosion',i,{duration:v(i,'slow_duration'),magicResistanceReduction:v(i,'active_mres_reduction'),itemPotency:C.itemPotency(h,result)});
  if(C.fighter(target)&&['orb_of_frost','orb_of_corrosion'].includes(entry.id))slow(g,target,i,v(i,'duration'),Math.abs(v(i,target.range>300?'slow_ranged':'slow_melee')),h,{healReduction:v(i,'heal_reduction'),piercesDebuffImmunity:true,itemPotency:C.itemPotency(h,result)});
  if(entry.id==='hydras_breath')dot(g,target,i,v(i,'poison_duration'),target.maxHp*v(i,'poison_damage_per_second')/100,h);
  if(['specialists_array','hydras_breath'].includes(entry.id)&&h.range>300&&g._random()*100<v(i,'proc_chance')){
   g.damage(target,v(i,'base_proc_dmg'),h,'physical',{attack:true,itemProc:true});
   const candidates=enemies(g,h,h,h.range+v(i,'secondary_target_range_bonus')).filter(e=>e!==target&&Math.cos(h.angle)*(e.x-h.x)+Math.sin(h.angle)*(e.y-h.y)>=distance(h,e)*Math.cos(v(i,'secondary_target_angle')/2*Math.PI/180));
   for(const enemy of candidates.slice(0,v(i,'count')))launchAttack(g,h,enemy,{damage:v(i,'base_proc_dmg')+result.damage*v(i,'proc_dmg_pct')/100,secondary:true,trueStrike:result.trueStrike,secondaryPoison:entry.id==='hydras_breath'?{duration:v(i,'poison_duration'),percent:v(i,'poison_damage_per_second')}:null});
  }
  if(['echo_sabre','harpoon'].includes(entry.id)&&h.range<=300&&!echoHandled){
   echoHandled=true;
   if(h.echoSecondAttack){slow(g,target,i,v(i,'slow_duration'),v(i,'movement_slow'),h);h.echoSecondAttack=false;}
   else if((entry.meta.echoReadyAt||0)<=g.time){for(const echo of entries)if(['echo_sabre','harpoon'].includes(echo.id))echo.meta.echoReadyAt=g.time+v(i,'passive_cooldown',i.cooldown||5);h.attackCooldown=Math.min(h.attackCooldown,.2);h.echoSecondAttack=true;slow(g,target,i,v(i,'slow_duration'),v(i,'movement_slow'),h);}
  }
  if(entry.id==='tranquil_boots'&&target.kind==='hero'){entry.meta.brokenUntil=g.time+v(i,'break_time');C.refresh(g,h);}
  if(v(i,'feedback_mana_burn')&&!burned){burned=true;const burn=spendMana(target,v(i,'feedback_mana_burn'));g.damage(target,burn*v(i,'damage_per_burn',1),h,'physical',{itemProc:true,attackDamage:true});}
  if(C.fighter(target)&&entry===corrosion){const old=active(g,target,'corruption');if(!old||v(i,'corruption_armor')<=(old.armor||0))status(g,target,'corruption',i,{duration:v(i,['corruption_duration','duration']),armor:v(i,'corruption_armor'),sourceId:h.id,keepLonger:false});}
  if(entry.id==='mage_slayer'&&C.fighter(target)){if(h.kind!=='illusion')dot(g,target,i,v(i,'duration'),v(i,'dps'),h);status(g,target,'mageSlayer',i,{duration:v(i,'duration'),outgoingSpellReduction:v(i,'spell_amp_debuff'),sourceId:h.id,itemPotency:C.itemPotency(h,result)});}
  if(C.fighter(target)&&entry.id==='skadi')slow(g,target,i,v(i,'cold_duration'),Math.abs(v(i,target.range>300?'cold_slow_ranged':'cold_slow_melee')),h,{attackSlow:Math.abs(v(i,target.range>300?'cold_attack_slow_ranged':'cold_attack_slow_melee')),healReduction:v(i,'restoration_reduction'),piercesDebuffImmunity:true,itemPotency:C.itemPotency(h,result)});
  if(entry.id==='orb_of_venom'&&target.kind==='hero'&&(entry.meta.procReadyAt||0)<=g.time){entry.meta.procReadyAt=g.time+i.cooldown;dot(g,target,i,v(i,'poison_duration'),v(i,'damage'),h);}
  if(v(i,'cleave_damage_percent')&&h.range<=300){const dir={x:Math.cos(h.angle),y:Math.sin(h.angle)},length=v(i,'cleave_distance');for(const enemy of enemies(g,h,h,length))if(enemy!==target){const x=enemy.x-h.x,y=enemy.y-h.y,along=x*dir.x+y*dir.y,width=v(i,'cleave_starting_width')+(v(i,'cleave_ending_width')-v(i,'cleave_starting_width'))*along/length;if(along>0&&along<length&&Math.abs(x*dir.y-y*dir.x)<width)g.damage(enemy,result.damage*v(i,enemy.kind==='hero'?'cleave_damage_percent':'cleave_damage_percent_creep')/100,h,'physical',{itemProc:true,attackDamage:true});}}
 }
 for(const s of statuses(g,target))if(s.attackProcDamage)g.damage(target,s.itemId==='bloodthorn'?v(ITEM_BY_ID.bloodthorn,h.kind==='hero'?'proc_damage_heroes':'proc_damage_creeps'):s.attackProcDamage,h,'magical',{itemProc:true});
}
export function outgoingDamage(g,source,amount,type,options,target){
 if(source&&hasFlag(g,source,'damageImmunity'))return 0;
 if(!source||options.reflected)return amount;
 amount=NeutralItems.neutralOutgoingDamage(g,source,target,amount,type,options,passive(g,source));
 if(!options.attack&&!options.attackDamage){amount*=1+(source.spellAmp||0)/100;for(const s of statuses(g,source))amount*=1-(s.outgoingSpellReduction||0)/100;}
 return amount;
}
export function incomingDamage(g,target,amount,source,type,options){
 if(C.invulnerable(g,target)||(type==='physical'&&hasFlag(g,target,'ethereal')))return 0;
 if(hasFlag(g,target,'damageImmunity')||(options.reflected&&C.immune(g,target)))return 0;
 const entries=passive(g,target),heroDamage=owner(g,source)?.kind==='hero'||source?.isRoshan;
 const disk=entries.find(e=>e.id==='aeon_disk'&&(e.meta.cooldownRemaining||0)<=0);
 for(const e of entries){
  if(e.id==='consecrated_wraps'&&heroDamage){const m=e.meta;m.rechargeRemaining=e.item.chargeRestoreTime;
   if(m.charges>0){const n=m.charges;m.charges=0;status(g,target,'itemBarrier:consecrated_wraps',e.item,{positive:true,duration:v(e.item,'duration'),barrier:n*v(e.item,'barrier_per_stack'),barrierType:'all'});}
  }
  if(e.id==='infused_raindrop'&&type==='magical'&&amount>=v(e.item,'min_damage')&&(e.meta.cooldownRemaining||0)<=0&&e.meta.charges>0){e.meta.cooldownRemaining=e.item.cooldown;amount=Math.max(0,amount-v(e.item,'magic_damage_block'));Inventory.consumeItemCharge(g,target,e.area,e.index);}
 }
 if(target.kind==='illusion')amount*=target.illusionIncoming||1;
 const spellDamage=!options.attack&&!options.attackDamage;
 amount*=1+(spellDamage?(target.itemAura?.spellVulnerability||0)/100:0);
 for(const s of statuses(g,target)){
  if(type==='magical')amount*=1+(s.magicVulnerability||0)/100;
  if(spellDamage)amount*=1+(s.spellVulnerability||0)/100;
  if(spellDamage)amount*=1-(s.spellDamageReduction||0)/100;
  if(s.barrier&&s.itemId&&(s.barrierType==='all'||s.barrierType===type)){const n=Math.min(amount,s.barrier);s.barrier-=n;s.stacks=Math.ceil(s.barrier);amount-=n;}
 }
 if(amount>0&&disk&&owner(g,source)?.kind==='hero'&&target.hp-amount<target.maxHp*v(disk.item,'health_threshold_pct')/100){
  Skills.applyDispel(g,target,true);status(g,target,'aeonDisk',disk.item,{positive:true,duration:v(disk.item,'buff_duration'),damageImmunity:true,statusResistance:v(disk.item,'status_resistance'),undispellable:true});
  const levels=disk.item.valueLevels.cooldown_duration||[v(disk.item,'cooldown_duration')];disk.meta.cooldownRemaining=levels[Math.min(disk.meta.uses||0,levels.length-1)];disk.meta.uses=(disk.meta.uses||0)+1;return Math.max(0,target.hp-target.maxHp*v(disk.item,'health_threshold_pct')/100);
 }
 return Math.max(0,NeutralItems.neutralIncomingDamage(g,target,amount,source,type,options,entries));
}
// Damage block precedes armor. Successful sources use the largest block;
// duplicate passives share one roll rather than multiplying their chance.
export function blockAttackDamage(g,target,amount,type,options){
 if(type!=='physical'||!options.attack)return amount;
 let blocked=0;const seen=new Set();
 for(const s of statuses(g,target))if(s.damageBlock&&g._random()*100<(s.blockChance??100))blocked=Math.max(blocked,s.damageBlock);
 for(const e of passive(g,target))if(v(e.item,'block_chance')&&!seen.has(e.id)){
  seen.add(e.id);if(g._random()*100<v(e.item,'block_chance'))blocked=Math.max(blocked,v(e.item,target.range>300?'block_damage_ranged':'block_damage_melee',v(e.item,'block_damage')));
 }
 return Math.max(0,amount-blocked);
}
export function onAttackStarted(g,source,target){
 if(target.neutralItem==='defiant_shell')NeutralItems.neutralOnAttackStarted(g,target,source,passive(g,target));
}
export function afterDamage(g,target,dealt,source,type,options){
 if(dealt<=0)return;
 NeutralItems.neutralAfterDamage(g,target,dealt,source,type,options,passive(g,target));
 if(source)NeutralItems.neutralSpellDamage(g,source,target,dealt,options,passive(g,source));
 const attacker=owner(g,source),heroDamage=!options.deny&&(attacker?.kind==='hero'||source?.isRoshan);
 if(heroDamage)target.lastHeroDamageAt=g.time;
 if(options.attack)for(const e of passive(g,target))if(e.id==='tranquil_boots'){e.meta.brokenUntil=g.time+v(e.item,'break_time');C.refresh(g,target);}
 for(const s of statuses(g,target)){
  if(s.breakOnDamage&&heroDamage&&(!s.breakOnlyOnAttack||options.attack))delete target.statuses[s.id];
  if(s.burstPct&&!options.burst)s.accumulatedDamage+=dealt;
  if(s.reflectPct&&source&&alive(source)&&!options.reflected)g.damage(source,dealt*s.reflectPct/100,target,type,{reflected:true});
  if(s.staticShield&&source&&!options.reflected&&(s.nextProc||0)<=g.time){const i=ITEM_BY_ID.mjollnir;
   if(g._random()*100<v(i,'static_chance')){
    s.nextProc=g.time+v(i,'static_cooldown');
    const primary=alive(source)&&C.fighter(source)&&distance(source,target)<=v(i,'static_primary_radius')&&g.canSee(target,source)?source:null;
    const others=enemies(g,target,target,v(i,'static_seconary_radius',v(i,'static_radius'))).filter(e=>e!==source&&g.canSee(target,e)).sort((a,b)=>distance(a,target)-distance(b,target)).slice(0,v(i,'static_strikes'));
    for(const enemy of [...(primary?[primary]:[]),...others])g.damage(enemy,v(i,'static_damage'),target,'magical',{itemProc:true,reflected:true});
   }
  }
 }
 if(source&&!options.reflected&&options.attack){const blade=passive(g,target).find(e=>e.id==='blade_mail');if(blade)g.damage(source,v(blade.item,'passive_reflection_constant')+dealt*v(blade.item,'passive_reflection_pct')/100,target,type,{reflected:true});}
 if(source&&alive(source)&&!options.attack&&!options.attackDamage&&!options.reflected){const amount=(source.spellLifesteal||0)+(source.itemAura?.spellLifesteal||0)+statuses(g,source).reduce((n,s)=>n+(s.spellLifesteal||0),0);heal(g,source,dealt*amount/100*(target.kind==='hero'?1:.2),source);}
}
export function expiredStatus(g,h,s){
 const source=g.entities.find(e=>e.id===s.sourceId);
 if(s.burstPct&&source&&alive(h))g.damage(h,(s.accumulatedDamage||0)*s.burstPct/100,source,'magical',{burst:true});
 if(s.dropDamage&&source&&alive(h))g.damage(h,s.dropDamage,source,'magical');
 expireTemporaryMana(h,s);
 if(s.bonusAgility)C.refresh(g,h);
 if(source&&alive(h)&&!C.building(h)&&['stunned','hex','taunted','feared','sleep','banished','cyclone','hypnosis'].some(flag=>s[flag]||s.id===flag)){const e=passive(g,source).find(e=>e.id==='starforge');if(e){const i={...e.item,id:'starforgeFlare'};dot(g,h,i,v(i,'passive_debuff_duration'),v(i,'burn_per_second'),source,'magical',{tickInterval:1,tickDamage:v(i,'burn_per_second'),nextTick:g.time+1});slow(g,h,i,v(i,'passive_debuff_duration'),v(i,'slow_pct'),source);}}
}
function itemAuraRegenMultiplier(g,h){
 // Older saves already have the hero's amplified base regeneration, but omitted the amplifier.
 if(h.healthRegenAmp==null&&(h.kind==='hero'||h.kind==='illusion')){
  h.healthRegenAmp=statItems(g,h).reduce((amp,item)=>Math.max(amp,item.stats.healthRegenAmp||0),0);
 }
 return 1+(h.healthRegenAmp||0)/100;
}

export function tickUnit(g,h,dt){
 if(h.itemAura?.hpRegen&&h.healthRegenAmp==null&&alive(h)&&(h.kind==='hero'||h.kind==='illusion'))h.itemAura.hpRegen*=itemAuraRegenMultiplier(g,h);
 if(['hero','illusion','courier'].includes(h.kind)){
  h.itemSlowResistance=0;const riposte=passive(g,h).find(e=>e.id==='skypiercer'),riposteRate=riposte&&g.entities.some(u=>alive(u)&&u.team!==h.team&&['hero','illusion'].includes(u.kind)&&distance(h,u)<=v(riposte.item,'close_radius')&&!hasFlag(g,u,'invisible'))?1+v(riposte.item,'buff_cooldown_acceleration_pct')/100:1;
  for(const e of Inventory.itemEntries(h,undefined).concat(Inventory.itemEntries(h,['neutral','enchantment']))){
   const i=ITEM_BY_ID[e.id],m=e.meta,rate=['refresher','refresher_shard'].includes(e.id)?(e.area==='inventory'?1:0):e.area==='backpack'?.5:1;m.cooldownRemaining=Math.max(0,(m.cooldownRemaining||0)-dt*rate*(i.sharedCooldown==='halberd'?riposteRate:1));
   if(i.abilityCharges&&m.charges<i.abilityCharges){m.rechargeRemaining=(m.rechargeRemaining||i.chargeRestoreTime)-dt;if(m.rechargeRemaining<=0){m.charges++;m.rechargeRemaining=m.charges<i.abilityCharges?i.chargeRestoreTime:0;if(e.id==='consecrated_wraps'&&e.area==='inventory'&&alive(h))status(g,h,'wrapsHaste',i,{positive:true,duration:v(i,'duration'),movePercent:v(i,'movement_speed_pct_on_stack_gain')});}}
   if(m.brokenUntil&&g.time>=m.brokenUntil){m.brokenUntil=0;C.refresh(g,h);}
   if(e.id==='bottle'&&alive(h)&&C.baseNearby(h))m.charges=v(i,'max_charges',3);
   if(['armlet','berserkers_sabatons'].includes(e.id)&&e.area==='inventory'&&(m.readyAt||0)<=g.time&&m.ownerId===h.id&&alive(h)){tickArmlet(g,h,{...e,item:i},dt);if(m.mode==='on'){h.hp=Math.max(1,h.hp-v(i,'unholy_health_drain_per_second')*dt);if(e.id==='berserkers_sabatons')h.itemSlowResistance=v(i,'unholy_bonus_slow_resistance')*h.hp/h.maxHp;}}
  }
  for(const key of Object.keys(h.itemCooldowns||{}))if(key!=='refresher'||h.inventory?.some(id=>['refresher','refresher_shard'].includes(id)))h.itemCooldowns[key]=Math.max(0,h.itemCooldowns[key]-dt*(key==='halberd'?riposteRate:1));
 }
 if(!alive(h))return;
 NeutralItems.tickNeutralUnit(g,h,dt,passive(g,h));
 for(const s of Object.values(h.statuses||{})){
  const duration=Math.max(0,Math.min(g.time,s.until)-Math.max(g.time-dt,s.startedAt));
  if(s.pendulumDebt&&duration){const amount=Math.min(h.hp,s.debtPerSecond*duration);h.hp-=amount;if(h.hp<=0){g._kill(h,g.entities.find(e=>e.id===s.sourceId));return;}}
  if(s.hpPerSec)heal(g,h,s.hpPerSec*duration,g.entities.find(e=>e.id===s.sourceId),true);
  if(s.manaPerSec)restoreMana(h,s.manaPerSec*duration);
  if(s.healthPercentDps&&duration)g.damage(h,h.maxHp*s.healthPercentDps/100*duration,g.entities.find(e=>e.id===s.sourceId),'magical');
  if(s.smoked&&g.entities.some(e=>alive(e)&&e.team!==h.team&&(e.kind==='hero'||e.kind==='tower')&&distance(e,h)<=s.breakRadius))delete h.statuses[s.id];
  if(s.purged&&!C.immune(g,h)&&!C.invulnerable(g,h))for(const [id,b]of Object.entries(h.statuses))if(b.positive&&!b.undispellable)delete h.statuses[id];
 }
 for(const e of passive(g,h)){
  if(e.id==='heart')heal(g,h,(h.maxHp*v(e.item,'hp_regen')+(h.maxHp-h.hp)*v(e.item,'missing_health_regen'))/100*dt,h,true);
 }
 const aura=h.itemAura||{},hpRegen=Math.max(aura.hpRegen||0,aura.hiddenHpRegen||0);
 if(hpRegen)heal(g,h,hpRegen*dt,h,true);
 if(aura.manaRegen)restoreMana(h,aura.manaRegen*dt);
 if(h.forcedMotion){
  const m=h.forcedMotion;
  // Earlier Hurricane saves used direction/distance instead of endpoint motion.
  if(m.kind==='push'&&!m.from){
   const remaining=Math.max(0,m.distance-(m.traveled||0));
   m.from={x:h.x,y:h.y};m.to=g.navigation.nearestWalkable({x:h.x+m.dx*remaining,y:h.y+m.dy*remaining});
   m.startedAt=g.time-dt;m.until=Math.max(m.until,g.time);
  }
  const t=Math.min(1,(g.time-m.startedAt)/(m.until-m.startedAt));Object.assign(h,{x:m.from.x+(m.to.x-m.from.x)*t,y:m.from.y+(m.to.y-m.from.y)*t});h.moving=true;if(t>=1)h.forcedMotion=null;
 }
 if(h.itemChannel){
  const channel=h.itemChannel,target=g.entities.find(e=>e.id===channel.targetId),i=ITEM_BY_ID[channel.itemId];
  if(channel.kind==='teleport')h.recallTimer=Math.max(0,channel.until-g.time);
  if(Skills.isStunned(g,h)||(channel.kind==='teleport'&&Skills.isRooted(g,h))||hasFlag(g,h,'muted')||distance(h,channel.origin)>5||(channel.kind==='teleport'&&(!alive(target)||target.team!==h.team))){h.itemChannel=null;h.recallTimer=0;delete h.statuses.itemChannel;}
  else if(g.time>=channel.until){h.itemChannel=null;delete h.statuses.itemChannel;
   if(channel.kind==='teleport'){
    C.teleport(g,h,target.kind==='fountain'?target:{x:target.x+100,y:target.y+100});
    if(target.kind==='fountain')g._placeHero(h,target);
   }
   else if(channel.kind==='meteor')queueMeteor(g,h,i,channel);
  }
 }
}
function applyItemAura(g,target,i,sourceId,positive,crozierActive=false){
 const a=target.itemAura;
 if(i.id==='headdress'&&target.kind!=='hero'&&!target.ownerId){
  if(positive&&C.building(target))a.hiddenHpRegen=Math.max(a.hiddenHpRegen||0,v(i,'aura_health_regen'));
  return;
 }
 const armor=v(i,['armor_aura','aura_positive_armor','bonus_aoe_armor']), attackSpeed=v(i,'aura_attack_speed');
 if(positive){
  const damage=v(i,'damage_aura'),lifesteal=v(i,'lifesteal_aura'),spellLifesteal=v(i,'spell_lifesteal_aura');
  const regen=v(i,'aura_health_regen'),manaRegen=v(i,['mana_regen_aura','aura_mana_regen']);
  const magicResistance=v(i,['aura_magic_resistance','magic_resistance_aura']),speed=v(i,'aura_movement_speed');
  if(armor||attackSpeed>0||damage||lifesteal||spellLifesteal||regen||manaRegen||magicResistance||speed)a.displayEffects.push({itemId:i.id,sourceId,positive});
  if(armor){
   const group=['vladmir','ristuls_devotion'].includes(i.id)?'vlad':i.id==='crimson_guard'?'crimson':i.id;
   a.armorSources||={};
   a.armorSources[group]=Math.max(a.armorSources[group]||0,armor);
  }
  a.attackSpeedBonus=Math.max(a.attackSpeedBonus||0,attackSpeed);
  a.damagePct=Math.max(a.damagePct||0,damage);
  a.lifesteal=Math.max(a.lifesteal||0,lifesteal);
  a.spellLifesteal=Math.max(a.spellLifesteal||0,spellLifesteal);
  a.manaRegen=Math.max(a.manaRegen||0,manaRegen);
  a.magicResistance=Math.max(a.magicResistance||0,magicResistance);
  a.speed=Math.max(a.speed||0,speed);
  if(regen>0){
   a.hpRegenSources||={};
   const previous=a.hpRegenSources[i.id]||0;
   if(regen>previous){a.hpRegenSources[i.id]=regen;a.hpRegen=(a.hpRegen||0)+regen-previous;}
  }
 }else if(C.fighter(target)||C.building(target)){
  const negativeArmor=v(i,'aura_negative_armor'),spellVulnerability=v(i,'aura_spell_vulnerability');
  const regenTheft=i.id==='crellas_crozier'&&target.kind==='hero'?v(i,crozierActive?'active_health_steal':'health_steal'):0;
  const attackSpeedPenalty=i.id==='shivas_guard'&&C.fighter(target)?attackSpeed:0;
  const ceremonialRobe=i.id==='ceremonial_robe'&&C.fighter(target);
  if(negativeArmor||attackSpeedPenalty||spellVulnerability||regenTheft||(ceremonialRobe&&!C.immune(g,target)))a.displayEffects.push({itemId:i.id,sourceId,positive});
  if(negativeArmor)a.negativeArmor=Math.min(a.negativeArmor||0,negativeArmor);
  if(attackSpeedPenalty)a.attackSpeedPenalty=Math.min(a.attackSpeedPenalty||0,attackSpeedPenalty);
  if(ceremonialRobe){
   a.magicResistanceReduction=Math.max(a.magicResistanceReduction||0,v(i,'magic_resistance'));
   a.statusResistanceReduction=Math.max(a.statusResistanceReduction||0,v(i,'status_resistance'));
  }
  a.spellVulnerability=Math.max(a.spellVulnerability||0,spellVulnerability);
  if(regenTheft>(a.regenTheft?.percent||0))a.regenTheft={sourceId,percent:regenTheft,active:crozierActive};
 }
}

export function tickWorld(g,dt){
 let treesChanged=false;
 for(const [id,until]of g.cutTrees||[])if(until<=g.time){g.cutTrees.delete(id);treesChanged=true;}
 if(g.plantedTrees?.some(t=>t.until<=g.time)){g.plantedTrees=g.plantedTrees.filter(t=>t.until>g.time);treesChanged=true;}
 if(treesChanged)C.rebuildTrees(g);
 if(g.time>=(g.nextItemAuraAt||0)){
  g.nextItemAuraAt=g.time+.25;
  for(const unit of g.entities){
   const grants=unit.itemAura?.grants;
   unit.itemAura={displayEffects:[]};
   if(grants&&alive(unit))unit.itemAura.grants=grants;
  }
  const sources=g.entities.filter(e=>alive(e)&&['hero','illusion'].includes(e.kind));
  for(const h of sources)for(const e of passive(g,h)){
   const i=e.item,radius=i.id==='crellas_crozier'?v(i,'radius'):v(i,['aura_radius','bonus_aoe_radius'],v(i,'aura_movement_speed')?v(i,'radius'):0);
   if(!radius)continue;
   const lingers=LINGERING_AURAS.has(i.id),crozierActive=i.id==='crellas_crozier'&&hasFlag(g,h,'crozierActive');
   for(const target of g.entities){
    if(!alive(target))continue;
    const heroHull=i.id==='assault'&&(target.kind==='hero'||target.kind==='illusion')?(target.collisionRadius??target.radius??0):0;
    if(distance(h,target)>radius+heroHull)continue;
    const positive=target.team===h.team;
    if(lingers){
     if(i.id!=='assault'&&!positive)continue;
     target.itemAura.grants||={};
     target.itemAura.grants[h.id+':'+i.id]={itemId:i.id,sourceId:h.id,positive,until:g.time+.5};
    }else applyItemAura(g,target,i,h.id,positive,crozierActive);
   }
  }
  for(const target of g.entities){
   const a=target.itemAura;
   if(a.grants){
    for(const [key,grant] of Object.entries(a.grants)){
     if(grant.until<=g.time+1e-7)delete a.grants[key];
     else applyItemAura(g,target,ITEM_BY_ID[grant.itemId],grant.sourceId,grant.positive);
    }
    if(!Object.keys(a.grants).length)delete a.grants;
   }
   const armor=a.armorSources||{};
   a.attackSpeed=(a.attackSpeedBonus||0)+(a.attackSpeedPenalty||0);
   a.armor=(a.negativeArmor||0)+Object.entries(armor).reduce((sum,[id,value])=>sum+(id==='buckler'&&(armor.vlad||armor.assault||armor.crimson)?0:value),0);
   if(a.hpRegen){a.hpRegen*=itemAuraRegenMultiplier(g,target);delete a.hpRegenSources;}
  }
 }
 for(const h of g.entities)if(alive(h)&&hasFlag(g,h,'crozierActive')&&g.time>=(h.nextCrozierSteal||0)){
  const i=ITEM_BY_ID.crellas_crozier;h.nextCrozierSteal=g.time+v(i,'interval');const targets=enemies(g,h,h,v(i,'active_radius')).filter(e=>e.kind==='hero');
  for(const target of targets)status(g,target,`crozierSlow:${h.id}:${g.time}`,i,{duration:v(i,'stack_duration'),movePercent:-v(i,'movespeed_steal_pct'),sourceId:h.id});
  if(targets.length)status(g,h,`crozierSpeed:${g.time}`,i,{positive:true,duration:v(i,'stack_duration'),movePercent:v(i,'movespeed_steal_pct')*targets.length});
 }
 const burns=new Map(),radiance=ITEM_BY_ID.radiance;
 for(const h of g.entities){
  if(h.itemAura?.radiance)delete h.itemAura.radiance;
  if(!alive(h)||!['hero','illusion'].includes(h.kind))continue;
  const enabled=passive(g,h).some(e=>e.id==='radiance'&&e.meta.mode!=='off');
  if(!enabled)continue;
  const dps=v(radiance,weakIllusion(h)?'aura_damage_illusions':'aura_damage'),effective=dps*(1+(h.spellAmp||0)/100);
  for(const target of enemies(g,h,h,v(radiance,'aura_radius')))if(effective>(burns.get(target.id)?.effective||0))burns.set(target.id,{target,source:h,dps,effective});
 }
 for(const {target,source,dps}of burns.values()){
  target.itemAura||={};target.itemAura.radiance={sourceId:source.id,dps};g.damage(target,dps*dt,source,'magical',{itemProc:true});
 }
 for(const zone of g.itemZones||[]){const h=g.entities.find(e=>e.id===zone.sourceId),i=ITEM_BY_ID[zone.itemId];if(!h||zone.until<=g.time)continue;
  if(zone.type==='roshanBanner'){const flag=g.entities.find(e=>e.id===zone.bannerId);if(!alive(flag)){zone.until=g.time;continue;}for(const target of C.allies(g,{...h,x:zone.x,y:zone.y},zone.radius))if(target.kind==='creep'&&Number.isInteger(target.lane)&&target.lane>=0&&target.lane<=2)status(g,target,'roshanBannerProtection',i,{positive:true,duration:v(i,'buff_linger_duration',.1),invulnerable:true,undispellable:true});g._effect('ring',zone.x,zone.y,{radius:zone.radius,life:.15,color:'#ddb174'});}
  if(zone.type?.startsWith('neutral'))NeutralItems.tickNeutralWorld(g,zone,h,i,dt);
  if(['itemChain','itemMeteor','itemHarpoon','itemShiva','itemTracking','itemGrenade'].includes(zone.type))tickItemProjectiles(g,zone,h,i,resolveTargetItem);
  if(zone.type==='reveal')for(const target of C.revealTargets(g,h,zone,zone.radius,zone.itemId)){
   const id=`revealed:${zone.team}:${zone.itemId}`,previous=active(g,target,id);
   if((previous?.until??0)<g.time+1)status(g,target,id,i,{duration:1,revealed:true,revealedTeam:zone.team});
  }
  if(zone.type==='distiller'){const target=enemies(g,h,zone,zone.radius).find(e=>e.kind==='hero');if(target){dot(g,target,i,v(i,'duration'),v(i,'soul_damage_amount'),h);zone.until=g.time;}}
  if(zone.type==='itemSmoke'){
   if(!alive(h)||!statuses(g,h).some(s=>s.smoked&&s.smokeCastId===zone.castId)){zone.until=g.time;continue;}
   for(const ally of alliesForSmoke(g,h,v(i,'secondary_application_radius')))if(!zone.hit.includes(ally.id)){
    zone.hit.push(ally.id);status(g,ally,'itemBuff:'+i.id,i,{positive:true,duration:zone.until-g.time,invisible:true,smoked:true,smokeCastId:zone.castId,movePercent:v(i,'bonus_movement_speed'),breakRadius:v(i,'visibility_radius')});
   }
  }
 }
 g.itemZones=(g.itemZones||[]).filter(z=>z.until>g.time);
}
function alliesForSmoke(g,h,radius){return C.allies(g,h,radius).filter(u=>u.kind==='hero'||u.ownerId);}
export function regenerate(g,h,amount){return heal(g,h,amount,h,true);}
export function creepBounty(g,h,target){const dice=passive(g,h).find(e=>e.id==='weighted_dice'),roll=dice?Math.max(...Array.from({length:v(dice.item,'roll_count',2)},()=>g._random())):g._random();return Math.floor((target.goldMin||0)+roll*((target.goldMax||target.goldMin||0)-(target.goldMin||0)+1));}
export function onDeath(g,h,killer){
 if(h.kind==='hero'){
  NeutralItems.neutralOnDeath(g,h,killer,g.entities.filter(alive).map(u=>[u,passive(g,u)]));
  h.itemChannel=null;h.forcedMotion=null;
  for(const e of Inventory.itemEntries(h,['inventory','backpack']))if(ITEM_BY_ID[e.id].killDrop)Inventory.dropItem(g,h,e.area,e.index,h,true);
  const urns=g.entities.filter(ally=>alive(ally)&&ally.kind==='hero'&&ally.team!==h.team).flatMap(ally=>passive(g,ally).filter(e=>['urn_of_shadows','spirit_vessel','essence_distiller'].includes(e.id)&&distance(ally,h)<=v(e.item,'soul_radius')).map(e=>({ally,e,distance:distance(ally,h)}))).sort((a,b)=>a.distance-b.distance);
  if(urns.length){const {e}=urns[0];e.meta.charges=(e.meta.charges||0)+v(e.item,e.meta.charges?'soul_additional_charges':'soul_initial_charge');}
  for(const ally of g.entities)if(alive(ally)&&ally.kind==='hero'&&ally.team!==h.team&&distance(ally,h)<=1400){
   for(const e of passive(g,ally))if(e.id==='desolator'){e.meta.bonusDamage=Math.min(v(e.item,'max_damage'),(e.meta.bonusDamage||0)+v(e.item,ally===killer?'bonus_damage_per_kill':'bonus_damage_per_assist'));C.refresh(g,ally);}
  }
 }
}
