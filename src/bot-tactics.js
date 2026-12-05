import {BASES} from './map-data.js';
import * as Items from './item-runtime.js';
import * as Skills from './hero-runtime.js';
import {botProfile} from './bot-difficulty.js';
import {BOT_DRAFT_PROFILES} from './bot-draft.js';
import {teamCanSeePoint,unitVisionRange} from './vision.js';
import {assignCampTask} from './bot-camp-tasks.js';

const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const alive=e=>e&&!e.dead&&e.hp>0;
const fighter=kind=>['hero','creep','neutral','illusion','summon'].includes(kind);
const building=kind=>['tower','barracks','ancient','fountain','filler'].includes(kind);
const automated=h=>!h.isPlayer&&!h.isHuman&&h.aiTimer!==Infinity;
const worlds=new WeakMap();
export function resetTacticalWorld(game){worlds.delete(game);}

export function fightingPower(g,h,s=g.combatStats(h)){
  return (s.damage/Math.max(.25,s.attackInterval)+(h.level||1)*5)*(h.hp/h.maxHp+.25);
}
function combatSnapshot(g,world,h){
  if(!world.combat.has(h.id))world.combat.set(h.id,g.combatStats(h));
  return world.combat.get(h.id);
}
const tacticalPower=(g,world,h)=>fightingPower(g,h,combatSnapshot(g,world,h));
function sight(g,e){
  if(e.kind==='ward'||e.providesVision)return unitVisionRange(g,e);
  const night=g.time%600>=300;
  return night?(e.visionNight??e.nightVision??800):(e.visionDay??e.dayVision??1800);
}
function observeHero(g,world,e,team){
  // Keep the attributes and position from this observation. A hidden hero's
  // live coordinates or health must not leak through the shared cached view.
  combatSnapshot(g,world,e);
  const channel=e.itemChannel;
  const publicLanding=channel?.kind==='teleport'&&channel.point&&
    teamCanSeePoint(g,team,channel.point);
  return {...e,itemChannel:channel?.kind==='teleport'?(publicLanding?
    {...channel,point:{...channel.point},origin:{...channel.origin}}:undefined):channel};
}
function teleportEntry(g,h){
  const index=h.tp?.indexOf('tpscroll')??-1;
  if(index<0)return null;
  const e=Items.itemState(g,h,index,'tp');
  return e.active&&e.cooldown<=0&&e.ready<=0&&h.mana>=e.item.mana?e:null;
}
function landingTargets(g,h,world,goal){
  // Permanent stat bonuses (such as a consumed Moon Shard) have no item ID.
  const boots=Items.statItems(g,h).find(e=>e.id==='travel_boots'||e.id==='travel_boots_2');
  return [...world.teams[h.team].buildings,...(boots?world.teams[h.team].units.filter(e=>e!==h&&(boots.id==='travel_boots_2'||e.kind!=='hero')):[])]
    .filter(e=>alive(e)&&distance(e,goal)<2400&&e.hp/e.maxHp>.22)
    .sort((a,b)=>distance(a,goal)-distance(b,goal));
}
function routeCost(g,h,world,goal){
  const speed=Math.max(100,combatSnapshot(g,world,h).speed),walk=distance(h,goal)/speed;
  if(!teleportEntry(g,h))return walk;
  const target=landingTargets(g,h,world,goal)[0];
  return target?Math.min(walk,3+distance(target,goal)/speed):walk;
}

export const isMapCollection=plan=>['collect','scout-rune'].includes(plan?.mode);

