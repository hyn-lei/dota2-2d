import { ITEM_BY_ID } from './item-data.js';
import * as Inventory from './inventory.js';
import * as Skills from './hero-runtime.js';
import { TREES, BASES } from './map-data.js';
import {refreshedHealth} from './armlet-runtime.js';
import {manaState,restoreManaRatio} from './mana-runtime.js';
import {building} from './building-types.js';
import {recordHeroContribution} from './hero-kills.js';
import {NEUTRAL_ABILITIES} from './unit-data.js';
export {building};

export const alive=e=>!!e&&!e.dead&&e.hp>0;
export const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
export const fighter=e=>['hero','creep','neutral','illusion','summon'].includes(e?.kind);
export const value=(item,names,fallback=0)=>{for(const name of (Array.isArray(names)?names:[names]))if(Number.isFinite(item?.values?.[name]))return item.values[name];return fallback;};
export const active=(g,e,id)=>{const s=e?.statuses?.[id];return s&&s.startedAt<=g.time&&s.until>g.time?s:null;};
export const hasFlag=(g,e,flag)=>Object.values(e?.statuses||{}).some(s=>s.startedAt<=g.time&&s.until>g.time&&s[flag]);
export const immune=(g,e)=>Skills.debuffImmune?.(g,e)||hasFlag(g,e,'debuffImmune');
export const invulnerable=(g,e)=>Skills.isInvulnerable(g,e)||hasFlag(g,e,'invulnerable');
export function consumeRoshanSpellBlock(g,target){
 if(!target.isRoshan||(target.roshanSpellBlockReadyAt??-Infinity)>g.time)return false;
 target.roshanSpellBlockReadyAt=g.time+Number(NEUTRAL_ABILITIES.roshan_spell_block.cooldown);
 return true;
}
export const status=(g,e,id,item,fields={})=>{
 const old=active(g,e,id);if(fields.itemPotency!==undefined&&old?.itemPotency>fields.itemPotency)return old;
 return Skills.addStatus(g,e,id,{name:item.name,description:item.description||'',icon:item.icon||'relic',duration:value(item,'duration',6),itemId:item.id,...fields});
};
export function dispel(g,e,strong=false){
 if(Skills.applyDispel)return Skills.applyDispel(g,e,strong);
 for(const [id,s]of Object.entries(e.statuses||{}))if(!s.positive&&!s.undispellable&&(strong||!s.stunned))delete e.statuses[id];
}
export function stun(g,e,duration,h,pierces=false){
 if(Skills.applyStun)return Skills.applyStun(g,e,duration,h,pierces);
 if(immune(g,e)&&!pierces||invulnerable(g,e))return;
 status(g,e,'stun',{id:'stun',name:'眩晕'},{duration,stunned:true,sourceId:h.id});e.buffs.stunUntil=g.time+duration;Skills.interruptCast(g,e,false);
}
export function slow(g,e,item,duration,amount,source,extra={}){
 if(invulnerable(g,e)||immune(g,e)&&!extra.piercesDebuffImmunity)return;
 const old=active(g,e,'itemSlow:'+item.id);if(extra.itemPotency!==undefined&&old?.itemPotency>extra.itemPotency)return old;
 return status(g,e,'itemSlow:'+item.id,item,{duration,slowPct:Math.abs(amount),sourceId:source?.id,...extra});
}
export function dot(g,e,item,duration,dps,source,type='magical',extra={}){
 if(invulnerable(g,e))return;
 return status(g,e,'itemDot:'+item.id,item,{duration,sourceId:source.id,tickDamage:dps*.25,tickInterval:.25,nextTick:g.time+.25,damageType:type,endTickInclusive:true,fullDamageTicks:true,...extra});
}
export function heal(g,e,amount,source,isRegen=false,area=false){
 if(building(e)&&!area&&(!isRegen||source!==e))return 0;
 const reduction=Object.values(e.statuses||{}).filter(s=>s.until>g.time).reduce((a,s)=>Math.max(a,s.healReduction||0),0);
 const received=Object.values(e.statuses||{}).filter(s=>s.until>g.time).reduce((a,s)=>a+(s.healReceivedAmp||0),0);
 const auraAmp=Object.values(source?.statuses||{}).filter(s=>s.until>g.time).reduce((n,s)=>n+(s.creatureHealAmp||0),0);
 const amp=isRegen?1:1+((source?.healAmp||0)+auraAmp)/100;
 let result=Math.max(0,amount*amp*(1-reduction/100)*(1+received/100));
 const theft=isRegen&&e.itemAura?.regenTheft;
 if(theft){const lost=result*theft.percent/100;result-=lost;const thief=g.entities.find(h=>h.id===theft.sourceId);if(theft.active&&alive(thief))thief.hp=Math.min(thief.maxHp,thief.hp+lost);}
 const before=e.hp;e.hp=Math.min(e.maxHp,e.hp+result);
 const healed=e.hp-before;
 if(healed>0&&!isRegen&&e.kind==='hero')recordHeroContribution(g,e,source,true);
 return healed;
}
export const healInArea=(g,e,amount,source,isRegen=false)=>heal(g,e,amount,source,isRegen,true);
export const canReceiveAreaHealing=e=>fighter(e)||building(e);
export function areaHealingRecipients(g,center,radius){
 return g.entities.filter(e=>alive(e)&&e.team===center.team&&canReceiveAreaHealing(e)&&distance(e,center)<=radius);
}
export function regen(g,e,item,duration,hpPerSec,manaPerSec,source,breakOnDamage=false,extra={}){
 return status(g,e,'itemRegen:'+item.id,item,{positive:true,duration,hpPerSec,manaPerSec,breakOnDamage,sourceId:source.id,...extra});
}
export function allies(g,h,radius,heroesOnly=false){return g.entities.filter(e=>alive(e)&&e.team===h.team&&(heroesOnly?e.kind==='hero':fighter(e))&&distance(e,h)<=radius);}
export function enemies(g,h,point,radius,structures=false){return g.entities.filter(e=>alive(e)&&e.team!==h.team&&(fighter(e)||(structures&&building(e)))&&!invulnerable(g,e)&&distance(e,point)<=radius+(e.radius||0));}
export function revealTargets(g,h,point,radius,itemId){
 const units=enemies(g,h,point,radius);
 if(itemId!=='gem')return units;
 return units.concat(g.entities.filter(e=>e.kind==='ward'&&alive(e)&&e.team!==h.team&&!invulnerable(g,e)&&distance(e,point)<=radius+(e.radius||0)));
}
export function equipped(g,h){
 if(!['hero','illusion'].includes(h.kind))return [];
 return Inventory.itemEntries(h,['inventory','tp','neutral','enchantment']).filter(e=>(e.meta.readyAt||0)<=g.time&&Inventory.canUseHeldItem(h,e.id,e.meta)).map(e=>({...e,item:effectiveItem(g,h,ITEM_BY_ID[e.id],e.meta)})).filter(e=>e.item);
}
export function itemPotency(h,result={}){
 const base=result.itemPotency??h.itemPotency??(h.kind==='illusion'?20:100);
 return base+(h.itemPotencyBonus??(h.neutralEnchantment==='enhancement_evolved'?20:0));
}
export function effectiveItem(g,h,item,meta={}){
 if(!item)return item;
 const values={...item.values};
 if(meta.curioBoost)for(const field of item.curioFields||[])values[field]*=1.3;
 return {...item,values};
}
export function attackItem(g,h,item,result={}){
 const values={...item.values},potency=itemPotency(h,result)/100;
 for(const field of item.potencyFields||[])values[field]*=potency;
 return {...item,values};
}
export function empowerSpell(g,h,target,item){
 if(!alive(target))return;
 if(target.team===h.team){heal(g,target,value(item,'bonus_heal'),h);status(g,target,'caduceusHaste',item,{positive:true,duration:value(item,'haste_duration'),movePercent:value(item,'haste')});}
 else {g.damage(target,value(item,'bonus_spell_damage'),h,'magical',{itemProc:true});slow(g,target,item,value(item,'slow_duration'),value(item,'slow'),h);}
}
export function refresh(g,h){
 if(!['hero','illusion'].includes(h.kind))return;
 const hp=h.hp/h.maxHp,mana=manaState(h),armletBonus=h.armletHealthBonus||0;g._refreshHero(h);
 h.hp=refreshedHealth(h,hp,armletBonus);restoreManaRatio(h,mana);
}
export function consume(g,h,entry,count=1){
 if(Inventory.consumeItemCharge)return Inventory.consumeItemCharge(g,h,entry.area,entry.index,count);
 entry.meta.charges=(entry.meta.charges||1)-count;
 if(entry.meta.charges<=0){h[entry.area][entry.index]=null;h[entry.area+'Meta'][entry.index]=null;}
 refresh(g,h);return {ok:true};
}
export function targetAt(g,h,point,team='enemy',types=['hero','creep','neutral','illusion','summon'],range=Infinity,allowInvulnerable=false){
 const candidates=g.entities.filter(e=>alive(e)&&types.includes(e.kind)&&(allowInvulnerable||!invulnerable(g,e))&&
  (team==='both'||(team==='ally'?e.team===h.team:e.team!==h.team))&&distance(e,point)<=Math.max(e.radius||24,90)&&distance(e,h)<=(typeof range==='function'?range(e):range)+(e.radius||24)&&g.canSee?.(h,e)!==false);
 return candidates.sort((a,b)=>distance(a,point)-distance(b,point))[0];
}
export function forceMove(g,e,to,duration=.5,source){
 const resistance=source?.team===e.team&&!immune(g,e)?(active(g,e,'itemDebuff:nullifier')?.allyForcedMovementResistance||0):0,factor=(1-resistance/100)*(1-(e.knockbackResistance||0)/100);
 if(factor!==1){to={x:e.x+(to.x-e.x)*factor,y:e.y+(to.y-e.y)*factor};}
 e.forcedMotion={from:{x:e.x,y:e.y},to:g.navigation.nearestWalkable(to),startedAt:g.time,until:g.time+duration};
 e.destination=null;e.navPath=null;e.recallTimer=0;Skills.interruptCast(g,e,false);
}
export function teleport(g,h,point){Object.assign(h,g.navigation.nearestWalkable(g._point(point.x,point.y)));h.navPath=null;h.destination=null;h.targetId=null;h.explicitTarget=null;h.recallTimer=0;}
export function allTrees(g){return [...TREES.flatMap((t,index)=>g.cutTrees?.has(index)?[]:[{...t,treeIndex:index}]),...(g.plantedTrees||[]).filter(t=>t.until>g.time)];}
export function treeAt(g,point,radius=120){return allTrees(g).filter(t=>distance(t,point)<=radius).sort((a,b)=>distance(a,point)-distance(b,point))[0];}
export function rebuildTrees(g){
 g.navigation.updateTrees?.(allTrees(g),g.entities.filter(building));
 for(const e of g.entities)e.navPath=null;
}
export function cutTrees(g,trees){
 if(!trees.length)return;
 const plantedIds=new Set();
 for(const tree of trees){
  if(tree.treeIndex!==undefined){g.cutTrees||=new Map();g.cutTrees.set(tree.treeIndex,g.time+180);}
  else plantedIds.add(tree.id);
  g._effect('burst',tree.x,tree.y,{radius:45,color:'#a1b873',life:.4});
 }
 if(plantedIds.size)g.plantedTrees=(g.plantedTrees||[]).filter(t=>!plantedIds.has(t.id));
 rebuildTrees(g);
}
export function cutTree(g,tree){cutTrees(g,[tree]);}
export function plantTree(g,point){g.plantedTrees||=[];g.plantedTrees.push({id:g._id('tree'),x:point.x,y:point.y,until:g.time+20});rebuildTrees(g);}
export {createIllusions as illusion} from './illusions.js';
export function baseNearby(h){return distance(h,BASES[h.team])<1200;}
