import { WORLD, BASES, LANES, HEROES, ITEMS, TEAM_COLORS } from './data.js';
import { BUILDING_LAYOUT, CAMP_LAYOUT, TEAM_LANES, LANE_SPAWNS, MAP_OBJECTIVES } from './map-data.js';
import { calculateHeroStats, physicalDamageMultiplier, magicalDamageMultiplier, XP_TO_NEXT } from './hero-stats.js';
import { BUILDING_STATS, NEUTRAL_UNITS, CAMP_GROUPS, LANE_CREEPS, RULES, ROSHAN, NEUTRAL_ABILITIES, getFloodedCampGroup } from './unit-data.js';
import { Navigator } from './navigation.js';
import * as Progression from './progression.js';
import * as Skills from './hero-runtime.js';
import * as Weaver from './weaver-runtime.js';
import { talentStats } from './ability-data.js';
import * as Inventory from './inventory.js';
import * as ItemRuntime from './item-runtime.js';
import * as Courier from './courier.js';
import { attackVisualFields } from './combat-visuals.js';
import { launchAttack, tickAttacks, normalAttackWindup, isRangedAttack } from './attack-projectiles.js';
import * as Bots from './bot-ai.js';
import {normalizeDifficulty} from './bot-difficulty.js';
import {draftMatch,validateMatchDraft} from './bot-draft.js';
import {flagbearerAura} from './unit-auras.js';
import {armletHealthBonus} from './armlet-runtime.js';
import {CollisionWorld} from './collision.js';
import {obstaclePath} from './local-navigation.js';
import {ownsIllusion,weakIllusion,WEAK_ILLUSION_TARGET_RADIUS} from './illusions.js';
import {manaState,spendMana,restoreMana} from './mana-runtime.js';
import {disableDeveloperMode,tickDeveloperMode} from './developer-mode.js';
import * as Chen from './chen-runtime.js';
import * as Creatures from './neutral-runtime.js';
import * as WorldRuntime from './world-runtime.js';
import * as Denies from './deny-runtime.js';
import * as HeroKills from './hero-kills.js';
import {canSeeEntity,hasTeamTrueSight} from './vision.js';
import {illusion as createItemIllusions} from './item-common.js';
import {ownsControlledUnit,isControlledCreature,controlUnit,setCreatureOrder} from './controlled-units.js';

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const clamp = (n, low, high) => Math.max(low, Math.min(high, n));
const alive = e => !e.dead && e.hp > 0;
const building = e => ['tower','barracks','ancient','fountain','filler'].includes(e?.kind);
const fighter = e => ['hero','creep','neutral','summon','illusion'].includes(e?.kind);
const NEUTRAL_HOME=Object.fromEntries([
  ...['kobold','kobold_tunneler','kobold_taskmaster','forest_troll_berserker','forest_troll_high_priest','giant_wolf','alpha_wolf','ogre_mauler','ogre_magi','radigull','centaur_outrunner','centaur_khan','wildkin','enraged_wildkin','eimermole','eimermole_foreman'].map(id=>[id,0]),
  ...['gnoll_assassin','fel_beast','ghost','harpy_scout','harpy_storm','satyr_trickster','satyr_soulstealer','satyr_hellcaller','mud_golem','odobenus_footman','odobenus_frostmage','polar_furbolg_champion','polar_furbolg_ursa_warrior','dark_troll','dark_troll_warlord'].map(id=>[id,1]),
]);
export function coopAllyHeroIds(humans,options={}){
  return draftMatch({...options,humanHeroIds:humans.map(h=>h.heroId)}).allies.slice(humans.length).map(h=>h.heroId);
}

/** Deterministic game state. Positions use Source world units; time is real seconds. */
export class Game {
  constructor({ hero = 'juggernaut', difficulty = 'normal', seed = 42, humanHeroes = null, fillWithAI = false, draft = null, draftHistory = [] } = {}) {
    this.time = 0;
    this.status = 'playing';
    this.paused = false;
    this.winner = null;
    this.score = [0, 0];
    this.entities = [];
    this.effects = [];
    this.pendingSpells = [];
    WorldRuntime.initializeWorld(this);
    this.feed = [];
    this.wave = 0;
    this.nextWave = 0;
    this.difficulty = normalizeDifficulty(difficulty);
    this.seed = seed >>> 0;
    this.serial = 0;
    this.keyboard = { x:0, y:0 };
    this.grid = new Map();
    this.navigation=new Navigator(undefined,undefined,BUILDING_LAYOUT);
    this.collisions=new CollisionWorld();
    this.camps = CAMP_LAYOUT.map(c=>({...c, spawnCount:0, blocked:false, nextSpawn:60}));
    this.nextNeutralSpawn = 60;
    this.nextBuildingCheck=0;
    this.selectedId = null;
    if(typeof fillWithAI!=='boolean'||fillWithAI&&humanHeroes===null)throw new Error('AI 补位需要明确的联机真人名单');
    if(humanHeroes!==null&&(!Array.isArray(humanHeroes)||humanHeroes.length<(fillWithAI?1:5)||humanHeroes.length>5||humanHeroes.some(h=>!Object.hasOwn(HEROES,h?.heroId))||new Set(humanHeroes.map(h=>h.heroId)).size!==humanHeroes.length))throw new Error('联机真人名单或英雄选择无效');
    this.heroChoice = humanHeroes?.[0].heroId || (HEROES[hero] ? hero : 'juggernaut');
    const humanIds=humanHeroes?humanHeroes.map(h=>h.heroId):[this.heroChoice];
    const lineup=draft??draftMatch({humanHeroIds:humanIds,seed:this.seed,history:draftHistory});
    validateMatchDraft(lineup,humanIds);
    const spawn=(entry,team,isPlayer,index)=>{
      const h=this._makeHero(entry.heroId,team,entry.lane,isPlayer,index);h.draftRole=entry.role;return h;
    };
    if(humanHeroes){
      humanHeroes.forEach((member,i)=>{const h=spawn(lineup.allies[i],0,true,i);Object.assign(h,{isHuman:true,controller:'human',clientId:member.clientId,playerName:member.name,movementInput:{x:0,y:0}});});
      if(fillWithAI)lineup.allies.slice(humanHeroes.length).forEach((entry,index)=>{
        const slot=humanHeroes.length+index,h=spawn(entry,0,false,slot);
        Object.assign(h,{isHuman:false,controller:'ai',aiDifficulty:'hard',playerName:'困难 AI'});
      });
    }else{
      lineup.allies.forEach((entry,i)=>spawn(entry,0,i===0,i));
    }
    lineup.enemies.forEach((entry,i)=>spawn(entry,1,false,i));
    for(const h of [...this.entities])if(h.kind==='hero')Courier.ensureCourier(this,h);
    for (const layout of BUILDING_LAYOUT) {
      const key=layout.kind==='tower'?`tower${layout.tier}`:layout.kind==='barracks'?`barracks${layout.barracksType==='melee'?'Melee':'Ranged'}`:layout.kind;
      const stats=BUILDING_STATS[key];
      this.entities.push(this._unit(layout.kind,layout.team,layout.x,layout.y,{
        ...layout,...stats,id:this._id(layout.kind),baseArmor:stats.armor,
        selectionRadius:stats.radius,radius:Math.max(...layout.bounds)/2,
        name:layout.kind==='tower'?`${['天辉','夜魇'][layout.team]} ${layout.tier===4?'基地': ['上路','中路','下路'][layout.lane]} ${layout.tier} 塔`:stats.name
      }));
    }
    this.selectedId=this.player.id;
    this._buildingArmor();
    this.roshanPit=1;
    this.roshanRespawnAt=0;
    this._spawnRoshan();
    this.collisions.rebuild(this.entities,this.time);
    for(const h of this.entities)if(h.kind==='hero')this._placeHero(h);
    for(const h of [...this.entities])if(h.heroId==='chen')Chen.spawnZealot(this,h);
    for(const h of this.entities)if(h.kind==='hero')Weaver.initializeHistory(this,h);
  }