function allocateMapObjectives(g,world,team,available,plans,previous){
  if(g.time<356||!available.size)return;
  const view=world.teams[team],nextPower=Math.max(360,Math.ceil((g.time+1e-7)/120)*120);
  const master=[...available].some(h=>botProfile(g,h).master);
  const objectives=[];
  for(const site of g.worldObjectives){
    if(site.objectiveType==='powerRune'){
      const visible=teamCanSeePoint(g,team,site);
      if(visible&&site.rune)objectives.push({site,mode:'collect',limit:8,weight:0});
      else if(master&&nextPower-g.time<=4)objectives.push({site,mode:'scout-rune',limit:5,weight:3});
    }else if(site.objectiveType==='wisdom'&&Math.floor(g.time/420)>=1&&
      teamCanSeePoint(g,team,site)&&site.collectedPeriod!==Math.floor(g.time/420)){
      objectives.push({site,mode:'collect',limit:7,weight:2});
    }
  }
  let selected=null,best=Infinity;
  for(const {site,mode,limit,weight} of objectives){
    const opponents=view.visibleHeroes.filter(e=>distance(e,site)<1150);
    const allies=view.heroes.filter(h=>h.hp/h.maxHp>.45&&distance(h,site)<1150);
    if(opponents.length>allies.length)continue;
    const key=`objective:${site.id}`;
    for(const h of available){
      const settings=botProfile(g,h),power=site.objectiveType==='powerRune';
      if(settings.tier<2||mode==='scout-rune'&&!settings.master||h.retreating||h.hp/h.maxHp<.56||
        h.channel||h.castPhase||h.itemChannel||h.botShop?.needsShop)continue;
      const eta=distance(h,site)/Math.max(100,combatSnapshot(g,world,h).speed);
      const preferred=power?h.draftRole==='mid':['roamer','support'].includes(h.draftRole);
      const score=eta+weight+(preferred?-1.2:0)-(previous.get(h.id)?.key===key?1.2:0);
      if(eta>limit||score>=best)continue;
      best=score;selected={h,key,mode,objectiveId:site.id,goal:{x:site.x,y:site.y}};
    }
  }
  if(selected){const {h,...plan}=selected;plans.set(h.id,plan);available.delete(h);}
}

