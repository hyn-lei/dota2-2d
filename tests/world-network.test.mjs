import test from 'node:test';
import assert from 'node:assert/strict';
import {Game} from '../src/engine.js';
import {NetworkGame} from '../src/network-game.js';
import {executeCommand} from '../server/commands.mjs';
import {snapshotState} from '../server/snapshot.mjs';
import {serializeMatch,restoreMatch} from '../src/game-save.js';
import {createMeta} from '../src/inventory.js';
import {useItem} from '../src/item-runtime.js';
import {CoopGame} from '../server/coop-game.mjs';
import {BUILDING_KINDS,building} from '../src/building-types.js';
import {teamCanSeePoint} from '../src/vision.js';
import {tickWorld} from '../src/world-runtime.js';

const command=(action,args=[],slotGuards=[])=>({type:'command',id:1,action,args,slotGuards});
test('all building types are public in fog without revealing the surrounding area or heroes',()=>{
 const game=new Game({seed:42});
 for(const team of [0,1]){
  const viewer=game.entities.find(e=>e.kind==='hero'&&e.team===team);
  const enemy=game.entities.find(e=>e.kind==='hero'&&e.team!==team);
  const enemyBase=game.entities.filter(e=>building(e)&&e.team!==team&&!teamCanSeePoint(game,team,e));
  assert.deepEqual(new Set(enemyBase.map(e=>e.kind)),new Set(BUILDING_KINDS));
  assert.equal(game.canSee(viewer,enemy),false);
  const state=snapshotState(game,team);
  const client=new NetworkGame({state,playerId:viewer.id});
  for(const structure of enemyBase){
   assert.equal(game.canSee(viewer,structure),true,structure.kind);
   const received=state.entities.find(e=>e.id===structure.id);
   assert.ok(received,structure.kind);
   assert.equal(client.canSee(client.player,received),true,structure.kind);
  }
  assert.equal(state.entities.some(e=>e.id===enemy.id),false);
 }
});

test('a tower in fog stays public while its teleport attempts stay with its team',()=>{
 const game=new Game({seed:42});
 const [caster,ally]=game.entities.filter(entity=>entity.kind==='hero'&&entity.team===1);
 const tower=game.entities.find(entity=>entity.kind==='tower'&&entity.team===caster.team&&entity.tier===3);
 assert.equal(teamCanSeePoint(game,0,tower),false);
 assert.equal(game.canSee(game.player,caster),false);

 game.time=10;
 assert.equal(useItem(game,caster,0,tower,'tp').ok,true);
 game.time=11;
 assert.equal(useItem(game,ally,0,tower,'tp').ok,true);
 assert.equal(ally.recallDuration,5);

 const friendly=snapshotState(game,caster.team);
 const friendlyTower=friendly.entities.find(entity=>entity.id===tower.id);
 assert.deepEqual(friendlyTower.teleportAttempts,[{startedAt:10},{startedAt:11}]);
 assert.equal(friendly.entities.find(entity=>entity.id===ally.id).itemChannel.targetId,tower.id);

 const opposing=snapshotState(game,0);
 const publicTower=opposing.entities.find(entity=>entity.id===tower.id);
 assert.equal(publicTower.hp,tower.hp);
 assert.equal(publicTower.teleportAttempts,undefined);
 assert.ok(!opposing.entities.some(entity=>entity.id===caster.id||entity.id===ally.id));
});