  get player() { return this._commandActor||(this.controlledHeroId&&this.entities.find(e => e.id===this.controlledHeroId))||this.entities.find(e => e.isPlayer); }
  canControl(unit){return unit?.id===this.player?.id||ownsControlledUnit(this.player,unit);}
  get controlledUnit(){return this.canControl(this.selected)&&alive(this.selected)?this.selected:this.player;}
  unitCommand(id,action,args=[]){
    const actor=this.player,unit=this.entities.find(e=>e.id===id),allowed=['moveTo','setMovement','attackTarget','cast','castExtra','toggleAutocast','useItem','recall','stop'];
    if(!ownsControlledUnit(actor,unit)||!alive(unit))return {ok:false,reason:'只能操控自己的存活单位'};
    if(!allowed.includes(action)||!Array.isArray(args))return {ok:false,reason:'无效的幻象指令'};
    if(weakIllusion(unit)&&['cast','castExtra','toggleAutocast','useItem','recall'].includes(action))return {ok:false,reason:'弱幻象只能攻击，不能施放主动技能或使用物品'};
    if(isControlledCreature(unit)&&['useItem','recall','castExtra'].includes(action))return {ok:false,reason:'受控生物不能使用英雄装备或回城卷轴'};
    const check=this._canAct(unit);if(!check.ok)return check;
    const previous=this._commandActor,keyboard=this.keyboard;this._commandActor=unit;
    try{
      unit.manualControl=true;
      if(action==='stop'){Skills.interruptCast(this,unit,false,{finishItemTurn:true});Object.assign(unit,{destination:null,explicitTarget:null,targetId:null,navPath:null,attackPhase:null,movementInput:{x:0,y:0}});setCreatureOrder(unit,'hold');return {ok:true};}
      const values=[...args];if(['cast','castExtra','useItem'].includes(action)&&values[1]?.self)values[1]=unit;
      const result=this[action](...values);return result??{ok:true};
    }finally{this._commandActor=previous;this.keyboard=keyboard;}
  }
  get selected() {
    const unit=this.entities.find(e=>e.id===this.selectedId),player=this.player;
    return unit&&this.canSee(player,unit)&&!(ownsControlledUnit(player,unit)&&!alive(unit))?unit:player;
  }
  get courier() { return Courier.ensureCourier(this,this.player); }
  courierCommand(command) { return Courier.courierCommand(this,this.player,command); }
  buyWithCourier(id) { return Courier.buyWithCourier(this,this.player,id); }
  selectEntity(id) { if(this.entities.some(e=>e.id===id&&this.canSee(this.player,e))){for(const selectedId of this.selectedIds||[this.controlledUnit?.id]){const previous=this.entities.find(e=>e.id===selectedId);if(previous&&id!==selectedId&&this.canControl(previous))this.clearMovement(previous);}this.selectedId=id;this.selectedIds=[id];} }
  selectControlledGroup(includeHero=true){const units=this.entities.filter(e=>alive(e)&&this.canControl(e)&&(includeHero||e.id!==this.player.id));if(!units.length)return;this.selectEntity(units[0].id);this.selectedIds=units.map(e=>e.id);}
  stop(){const h=this.player;if(!this._canAct(h).ok)return {ok:false,reason:'当前无法操作'};Skills.interruptCast(this,h,false,{finishItemTurn:true});Object.assign(h,{destination:null,explicitTarget:null,targetId:null,navPath:null,movementInput:{x:0,y:0}});this.clearMovement(h);return {ok:true};}

  _id(prefix) { return `${prefix}-${++this.serial}`; }