function defensePoint(t){
  const base=BASES[t.team],d=distance(t,base)||1;
  return {x:t.x+(base.x-t.x)/d*260,y:t.y+(base.y-t.y)/d*260};
}
function requests(g,world,team){
  const view=world.teams[team],enemies=view.visibleFighters,enemyHeroes=view.visibleHeroes,objectives=[];
  const master=view.bots.some(h=>botProfile(g,h).master);
  const approaching=(e,t,radius)=>distance(e,t)<radius||master&&e.itemChannel?.kind==='teleport'&&
    e.itemChannel.until>g.time&&distance(e.itemChannel.point,t)<radius;
  for(const t of view.buildings)if(['tower','barracks','ancient'].includes(t.kind)){
    const threats=enemies.filter(e=>approaching(e,t,Math.max(800,(t.range||0)+180)));
    const heroes=threats.filter(e=>e.kind==='hero');
    if(!heroes.length&&threats.length<3)continue;
    const base=t.kind==='ancient'||t.kind==='barracks'||t.tier>=3;
    objectives.push({key:`defend:${t.id}`,mode:'defend',objectiveId:t.id,lane:t.lane,goal:defensePoint(t),
      score:(base?15000:10000)+heroes.length*500+(1-t.hp/t.maxHp)*1000+threats.length*100,
      demand:base?(t.hp/t.maxHp<.35||heroes.length>=3||threats.length>=7?5:Math.min(5,Math.max(3,heroes.length+1))):Math.min(4,Math.max(1,heroes.length+1)),
      critical:base,threats});
  }
  // Combat around an already defended structure is the same task, not a
  // second opportunity to recruit another group of helpers.
  const engaged=new Set(objectives.flatMap(o=>o.threats.filter(e=>e.kind==='hero').map(e=>e.id)));
  for(const ally of view.heroes){
    const enemy=enemyHeroes.find(e=>distance(e,ally)<1400&&
      (ally.targetId===e.id||e.targetId===ally.id||(ally.lastDamageAt??-Infinity)>g.time-3&&distance(e,ally)<900));
    if(!enemy||engaged.has(enemy.id))continue;
    const opponents=enemyHeroes.filter(e=>distance(e,enemy)<1500);
    for(const e of opponents)engaged.add(e.id);
    // Support real or forming fights, but do not drag a team into the enemy fountain.
    if(world.teams[1-team].buildings.some(t=>t.kind==='fountain'&&distance(t,enemy)<1200))continue;
    objectives.push({key:`assist:${enemy.id}`,mode:'assist',objectiveId:enemy.id,goal:{x:enemy.x,y:enemy.y},
      score:3500+opponents.length*170+(1-ally.hp/ally.maxHp)*250,
      demand:Math.min(4,Math.max(2,opponents.length+1)),critical:false,threats:opponents});
  }
  if(g.time>120)for(const t of world.teams[1-team].buildings)if(['tower','barracks','ancient'].includes(t.kind)&&!g.isProtected(t)&&
    view.units.some(c=>c.kind==='creep'&&distance(c,t)<850)){
    const wave=view.units.filter(c=>c.kind==='creep'&&distance(c,t)<850);
    if(master&&wave.reduce((n,c)=>n+c.hp,0)<Math.max(250,combatSnapshot(g,world,t).damage*3))continue;
    const defenders=master?enemyHeroes.filter(e=>approaching(e,t,1800)):[];
    const demand=master?Math.min(3,Math.max(2,defenders.length+1)):3;
    if(master&&defenders.length){
      const force=view.heroes.filter(h=>!h.retreating&&h.hp/h.maxHp>.42&&distance(h,t)<4800)
        .map(h=>tacticalPower(g,world,h)).sort((a,b)=>b-a).slice(0,demand).reduce((n,p)=>n+p,0);
      if(force<defenders.reduce((n,e)=>n+tacticalPower(g,world,e),0)*1.25)continue;
    }
    objectives.push({key:`push:${t.id}`,mode:'push',objectiveId:t.id,lane:t.lane,goal:{x:t.x,y:t.y},
      score:1600+(1-t.hp/t.maxHp)*250-(t.tier||0)*80-defenders.length*180,demand,critical:false,threats:defenders});
  }
  return objectives.sort((a,b)=>b.score-a.score||a.key.localeCompare(b.key));
}
function allocate(g,world,team,previous){
  const view=world.teams[team],available=new Set(view.bots),plans=new Map();
  const advanced=view.bots.some(h=>botProfile(g,h).advanced);
  const orders=requests(g,world,team),laneGuards=new Map();
  for(const request of orders)if(request.mode==='defend'&&!request.critical&&request.lane!=null){
    const guards=view.bots.filter(h=>h.lane===request.lane&&!laneGuards.has(h.id)&&!h.retreating&&h.hp/h.maxHp>.42&&
      !(h.itemChannel?.kind==='teleport'&&h.botState?.supportArrival?.key!==request.key))
      .map(h=>({h,eta:routeCost(g,h,world,request.goal)})).filter(c=>c.eta<28)
      .sort((a,b)=>a.eta-b.eta||a.h.id.localeCompare(b.h.id));
    if(guards.length)laneGuards.set(guards[0].h.id,request.key);
  }
  const canLeaveLane=(h,request)=>request.critical||!laneGuards.has(h.id)||laneGuards.get(h.id)===request.key;
  for(const request of orders){
    const participants=view.heroes.filter(h=>h.hp/h.maxHp>.3&&!h.retreating&&
      (distance(h,request.goal)<1500||h.botState?.supportArrival?.key===request.key&&h.botState.supportArrival.until>g.time));
    // Actual human participants occupy the same finite support budget. Being
    // nearby alone must not bind every automated hero to a temporary task.
    const humans=participants.filter(h=>!automated(h));
    const recruited=[];
    let used=humans.length,power=humans.reduce((n,h)=>n+tacticalPower(g,world,h),0);
    let needed=Math.max(0,request.demand-used);
    for(const h of participants)if(available.has(h)&&needed>0&&canLeaveLane(h,request)&&
      h.botState?.supportArrival?.key===request.key&&h.botState.supportArrival.until>g.time){
      plans.set(h.id,request);available.delete(h);recruited.push(h);needed--;used++;power+=tacticalPower(g,world,h);
    }
    const enemyPower=request.threats.filter(e=>e.kind==='hero').reduce((n,e)=>n+tacticalPower(g,world,e),0);
    const candidates=[...available].filter(h=>!h.retreating&&
      h.hp/h.maxHp>(distance(h,request.goal)<1500?.3:.42)&&
      (!h.itemChannel&&!h.channel&&!h.castPhase||distance(h,request.goal)<1500&&!h.itemChannel)&&
      (request.mode!=='push'||distance(h,request.goal)<4800)&&
      (request.critical||canLeaveLane(h,request)||distance(h,request.goal)<1500||!view.visibleHeroes.some(e=>e.targetId===h.id&&distance(h,e)<900)))
      .map(h=>{const eta=routeCost(g,h,world,request.goal),role=botProfile(g,h).advanced&&request.mode==='assist'?
        (['roamer','support'].includes(h.draftRole)?-3:h.draftRole==='carry'?3:0):0;
        const capable=botProfile(g,h).advanced&&request.mode==='defend'?
          Math.min(2,tacticalPower(g,world,h)/Math.max(1,enemyPower))*5+(BOT_DRAFT_PROFILES[h.heroId]?.frontline||0)*.6:0;
        return {h,eta,cost:eta+role-capable-(previous.get(h.id)?.key===request.key?3:0)+(h.botShop?.needsShop?4:0)};})
      .filter(c=>c.eta<(request.critical?38:request.mode==='assist'?20:28))
      .sort((a,b)=>a.cost-b.cost||a.h.id.localeCompare(b.h.id));
    const requiredPower=advanced?enemyPower*(request.mode==='push'?1.25:1.2):0;
    const budget=request.critical?5:advanced?4:request.demand;
    for(const {h} of candidates){
      if(used>=budget||needed<=0&&power>=requiredPower)break;
      plans.set(h.id,request);available.delete(h);recruited.push(h);needed--;used++;power+=tacticalPower(g,world,h);
    }
    // A higher-priority task may have consumed the heroes used by the initial
    // opportunity estimate. Commit a defended push only with its actual squad.
    if(request.mode==='push'&&power<requiredPower){
      for(const h of recruited){plans.delete(h.id);available.add(h);}
    }
  }
  allocateMapObjectives(g,world,team,available,plans,previous);
  assignCampTask(g,world,team,available,plans,previous);
  return plans;
}

