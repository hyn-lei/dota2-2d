import {readFileSync} from 'node:fs';
import {Game} from '../src/engine.js';
import {heroNetWorth} from '../src/hero-kills.js';
import {isLaneCreep} from '../src/deny-runtime.js';
import {laneFor,validateMatchDraft} from '../src/bot-draft.js';

const [difficulty='nightmare',duration='20',seedArg='42',draftPath,swapArg,...extra]=process.argv.slice(2);
const seconds=Number(duration);
const seed=Number(seedArg);
const swappedDraft=swapArg==='--swap-draft';
if(!['nightmare','hell'].includes(difficulty)||!Number.isFinite(seconds)||seconds<=0||
 !Number.isInteger(seed)||seed<0||seed>0xffffffff||extra.length||swapArg&&(!draftPath||!swappedDraft)){
 throw Error('Usage: node tests/bot-comparison-sample.mjs <nightmare|hell> <seconds> <seed> [draft.json [--swap-draft]]');
}
let draft=null;
if(draftPath){
 const savedDraft=JSON.parse(readFileSync(draftPath,'utf8').replace(/^\uFEFF/,''));
 validateMatchDraft(savedDraft,[]);
 const ids=[...savedDraft.allies,...savedDraft.enemies].map(hero=>hero.heroId);
 if(new Set(ids).size!==10)throw Error('A comparison draft requires ten different heroes');
 draft=swappedDraft?{
  allies:savedDraft.enemies.map(hero=>({...hero,lane:laneFor(hero.role,0)})),
  enemies:savedDraft.allies.map(hero=>({...hero,lane:laneFor(hero.role,1)}))
 }:savedDraft;
}
class AllBotGame extends Game {
 _makeHero(heroId,team,lane,isPlayer,index){
  const hero=super._makeHero(heroId,team,lane,false,index);
  // Keep the engine's default selection without starting that hero as a human.
  if(isPlayer)this.controlledHeroId=hero.id;
  return hero;
 }
}
const game=new AllBotGame({hero:draft?.allies[0]?.heroId||'weaver',seed,difficulty,draft});

const heroes=game.entities.filter(unit=>unit.kind==='hero'),goals=[],events=[],checkpoints=[];
const teamProfiles={radiant:'normal',dire:difficulty};
const initial=heroes.map(hero=>({id:hero.id,hero:hero.heroId,team:hero.team,lane:hero.lane,role:hero.draftRole,
 controller:hero.controller,profile:hero.team===1?teamProfiles.dire:teamProfiles.radiant,
 gold:hero.gold,hp:hero.maxHp,mana:hero.maxMana,damage:hero.damage,armor:hero.armor,
 level:hero.level,xp:hero.xp,abilityLevels:[...hero.abilityLevels],skillPoints:hero.skillPoints,
 items:hero.inventory.filter(Boolean),teleports:hero.tp.filter(Boolean),
 teleportCharges:hero.tpMeta.filter(Boolean).reduce((total,entry)=>total+entry.charges,0),
 controlledUnits:game.entities.filter(unit=>unit.kind==='summon'&&unit.ownerId===hero.id)
  .map(unit=>({unit:unit.unitId,manualControl:unit.manualControl,abilityLevelBonus:unit.abilityLevelBonus}))}));
const previousGoals=new Map();
const channels=new Map();
const laneLastHits=new Map();
const time=()=>Math.round(game.time*100)/100;

function captureCheckpoint(){
 const wealth=heroNetWorth(game,heroes);
 return {
  time:time(),
  score:[...game.score],
  heroes:heroes.map(hero=>({id:hero.id,lastHits:hero.lastHits,laneLastHits:laneLastHits.get(hero.id)||0,
   denies:hero.denies||0,kills:hero.kills,assists:hero.assists,deaths:hero.deaths,level:hero.level,xp:Math.round(hero.xp),
   gold:Math.round(hero.gold),netWorth:Math.round(wealth.get(hero.id)),shopSpent:hero.botShop?.spent||0,
   inventory:hero.inventory.filter(Boolean)}))
 };
}

const kill=game._kill.bind(game);
game._kill=(target,source)=>{
 const wasAlive=!target.dead,owner=game._combatOwner(source);
 kill(target,source);
 if(!wasAlive||!target.dead)return;
 if(isLaneCreep(target)&&owner?.kind==='hero'&&owner.team!==target.team){
  laneLastHits.set(owner.id,(laneLastHits.get(owner.id)||0)+1);
 }
 if(['tower','barracks','ancient'].includes(target.kind)||target.isRoshan||target.isTormentor){
  events.push({time:time(),type:target.isRoshan?'roshan':target.isTormentor?'tormentor':target.kind,
   objective:target.id,lane:target.lane,team:target.team,killer:owner?.id??null,
   killerTeam:owner?.team??null,denied:owner?.team===target.team,tier:target.tier,barracksType:target.barracksType});
 }
};

checkpoints.push(captureCheckpoint());
let nextCheckpoint=300;
while(game.status==='playing'&&game.time<seconds-1e-7){
 const pendingObjectives=game.worldObjectives.filter(o=>Boolean(o.rune)||o.objectiveType==='wisdom').map(o=>({
  site:o,rune:o.rune,collectedPeriod:o.collectedPeriod,runePeriod:o.runePeriod
 }));
 game.step(Math.min(.05,seconds-game.time));
 for(const {site,rune,collectedPeriod,runePeriod} of pendingObjectives){
  const runePicked=rune&&!site.rune&&site.runePeriod===runePeriod;
  if(runePicked||site.collectedPeriod!==collectedPeriod){
   events.push({time:time(),type:site.objectiveType,objective:site.id,rune});
  }
 }
 for(const hero of heroes){
  const current=hero.channel||hero.freezingField||hero.itemChannel;
  const old=channels.get(hero.id);
  if(old&&old!==current){
   events.push({time:time(),type:'channel-ended',hero:hero.id,kind:old.kind,
    scheduledEnd:old.until,endedEarly:game.time+.05<old.until});
   channels.delete(hero.id);
  }
  if(current&&current!==old){
   events.push({time:time(),type:'channel-started',hero:hero.id,kind:current.kind,scheduledEnd:current.until});
   channels.set(hero.id,current);
  }
  const state=hero.botState;
  const goal=state?.objectiveKey||null;
  const mode=state?.mode;
  const previous=previousGoals.get(hero.id);
  if(goal===(previous?.goal??null)&&(!goal||mode===previous.mode))continue;
  if(goal)previousGoals.set(hero.id,{goal,mode});
  else previousGoals.delete(hero.id);
  goals.push({time:time(),hero:hero.id,mode,goal,objective:state?.objectiveId??null});
 }
 if(game.time+1e-7>=nextCheckpoint){checkpoints.push(captureCheckpoint());nextCheckpoint+=300;}
}
const final=captureCheckpoint();
if(checkpoints.at(-1).time!==final.time)checkpoints.push(final);
console.log(JSON.stringify({scope:'local',patch:'7.42',difficulty,seed,fixedDraft:Boolean(draft),swappedDraft,teamProfiles,humanInputs:false,
 requestedSeconds:seconds,seconds:time(),initial,goals,events,checkpoints,score:game.score,winner:game.winner??null,status:game.status,
 completed:events.some(event=>event.type==='ancient'),heroes:final.heroes},null,2));