  _random() {
    this.seed = (Math.imul(1664525, this.seed) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  _unit(kind, team, x, y, stats = {}) {
    const unit = {
      id:this._id(kind), kind, team, x, y, hp:100, maxHp:100, radius:18,
      damage:20, range:60, speed:150, armor:0, attackCooldown:0,
      attackInterval:1, attackFlash:0, dead:false, moving:false, angle:team ? 2.5 : -.6,
      targetId:null, destination:null, magicResistance:0, hpRegen:0, buffs:{}, statuses:{}, ...stats
    };
    unit.hp = unit.maxHp;
    if(!building(unit))unit.collisionRadius=stats.collisionRadius??unit.radius;
    return unit;
  }

  _makeHero(heroId, team, lane, isPlayer, index) {
    const data = HEROES[heroId], base = BASES[team], stats=calculateHeroStats(heroId,1,[]);
    const h = this._unit('hero', team, base.x + (index % 3 - 1) * 80, base.y + Math.floor(index / 3) * 80, {
      ...stats, heroId, name:data.name, isPlayer, controller:isPlayer?'human':'ai', lane, homeLane:lane, mana:stats.maxMana, radius:24,
      level:1, xp:0, xpNext:XP_TO_NEXT[1] || 230, gold:600, inventory:[], kills:0, deaths:0,
      assists:0, lastHits:0, cooldowns:[0,0,0,0], respawnTimer:0, recallTimer:0,
      buffs:{}, xMark:null, pathIndex:1, aiTimer:index * .05, retreating:false, lastDamagers:{}
    });
    Progression.initializeProgression(h);
    Inventory.ensureInventory(h);
    WorldRuntime.initializeNeutralHero(this,h);
    h.tp=['tpscroll'];h.tpMeta=[Inventory.createMeta(h,'tpscroll')];
    this._refreshHero(h);
    if(!isPlayer)Progression.autoLearn(h);
    this.entities.push(h);
    Weaver.initializeHistory(this,h);
    return h;
  }

  _placeHero(h,point=h){return this.collisions.place(h,point,this.navigation,{avoidFountains:true});}

  _refreshHero(h) {
    const hp=h.hp, mana=h.mana, oldHp=h.maxHp, oldMana=h.maxMana,temporary=manaState(h);
    const bonus={...talentStats(h.heroId,h.talents||[]),allAttributes:(h.attributeBonusLevel||0)*2};
    if(!h.dead&&h.statuses?.damageRune?.until>this.time){bonus.baseDamagePct=(bonus.baseDamagePct||0)+80;bonus.spellAmp=(bonus.spellAmp||0)+15;}
    const talentArea=bonus.spellAoE||0;delete bonus.spellAoE;
    bonus.strength=(bonus.strength||0)+(h.innateStrength||0);bonus.agility=(bonus.agility||0)+(h.innateAgility||0)+(h.trueshotAgility||0);
    const items=ItemRuntime.statItems(this,h);
    Object.assign(h,calculateHeroStats(h.heroId,h.level,[...items,{stats:bonus}],h));
    if(!h.dead&&h.statuses?.arcaneRune?.until>this.time){h.cooldownReduction=100-(100-h.cooldownReduction)*.75;h.manaCostReduction=100-(100-h.manaCostReduction)*.7;}
    if(h.creatureHpPct){h.creatureHpBonus=h.maxHp*h.creatureHpPct/100;h.maxHp+=h.creatureHpBonus;}
    h.spellAoE+=talentArea;
    h.maxMana+=temporary.capacity;
    if(items.some(i=>i.id==='armlet')||h.armletHealthBonus!==undefined)h.armletHealthBonus=armletHealthBonus(items);
    h.hp=h.dead?0:clamp(hp+h.maxHp-oldHp,1,h.maxHp);
    h.mana=clamp(mana+h.maxMana-oldMana,0,h.maxMana);
    if(weakIllusion(h)){h.mana=0;h.maxMana=0;}
    if(h.heroId==='chen')Chen.updateZealotGrowth(this,h);
  }

  setPaused(value) { this.paused = !!value; }
  neutralCraftState(hero=this.player){return WorldRuntime.neutralCraftState(this,hero);}
  craftNeutral(artifactId,enchantmentId){return WorldRuntime.craftNeutral(this,this.player,artifactId,enchantmentId);}
  useGlyph(){return WorldRuntime.useGlyph(this,this.player);}
  interactObjective(id){return WorldRuntime.interactObjective(this,this.player,id);}
  _summonHornWave(h){return WorldRuntime.hornWave(this,h);}
  _summonNeutralDemons(h,duration){return WorldRuntime.summonDemons(this,h,duration);}
  _spawnRuneIllusions(h){const units=createItemIllusions(this,h,2,75,35,h.range>300?300:200,{type:'weak',itemPotency:40});for(const unit of units)unit.itemPotency=40;return units;}

  skill(index,hero=this.player) { return isControlledCreature(hero)?Creatures.creatureSkill(hero,index):Skills.skillOf(hero,index); }
  combatStats(unit,target=null) {
    const stats=ItemRuntime.combatStats(this,unit,Skills.combatStats(this,unit,target),target);
    if(unit.statuses?.hasteRune?.until>this.time)stats.speed=550;
    if(unit.kind==='creep'){const aura=flagbearerAura(this,unit,this._flagSources||this.entities);if(aura)stats.magicResistance=1-(1-(stats.magicResistance||0))*(1-aura.magicResistance);}
    if(unit.kind==='creep'&&unit.pulledAt!=null)stats.speed*=1-.25*clamp((this.time-unit.pulledAt)/10,0,1);
    return Weaver.weaverMovementStats(this,unit,Creatures.creatureCombatStats(this,unit,stats));
  }
  extraAbilities(hero=this.player) { return Skills.extraAbilities(hero); }
  castExtra(id,point) { return Skills.castExtraAbility(this,this.player,id,point); }
  useItem(index,point,area='inventory') { const result=ItemRuntime.useItem(this,this.player,index,point,area);if(result?.ok&&!result.inventoryOnly&&!result.queued)WorldRuntime.breakRuneInvisibility(this,this.player);return result; }
  itemState(index,area='inventory',unit=this.player) { return ItemRuntime.itemState(this,unit,index,area); }
  blockTargetSpell(caster,target,spell) { return ItemRuntime.blockTargetSpell(this,caster,target,spell); }
  onSpellCast(hero,spell) { Weaver.breakShukuchiInvisibility(this,hero);WorldRuntime.breakRuneInvisibility(this,hero);ItemRuntime.onSpellCast(this,hero,spell); }
  onSpellTarget(hero,target,spell) { ItemRuntime.onSpellTarget(this,hero,target,spell); }
  onStatusExpired(unit,status) { Weaver.onWeaverStatusExpired(this,unit,status);ItemRuntime.expiredStatus(this,unit,status); }
  hasTrueSight(viewer,target) { return hasTeamTrueSight(this,viewer?.team,target); }
  canSee(viewer,target) { return canSeeEntity(this,viewer,target); }
  isStunned(unit) { return Skills.isStunned(this,unit); }
  isRooted(unit) { return Skills.isRooted(this,unit); }
  canLearnAbility(index,hero=this.player) { return Progression.canLearnAbility(hero,index); }
  learnAbility(index) { return this._learn('learnAbility',index); }
  learnTalent(index) { return this._learn('learnTalent',index); }
  learnAttributes() { return this._learn('learnAttributes'); }
  _learn(method,index) {
    if(this.paused||this.status!=='playing')return {ok:false,reason:'当前无法分配技能点'};
    const result=Progression[method](this.player,index);
    if(result.ok)this._refreshHero(this.player);
    return result;
  }

  _canAct(hero = this.player) {
    if (this.status !== 'playing') return { ok:false, reason:'对局已经结束' };
    if (this.paused) return { ok:false, reason:'游戏已暂停' };
    if (!hero || hero.dead) return { ok:false, reason:'阵亡期间无法操作' };
    return { ok:true };
  }

  moveTo(x, y) {
    const p = this.player;
    if (!this._canAct().ok || this._tauntSource(p) || !Number.isFinite(x) || !Number.isFinite(y)) return;
    if(p.chaosCharge){p.chaosCharge.steerPoint=this._point(x,y);return;}
    if(p.channel?.kind!=='multishot')Skills.interruptCast(this,p,true);
    p.recallTimer = 0;
    p.targetId = null;
    p.explicitTarget = null;
    p.pickupTargetId = null;
    p.destination = this.navigation.nearestWalkable(this._point(x,y));
    setCreatureOrder(p,'hold');
    p.navPath=null;
  }

  setMovement(x, y) {
    const length = Math.hypot(x, y);
    if (length && (!this._canAct().ok || this._tauntSource(this.player))) return;
    const input=length&&Number.isFinite(length)?{x:x/length,y:y/length}:{x:0,y:0};
    const order=this.player?.itemWindup;
    if(order?.heldMovement){
      if(input.x===order.heldMovement.x&&input.y===order.heldMovement.y)return;
      delete order.heldMovement;
    }
    this.keyboard=input;
    if(this.player)this.player.movementInput={...this.keyboard};
    if (length && this.player && !this.player.dead) {
      if(this.player.zealot){setCreatureOrder(this.player,'hold');this.player.destination=null;}
      if(!this.player.chaosCharge&&this.player.channel?.kind!=='multishot')Skills.interruptCast(this,this.player,true);
      this.player.recallTimer = 0;
      this.player.explicitTarget = null;
      this.player.targetId = null;
    }
  }

  clearMovement(hero){
    if(!hero)return;hero.movementInput={x:0,y:0};
    if(hero.itemWindup)delete hero.itemWindup.heldMovement;
    if(hero===this.player)this.keyboard={x:0,y:0};
  }

  attackTarget(id) {
    if (!this._canAct().ok || this._tauntSource(this.player)) return;
    const target = this.entities.find(e => e.id === id);
    if (!this.canAttackTarget(this.player,target)) return {ok:false,reason:'无效的攻击目标'};
    Skills.interruptCast(this,this.player,true);
    this.player.recallTimer = 0;
    this.player.destination = null;
    this.player.explicitTarget = id;
    this.player.targetId = id;
    setCreatureOrder(this.player,'attack');
    if(this.player.zealot)this.player.movementInput={x:0,y:0};
    this.player.navPath=null;
  }

  canDenyTarget(source,target,healthCheckedOnRelease=false) {
    const wardBlocksCamp=Denies.isPlacedWard(target,this.time)&&source?.team===target.team&&
      this.camps.some(camp=>WorldRuntime.insideCampSpawnBounds(target,WorldRuntime.campSpawnBounds(camp)));
    if(!Denies.canDenyTarget(source,target,this._combatOwner(source),wardBlocksCamp,healthCheckedOnRelease))return false;
    return !building(target)||!(target.attackImmune||this.isProtected(target)||Skills.isInvulnerable(this,target));
  }
  canAttackTarget(source,target) {
    return !!(source&&target&&alive(source)&&alive(target)&&this.canSee(source,target)&&
      (source.team!==target.team||this.canDenyTarget(source,target)));
  }

  _point(x, y) { return {x:clamp(x, 25, WORLD.width - 25), y:clamp(y, 25, WORLD.height - 25)}; }

  recall() {
    const check = this._canAct();
    if (!check.ok) return check;
    const p = this.player;
    if (this._tauntSource(p)) return {ok:false, reason:'嘲讽期间无法回城'};
    if(this.isStunned(p)||this.isRooted(p))return {ok:false,reason:'控制期间无法回城'};
    return this.useItem(0,BASES[p.team],'tp');
  }

  buy(itemId) { return this._buy(this.player, itemId); }
  purchaseQuote(itemId) { return Inventory.purchaseQuote(this,this.player,itemId); }
  moveItem(from,index,to,targetIndex) { return Inventory.moveItem(this,this.player,from,index,to,targetIndex); }
  sellItem(area,index) { return Inventory.sellItem(this,this.player,area,index); }
  collectStash() { return Inventory.collectStash(this,this.player); }
  queueItem(id,append=false) { return Inventory.queueItem(this,this.player,id,append); }
  clearQuickbuy() { if(this.paused||this.status!=='playing')return {ok:false,reason:'当前无法操作'};this.player.quickbuy=[];return {ok:true}; }
  buyQuick() { return Inventory.buyQuick(this,this.player); }
  setCombineLock(area,index,locked) { return Inventory.setCombineLock(this,this.player,area,index,locked); }
  disassembleItem(area,index) { return Inventory.disassembleItem(this,this.player,area,index); }
  dropItem(area,index,point) { return Inventory.dropItem(this,this.player,area,index,point); }
  pickupItem(id) { return Inventory.pickupItem(this,this.player,id); }
  pickupOrApproach(id){
    const target=this.entities.find(e=>e.id===id&&e.kind==='droppedItem'&&alive(e));
    if(!target)return {ok:false,reason:'物品已经不存在'};
    const result=this.pickupItem(id);if(result.ok)return result;
    if(this._canAct().ok&&distance(this.player,target)>250){this.moveTo(target.x,target.y);this.player.pickupTargetId=id;return {ok:true,approaching:true};}
    return result;
  }

  _buy(h, itemId) {
    return Inventory.buyItem(this,h,itemId);
  }

  isProtected(e) {
    if (!e || e.dead) return false;
    if (e.kind==='fountain') return true;
    const towers=this.entities.filter(u=>u.kind==='tower'&&u.team===e.team);
    if (e.kind==='tower'&&e.tier<4) return towers.some(u=>alive(u)&&u.lane===e.lane&&u.tier<e.tier);
    if (e.kind==='barracks') return towers.some(u=>alive(u)&&u.lane===e.lane&&u.tier<=3);
    if ((e.kind==='tower'&&e.tier===4)||e.kind==='filler') return towers.filter(u=>u.tier===3).every(alive);
    if (e.kind==='ancient') return towers.some(u=>alive(u)&&u.tier===4);
    return false;
  }

  _buildingArmor() {
    for(const t of this.entities) if(t.kind==='tower'&&t.tier===4)
      t.armor=t.baseArmor+4*this.entities.filter(b=>b.kind==='barracks'&&b.team===t.team&&alive(b)).length;
  }

  damage(target, amount, source, type='physical', options={}) {
    if (!target || !alive(target) || this.status !== 'playing' || !Number.isFinite(amount) || amount <= 0) return 0;
    if(options.deny||source?.team===target.team){
      if(!options.attack||!options.deny||!this.canDenyTarget(source,target,options.denyHealthChecked))return 0;
    }
    if (this.isProtected(target)||target.kind==='droppedItem') return 0;
    if(target.attackImmune&&options.attack)return 0;
    if(target.pipHealth||target.kind==='ward'||target.kind==='courier'){
      if(!options.attack||Skills.isInvulnerable(this,target))return 0;
      if(target.kind==='courier'&&!target.pipHealth){target.pipHealth=true;target.fragile=true;target.maxHp=2;target.hp=Math.min(2,target.hp);}
      const full=target.kind==='weaverBeetle'?source?.kind==='hero':source?.kind==='hero'||source?.isRoshan||['tower','fountain'].includes(source?.kind);
      const hits=full?(target.fragile&&!isRangedAttack(source)?2:1):.25;
      const dealt=Math.min(target.hp,hits);target.hp=Math.max(0,target.hp-hits);target.hitsRemaining=target.hp;if(!target.hp)this._kill(target,source);return dealt;
    }
    amount=ItemRuntime.outgoingDamage(this,source,amount,type,options,target);
    amount=Creatures.creatureOutgoingDamage(this,source,amount,options);
    amount=ItemRuntime.blockAttackDamage(this,target,amount,type,options);
    const stats=this.combatStats(target);
    const armor=stats.armor-(options.ignoreBaseArmor?(target.baseArmor??target.armor??0):0);
    let value = amount * (type==='pure'?1:type==='magical'?magicalDamageMultiplier(stats.magicResistance):physicalDamageMultiplier(armor*(1-(options.armorIgnorePct||0)/100)));
    if (building(target) && type==='physical' && source) {
      const attackType=source.attackType || (source.kind==='hero'?'hero':'basic');
      value *= attackType==='siege'?2.5:attackType==='hero'?.5:attackType==='pierce'?.35:.7;
    }
    if(type==='physical'&&['hero','illusion'].includes(target.kind)){
      if(source?.abilities?.includes('creep_irresolute'))value*=.75;
      if(source?.attackType==='pierce')value*=.5;
    }
    if(type==='physical'&&source?.attackType==='pierce'&&target.kind==='creep'&&!target.siege)value*=1.5;
    if(target.backdoorActive)value*=.5;
    value=Skills.fireShieldDamage(this,target,value,source,options,type);
    value=Skills.incomingDamage(this,target,value,source,type);
    value=Creatures.creatureIncomingDamage(this,target,value,type);
    value=ItemRuntime.incomingDamage(this,target,value,source,type,options);
    value*=Math.max(0,1+(target.incomingDamagePct||0)/100);
    value=Math.min(target.hp,value);
    if(options.deny&&target.backdoorActive&&building(target)){
      target.backdoorHealth=Math.max(target.hp,target.backdoorHealth??target.hp)-value;
    }
    target.hp = Math.max(0, target.hp - value);
    WorldRuntime.runeDamage(this,target,value);
    if(!options.reflected)WorldRuntime.tormentorDamage(this,target,value);
    Chen.chenDamage(this,target,value,source);
    Weaver.weaverDamage(this,target,value,source,type,options);
    ItemRuntime.afterDamage(this,target,value,source,type,options);
    if(target.kind==='neutral' && source && source.team!==2 && source.team!==target.team) this._aggroCamp(target.campId,source);
    if (target.kind === 'hero') {
      if(!target.itemChannel)target.recallTimer = 0;
      if(value>0)HeroKills.recordHeroContribution(this,target,source);
    }
    if (target.hp <= 0) this._kill(target, source);
    return value;
  }

  _combatOwner(source) { return source?.ownerId?this.entities.find(e=>e.kind==='hero'&&e.id===source.ownerId&&e.team===source.team)||source:source; }

  _kill(target, source) {
    if(target.dead)return;
    const denied=Denies.isLaneCreep(target)&&source?.team===target.team;
    const deniedControlled=Denies.isDeniableControlledCreature(target)&&source?.team===target.team;
    if(target.kind==='courier'){Courier.courierDied(this,target,source);return;}
    const heroRewards=target.kind==='hero'&&!(target.aegisUntil>this.time)
      ?HeroKills.heroDeathRewards(this,target,this._combatOwner(source)):null;
    target.dead = true;
    target.hp = 0;
    target.moving = false;
    target.targetId = null;
    target.destination = null;
    target.deathTime = this.time;
    Skills.onUnitKilled(this,target,source);
    ItemRuntime.onDeath(this,target,source);
    Chen.chenDeath(this,target);
    Creatures.creatureDeath(this,target,source);
    source=this._combatOwner(source);
    WorldRuntime.tormentorDeath(this,target,source);
    if(building(target))this.navigation.updateBuildings(this.entities.filter(building));
    for (const hero of this.entities) if (hero.xMark?.targetId===target.id || hero===target) hero.xMark=null;
    this._effect('burst', target.x, target.y, {radius:target.radius * 2.5, color:TEAM_COLORS[target.team]||'#cdb28b', life:.7});
    if (target.kind === 'hero') {
      if(target.aegisUntil>this.time){
        target.aegisUntil=0;target.reincarnating=true;target.reincarnationPoint={x:target.x,y:target.y};
        target.respawnTimer=5;target.recallTimer=0;target.buffs={};
        this._feed(`${target.name}将在不朽之守护中重生`,target.team);return;
      }
      target.deaths++;
      target.respawnTimer = [0,12,15,18,21,24,26,28,30,32,34,36,44,46,48,50,52,54,65,70,75,80,85,90,95,100,100,100,100,100,100][target.level];
      target.recallTimer = 0;
      target.explicitTarget = null;
      target.buffs = {};
      HeroKills.awardHeroDeath(this,target,heroRewards);
      this._feed(`${heroRewards?.killer?.name||source?.name||'军团'} 击败了 ${target.name}`, 1 - target.team);
    } else if(target.kind==='weaverBeetle'){
      if(source?.kind==='hero')source.gold+=ItemRuntime.creepBounty(this,source,target);
    } else if (target.kind === 'creep' || target.kind==='neutral'||target.kind==='summon'||target.dominatedBy) {
      if (denied&&source?.kind==='hero') {
        source.denies=(source.denies||0)+1;
        this._effect('text',target.x,target.y-60,{text:'反补',color:TEAM_COLORS[target.team],life:.8});
      } else if (!deniedControlled && source?.kind === 'hero') {
        source.lastHits++;
        const gold=ItemRuntime.creepBounty(this,source,target);
        source.gold += gold;
        if (source.isPlayer) this._effect('text', target.x, target.y - 60, {text:`+${gold}`, color:'#ead077', life:.8});
      }
      if(target.isRoshan){
        this.roshanDeaths=(this.roshanDeaths||0)+1;
        WorldRuntime.roshanDrops(this,target);
        this.roshanRespawnAt=this.time+Math.max(300,480-60*this.roshanDeaths)+this._random()*180;
        for(const h of this.entities)if(h.kind==='hero'&&h.team===source?.team)h.gold+=125;
        if(source?.kind==='hero'){source.aegisUntil=this.time+300;this._feed(`${source.name}击败肉山，获得不朽之守护`,source.team);}
      }
      if(target.unitId==='mud_golem'&&!target.ownerId){
        const camp={id:target.campId,x:target.campCenter.x,y:target.campCenter.y};
        for(const dx of [-35,35])this._makeNeutral('mud_golem_split',{x:target.x+dx,y:target.y},camp);
      }
    } else if (target.kind === 'tower') {
      const teamBounty=[0,75,100,125,150][target.tier];
      if(source?.team===target.team){
        for(const h of this.entities)if(h.kind==='hero')h.gold+=Math.floor(teamBounty/2);
        this._feed(`${target.name}已被反补`,target.team);
      }else{
        for(const h of this.entities)if(h.kind==='hero'&&h.team!==target.team)h.gold+=teamBounty;
        if(source?.kind==='hero')source.gold+=[0,100,125,150,175][target.tier];
        this._feed(`${target.name}已被摧毁`,1-target.team);
      }
    } else if(target.kind==='barracks') {
      const denied=source?.team===target.team;
      const teamBounty=target.barracksType==='melee'?125:100;
      for(const h of this.entities)if(h.kind==='hero'&&h.team!==target.team)h.gold+=teamBounty;
      if(!denied&&source?.kind==='hero')source.gold+=100;
      this._buildingArmor();
      const result=denied?'已被反补':'已摧毁';
      this._feed(`${target.team?'夜魇':'天辉'} ${['上路','中路','下路'][target.lane]}${target.barracksType==='melee'?'近战':'远程'}兵营${result}，该路兵线升级`,denied?target.team:1-target.team);
    } else if(target.kind==='filler') {
      if(source?.team===target.team)this._feed(`${target.name}已被反补`,target.team);
      else if(source?.kind==='hero')source.gold+=target.bounty;
    } else if (target.kind === 'ancient') {
      this.winner = 1 - target.team;
      this.status = this.winner === 0 ? 'won' : 'lost';
      this._feed(`${target.team ? '夜魇' : '天辉'}远古遗迹已被摧毁`, this.winner);
    }
    WorldRuntime.campDeath(this,target,source);
    if (target.kind!=='hero'&&!deniedControlled&&(fighter(target)||target.kind==='weaverBeetle'&&source)) {
      const nearby = this.entities.filter(h => h.kind === 'hero' && alive(h) && h.team !== target.team &&
        (denied?distance(h,target)<=Denies.DENIED_LANE_XP_RADIUS:distance(h,target)<1500));
      const xp = (target.xpBounty||0)*(denied?.5:1) / Math.max(1, nearby.length);
      for (const h of nearby) this._addXp(h, xp);
    }
  }

  _feed(text, team) {
    this.feed.unshift({text, team, time:this.time});
    this.feed.length = Math.min(this.feed.length, 5);
  }

  _addXp(h, amount) {
    h.xp += amount;
    while (h.xp + 1e-9 >= h.xpNext && h.level < 30) {
      h.xp = Math.max(0,h.xp-h.xpNext);
      const previousLevel=h.level++;
      Progression.grantLevelPoints(h,previousLevel);
      if(!h.isPlayer)Progression.autoLearn(h);
      h.xpNext = XP_TO_NEXT[h.level] || Infinity;
      this._refreshHero(h);
      this._effect('ring', h.x, h.y, {radius:65, color:'#ecd589', life:1});
    }
  }

  _effect(type, x, y, fields = {}) {
    const life = fields.life || .5;
    this.effects.push({id:this._id('fx'), type, x, y, startedAt:this.time, color:'#e9c884', ...fields, life, maxLife:life});
    if (this.effects.length > 250) this.effects.splice(0, this.effects.length - 250);
  }

  cast(index, targetPoint) { return this._cast(this.player, index, targetPoint); }

  _cast(h,index,point) { return isControlledCreature(h)?Creatures.castCreature(this,h,index,point):Skills.castAbility(this,h,index,point); }
  toggleAutocast(index){
    if(isControlledCreature(this.player))return Creatures.toggleCreatureAutocast(this,this.player,index);
    const h=this.player,s=this.skill(index,h);if(s.kind!=='autocast'||!s.level||!this._canAct(h).ok)return {ok:false,reason:'当前不能切换自动施放'};
    if(h.heroId==='kunkka')return this._cast(h,index,h);
    h.autocast||={};h.autocast[index]=!h.autocast[index];return {ok:true,autocast:h.autocast[index]};
  }

  _spawnWave() {
    this.wave++;
    const time=(this.wave-1)*30,bountyUpgrades=Math.floor(time/450),upgrades=Math.min(30,bountyUpgrades);
    const meleeCount=3+[900,2700].filter(t=>time>=t).length;
    const rangedCount=time>=2100?2:1;
    const types=[...Array(meleeCount).fill('melee'),...Array(rangedCount).fill('ranged')];
    if(time>=300&&time%(time>=1800?150:300)===0)types.push(...Array(time>=3600?2:1).fill('siege'));
    for (let team=0;team<2;team++)for(let lane=0;lane<3;lane++)for(let i=0;i<types.length;i++) {
      const type=types[i],upgrade=this.creepUpgrade(team,lane,type),base=LANE_SPAWNS[team][lane];
      const key=upgrade==='normal'?type:upgrade+type[0].toUpperCase()+type.slice(1);
      const flagbearer=type==='melee'&&i===0&&time>=120&&(time>=1800||this.wave%2===1)&&upgrade==='normal';
      const stats={...LANE_CREEPS[flagbearer?'flagbearer':key]};
      const maxUpgrades=upgrade==='mega'?30:upgrades;
      if(type!=='siege'){
        const superCreep=upgrade!=='normal';
        const hpGain=type==='melee'?(superCreep?19:12):(superCreep?18:12);
        const damageGain=type==='melee'?(superCreep?2:1):(superCreep?3:2);
        stats.maxHp+=hpGain*maxUpgrades;
        stats.damageMin+=damageGain*maxUpgrades;stats.damageMax+=damageGain*maxUpgrades;
        stats.damage=(stats.damageMin+stats.damageMax)/2;
        const goldGain=type==='melee'?(superCreep?1.5:1):(superCreep?6:3);
        stats.goldMin+=goldGain*bountyUpgrades;stats.goldMax+=goldGain*bountyUpgrades;
        if(type==='ranged'&&!superCreep)stats.xpBounty+=8*bountyUpgrades;
      }
      const position=this.navigation.nearestWalkable({x:base.x+(i%2?32:-32),y:base.y+Math.floor(i/2)*48});
      this.entities.push(this._unit('creep',team,position.x,position.y,{
        ...stats,lane,ranged:type!=='melee',siege:type==='siege',flagbearer,upgrade,
        attackType:type==='siege'?'siege':type==='ranged'?'pierce':'basic',
        selectionRadius:stats.radius,radius:type==='siege'?32:16,pathIndex:1,buffs:{}
      }));
    }
  }

  creepUpgrade(team,lane,type) {
    const barracks=this.entities.filter(e=>e.kind==='barracks'&&e.team===1-team);
    if(barracks.length===6&&barracks.every(e=>e.dead))return 'mega';
    const match=barracks.find(e=>e.lane===lane&&e.barracksType===(type==='siege'?'ranged':type));
    return match?.dead?'super':'normal';
  }

  _spawnCamps() {
    for(const camp of this.camps){
      const bounds=WorldRuntime.campSpawnBounds(camp);
      camp.blocked=this.entities.some(e=>alive(e)&&(fighter(e)||Denies.isPlacedWard(e,this.time+1e-7))&&WorldRuntime.insideCampSpawnBounds(e,bounds));
      camp.nextSpawn=this.nextNeutralSpawn+60;
      if(camp.blocked)continue;
      const homeTeam=camp.homeTeam??(camp.sourceId?.includes('_good_')?0:1);
      let group;
      if(camp.area==='flooded')group=getFloodedCampGroup(camp,this.time);
      else{
        const available=CAMP_GROUPS[camp.type].filter(pack=>camp.type==='ancient'||pack.every(({unitId})=>NEUTRAL_HOME[unitId]===homeTeam));
        const first=camp.type==='ancient'||homeTeam===0?1:4;
        const groups=available.filter((pack,index)=>camp.minSpawnType==null||(index+first>=camp.minSpawnType&&index+first<=camp.maxSpawnType));
        group=groups[Math.floor(this._random()*groups.length)];
      }
      camp.spawnCount++;
      const count=group.reduce((n,u)=>n+u.count,0);let index=0;
      for(const {unitId,count:amount}of group)for(let i=0;i<amount;i++){
        const angle=index++/count*Math.PI*2,position=this.navigation.nearestWalkable({x:camp.x+Math.cos(angle)*90,y:camp.y+Math.sin(angle)*90});
        this._makeNeutral(unitId,position,camp);
      }
    }
  }

  _makeNeutral(unitId,position,camp) {
    const data=NEUTRAL_UNITS[unitId],growth=Math.min(30,Math.floor(this.time/450)),stats={...data};
    stats.maxHp+=30*growth;stats.damageMin+=3*growth;stats.damageMax+=3*growth;stats.damage+=3*growth;
    const bountyMinutes=Math.floor(this.time/60);
    stats.armor+=.5*growth;stats.goldMin+=Math.ceil(bountyMinutes/2);stats.goldMax+=Math.floor(bountyMinutes/2);stats.xpBounty+=4*growth;
    stats.attackSpeed=stats.baseAttackSpeed+5*growth;stats.attackInterval=stats.baseAttackTime*100/stats.attackSpeed;
    const unit=this._unit('neutral',2,position.x,position.y,{
      ...stats,unitId,neutralGrowth:growth,neutralBountyMinutes:bountyMinutes,campId:camp.id,home:{...position},campCenter:{x:camp.x,y:camp.y},
      selectionRadius:stats.radius,radius:stats.ancient?40:24,aggroUntil:0,returning:false,abilityCooldowns:{},buffs:{},
      attackType:stats.abilities?.includes('creep_piercing')?'pierce':'basic',mana:stats.maxMana||0
    });
    this.entities.push(unit);return unit;
  }

  _spawnRoshan() {
    const point=MAP_OBJECTIVES.npc_dota_roshan_spawner[this.time<900||Math.floor(this.time/300)%2===0?1:0];
    this.entities.push(this._unit('neutral',2,point.x,point.y,{
      ...ROSHAN,unitId:'roshan',isRoshan:true,campId:'roshan',home:{x:point.x,y:point.y},campCenter:{x:point.x,y:point.y},
      radius:80,selectionRadius:110,aggroUntil:0,returning:false,abilityCooldowns:{},buffs:{},attackType:'basic'
    }));
    this.roshanRespawnAt=Infinity;
  }

  _aggroCamp(campId,target) {
    if(!target||!alive(target))return;
    for(const e of this.entities)if(e.kind==='neutral'&&e.campId===campId&&alive(e)&&!e.returning){
      e.targetId=target.id;e.aggroUntil=this.time+7;
    }
  }

  _neutralTick(e,dt) {
    if(e.isTormentor)return;
    if(e.buffs.stunUntil>this.time||e.creatureMotion||e.neutralCast||e.neutralChannel)return;
    if(this._tauntedTick(e,dt))return;
    let target=e.targetId?this.entities.find(t=>t.id===e.targetId&&alive(t)):null;
    if(target&&(this.time>e.aggroUntil||distance(e,e.campCenter)>(e.isRoshan?1000:1600))){e.returning=true;target=null;e.targetId=null;}
    if(e.returning){
      this._move(e,e.home,dt,12);
      if(distance(e,e.home)<80){e.returning=false;e.navPath=null;}
      return;
    }
    const daytime=Math.floor(this.time/300)%2===0;
    if(!target&&daytime){
      target=this._near(e,400).find(t=>fighter(t)&&t.team!==2&&t.kind!=='creep');
      if(target)this._aggroCamp(e.campId,target);
    }
    if(!target)return;
    this._neutralAbility(e,target);
    if(!this._attack(e,target))this._move(e,target,dt,e.range+target.radius-3);
  }

  _neutralAbility(e,target) {
    if(!e.isRoshan)return Creatures.autoCastCreature(this,e,target);
    e.abilityCooldowns||={};
    const rankValue=(v,fallback=0)=>{const levels=String(typeof v==='object'?v?.value:v??fallback).trim().split(/\s+/);return Number(levels[Math.min(e.abilityLevelBonus||0,levels.length-1)])||fallback;};
    const value=(ability,key,fallback=0)=>rankValue(ability.values?.[key],fallback);
    for(const name of e.abilities||[]){
      const a=NEUTRAL_ABILITIES[name];
      if(!a||a.passive||(e.abilityCooldowns[name]||0)>this.time)continue;
      const manaCost=rankValue(a.manaCost);
      if(manaCost>(e.mana||0))continue;
      const distanceToTarget=distance(e,target),radius=value(a,'radius',250);
      let used=false;
      if(['centaur_khan_war_stomp','polar_furbolg_ursa_warrior_thunder_clap','big_thunder_lizard_slam','roshan_slam','spawnlord_master_stomp'].includes(name)&&distanceToTarget<radius){
        for(const enemy of this._near(e,radius))if(fighter(enemy)&&enemy.team!==e.team){
          this.damage(enemy,rankValue(a.damage),e,'magical');
          if(enemy.buffs){const stun=value(a,'hero_stun_duration',value(a,'stun_duration'));
            if(stun)enemy.buffs.stunUntil=this.time+stun;else enemy.buffs.slowUntil=this.time+value(a,'duration',2);}
        }
        this._effect('burst',e.x,e.y,{radius,life:.7,color:'#d6aa72'});used=true;
      }else if(['harpy_storm_chain_lightning','mud_golem_hurl_boulder','satyr_hellcaller_shockwave','satyr_soulstealer_mana_burn'].includes(name)&&distanceToTarget<=Number(a.castRange||600)){
        const amount=rankValue(a.damage)||value(a,'damage',value(a,'initial_damage'));
        if(name==='satyr_soulstealer_mana_burn'&&target.mana!==undefined){const burn=spendMana(target,value(a,'mana_burn',100));this.damage(target,burn,e,'magical');}
        else this.damage(target,amount,e,'magical');
        if(name==='mud_golem_hurl_boulder')target.buffs.stunUntil=this.time+value(a,'stun_duration',.6);
        this._effect('beam',e.x,e.y,{tx:target.x,ty:target.y,color:'#b9c8dc',life:.3});used=true;
      }
      if(used){spendMana(e,manaCost);e.abilityCooldowns[name]=this.time+rankValue(a.cooldown,10);return;}
    }
  }

  _controlledAbility(e,target){return Creatures.autoCastCreature(this,e,target);}
  _creatureCooldownReduction(e){return Creatures.creatureCooldownReduction(this,e);}

  _returnMark(h) { return Skills.returnMark(this,h); }
  _resolveDelayedSpells() { Skills.tickWorldAbilities(this);Chen.tickChenWorld(this);Creatures.tickCreatureWorld(this); }

  step(dt) {
    if (this.status !== 'playing') disableDeveloperMode(this);
    if (this.paused || this.status !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    let remaining = dt;
    while (remaining > 1e-8 && this.status === 'playing') {
      const delta = Math.min(.05, remaining);
      this._tick(delta);
      remaining -= delta;
    }
  }

  _tick(dt) {
    this.time += dt;
    WorldRuntime.tickWorld(this,dt);
    ItemRuntime.tickWorld(this,dt);
    tickAttacks(this);
    this._resolveDelayedSpells();
    if (this.time + 1e-7 >= this.nextWave) { this._spawnWave(); this.nextWave += RULES.laneWaveInterval; }
    if (this.time + 1e-7 >= this.nextNeutralSpawn) {this._spawnCamps();this.nextNeutralSpawn+=60;}
    if (this.time>=this.roshanRespawnAt) this._spawnRoshan();
    this.effects = this.effects.filter(fx => (fx.life = fx.startedAt==null ? fx.life-dt : fx.maxLife-(this.time-fx.startedAt)) > 0);
    this._index();
    const flagSources=this._flagSources=this.entities.filter(e=>e.abilities?.includes('flagbearer_creep_aura_effect'));
    if(this.time>=this.nextBuildingCheck){this._updateBackdoor();this.nextBuildingCheck=this.time+.25;}
    for (const e of this.entities) {
      e.attackCooldown = Math.max(0,e.attackCooldown - dt);
      e.attackFlash = Math.max(0,e.attackFlash - dt);
      e.moving = false;
      if(e.attackPhase)this._resolveOgreAttack(e);
      ItemRuntime.tickUnit(this,e,dt);
      if(alive(e))Skills.tickStatuses(this,e,dt);
      this.collisions.update(e);
      if (e.kind === 'hero') {
        e.gold += (90+(e.gpm||0)) / 60 * dt;
        this._addXp(e,50/60*dt);
        e.cooldowns = e.cooldowns.map(c => Math.max(0,c - dt));
        if(!e.isPlayer)Bots.maintainBot(this,e);
        if (e.dead) {
          e.respawnTimer = Math.max(0,e.respawnTimer - dt);
          if (e.respawnTimer <= 1e-7) this._respawn(e);
          continue;
        }
        this._heroTick(e, dt);
      }
      if (!alive(e) || this.status !== 'playing') continue;
      if(e.kind!=='hero'&&e.kind!=='illusion'){
        const aura=flagbearerAura(this,e,flagSources,true);
        ItemRuntime.regenerate(this,e,((e.hpRegen||0)+(aura?.hpRegen||0)+Chen.chenRegen(this,e)+Creatures.creatureRegen(this,e))*dt);
        if(e.backdoorActive){e.backdoorHealth=Math.max(e.backdoorHealth,e.hp);e.hp=Math.min(e.backdoorHealth,e.hp+90*dt);}
        if(e.maxMana)restoreMana(e,(e.manaRegen||0)*dt);
      }
      if (e.kind === 'tower'||e.kind==='fountain') this._towerTick(e);
      if(isControlledCreature(e)||e.kind==='summon')controlUnit(this,e,dt);
      else if (e.kind === 'creep') this._creepTick(e,dt);
      else if (e.kind === 'neutral') this._neutralTick(e,dt);
      if (e.kind === 'ward') Skills.tickWard(this,e,dt);
      if (e.kind === 'illusion') {
        if(e.expiresAt<=this.time){this._kill(e,null);continue;}
        e.cooldowns=(e.cooldowns||[0,0,0,0]).map(c=>Math.max(0,c-dt));this._heroTick(e,dt);
      }
      this.collisions.update(e);
    }
    Courier.tickCouriers(this,dt);
    this._flagSources=null;
    // Keep persistent heroes/buildings for scoreboards; discarded creep corpses fade briefly.
    Weaver.tickWeaverWorld(this,dt);
    this.entities = this.entities.filter(e => !['creep','neutral','ward','droppedItem','illusion','summon','weaverBeetle'].includes(e.kind) || !e.dead || this.time - e.deathTime < 1.1);
    tickDeveloperMode(this);
    Weaver.recordHistories(this);
  }

  _index() {
    this.collisions.rebuild(this.entities,this.time);
    this.grid.clear();
    for (const e of this.entities) if (alive(e)) {
      const key = `${Math.floor(e.x/500)},${Math.floor(e.y/500)}`;
      if (!this.grid.has(key)) this.grid.set(key,[]);
      this.grid.get(key).push(e);
    }
  }

  _updateBackdoor() {
    for(const team of [0,1]){
      const structures=this.entities.filter(e=>building(e)&&e.team===team&&alive(e)&&e.kind!=='fountain'&&!(e.kind==='tower'&&e.tier===1));
      const inBase=structures.filter(e=>!(e.kind==='tower'&&e.tier===2));
      const creeps=this.entities.filter(e=>e.kind==='creep'&&e.team===1-team&&alive(e));
      const baseInvaded=creeps.some(c=>inBase.some(b=>distance(c,b)<=900));
      for(const b of structures){
        const invaded=b.kind==='tower'&&b.tier===2?creeps.some(c=>distance(c,b)<=900):baseInvaded;
        if(invaded)b.backdoorUntil=this.time+15;
        const active=this.time>=(b.backdoorUntil||0);
        if(active&&!b.backdoorActive)b.backdoorHealth=b.hp;
        b.backdoorActive=active;
      }
    }
  }

  _near(e,radius) {
    const out = [];
    for (let x=Math.floor((e.x-radius)/500); x<=Math.floor((e.x+radius)/500); x++) {
      for (let y=Math.floor((e.y-radius)/500); y<=Math.floor((e.y+radius)/500); y++) {
        for (const unit of this.grid.get(`${x},${y}`) || []) if (unit !== e && alive(unit) && distance(e,unit) <= radius+unit.radius) out.push(unit);
      }
    }
    return out;
  }

  _chooseTarget(e, radius, heroPriority = false) {
    let target = null, score = Infinity;
    for (const unit of this._near(e,radius)) {
      if (unit.team === e.team || this.isProtected(unit)||unit.kind==='droppedItem'||unit.attackImmune||!this.canSee(e,unit)) continue;
      if(unit.kind==='neutral'&&unit.targetId!==e.id&&unit.id!==e.explicitTarget){
        const activeCamp=unit.team===2&&unit.campId&&!unit.isRoshan&&!unit.isTormentor&&!unit.returning&&
          unit.targetId&&unit.aggroUntil>this.time;
        if(!activeCamp||!Denies.isLaneCreep(e)||distance(e,unit)>500)continue;
      }
      let value = distance(e,unit) - unit.radius;
      if(unit.kind==='weaverBeetle')value-=5000;
      if (heroPriority && unit.kind === 'hero') value -= 125;
      if (e.kind === 'tower' && unit.kind === 'creep') value -= 500;
      if (building(unit)) value += unit.kind==='filler'?600:70;
      if (value < score) { score = value; target = unit; }
    }
    return target;
  }

  _chooseIllusionTarget(h) {
    let target=null,nearest=Infinity;
    for(const unit of this._near(h,WEAK_ILLUSION_TARGET_RADIUS)){
      const d=distance(h,unit);
      if(d>WEAK_ILLUSION_TARGET_RADIUS||unit.team===h.team||unit.kind==='droppedItem'||unit.attackImmune||
        this.isProtected(unit)||!this.canSee(h,unit)||Skills.isInvulnerable(this,unit))continue;
      if(unit.id===h.targetId)return unit;
      if(d<nearest){target=unit;nearest=d;}
    }
    return target;
  }

  _attack(e,target,options={}) {
    if(target?.team===e.team&&!this.canDenyTarget(e,target))return false;
    if(!target||!alive(target)&&!options.weaverGeminate||!alive(e)||!options.spinAttack&&(this.isStunned(e)||!options.weaverGeminate&&Skills.hasStatusFlag(this,e,'disarmed'))||!this.canSee(e,target)||target.attackImmune||
      (e.castPhase||e.channel||e.omnislash||e.neutralCast||e.neutralChannel||e.creatureMotion)&&!options.omni&&!options.spinAttack&&!options.weaverGeminate||Skills.isInvulnerable(this,target)||
      !options.weaverGeminate&&distance(e,target)>(options.chaosCharge?150+(e.spellAoE||0):(this.combatStats(e,target).range||e.range))+target.radius+8||e.attackCooldown>0&&!options.attackReleased)return false;
    if(!options.attackReleased&&!options.omni&&!options.spinAttack&&!options.chaosCharge&&!options.weaverGeminate){
      ItemRuntime.onAttackStarted(this,e,target);
      if(!alive(e))return true;
    }
    const attackPoint=normalAttackWindup(e);
    if(attackPoint&&!options.attackReleased&&!options.omni&&!options.spinAttack&&!options.chaosCharge){
      const stats=this.combatStats(e,target),duration=attackPoint*100/stats.attackSpeed;
      e.angle=Math.atan2(target.y-e.y,target.x-e.x);e.attackFlash=duration+.1;e.targetId=target.id;
      e.attackPhase={targetId:target.id,targetTeam:target.team,startedAt:this.time,executeAt:this.time+duration,options};e.attackCooldown=stats.attackInterval;return true;
    }
    e.angle=Math.atan2(target.y-e.y,target.x-e.x);e.attackFlash=.24;e.targetId=target.id;
    Weaver.breakShukuchiInvisibility(this,e);
    WorldRuntime.breakRuneInvisibility(this,e);
    let result;
    if(e.team===target.team){
      const stats=this.combatStats(e);
      result={damage:stats.damage*(e.kind==='illusion'?(e.illusionOutgoing||0):1),interval:stats.attackInterval,deny:true,
        laneAttackReleased:Denies.isLaneCreep(target)};
    }else{
      const modifiers=Skills.attackModifiers(this,e,target,options);
      const trueStrike=ItemRuntime.trueStrike(this,e,target,modifiers);
      result=ItemRuntime.attackModifiers(this,e,target,modifiers);
      Creatures.creatureAttackModifiers(this,e,target,result);
      result.trueStrike=trueStrike||result.marksmanship;result.itemAttackProcs=[...(e.itemAttackProcs||[])];
      Weaver.triggerGeminate(this,e,target,options,result);
    }
    e.attackCooldown=result.interval;
    if(isRangedAttack(e))launchAttack(this,e,target,result);
    else{this._hitAttack(e,target,result);this._effect('slash',e.x,e.y,attackVisualFields(e,target));}
    return true;
  }

  _hitAttack(e,target,result){
    if(!alive(target)||Skills.isInvulnerable(this,target))return;
    const {deny}=result;
    // A deny has already passed its health check on release.
    if(deny?!this.canDenyTarget(e,target,true):e.team===target.team)return;
    const evasion=this.combatStats(target).evasion;
    if((deny||!result.trueStrike)&&evasion&&this._random()*100<evasion){
      if(!deny)Skills.onAttackMiss?.(this,e,target);
      this._effect('text',target.x,target.y-40,{text:'MISS',life:.5,color:'#bfcdb1'});
      return;
    }
    if(!deny)result.damage=Skills.attackImpactDamage(this,target,result);
    const dealt=this.damage(target,result.damage,e,'physical',{attack:true,deny,denyHealthChecked:deny,
      itemPotency:result.itemPotency,ignoreBaseArmor:result.marksmanship,armorIgnorePct:result.cleave?.values.pierces_armor||0});
    if(!deny){
      Skills.afterAttack(this,e,target,result,dealt);
      ItemRuntime.afterAttack(this,e,target,result,dealt);
      Creatures.creatureAfterAttack(this,e,target,result,dealt);
    }
    if(isRangedAttack(e))this._effect('burst',target.x,target.y,{visual:'attackImpact',radius:e.kind==='tower'?70:45,life:.28,color:attackVisualFields(e,target).color});
  }

  _resolveOgreAttack(e){
    const phase=e.attackPhase,target=this.entities.find(t=>t.id===phase.targetId&&alive(t)),taunt=this._tauntSource(e);
    if(!alive(e)||!target||phase.targetTeam!==undefined&&phase.targetTeam!==target.team||this.isStunned(e)||Skills.hasStatusFlag(this,e,'disarmed')||e.castPhase||e.channel||e.neutralCast||e.neutralChannel||e.forcedMotion||taunt&&taunt.id!==target.id){e.attackPhase=null;e.attackCooldown=0;return;}
    if(phase.executeAt>this.time+1e-7)return;e.attackPhase=null;
    const elapsed=this.time-phase.startedAt;
    if(this._attack(e,target,{...phase.options,attackReleased:true}))e.attackCooldown=Math.max(0,e.attackCooldown-elapsed);else e.attackCooldown=0;
  }
  _move(e, point, dt, stop = 0) {
    if(e.creatureMotion)return;
    if(this.isStunned(e)||this.isRooted(e)||(Skills.isInvulnerable(this,e)&&!Skills.hasStatusFlag(this,e,'canMoveInvulnerable')))return;
    if(e.flying||Skills.hasStatusFlag(this,e,'flying')||e.neutralItem==='giants_ring'){const d=distance(e,point),amount=Math.min(this.combatStats(e).speed*dt,Math.max(0,d-stop));if(amount>0){e.angle=Math.atan2(point.y-e.y,point.x-e.x);e.x=clamp(e.x+Math.cos(e.angle)*amount,25,WORLD.width-25);e.y=clamp(e.y+Math.sin(e.angle)*amount,25,WORLD.height-25);e.moving=true;}return;}
    const navigator=Skills.movementNavigator(this,e);
    if(this.collisions.separate(e,navigator)){e.navPath=null;e.navRetryAt=0;}
    const originalDistance=distance(e,point);
    if(originalDistance<=Math.max(3,stop))return;
    const goal=stop?{x:point.x+(e.x-point.x)/originalDistance*stop,y:point.y+(e.y-point.y)/originalDistance*stop}:point;
    if(!e.navPath||!e.navGoal||distance(e.navGoal,goal)>96||e.navIndex>=e.navPath.length){
      if(e.navRetryAt>this.time)return;
      e.navPath=navigator.findPath(e,goal);e.navIndex=0;e.navGoal={...goal};
      if(!e.navPath.length){e.navRetryAt=this.time+1;return;}
    }
    while(e.navIndex<e.navPath.length-1&&distance(e,e.navPath[e.navIndex])<8)e.navIndex++;
    let waypoint=e.navPath[e.navIndex],d=distance(e,waypoint);
    if(d<3){e.navIndex++;return;}
    const speed = this.combatStats(e).speed;
    const autonomous=e.kind==='creep'||e.kind==='hero'&&!e.isPlayer&&!e.isHuman||
      weakIllusion(e)&&!e.explicitTarget&&!e.destination&&!e.movementInput?.x&&!e.movementInput?.y;
    if(autonomous&&speed>0&&this.time>=(e.obstacleCheckAt||0)){
      const look=Math.min(d,Math.max(e.collisionRadius*2+16,speed*.35));
      const ahead={x:e.x+(waypoint.x-e.x)/d*look,y:e.y+(waypoint.y-e.y)/d*look};
      if(this.collisions.sweep(e,ahead.x-e.x,ahead.y-e.y)||!navigator.lineClear(e,ahead)){
        if(this._routeObstacle(e,waypoint,navigator)){waypoint=e.navPath[0];d=distance(e,waypoint);}
      }
      e.obstacleCheckAt=this.time+.35;
    }
    const amount = Math.min(speed * dt,d);
    // In-range chase retries and completed waypoints must not cancel a windup.
    if(amount>0&&e.attackPhase){e.attackPhase=null;e.attackCooldown=0;}
    const dx=(waypoint.x-e.x)/d,dy=(waypoint.y-e.y)/d,before={x:e.x,y:e.y};
    const contact=this.collisions.move(e,dx*amount,dy*amount,navigator);
    e.x=clamp(e.x,25,WORLD.width-25);e.y=clamp(e.y,25,WORLD.height-25);
    if(contact.blocked&&distance(before,e)<amount*.6&&this.time>=(e.collisionRetryAt||0)){
      const routeDue=autonomous&&this.time>=(e.obstacleCheckAt||0),routed=routeDue&&this._routeObstacle(e,waypoint,navigator);
      if(!routed){
        const detour=this.collisions.detour(e,contact.obstacle,goal,navigator);
        if(detour){e.navPath=[detour,...e.navPath.slice(e.navIndex)];e.navIndex=0;}
        else if(autonomous||!contact.obstacle){e.navPath=null;e.navRetryAt=this.time+.25;}
      }
      if(routeDue)e.obstacleCheckAt=this.time+.35;
      e.collisionRetryAt=this.time+.25;
    }
    e.angle = Math.atan2(dy,dx);
    e.moving = distance(before,e) > .05;
  }

  _routeObstacle(e,waypoint,navigator){
    const path=obstaclePath(this.collisions,e,waypoint,navigator);if(!path?.length)return false;
    const remaining=e.navPath.slice(e.navIndex);
    if(distance(path.at(-1),remaining[0])<3)remaining.shift();
    e.navPath=[...path,...remaining];e.navIndex=0;return true;
  }

  _followLane(e,dt) {
    const path=TEAM_LANES[e.team][e.lane];
    e.pathIndex=clamp(e.pathIndex??0,0,path.length-1);
    while(e.pathIndex<path.length-1&&distance(e,path[e.pathIndex])<140)e.pathIndex++;
    this._move(e,path[e.pathIndex],dt);
  }

  _creepTick(e,dt) {
    if (this.isStunned(e)) return;
    if (this._tauntedTick(e,dt)) return;
    const target = this._chooseTarget(e,600);
    const lane=TEAM_LANES[e.team]?.[e.lane]||[],offLane=Math.min(...lane.map(p=>distance(e,p)))>700;
    const safePull=this.entities.some(t=>t.kind==='tower'&&t.team===e.team&&t.tier===1&&t.lane===(e.team===0?2:0)&&distance(e,t)<1500);
    if(offLane&&!safePull)e.pulledAt??=this.time;else delete e.pulledAt;
    e.targetId = target?.id || null;
    if (target) {
      if (!this._attack(e,target)) this._move(e,target,dt,e.range+target.radius-3);
    } else this._followLane(e,dt);
  }

  _towerTick(e) {
    const target = this._chooseTarget(e,e.range);
    e.targetId = target?.id || null;
    if (target) this._attack(e,target);
  }

  _tauntSource(e) {
    if (!e?.buffs || (e.buffs.tauntUntil || 0) <= this.time || !e.buffs.tauntSourceId) return null;
    return this.entities.find(source=>source.id===e.buffs.tauntSourceId && alive(source) && source.team!==e.team) || null;
  }

  _tauntedTick(e,dt) {
    const source=this._tauntSource(e);
    if (!source) return false;
    e.targetId=source.id;
    if (!this._attack(e,source)) this._move(e,source,dt,e.range+source.radius-3);
    return true;
  }

  _heroTick(h,dt) {
    Inventory.tickInventory(this,h);
    ItemRuntime.regenerate(this,h,(h.hpRegen+Chen.chenRegen(this,h)+Creatures.creatureRegen(this,h))*dt);
    restoreMana(h,Skills.auraManaRegen(this,h)*dt);
    const ownBase=BASES[h.team];
    if(distance(h,ownBase)<1200){h.hp=Math.min(h.maxHp,h.hp+h.maxHp*.05*dt);restoreMana(h,(h.maxMana*.06+14)*dt);}
    if(h.dead)return;
    Weaver.tickWeaverThreads(this,h);
    if(h.itemChannel||h.forcedMotion)return;
    const busy=Skills.tickHeroAbilities(this,h,dt);
    if(this.isStunned(h))return;
    if(this._tauntedTick(h,dt))return;
    if(h.itemWindup){
      const result=ItemRuntime.tickItemWindup(this,h,dt);
      if(result?.ok)WorldRuntime.breakRuneInvisibility(this,h);
      if(result?.ok||h.itemWindup&&!h.itemWindup.facingOnly)return;
    }
    if(busy){
      if(h.channel?.kind==='multishot'){
        const input=h.movementInput||{x:0,y:0};if(input.x||input.y)this._move(h,{x:h.x+input.x*100,y:h.y+input.y*100},dt);
        else if(h.destination)this._move(h,h.destination,dt);
      }
      if(!h.isPlayer&&h.kind!=='illusion')Bots.tickBusyBot(this,h);return;
    }
    if(h.isPlayer||h.kind==='illusion')this._playerTick(h,dt);else this._botTick(h,dt);
  }

  _playerTick(h,dt) {
    if(h.pickupTargetId){
      const item=this.entities.find(e=>e.id===h.pickupTargetId&&!e.dead);
      if(!item)h.pickupTargetId=null;
      else if(distance(h,item)<=250){Inventory.pickupItem(this,h,item);h.pickupTargetId=null;h.destination=null;h.navPath=null;}
    }
    let target = h.explicitTarget ? this.entities.find(e => e.id === h.explicitTarget && this.canAttackTarget(h,e)) : null;
    if (h.explicitTarget && !target) { h.explicitTarget = null; h.targetId = null; }
    const input=h.movementInput||this.keyboard;
    if(!target&&weakIllusion(h)&&!input.x&&!input.y&&!h.destination)target=this._chooseIllusionTarget(h);
    if (input.x || input.y) {
      this._move(h,{x:h.x+input.x*100,y:h.y+input.y*100},dt);
    } else if (target) {
      if (!this._attack(h,target)) this._move(h,target,dt,h.range+target.radius-3);
    } else if (h.destination) {
      this._move(h,h.destination,dt);
      if (distance(h,h.destination)<3) h.destination = null;
    }
    if (!target&&h.kind!=='illusion') target = this._chooseTarget(h,h.range,true);
    h.targetId = target?.id || null;
    if (target) this._attack(h,target);
  }

  _botTick(h,dt) { Bots.tickBot(this,h,dt); }

  _respawn(h) {
    Object.assign(h,h.reincarnating?h.reincarnationPoint:BASES[h.team]);
    h.reincarnating=false;h.reincarnationPoint=null;h.navPath=null;
    h.dead = false; h.hp = h.maxHp; h.mana = h.maxMana;
    h.respawnTimer = 0; h.recallTimer = 0; h.attackCooldown = 0;
    h.targetId = null; h.explicitTarget = null; h.destination = null;
    h.xMark=null;
    h.buffs = {};h.statuses={};h.castPhase=null;h.channel=null;h.omnislash=null; h.lastDamagers = {}; h.lastBenefactors = {}; h.retreating = false; h.pathIndex = 1;
    if(h.heroId==='chen')Chen.spawnZealot(this,h);
    if(h.botState)h.botState.lane=null;
    if (h.isPlayer) this.clearMovement(h);
    this._placeHero(h);
    this._effect('heal',h.x,h.y,{radius:65,color:TEAM_COLORS[h.team],life:1});
  }
}