test('team snapshots reveal an observed power rune and keep future rune draws private',()=>{
 const game=new Game({seed:42});
 game.time=360;
 tickWorld(game,0);
 const sites=game.worldObjectives.filter(site=>site.objectiveType==='powerRune');
 const [firstSite]=sites,activeSite=sites.find(site=>site.rune);
 const futureRunes=[...firstSite.runeBag];
 assert.ok(futureRunes.length>0);
 assert.ok(sites.every(site=>!teamCanSeePoint(game,0,site)));

 const hidden=snapshotState(game,0).worldObjectives;
 assert.equal(hidden.find(site=>site.id===activeSite.id).rune,undefined);
 assert.equal(hidden.find(site=>site.id===firstSite.id).runeBag,undefined);

 for(const site of sites)game.entities.push(game._unit('ward',0,site.x,site.y,{wardType:'observer'}));
 const observed=snapshotState(game,0).worldObjectives;
 assert.equal(observed.find(site=>site.id===activeSite.id).rune,activeSite.rune);
 assert.equal(observed.find(site=>site.id===firstSite.id).runeBag,undefined);

 const restored=restoreMatch(JSON.parse(serializeMatch(game)));
 assert.deepEqual(restored.worldObjectives.find(site=>site.id===firstSite.id).runeBag,futureRunes);
});

test('7.42 world rewards, glyph charges and map objectives survive local save and public snapshots',()=>{
 const g=new Game({hero:'chaos_knight'});g.glyphStates[0].rechargeAt=[360];g.glyphStates[0].cooldownUntil=7;g.tormentorDeaths=2;g.tormentorRespawnAt=1234;g.roshanDeaths=3;
 g.worldObjectives[0].collectedPeriod=2;g.madstoneDrops=[{id:'stone:1',x:100,y:100,amount:3,expiresAt:20}];
 const restored=restoreMatch(JSON.parse(serializeMatch(g))),snapshot=snapshotState(g);
 for(const projected of [restored,snapshot]){
  assert.equal(projected.tormentorDeaths,2);assert.equal(projected.tormentorRespawnAt,1234);assert.equal(projected.roshanDeaths,3);
  assert.deepEqual(projected.glyphStates,g.glyphStates);assert.equal(projected.worldObjectives[0].collectedPeriod,2);assert.deepEqual(projected.madstoneDrops,g.madstoneDrops);
 }
});
test('neutral crafting commands charge the bound actor and reject stale neutral item uses',()=>{
 const g=new CoopGame([{heroId:'chaos_knight',name:'CK',clientId:'ck:1'}],{fillWithAI:true}),p=g.player;p.madstone=6;
 const craft=g.neutralCraftState(p),result=executeCommand(g,p.id,command('craftNeutral',[craft.artifacts[0],craft.enchantments[0]]));
 assert.equal(result.ok,true);assert.equal(p.madstone,0);assert.equal(p.neutralTier,1);
 p.neutralItem='pogo_stick';p.neutralItemMeta=createMeta(p,'pogo_stick');g._refreshHero(p);
 const stale=executeCommand(g,p.id,command('useItem',[0,{x:p.x,y:p.y},'neutral'],[{area:'neutral',index:0,uid:'stale:1'}]));
 assert.equal(stale.ok,false);assert.match(stale.reason,/物品栏已更新/);
 const fresh=executeCommand(g,p.id,command('useItem',[0,{x:p.x,y:p.y},'neutral'],[{area:'neutral',index:0,uid:p.neutralItemMeta.uid}]));
 assert.equal(fresh.ok,true);
 assert.equal(executeCommand(g,p.id,command('moveItem',['neutral',0,'inventory',0])).ok,false);
});
test('network world actions request an ACK and use singular neutral item metadata guards',async()=>{
 const server=new Game({hero:'chaos_knight'}),state=snapshotState(server),sent=[];
 const client=new NetworkGame({state,playerId:server.player.id,request:(action,args,slotGuards)=>{sent.push({action,args,slotGuards});return Promise.resolve({ok:true});}});
 client.player.neutralItem='pogo_stick';client.player.neutralItemMeta={uid:'neutral:1',ownerId:client.player.id};
 await client.craftNeutral('spark_of_courage','enhancement_quickened');await client.useGlyph();await client.interactObjective('gate:1');await client.useItem(0,{x:100,y:100},'neutral');
 assert.deepEqual(sent.map(v=>v.action),['craftNeutral','useGlyph','interactObjective','useItem']);
 assert.deepEqual(sent.at(-1).slotGuards,[{area:'neutral',index:0,uid:'neutral:1'}]);
});