// One shared observation/assignment pass for both teams every 200 ms. No full-map
// enemy hero knowledge: strategic requests need an allied unit's actual sight.
export function tacticalWorld(g){
  let world=worlds.get(g);
  if(world&&g.time>=world.at&&g.time<world.nextAt)return world;
  const previous=world;
  world={at:g.time,nextAt:g.time+.2,entities:new Map(),combat:new Map(),fighters:[],structures:[],neutralsByCamp:new Map(),teams:[0,1].map(()=>({heroes:[],bots:[],units:[],buildings:[],visionUnits:[]}))};
  for(const e of g.entities)if(alive(e)){
    world.entities.set(e.id,e);const kind=e.kind,view=world.teams[e.team];
    if(fighter(kind)){world.fighters.push(e);if(view)view.units.push(e);}
    if(kind==='neutral'&&e.team===2&&e.campId&&!e.isRoshan&&!e.isTormentor){
      if(!world.neutralsByCamp.has(e.campId))world.neutralsByCamp.set(e.campId,[]);
      world.neutralsByCamp.get(e.campId).push(e);
    }
    if(building(kind)){world.structures.push(e);if(view)view.buildings.push(e);}
    if(view&&(kind==='ward'||kind==='weaverBeetle'&&e.providesVision))view.visionUnits.push(e);
    if(kind==='hero'&&view){view.heroes.push(e);if(automated(e))view.bots.push(e);}
  }
  for(const team of [0,1]){
    const view=world.teams[team],observers=[...view.units,...view.buildings,...view.visionUnits];
    view.visibleFighters=world.teams[1-team].units.filter(e=>observers.some(a=>distance(a,e)<=sight(g,a)&&g.canSee(a,e)))
      .map(e=>e.kind==='hero'?observeHero(g,world,e,team):e);
    view.visibleHeroes=view.visibleFighters.filter(e=>e.kind==='hero'&&!Skills.isInvulnerable(g,e));
    view.plans=allocate(g,world,team,previous?.teams[team].plans||new Map());
  }
  worlds.set(g,world);return world;
}

