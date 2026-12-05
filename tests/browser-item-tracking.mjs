import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {closeDevelopmentNotice} from './browser-helpers.mjs';
const browser=await chromium.launch(),page=await browser.newPage({viewport:{width:1366,height:768}}),checks=[],errors=[];
const check=s=>{checks.push(s);console.log('PASS '+s);};
const harpoonOnly=process.argv.includes('--harpoon');
page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});await mkdir('artifacts',{recursive:true});
const advance=seconds=>page.evaluate(seconds=>{g.setPaused(false);for(let i=0;i<Math.ceil(seconds/.05);i++)g.step(.05);g.setPaused(true);},seconds);
const aim=async()=>{const point=await page.evaluate(()=>r.worldToScreen(enemy.x,enemy.y));await page.mouse.move(point.x,point.y);};
try{
 await page.goto(process.env.GAME_URL||'http://localhost:5193',{waitUntil:'networkidle'});await closeDevelopmentNotice(page);
 await page.evaluate(async()=>{const {Renderer}=await import('/src/renderer.js'),render=Renderer.prototype.render,draw=Renderer.prototype.drawEffect;window.itemDraws=[];Renderer.prototype.render=function(g,t){window.g=g;window.r=this;return render.call(this,g,t);};Renderer.prototype.drawEffect=function(c,e,...args){if(e.tracked&&e.itemId&&itemDraws.length<200)itemDraws.push({item:e.itemId,x:e.x,y:e.y,visual:e.visual});return draw.call(this,c,e,...args);};});
 await page.locator('[data-hero="kunkka"]').click();await page.locator('#start-game').click();await page.waitForFunction(()=>window.g?.time>.1);
 await page.evaluate(()=>{const p=g.player;window.enemy=g._makeHero('crystal_maiden',1,0,false,0);g.entities=[p,enemy];g.nextWave=g.nextNeutralSpawn=g.roshanRespawnAt=Infinity;g._playerTick=()=>{};g._botTick=()=>{};Object.assign(p,{x:10400,y:10400,inventory:['ethereal_blade','nullifier','harpoon'],inventoryMeta:[],abilityLevels:[0,0,0,0],cooldowns:[0,0,0,0],destination:null});g._refreshHero(p);p.mana=p.maxMana;Object.assign(enemy,{x:p.x+700,y:p.y,maxHp:10000,hp:10000,armor:0,magicResistance:0,hpRegen:0,abilityLevels:[0,0,0,0],skillPoints:0,talentPoints:0,botLearnAt:Infinity,botShop:{nextAt:Infinity,completed:[],targets:{}}});g._index();r.center(p);});
 await page.evaluate(()=>{
  g.entities.push(g._unit('ward',g.player.team,enemy.x,enemy.y,{wardType:'observer',expiresAt:g.time+360}));
  g._index();
 });
 assert.equal(await page.evaluate(()=>g.canSee(g.player,enemy)),true);
 if(!harpoonOnly){
 await aim();await page.keyboard.press('1');await page.waitForFunction(()=>g.itemZones.some(z=>z.itemId==='ethereal_blade'&&z.type==='itemTracking'));await page.evaluate(()=>g.setPaused(true));assert.equal(await page.evaluate(()=>enemy.hp),10000);await advance(.2);await page.waitForFunction(()=>itemDraws.some(d=>d.item==='ethereal_blade'&&d.x>g.player.x));await page.screenshot({path:'artifacts/ethereal-item-flight-1366.png'});await advance(.5);assert.ok(await page.evaluate(()=>enemy.hp<10000&&enemy.statuses.ethereal));await page.evaluate(()=>g.selectEntity(enemy.id));await page.waitForSelector('.hud-vitals [data-status-id="ethereal"]');check('Item hotkey launches a visible moving Ether Blast; damage and enemy HUD status start at impact');
 await page.evaluate(()=>{g.selectEntity(g.player.id);enemy.statuses={haste:{id:'haste',positive:true,startedAt:g.time,until:g.time+10,movePercent:20}};g.setPaused(false);});await aim();await page.keyboard.press('2');await page.waitForFunction(()=>g.itemZones.some(z=>z.itemId==='nullifier'&&z.type==='itemTracking'));await page.evaluate(()=>g.setPaused(true));assert.ok(await page.evaluate(()=>enemy.statuses.haste));await advance(.5);assert.equal(await page.evaluate(()=>!!enemy.statuses.haste),false);assert.ok(await page.evaluate(()=>enemy.statuses['itemDebuff:nullifier']));check('Nullifier purges at arrival and keeps its timed continuous-purge status');
 }
 const prepareHarpoon=()=>page.evaluate(()=>{
  const p=g.player;
  itemDraws=[];enemy.statuses={};enemy.x=p.x+600;enemy.y=p.y;
  p.angle=Math.PI;p.inventoryMeta[2].cooldownRemaining=0;(p.itemCooldowns||={}).harpoon=0;p.mana=p.maxMana;
  g.setPaused(false);
 });
 await prepareHarpoon();
 await page.evaluate(()=>{
  window.stepWithTracking=g.step;g.step=()=>{};
  window.useItemWithTracking=g.useItem;
  g.useItem=function(...args){
   const result=useItemWithTracking.apply(this,args);
   return new Promise(resolve=>{window.ackHarpoon=()=>resolve(result);});
  };
 });
 await page.locator('#inventory [data-slot-area="inventory"][data-slot-index="2"]').dblclick();
 await page.waitForSelector('#item-target-prompt');
 const target=await page.evaluate(()=>r.worldToScreen(enemy.x,enemy.y));
 await page.mouse.click(target.x,target.y);
 await page.waitForFunction(()=>g.player.itemWindup);
 const move=await page.evaluate(()=>r.worldToScreen(g.player.x-350,g.player.y));
 await page.mouse.click(move.x,move.y,{button:'right'});
 await page.waitForFunction(()=>!g.player.itemWindup&&g.player.destination);
 await page.evaluate(()=>{ackHarpoon();g.useItem=useItemWithTracking;g.step=stepWithTracking;});
 await advance(.2);
 assert.ok(await page.evaluate(()=>g.player.mana===g.player.maxMana&&g.player.itemCooldowns.harpoon===0&&!g.itemZones.some(z=>z.itemId==='harpoon')));
 check('A ground move cancels aimed Harpoon while its input acknowledgement is pending');

 const launchHarpoon=async()=>{
  await prepareHarpoon();
  await aim();await page.keyboard.press('3');
  await page.waitForFunction(()=>g.itemZones.some(z=>z.itemId==='harpoon'&&z.type==='itemTracking'));
  await page.evaluate(()=>g.setPaused(true));
  await page.waitForFunction(()=>itemDraws.some(d=>d.visual==='harpoon'));
  assert.equal(await page.evaluate(()=>Boolean(g.player.forcedMotion||enemy.forcedMotion)),false);
 };
 await launchHarpoon();
 await page.evaluate(async()=>{
  const {useItem}=await import('/src/item-runtime.js');
  enemy.inventory=['blink'];enemy.inventoryMeta=[];enemy.lastHeroDamageAt=-Infinity;
  g._refreshHero(enemy);
  g.setPaused(false);
  const result=useItem(g,enemy,0,{x:enemy.x,y:enemy.y+200});
  g.setPaused(true);
  if(!result.ok)throw Error(result.reason);
 });
 await advance(.4);
 assert.equal(await page.evaluate(()=>Boolean(g.player.forcedMotion||enemy.forcedMotion)),false);
 assert.equal(await page.evaluate(()=>g.itemZones.some(z=>z.itemId==='harpoon')),false);

 await launchHarpoon();
 await page.evaluate(()=>{enemy.y+=200;});await advance(.4);
 assert.ok(await page.evaluate(()=>g.player.forcedMotion&&enemy.forcedMotion));
 check('Harpoon hotkey draws its own projectile, misses after Blink and pulls a normally moved target at impact');
 assert.deepEqual(errors,[]);await writeFile('artifacts/item-tracking-browser-report.json',JSON.stringify({checks,errors},null,2));
}finally{await browser.close();}