export function tacticalPlan(g,h){return tacticalWorld(g).teams[h.team].plans.get(h.id);}

export function trySupportTeleport(g,h,plan,ctx){
  if(!plan||!['defend','assist'].includes(plan.mode)||distance(h,plan.goal)<1800||
    Skills.isStunned(g,h)||Skills.isRooted(g,h)||ctx.enemyHeroes.some(e=>distance(e,h)<1100)||
    (h.lastDamageAt??-Infinity)>g.time-2||g.time<(h.botState.nextSupportTpAt||0))return false;
  const entry=teleportEntry(g,h);if(!entry)return false;
  h.botState.nextSupportTpAt=g.time+.8;
  const world=tacticalWorld(g),speed=Math.max(100,g.combatStats(h).speed),walk=distance(h,plan.goal)/speed;
  for(const target of landingTargets(g,h,world,plan.goal)){
    const landing=target.kind==='fountain'?target:{x:target.x+100,y:target.y+100};
    const duration=h.inventory.includes('travel_boots_2')?2:3;
    if(duration+distance(landing,plan.goal)/speed+3>=walk)continue;
    const enemies=world.teams[h.team].visibleHeroes.filter(e=>distance(e,landing)<1000);
    const allies=world.teams[h.team].heroes.filter(a=>distance(a,landing)<1500||
      a.itemChannel?.kind==='teleport'&&distance(a.itemChannel.point,landing)<1000);
    const alliedPower=allies.reduce((n,a)=>n+fightingPower(g,a),fightingPower(g,h));
    if(enemies.some(e=>distance(e,landing)<500)&&enemies.reduce((n,e)=>n+tacticalPower(g,world,e),0)>alliedPower*1.4)continue;
    if(Items.useItem(g,h,entry.index,target,'tp').ok){
      h.botState.supportArrival={key:plan.key,objectiveId:plan.objectiveId,until:g.time+duration+5};
      h.botState.mode=plan.mode;h.targetId=null;h.botState.targetId=null;return true;
    }
  }
  return false;
}

export function safeStandPoint(g,h,threat,padding=240){
  const radius=(threat.kind==='hero'?Math.max(850,threat.range+500):threat.range+padding)+(h.radius||24);
  let dx=h.x-threat.x,dy=h.y-threat.y;
  if(Math.hypot(dx,dy)<1){dx=BASES[h.team].x-threat.x;dy=BASES[h.team].y-threat.y;}
  const angle=Math.atan2(dy,dx),navigator=Skills.movementNavigator(g,h);
  let best=null,score=Infinity;
  for(const offset of [0,.35,-.35,.7,-.7,1.2,-1.2,Math.PI]){
    const p=navigator.nearestWalkable({x:threat.x+Math.cos(angle+offset)*radius,y:threat.y+Math.sin(angle+offset)*radius});
    if(distance(p,threat)<radius-60)continue;
    const cost=distance(h,p)+distance(p,BASES[h.team])*.08;
    if(cost<score){score=cost;best=p;}
  }
  return best||navigator.nearestWalkable(BASES[h.team]);
}
