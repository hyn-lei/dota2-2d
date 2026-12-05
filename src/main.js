import { Game } from './engine.js';
import { Renderer } from './renderer.js';
import {heroSpriteContainsPoint} from './hero-sprites.js';
import { HEROES, ITEMS, WORLD } from './data.js';
import { ITEM_BY_ID } from './item-data.js';
import { physicalDamageMultiplier } from './hero-stats.js';
import { auraManaRegen } from './hero-runtime.js';
import { mountStatusBar, updateStatusBar } from './status-ui.js';
import { mountSkills, updateSkills, toggleTalents } from './skills-ui.js';
import {flagbearerAura} from './unit-auras.js';
import {quickbuyPlan} from './inventory.js';
import { icon, mark } from './icons.js';
import { mountShop } from './shop-ui.js';
import { mountCoop, exitCoopMatch } from './coop-ui.js';
import { loadMatch, storeMatch, restoreMatch, clearMatch } from './game-save.js';
import {loadBindings,getBindings,skillKey,coreBinding,extraKey,shopKey} from './keybindings.js';
import {keybindingsHTML,mountKeybindings} from './keybindings-ui.js';
import {weakIllusion,strongIllusion} from './illusions.js';
import {developerModeHTML,mountDeveloperMode} from './developer-mode-ui.js';
import {developerModeState,disableDeveloperMode} from './developer-mode.js';
import {appendDraftHistory,draftRecord} from './bot-draft.js';
import {loadDraftHistory,storeDraftHistory} from './draft-history.js';
import {hasExpiredMatchTime} from './match-clock.js';
import {mountHeroUpgrades} from './hero-upgrades-ui.js';
import {armletDrain} from './armlet-runtime.js';
import {mountWorldControls,worldObjectiveAt,objectiveNames} from './world-controls.js';
import {DIFFICULTIES,normalizeDifficulty} from './bot-difficulty.js';

const $ = (s) => document.querySelector(s);
const app = $('#app');
const difficultyOptions=()=>DIFFICULTIES.map(d=>`<option value="${d.id}">${d.name}</option>`).join('');
let preferences={sound:true,difficulty:'normal',hero:'juggernaut'};
let history={matches:0,wins:0,bestKills:0};
try{preferences={...preferences,...JSON.parse(localStorage.getItem('af-preferences')||'{}')};history={...history,...JSON.parse(localStorage.getItem('af-history')||'{}')};}catch{}
if(!HEROES[preferences.hero])preferences.hero='juggernaut';
preferences.difficulty=normalizeDifficulty(preferences.difficulty);
let chosen=preferences.hero,view='lobby',game=null,renderer=null,modal=null,shopOpen=false,keys=new Set(),pointer={x:0,y:0},hudAt=0,lastFrame=0,lastStatus='playing',toastTimer,returnFocus;
let audioContext,shopUI,heroUpgradesUI,worldControls;
let bindingEditor=null;
let checkpointAt=0,checkpointError=false;
let matchTimeResetting=false;
const save=()=>{try{localStorage.setItem('af-preferences',JSON.stringify(preferences));localStorage.setItem('af-history',JSON.stringify(history));}catch{}};
function browserStorage(){try{return localStorage;}catch{return null;}}
let aiDraftHistory=loadDraftHistory(browserStorage());
loadBindings(browserStorage());
function checkpointMatch(){
  if(matchTimeResetting||!game||game.isNetwork||game.status!=='playing')return;
  const result=storeMatch(browserStorage(),game);checkpointAt=performance.now();
  const label=$('#match-mode');
  if(label){const difficulty=DIFFICULTIES.find(d=>d.id===game.difficulty);label.textContent=`单机 · ${difficulty.name} · ${result.ok?'已自动存档':'存档失败'}`;label.title=result.ok?`${difficulty.description} 本地保存于 ${new Date(result.savedAt).toLocaleTimeString()}，关闭网页后可在大厅继续`:result.reason;label.classList.toggle('save-failed',!result.ok);}
  if(!result.ok&&!checkpointError)toast(result.reason);
  checkpointError=!result.ok;
}
function resetExpiredMatch(){
  if(matchTimeResetting)return true;
  if(!hasExpiredMatchTime(game))return false;
  // Set the guard before deletion/reload so pagehide and beforeunload cannot save this match again.
  matchTimeResetting=true;keys.clear();disableDeveloperMode(game);clearMatch(browserStorage());
  window.location.reload();return true;
}
function resumeMatch(){
  const saved=loadMatch(browserStorage());
  if(!saved.record){toast(saved.error||'没有可继续的单机存档');return;}
  try{startGame(restoreMatch(saved.record),true);}catch{toast('存档暂时无法恢复，原存档已保留');}
}
const clock=(seconds)=>`${Math.floor(seconds/60).toString().padStart(2,'0')}:${Math.floor(seconds%60).toString().padStart(2,'0')}`;
function sound(type='click'){
  if(!preferences.sound)return;
  try{audioContext??=new (window.AudioContext||window.webkitAudioContext)();audioContext.resume();const o=audioContext.createOscillator(),g=audioContext.createGain();o.type=type==='cast'?'triangle':'sine';o.frequency.setValueAtTime(type==='cast'?520:type==='start'?180:350,audioContext.currentTime);o.frequency.exponentialRampToValueAtTime(type==='start'?540:160,audioContext.currentTime+.14);g.gain.setValueAtTime(.045,audioContext.currentTime);g.gain.exponentialRampToValueAtTime(.001,audioContext.currentTime+.22);o.connect(g);g.connect(audioContext.destination);o.start();o.stop(audioContext.currentTime+.23);}catch{}
}
function toast(message){const el=$('#toast');if(!el)return;el.textContent=message;el.classList.add('visible');clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove('visible'),2600);}
function setupRenderer(){renderer?.destroy();renderer=new Renderer($('#battlefield'));}
function portrait(h,cls=''){return `<img class="${cls}" src="/${h.portrait}" alt="${h.name}" draggable="false" />`;}
function renderLobby(){
  if(game?.isNetwork){exitCoopMatch();return;}
  disableDeveloperMode(game);
  if(game?.status==='playing'){game.clearMovement(game.player);game.setPaused(true);checkpointMatch();}
  cancelItemUse();
  view='lobby';game=null;modal=null;shopOpen=false;keys.clear();
  const saved=loadMatch(browserStorage()),resume=saved.record;
  app.innerHTML=`<main class="lobby">
    <canvas id="battlefield" class="lobby-canvas" aria-label="远古战场的动态森林背景"></canvas>
    <header class="masthead">
      <a class="brand" href="#" aria-label="Ancient Front 首页"><span class="brand-mark">${mark()}</span><span class="brand-name">DOTA <span>2D</span><small>ANCIENT FRONT</small></span></a>
      <nav class="main-nav" aria-label="主导航"><button class="nav-item active" data-nav="battle">战场<span>BATTLEFIELD</span></button><button class="nav-item" data-nav="heroes">英雄档案<span>HEROES</span></button><button class="nav-item" data-nav="guide">作战指南<span>HOW TO PLAY</span></button></nav>
      <div class="header-tools"><span class="online-label"><i></i> 本地战场已就绪</span><button class="icon-button sound-toggle" aria-label="切换音效" title="切换音效">${icon(preferences.sound?'volume':'mute')}</button><button class="icon-button settings-button" aria-label="游戏设置" title="游戏设置">${icon('settings')}</button></div>
    </header>
    <section class="hero-stage" aria-label="选择你的英雄">
      <div class="hero-stage-copy"><div class="eyebrow"><span></span> 选择英雄</div><h1 id="lobby-hero-name"></h1><p class="main-subtitle" id="lobby-hero-english"></p>
        <div class="selected-info" id="selected-info"></div>
        <div class="lobby-skills" id="lobby-skills"></div>
        <button class="text-button hero-detail">查看英雄技能 ${icon('chevron')}</button>
      </div>
      <div class="hero-art"><div class="hero-aura"></div><span class="hero-ghost-name" id="hero-ghost"></span><img id="hero-render" draggable="false" /><div class="hero-ground"></div></div>
      <div class="hero-side-label"><span id="hero-index">01</span><i></i><span>CHOOSE YOUR<br/>LEGEND</span></div>
      <div class="battle-note"><span class="tiny-diamond"></span><div>熟悉的战场，全新的视角。<small>三路争锋 · 英雄成长 · 远古之战</small></div></div>
    </section>
    <section class="selection-dock" aria-label="英雄与对局选项"><div class="roster-label"><span class="eyebrow">YOUR HERO</span><strong>选择英雄</strong><small>01 — ${String(Object.keys(HEROES).length).padStart(2,'0')}</small></div><div class="hero-roster" style="--hero-count:${Object.keys(HEROES).length}">${Object.values(HEROES).map((h,i)=>`<button class="hero-option ${h.id===chosen?'selected':''}" data-hero="${h.id}" aria-pressed="${h.id===chosen}"><span class="roster-art">${portrait(h)}<span class="hero-check">${icon('check')}</span></span><span class="roster-text"><strong>${h.name}</strong><small>${h.role}</small></span><span class="roster-number">0${i+1}</span></button>`).join('')}</div>
      <div class="launch-area"><div class="match-settings"><span><i></i> 单人人机 <b>5 V 5</b></span><label class="difficulty-label" for="difficulty">难度 <select id="difficulty" aria-label="对局难度">${difficultyOptions()}</select></label></div>${resume?`<button id="resume-game" class="resume-game"><strong>继续上次对局</strong><small>${HEROES[resume.state.heroChoice].name} · ${clock(resume.state.time)} · 等级 ${resume.state.entities.find(e=>e.isPlayer).level}</small></button>`:''}${saved.error?`<p class="save-warning" role="status">${escapeHtml(saved.error)}</p>`:''}<button id="start-game" class="primary-button"><span>${resume?'开始新对局':'进入战场'}<small>ENTER THE BATTLE</small></span>${icon('arrow')}</button></div>
    </section>
    <footer class="lobby-footer"><span>2D MOBA EXPERIENCE <i> / </i> 非官方同人原型</span><button class="history-button">${icon('flag')} 战绩 <strong>${history.wins}</strong> 胜 <span>·</span> ${history.matches} 场</button><span class="footer-version">LOCAL PLAY <i></i> V 1.0</span></footer>
    <div id="toast" role="status"></div><div id="modal-root"></div>
  </main>`;
  setupRenderer();selectHero(chosen,false);$('#difficulty').value=preferences.difficulty;
  document.querySelectorAll('[data-hero]').forEach(b=>b.onclick=()=>selectHero(b.dataset.hero));
  $('#start-game').onclick=startGame;
  $('#resume-game')?.addEventListener('click',resumeMatch);
  $('#difficulty').onchange=e=>{preferences.difficulty=e.target.value;save();};
  $('.hero-detail').onclick=()=>openModal('hero');
  $('.history-button').onclick=()=>openModal('history');
  $('.brand').onclick=e=>{e.preventDefault();sound();};
  document.querySelectorAll('[data-nav]').forEach(b=>b.onclick=()=>{if(b.dataset.nav!=='battle')openModal(b.dataset.nav==='heroes'?'hero':'guide');});
  bindShared();
  mountCoop({get heroId(){return chosen;},start:startGame,notify:toast,end:message=>{game=null;renderLobby();toast(message);}});
  window.scrollTo(0,0);
}
function selectHero(id,playSound=true){
  chosen=id;preferences.hero=id;save();const h=HEROES[id];if(playSound)sound();
  $('#lobby-hero-name').textContent=h.name;$('#lobby-hero-english').textContent=h.en;
  document.querySelectorAll('[data-hero]').forEach(b=>{b.classList.toggle('selected',b.dataset.hero===id);b.setAttribute('aria-pressed',String(b.dataset.hero===id));});
  $('#selected-info').innerHTML=`<div class="hero-attribute"><span>${icon(h.attribute==='智力'?'crystal':h.attribute==='力量'?'shield':'swords')} ${h.attribute}</span><i></i>${h.role}</div><h2>${h.name}<span>${h.en}</span></h2><p>${h.description}</p>`;
  $('#lobby-skills').innerHTML=h.skills.map((s,i)=>`<button class="lobby-skill" style="--skill-color:${s.color}" aria-label="${s.name}：${s.description}" title="${skillKey(i)} · ${s.name} — ${s.description}"><img src="/assets/abilities/${s.id}.png" alt=""/><kbd>${skillKey(i)}</kbd></button>`).join('');
  document.querySelectorAll('.lobby-skill').forEach(b=>b.onclick=()=>openModal('hero'));
  const img=$('#hero-render');img.src='/'+h.render;img.alt=h.name+'英雄立绘';img.classList.remove('arrive');void img.offsetWidth;img.classList.add('arrive');
  $('#hero-ghost').textContent=h.en;$('#hero-index').textContent='0'+(Object.keys(HEROES).indexOf(id)+1);document.documentElement.style.setProperty('--hero-color',h.color);
}
function bindShared(){
  $('.sound-toggle').onclick=()=>{preferences.sound=!preferences.sound;save();$('.sound-toggle').innerHTML=icon(preferences.sound?'volume':'mute');toast(preferences.sound?'音效已开启':'音效已关闭');};
  $('.settings-button')?.addEventListener('click',()=>openModal('settings'));
}
function startGame(providedGame=null,resume=false){
  if(game?.isNetwork&&!providedGame?.isNetwork){exitCoopMatch();return;}
  if(!providedGame?.isNetwork&&!resume){
    checkpointMatch();const saved=loadMatch(browserStorage());
    if(saved.hasSave&&!window.confirm('开始新对局将替换上次的单机存档，无法再继续原对局。确定开始吗？'))return;
  }
  if(providedGame instanceof Game)chosen=providedGame.player.heroId;
  disableDeveloperMode(game);
  cancelItemUse();
  sound('start');view='match';modal=null;shopOpen=false;keys.clear();
  const storage=browserStorage();aiDraftHistory=loadDraftHistory(storage,aiDraftHistory);
  game=providedGame instanceof Game?providedGame:new Game({hero:chosen,difficulty:preferences.difficulty,seed:Math.floor(Math.random()*4294967296),draftHistory:aiDraftHistory});
  if(!resume&&!game.isNetwork){aiDraftHistory=appendDraftHistory(aiDraftHistory,draftRecord(game));storeDraftHistory(storage,aiDraftHistory);}
  lastStatus='playing';checkpointAt=0;checkpointError=false;
  const h=HEROES[chosen];
  app.innerHTML=`<main class="match"><canvas id="battlefield" aria-label="2D 对战战场，左键查看单位，右键移动与攻击，Q W E R 释放技能" tabindex="0"></canvas>
    <header class="match-header"><button class="match-brand" aria-label="暂停与菜单">${mark()}<span>ANCIENT<br/>FRONT</span></button><button class="match-settings-button settings-button" aria-label="游戏设置" title="游戏设置">${icon('settings')}</button><div class="scoreboard"><div class="team-name radiant">天辉 <span>RADIANT</span></div><strong id="radiant-score">0</strong><div class="match-clock">${icon('sun')}<b id="match-time">00:00</b><small id="match-mode">5V5 · 人机对战</small></div><strong id="dire-score">0</strong><div class="team-name dire">夜魇 <span>DIRE</span></div></div><div class="match-tools"><button class="icon-button" id="guide-button" aria-label="作战指南" title="作战指南 H">${icon('help')}</button><button class="icon-button sound-toggle" aria-label="切换音效">${icon(preferences.sound?'volume':'mute')}</button><button class="icon-button" id="pause-button" aria-label="暂停游戏" title="暂停 Esc">${icon('pause')}</button></div></header>
    <aside class="objective"><span class="objective-icon">${icon('tower')}</span><div><span class="eyebrow">当前目标</span><strong id="objective-text">跟随兵线，攻破敌方防御塔</strong><small id="tower-count">敌方防御塔 11 / 11 · 兵营 6 / 6</small></div></aside><div id="event-feed" class="event-feed" aria-live="polite"></div>
    <div id="death-overlay" class="death-overlay" hidden><span>你已阵亡</span><strong id="respawn-count">10</strong><small>即将于泉水重生</small></div><div class="recall-progress" id="recall-progress" hidden><span>正在传送回泉水</span><div><i id="recall-fill"></i></div><small>移动、施法或受到伤害会打断回城</small></div>
    <div class="control-hint" id="control-hint"><span><b>左键</b> 属性 / 装备</span><span><b>右键</b> 移动 / 攻击</span><span><b id="skill-control-keys">${getBindings().skills.map(k=>k.toUpperCase()).join(' ')}</b> 技能</span><span><b>滚轮</b> 缩放</span><span><b>空格</b> 回到英雄</span><button aria-label="隐藏操作提示">${icon('close')}</button></div>
    <div class="map-tools"><span>7.42 <i>标准地图</i></span><button id="map-overview" title="M · 查看全图">全图 M</button><button id="map-center" title="空格 · 返回英雄">跟随英雄</button><button id="camp-bounds" title="Alt · 显示野怪刷新范围">营地范围</button></div>
    <footer class="game-hud"><div class="minimap-wrap"><canvas id="minimap" width="240" height="240" aria-label="小地图，单击查看区域，右键移动"></canvas><span>DOTA 2 · 7.42</span></div>
      <section class="hero-hud" aria-label="英雄状态"><div class="hud-hero-title"><strong>${h.name}</strong></div><div class="hud-portrait"><img src="/${h.portrait}" alt="${h.name}头部肖像" draggable="false"/><span id="hero-level">1</span><div class="xp-bar" title="经验值"><i id="xp-fill"></i></div></div><div class="hero-stats"><span title="攻击力">${icon('sword')}<b id="stat-damage">${h.damage}</b></span><span title="护甲">${icon('shield')}<b id="stat-armor">${h.armor}</b></span><span title="移动速度">${icon('boots')}<b id="stat-speed">${h.speed}</b></span></div></section>
      <section class="abilities" aria-label="英雄技能"></section>
      <div class="hud-vitals"><div class="vital-bar health"><i id="hp-fill"></i><span id="hp-label"></span><small id="hp-regen"></small></div><div class="vital-bar mana"><i id="mana-fill"></i><span id="mana-label"></span><small id="mana-regen"></small></div></div>
      <section class="inventory-section" aria-label="装备与商店"><div id="inventory" class="inventory"></div><div class="hero-upgrades" aria-label="神杖与魔晶升级"></div></section>
      <section class="hud-economy" aria-label="经济与信使"><div class="hud-courier"><button data-hud-courier="deliver" title="信使运送物品">${icon('bag')}</button><button data-hud-courier="return" title="信使返回泉水">${icon('home')}</button><button id="hud-quickbuy" title="G · 快捷购买">${icon('coin')}</button></div><div id="hud-quickbuy-items" aria-label="快捷购买队列"></div><button id="shop-button" class="shop-button">${icon('coin')}<strong id="gold">600</strong><span>商店</span>${icon('bag')}</button></section>
      <div class="match-player-stats"><span>K / D / A <b id="kda">0 / 0 / 0</b></span><span>正补 <b id="last-hits">0</b></span></div>
    </footer><aside id="shop" class="shop-panel" hidden></aside><div id="toast" role="status"></div><div id="modal-root"></div></main>`;
  setupRenderer();renderer.center(game.player);bindShared();
  shopUI=mountShop($('#shop'),$('#inventory'),game,{close:toggleShop,open:()=>{if(!shopOpen)toggleShop();},notify:toast,useItem:(index,area,point)=>point?useItem(index,area,point):beginItemUse(index,area),changed:()=>{sound();updateHud();},locate:point=>{renderer.zoom=.4;renderer.lookAt(point.x,point.y);toast('已定位神秘商店，右键前往金色标记处');}});
  mountSkills($('.abilities'),game,{cast,castSelf:i=>cast(i,true),autocast:async i=>{const activeGame=game,result=await controlledAction('toggleAutocast',[i]);if(game!==activeGame)return;if(!result.ok)toast(result.reason);updateHud();},learn:i=>learn('learnAbility',i),talent:i=>learn('learnTalent',i),attributes:()=>learn('learnAttributes'),recall});
  const roster=game.roster||game.entities.filter(e=>e.kind==='hero');
  if(game.isNetwork){const ai=roster.filter(e=>e.team===0&&e.controller==='ai').length;document.querySelector('.match-clock small').textContent=ai?`${5-ai} 真人 + ${ai} 困难 AI`:'五真人 · 噩梦 AI';}
  $('.abilities').addEventListener('click',e=>{const b=e.target.closest('[data-extra]');if(b&&game.canControl(game.selected))castExtra(b.dataset.extra);});
  mountStatusBar($('.hud-vitals'));
  heroUpgradesUI=mountHeroUpgrades($('.hero-upgrades'),game);
  worldControls=mountWorldControls($('.map-tools'),game,toast);
  $('.hud-economy').addEventListener('click',async e=>{const command=e.target.closest('[data-hud-courier]');if(command){const result=await game.courierCommand(command.dataset.hudCourier);if(!result.ok)toast(result.reason);}});
  $('#hud-quickbuy').onclick=async()=>{const result=await game.buyQuick();if(!result.ok)toast(result.reason);updateHud();};
  const buyHudItem=async e=>{const button=e.target.closest('[data-hud-buy]');if(!button)return;e.preventDefault();const activeGame=game,result=await activeGame.buy(button.dataset.hudBuy);if(game!==activeGame)return;if(!result.ok)toast(result.reason);else sound();updateHud();};
  $('#hud-quickbuy-items').addEventListener('click',buyHudItem);$('#hud-quickbuy-items').addEventListener('contextmenu',buyHudItem);
  $('.game-hud').insertAdjacentHTML('beforeend','<div class="illusion-controls" hidden><span></span><button id="select-all-owned" title="F2 · 选择英雄和全部受控单位">全部单位</button><button id="select-owned-only" title="F4 · 选择英雄以外的受控单位">其他单位</button><button id="stop-controlled-unit">停止</button><button id="return-own-hero" title="F1 · 返回英雄">返回英雄</button><div id="owned-unit-buttons"></div></div>');
  $('#stop-controlled-unit').onclick=()=>controlledAction('stop');$('#return-own-hero').onclick=restoreOwnHero;
  $('#select-all-owned').onclick=()=>{game.selectControlledGroup(true);updateHud();};$('#select-owned-only').onclick=()=>{game.selectControlledGroup(false);updateHud();};
  updateHud();
  $('.match-header').insertAdjacentHTML('afterend',`<div class="match-roster" aria-label="点击英雄头像查看属性与装备">${[0,1].map(team=>`<div class="roster-team ${team?'dire':'radiant'}"><span>${team?'夜魇':'天辉'}</span>${roster.filter(e=>e.team===team).map(e=>`<button data-inspect-hero="${e.id}" title="查看${e.name}${game.isNetwork&&e.team===0&&e.controller==='ai'?'（困难 AI 队友）':''}的属性和装备" aria-label="查看${team?'敌方':'友方'}${e.name}">${portrait(HEROES[e.heroId])}${game.isNetwork&&e.team===0&&e.controller==='ai'?'<small class="roster-ai-label">AI</small>':''}</button>`).join('')}</div>`).join('')}</div>`);
  document.querySelectorAll('[data-inspect-hero]').forEach(b=>b.onclick=()=>{game.selectEntity(b.dataset.inspectHero);updateHud();if(b.dataset.inspectHero===game.player.id)showUnitDetails(true);});
  $('.hero-hud').insertAdjacentHTML('beforeend','<button id="hero-details" class="hero-details" title="查看所选单位完整属性">详细属性 <span id="attribute-summary"></span></button>');
  $('.hero-hud').insertAdjacentHTML('beforeend','<div id="hero-stat-tooltip" class="hero-stat-tooltip" role="tooltip" hidden></div>');
  const detail=$('#hero-details'),tip=$('#hero-stat-tooltip');
  const showDetails=()=>showUnitDetails();
  detail.onpointerenter=showDetails;detail.onfocus=showDetails;
  $('.hero-hud').onpointerleave=()=>{if(tip.dataset.pinned!=='true')hideUnitDetails();};
  detail.onblur=()=>{if(tip.dataset.pinned!=='true')hideUnitDetails();};
  detail.onclick=()=>showUnitDetails(true);
  const unitPortrait=$('.hud-portrait');unitPortrait.id='hud-unit-details';unitPortrait.tabIndex=0;unitPortrait.setAttribute('role','button');unitPortrait.setAttribute('aria-controls','hero-stat-tooltip');unitPortrait.setAttribute('aria-expanded','false');unitPortrait.title='点击查看详细属性';
  unitPortrait.onclick=()=>tip.hidden||tip.dataset.pinned!=='true'?showUnitDetails(true):hideUnitDetails();
  unitPortrait.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();unitPortrait.click();}};
  tip.onclick=e=>{if(e.target.closest('[data-close-unit-details]'))hideUnitDetails();};
  $('#map-overview').onclick=()=>{renderer.zoom=Math.max(.01,Math.min(renderer.w-40,renderer.h-360)/WORLD.width);renderer.lookAt(WORLD.width/2,WORLD.height/2);};
  $('#map-center').onclick=()=>{restoreOwnHero();renderer.zoom=Math.max(.3,Math.min(.5,renderer.w/3200));renderer.center(game.player);};
  $('#camp-bounds').onclick=()=>{renderer.showCampBounds=!renderer.showCampBounds;$('#camp-bounds').classList.toggle('active',renderer.showCampBounds);};
  const canvas=$('#battlefield');canvas.addEventListener('contextmenu',e=>e.preventDefault());
  const hitTest=(p,itemsFirst=false)=>{
    const shown=game.renderView?.()||game;
    return shown.entities.filter(u=>!u.dead&&shown.canSee(shown.player,u)&&
      (Math.hypot(u.x-p.x,u.y-p.y)<Math.max(u.radius||24,18/renderer.zoom)||renderer.zoom>=.15&&heroSpriteContainsPoint(u,p,shown.time,renderer.heroAttacks.pose(u,shown.time))))
      .sort((a,b)=>(itemsFirst?Number(b.kind==='droppedItem')-Number(a.kind==='droppedItem'):0)||Math.hypot(a.x-p.x,a.y-p.y)-Math.hypot(b.x-p.x,b.y-p.y))[0];
  };
  let dragging=null;
  canvas.addEventListener('pointermove',e=>{const r=canvas.getBoundingClientRect();pointer={x:e.clientX-r.left,y:e.clientY-r.top};if(dragging){renderer.pan(dragging.x-e.clientX,dragging.y-e.clientY);dragging={x:e.clientX,y:e.clientY};}renderer.hoverId=hitTest(renderer.screenToWorld(pointer.x,pointer.y))?.id;});
  canvas.addEventListener('pointerup',()=>dragging=null);
  canvas.addEventListener('pointercancel',()=>dragging=null);
  canvas.addEventListener('wheel',e=>{e.preventDefault();renderer.setZoom(e.deltaY<0?1.12:1/1.12,{x:e.offsetX,y:e.offsetY});},{passive:false});
  canvas.addEventListener('pointerdown',async e=>{
    if(game.status!=='playing')return;e.preventDefault();canvas.focus();const rect=canvas.getBoundingClientRect(),p=renderer.screenToWorld(e.clientX-rect.left,e.clientY-rect.top);pointer={x:e.clientX-rect.left,y:e.clientY-rect.top};
    if(e.button===1){dragging={x:e.clientX,y:e.clientY};canvas.setPointerCapture(e.pointerId);return;}
    const target=hitTest(p,e.button===2);
    if(pendingItem){
      if(e.button===2){cancelItemUse();return;}
      if(e.button!==0)return;
      if(pendingItem.extraId){await chooseVectorPoint(p);return;}
      const {index,area,uid}=pendingItem,info=game.itemState(index,area,game.controlledUnit);
      if(info.meta?.uid!==uid){cancelItemUse();toast('物品位置已改变');return;}
      const share=e.ctrlKey&&['ward_observer','ward_sentry','ward_dispenser'].includes(info.id);
      if(info.id==='harpoon')cancelItemUse();
      useItem(index,area,share?{...p,share:true}:p);return;
    }
    const objective=worldObjectiveAt(game,p,Math.max(45,18/renderer.zoom));
    if(objective&&e.button===2&&(!target||target.team===game.player.team)){
      if(objective.objectiveType==='powerRune'||Math.hypot(game.player.x-objective.x,game.player.y-objective.y)>250){restoreOwnHero();controlledAction('moveTo',[objective.x,objective.y]);renderer.mark(objective.x,objective.y);toast(`${objectiveNames[objective.objectiveType]} · 靠近后${objective.objectiveType==='powerRune'?'自动拾取':'右键使用'}`);}
      else{const result=await game.interactObjective(objective.id);if(!result.ok)toast(result.reason);}
      return;
    }
    if(target?.kind==='droppedItem'&&e.button===2){const result=await game.pickupOrApproach(target.id);if(result.approaching)toast('靠近后拾取物品');else if(!result.ok)toast(result.reason);updateHud();return;}
    if(e.button===0){game.selectEntity(target?.id||game.player.id);updateHud();return;}
    if(e.button!==2||game.paused||game.controlledUnit.dead)return;
    if(game.canAttackTarget(game.controlledUnit,target)){controlledAction('attackTarget',[target.id]);renderer.mark(target.x,target.y);}else{controlledAction('moveTo',[p.x,p.y]);renderer.mark(p.x,p.y);}
  });
  refreshBindingHints();
  $('#pause-button').onclick=()=>openModal('pause');$('.match-brand').onclick=()=>openModal('pause');$('#guide-button').onclick=()=>openModal('guide');
  $('#shop-button').onclick=toggleShop;
  $('#control-hint button').onclick=()=>$('#control-hint').remove();
  const mini=$('#minimap');mini.oncontextmenu=e=>e.preventDefault();mini.onpointerdown=e=>{e.preventDefault();const r=mini.getBoundingClientRect(),p=renderer.minimapToWorld(mini,e.clientX-r.left,e.clientY-r.top);if(!p)return;if(e.button===2){controlledAction('moveTo',[p.x,p.y]);renderer.mark(p.x,p.y);}else{if(renderer.zoom<.15)renderer.zoom=Math.max(.3,Math.min(.5,renderer.w/3200));renderer.lookAt(p.x,p.y);}};
  toast('你已加入天辉。带领兵线，摧毁夜魇的远古遗迹。');
  checkpointMatch();
  if(resume)openModal('restored');
  window.scrollTo(0,0);
}
function restoreOwnHero(){if(game){game.selectEntity(game.player.id);updateHud();}}
function prepareControlledUnit(){if(!game.canControl(game.selected))restoreOwnHero();return game.controlledUnit;}
function controlledAction(action,args=[]){
 const unit=game.controlledUnit,group=['moveTo','setMovement','attackTarget','stop'].includes(action);
 let units=group?(game.selectedIds||[unit.id]).map(id=>game.entities.find(e=>e.id===id)).filter(e=>e&&!e.dead&&e.hp>0&&game.canControl(e)):[unit];
 if(!units.length)units=[unit];
 const results=units.map(e=>e.id===game.player.id?game[action](...args):game.unitCommand(e.id,action,args));
 if(results.length===1)return results[0];return Promise.all(results).then(values=>values.find(v=>v?.ok===false)||{ok:true});
}
async function cast(i,self=false){if(!game||modal)return;const unit=prepareControlledUnit(),activeGame=game,target=self?unit:renderer.screenToWorld(pointer.x||renderer.w/2,pointer.y||renderer.h/2);const r=await controlledAction('cast',[i,target]);if(game!==activeGame)return;if(r.ok){if(game.skill(i,unit).kind==='active'||unit.heroId==='ogre_magi'||unit.heroId==='weaver'&&i===2)keys.clear();sound('cast');updateHud();}else toast(r.reason||'暂时无法施放技能');}
let pendingItem=null;
function cancelItemUse(){pendingItem=null;$('#battlefield')?.classList.remove('item-targeting');$('#item-target-prompt')?.remove();}
function targetingPrompt(text){
 $('#battlefield').classList.add('item-targeting');
 $('.match').insertAdjacentHTML('beforeend',`<div id="item-target-prompt" role="status">${escapeHtml(text)}</div>`);
}
function beginItemUse(index,area='inventory'){
 if(!game||modal)return;const unit=prepareControlledUnit(),info=game.itemState(index,area,unit);if(!info.active){toast(weakIllusion(unit)?'弱幻象不能使用主动装备':'这是被动物品');return;}
 if(info.cooldown||info.ready){toast('物品尚未就绪');return;}
 if(shopOpen)toggleShop();
 const noTarget=info.item.behaviors.some(b=>b.endsWith('_NO_TARGET')||b.endsWith('_TOGGLE'));
 if(noTarget){useItem(index,area,unit);return;}
 cancelItemUse();pendingItem={index,area,uid:info.meta.uid};
 const ward=['ward_observer','ward_sentry','ward_dispenser'].includes(info.id);
 targetingPrompt(`${info.item.name} · 左键选择目标${ward?' · Ctrl + 左键分享':''} · 右键 / Esc 取消`);
}
async function useItem(index,area='inventory',point){if(!game||modal)return;const unit=prepareControlledUnit(),activeGame=game,aim=point||renderer.screenToWorld(pointer.x||renderer.w/2,pointer.y||renderer.h/2),result=await controlledAction('useItem',[index,aim,area]);if(game!==activeGame)return;if(result.ok){cancelItemUse();sound('cast');updateHud();}else toast(result.reason);}
async function chooseVectorPoint(point){
 const pending=pendingItem,unit=game.controlledUnit;
 if(unit.id!==pending.unitId||unit.dead){cancelItemUse();return;}
 if(!pending.anchor){
  pending.anchor=point;
  renderer.mark(point.x,point.y);
  $('#item-target-prompt').textContent='狂风之力 · 左键确定风向 · 右键 / Esc 取消';
  return;
 }
 const x=point.x-pending.anchor.x,y=point.y-pending.anchor.y,length=Math.hypot(x,y);
 if(length<1){toast('请选择与施法位置不同的风向点');return;}
 cancelItemUse();
 await castExtra(pending.extraId,false,{...pending.anchor,direction:{x:x/length,y:y/length}});
}
async function castExtra(id,self=false,point=null){
 if(!game||modal)return;
 const unit=prepareControlledUnit(),activeGame=game;
 if(id==='windrunner_gale_force'&&!point){
  cancelItemUse();pendingItem={extraId:id,unitId:unit.id,anchor:null};
  targetingPrompt('狂风之力 · 左键确定施法位置 · 右键 / Esc 取消');return;
 }
 const target=point||(self?unit:renderer.screenToWorld(pointer.x||renderer.w/2,pointer.y||renderer.h/2));
 const result=await controlledAction('castExtra',[id,target]);
 if(game!==activeGame)return;
 if(result.ok){keys.clear();sound('cast');updateHud();}else toast(result.reason);
}
async function learn(method,index){if(!game||modal)return;restoreOwnHero();const activeGame=game,result=await activeGame[method](index);if(game!==activeGame)return;if(result.ok){sound();updateHud();}else toast(result.reason);}
async function recall(){if(!game)return;prepareControlledUnit();const activeGame=game,r=await controlledAction('recall');if(game!==activeGame)return;if(!r.ok)toast(r.reason||'暂时无法回城');else sound();}
let previousFeed='';
function updateHud(){
  if(!game||view!=='match')return;const actor=game.player,p=game.selected,h=HEROES[p.heroId],hero=['hero','illusion'].includes(p.kind);
  const developer=developerModeState(game).enabled;$('.settings-button').classList.toggle('developer-mode-active',developer);$('.settings-button').title=developer?'游戏设置 · 开发者模式已开启':'游戏设置';
  const hud=$('.game-hud');hud.dataset.unitId=p.id;hud.dataset.unitKind=p.kind;hud.dataset.ownership=p.id===actor.id?'own':p.team===actor.team?'ally':'enemy';
  $('.hud-hero-title strong').textContent=p.name||unitLabels[p.kind];
  $('#hud-unit-details')?.setAttribute('aria-label',`查看${p.name||unitLabels[p.kind]}的详细属性`);
  const controls=$('.illusion-controls');if(controls){
   const units=game.entities.filter(e=>e.id!==actor.id&&game.canControl(e)&&!e.dead&&e.hp>0);controls.hidden=!units.length||!game.canControl(p)||p.dead;
   controls.querySelector('span').textContent=p.zealot?`狂热者 · ${{follow:'跟随陈',attack:'优先攻击指定敌人',hunt:'自动索敌 600',hold:'移动后待命'}[p.creatureOrder||'follow']}`:p.kind==='illusion'?(strongIllusion(p)?'强幻象 · 手动控制':'弱幻象 · 索敌 600'):`受控单位 ${units.length} · ${(game.selectedIds||[p.id]).length>1?'编队':'独立控制'}`;
   const html=units.map(e=>`<button data-owned-unit="${e.id}" aria-pressed="${(game.selectedIds||[p.id]).includes(e.id)}" title="选择${escapeHtml(e.name)}">${escapeHtml(e.name)} <small>${Math.round(e.hp/e.maxHp*100)}%</small></button>`).join(''),list=$('#owned-unit-buttons');
   if(list.renderedContent!==html){list.innerHTML=html;list.renderedContent=html;list.querySelectorAll('[data-owned-unit]').forEach(b=>b.onclick=()=>{game.selectEntity(b.dataset.ownedUnit);updateHud();});}
  }
  const portraitImage=$('.hud-portrait>img'),portraitSrc=h?`/assets/hud/portraits/${h.id}.png`:null;portraitImage.hidden=!h;
  let symbol=$('.hud-unit-symbol');if(!symbol){symbol=document.createElement('div');symbol.className='hud-unit-symbol';$('.hud-portrait').append(symbol);}symbol.hidden=!!h;if(!h)symbol.innerHTML=icon(p.kind==='tower'?'tower':'shield');
  if(portraitSrc&&portraitImage.getAttribute('src')!==portraitSrc)portraitImage.src=portraitSrc;portraitImage.alt=(p.name||unitLabels[p.kind])+'头部肖像';
  $('#hero-level').hidden=!hero;$('.xp-bar').hidden=!hero;
  $('#match-time').textContent=clock(game.time);$('#radiant-score').textContent=game.score[0];$('#dire-score').textContent=game.score[1];
  $('#hero-level').textContent=p.level;$('#hp-label').textContent=`${Math.ceil(p.hp||0)} / ${Math.ceil(p.maxHp||0)}`;$('#mana-label').textContent=`${Math.floor(p.mana||0)} / ${Math.floor(p.maxMana||0)}`;
  $('#hp-fill').style.transform=`scaleX(${Math.max(0,(p.hp||0)/(p.maxHp||1))})`;$('#mana-fill').style.transform=`scaleX(${Math.max(0,(p.mana||0)/(p.maxMana||1))})`;$('#xp-fill').style.transform=`scaleX(${Math.min(1,(p.xp||0)/(p.xpNext||1))})`;
  $('#gold').textContent=Math.floor(actor.gold).toLocaleString();$('#kda').textContent=`${actor.kills} / ${actor.deaths} / ${actor.assists}`;
  $('#stat-damage').textContent=Math.round(p.damage);$('#stat-armor').textContent=Math.round(p.armor||0);$('#stat-speed').textContent=Math.round(p.speed);$('#last-hits').textContent=actor.lastHits;
  if($('#attribute-summary'))$('#attribute-summary').innerHTML=hero?`<b class="strength">力 ${Math.floor(p.strength)}</b><b class="agility">敏 ${Math.floor(p.agility)}</b><b class="intelligence">智 ${Math.floor(p.intelligence)}</b>`:`<b>${p.team===2?'中立':p.team===actor.team?'友方':'敌方'} · ${unitLabels[p.kind]||'单位'}</b>`;
  updateSkills($('.abilities'),game,p);
  updateStatusBar(mountStatusBar($('.hud-vitals')),p,game.time,game);
  const healthRegen=Number(((p.hpRegen||0)+(p.itemAura?.hpRegen||0)+(flagbearerAura(game,p)?.hpRegen||0)-armletDrain(game,p)).toFixed(1));
  $('#hp-regen').textContent=`${healthRegen>=0?'+':''}${healthRegen}`;$('#mana-regen').textContent=`+${Number(((hero?auraManaRegen(game,p):(p.manaRegen||0))+(p.itemAura?.manaRegen||0)).toFixed(1))}`;
  const queue=quickbuyPlan(game,actor).missing.map(id=>ITEM_BY_ID[id]).filter(Boolean).slice(0,6),queueHtml=queue.map(item=>`<button data-hud-buy="${item.id}" aria-label="购买${item.name}" title="${item.name} · ${item.cost} 金币 · 左键或右键购买" class="${actor.gold<item.cost?'unaffordable':''}"><img src="/${item.image}" alt="${item.name}" draggable="false"/></button>`).join('');
  if($('#hud-quickbuy-items').innerHTML!==queueHtml)$('#hud-quickbuy-items').innerHTML=queueHtml;
  document.querySelectorAll('[data-inspect-hero]').forEach(button=>{
    const candidate=game.entities.find(e=>e.id===button.dataset.inspectHero);
    const unit=game.canSee(actor,candidate)?candidate:null;
    button.disabled=!unit;
    button.setAttribute('aria-pressed',String(unit?.id===p.id));
    button.classList.toggle('hero-dead',!!unit?.dead);
    button.dataset.respawn=unit?.dead?Math.ceil(unit.respawnTimer):'';
  });
  const combat=game.combatStats(p);
  $('#stat-damage').textContent=Math.round(combat.damage);$('#stat-armor').textContent=Number(combat.armor.toFixed(1));$('#stat-speed').textContent=Math.round(combat.speed);
  $('.xp-bar').title=p.level===30?'Level 30':Math.floor(p.xp)+' / '+p.xpNext+' XP';
  if(p.level===30)$('#xp-fill').style.transform='scaleX(1)';
  const enemyTeam=1-actor.team,buildings=game.buildingsRemaining?.[enemyTeam];
  const count=buildings?.tower??game.entities.filter(e=>e.team===enemyTeam&&e.kind==='tower'&&!e.dead).length;
  const barracks=buildings?.barracks??game.entities.filter(e=>e.team===enemyTeam&&e.kind==='barracks'&&!e.dead).length;
  $('#tower-count').textContent=`敌方防御塔 ${count} / 11 · 兵营 ${barracks} / 6`;
  const ancient=game.entities.find(e=>e.team===enemyTeam&&e.kind==='ancient');
  $('#objective-text').textContent=ancient&&!game.isProtected(ancient)?'远古遗迹已暴露，发起最后进攻！':'跟随兵线，攻破敌方防御塔';
  $('#death-overlay').hidden=!actor.dead;$('#respawn-count').textContent=Math.ceil(actor.respawnTimer);$('#recall-progress').hidden=!(actor.recallTimer>0);$('#recall-fill').style.transform=`scaleX(${1-actor.recallTimer/(actor.recallDuration||3)})`;
  const feed=game.feed.map(e=>`${e.text}`).join('|');if(previousFeed!==feed){previousFeed=feed;$('#event-feed').innerHTML=game.feed.slice(0,4).map(e=>`<div class="feed-entry ${e.team===0?'radiant':'dire'}">${icon('swords')}<span>${escapeHtml(e.text)}</span></div>`).join('');}
  if(shopOpen)updateShop();else shopUI?.update();heroUpgradesUI?.update(p);worldControls?.update();updateInspection();renderer.minimap($('#minimap'),game);
}
const attributeLabels={strength:'力量',agility:'敏捷',intelligence:'智力',universal:'全才'};
const unitLabels={ward:'守卫',hero:'英雄',creep:'兵线单位',neutral:'野怪',tower:'防御塔',barracks:'兵营',fountain:'泉水',ancient:'远古遗迹',filler:'基地建筑',courier:'信使',droppedItem:'地面物品',illusion:'幻象',summon:'召唤物'};
function showUnitDetails(pinned=false){
 const tip=$('#hero-stat-tooltip');if(!tip)return;
 if(pinned)tip.dataset.pinned='true';tip.hidden=false;$('#hud-unit-details')?.setAttribute('aria-expanded','true');updateInspection();
}
function hideUnitDetails(){
 const tip=$('#hero-stat-tooltip');if(tip){tip.hidden=true;delete tip.dataset.pinned;}$('#hud-unit-details')?.setAttribute('aria-expanded','false');
}
function updateInspection(){
  const body=$('#hero-stat-tooltip');if(!body||body.hidden||!game)return;
  const selected=game.selected,combat=game.combatStats(selected),delta=combat.damage-selected.damage;
  const e={...selected,...combat,damageMin:(selected.damageMin??selected.damage)+delta,damageMax:(selected.damageMax??selected.damage)+delta},hero=e.kind==='hero'||e.kind==='illusion',neutral=e.kind==='neutral',type=attributeLabels[e.primaryAttribute];
  const n=v=>Number.isFinite(v)?Number(v.toFixed(1)).toString():'—',percent=v=>`${n(v*100)}%`;
  const pair=(label,value)=>`<div><dt>${label}</dt><dd>${value}</dd></div>`;
  const html=`<strong>${escapeHtml(e.name||unitLabels[e.kind])}</strong><button type="button" class="close-unit-details" data-close-unit-details aria-label="关闭详细属性">×</button>
    ${hero?`<div class="attribute-trio">${['strength','agility','intelligence'].map(key=>{const a=e.attributes[key];return `<div class="${key} ${e.primaryAttribute===key?'primary-attribute':''}"><span>${attributeLabels[key]}</span><strong>${n(a.total)}</strong><small>${n(a.base)}${a.bonus?` + ${n(a.bonus)}`:''}</small><em>每级 +${n(a.gain)}</em></div>`;}).join('')}</div><p class="attribute-explainer">${e.primaryAttribute==='universal'?'全才：每点力量、敏捷、智力提供 0.45 攻击力。':`${type}主属性：每点${type}额外提供 1 攻击力。`}</p>`:''}
    <dl class="inspection-stats">${pair('攻击力',`${n(e.damageMin??e.damage)} – ${n(e.damageMax??e.damage)}`)}${pair('攻击距离',n(e.range))}${pair('护甲',n(e.armor))}${pair('物理抗性',percent(1-physicalDamageMultiplier(e.armor||0)))}${pair('攻击速度',n(e.attackSpeed??e.baseAttackSpeed??0))}${pair('攻击间隔',`${n(e.attackInterval)} 秒`)}${pair('移动速度',n(e.speed))}${pair('魔法抗性',percent(e.magicResistance||0))}${pair('白天视野',n(e.visionDay??e.dayVision))}${pair('夜晚视野',n(e.visionNight??e.nightVision))}${hero?pair('补刀 / KDA',`${e.lastHits} · ${e.kills}/${e.deaths}/${e.assists}`):neutral?pair('击杀奖励',`${e.goldMin}–${e.goldMax} 金 · ${e.xpBounty} 经验`):''}</dl>
    ${hero?`<dl class="inspection-stats">${pair('闪避',n(e.evasion)+'%')}${pair('攻击吸血',n(e.lifesteal)+'%')}${pair('技能吸血',n(e.spellLifesteal)+'%')}${pair('技能增强',n(e.spellAmp)+'%')}${pair('额外施法距离',n(e.castRangeBonus))}${pair('冷却缩减',n(e.cooldownReduction)+'%')}${pair('状态抗性',n(e.statusResistance)+'%')}${pair('减速抗性',n(e.slowResistance)+'%')}${pair('魔法消耗降低',n(e.manaCostReduction)+'%')}${pair('额外技能范围',n(e.spellAoE))}</dl><p class="inspection-note">神杖：${e.hasScepter?'已生效':'未获得'} · 魔晶：${e.hasShard?'已生效':'未获得'}${e.moonShard?' · 已吞服银月之晶':''}</p>`:''}`;
  if(body.renderedContent!==html){body.innerHTML=html;body.renderedContent=html;}
}

function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function toggleShop(){if(!game||modal)return;shopOpen=!shopOpen;$('#shop').hidden=!shopOpen;if(shopOpen)shopUI.update();else $('#battlefield').focus();}
function updateShop(){shopUI?.update();}
function openModal(type){
  if(!$('#modal-root'))return;returnFocus=document.activeElement;modal=type;keys.clear();if(game){controlledAction('setMovement',[0,0]);game.setPaused(true);}sound();
  checkpointMatch();
  let title='',eyebrow='',body='',footer='';
  if(type==='guide'){
    title='从第一刀，到最后一座遗迹。';eyebrow='FIELD MANUAL';
    body=`<div class="guide-goal">${icon('flag')}<div><strong>摧毁夜魇的远古遗迹，赢得对局。</strong><p>每路依次推进一塔、二塔、高地三塔。摧毁近战 / 远程兵营会升级对应兵种；摧毁两座基地四塔后才能攻击遗迹。</p></div></div><div class="guide-controls"><div><kbd>左键 / 顶部头像</kbd><span>选择英雄、建筑或野怪，查看属性与装备</span></div><div><kbd>鼠标右键</kbd><span>移动自己的英雄，点击敌人或野怪持续攻击</span></div><div><kbd>↑ ↓ ← →</kbd><span>直接移动英雄</span></div><div><kbd>Q W E R</kbd><span>朝鼠标位置释放已学习技能</span></div><div><kbd>Ctrl + Q W E R / U</kbd><span>技能加点 / 天赋与全属性；一级拥有 1 技能点</span></div><div><kbd>F / Tab / G</kbd><span>打开商店 / 快捷购买队列物品；拖动物品换装</span></div><div><kbd>滚轮 / 中键拖动</kbd><span>缩放 / 平移地图；M 查看全图，空格回到英雄</span></div><div><kbd>Alt / B</kbd><span>营地边界 / 3 秒回城</span></div><div><kbd>P / Esc</kbd><span>暂停，打开菜单</span></div></div><div class="guide-tip"><strong>7.42 标准节奏</strong><p>每 30 秒一波兵。野怪从 1:00 开始每分钟检查刷新，营地内有单位会阻挡刷新。三维属性随等级与装备增长；全才从三项属性获取攻击力。左右阵营共 22 塔、12 兵营，野区有 28 营地与肉山。</p></div>`;
    body=body.replace('营地边界 / 3 秒回城','营地边界 / 使用卷轴传送回泉水').replace('<div><kbd>滚轮 / 中键拖动</kbd>','<div><kbd>1–6 / Alt + 1–6</kbd><span>使用装备 / 对自己使用；双击装备选择目标</span></div><div><kbd>D / F3</kbd><span>神杖或魔晶新增技能 / 信使运送储藏物品</span></div><div><kbd>滚轮 / 中键拖动</kbd>');
    footer='<button class="primary-button modal-primary" data-close>准备好了</button>';
  }else if(type==='hero'){
    const h=HEROES[chosen];title=h.name;eyebrow=h.en;
    body=`<div class="hero-modal-intro">${portrait(h)}<div><strong>${h.title}</strong><p>${h.description}</p></div></div><div class="skill-details">${h.skills.map((s,i)=>`<div class="skill-detail"><span class="item-art" style="--item-color:${s.color}">${icon(s.icon)}<kbd>${skillKey(i)}</kbd></span><div><strong>${s.name}</strong><p>${s.description}</p><small>${s.mana} 魔法 · ${s.cooldown} 秒冷却</small></div></div>`).join('')}</div>`;footer='<button class="primary-button modal-primary" data-close>了解，准备出战</button>';
  }else if(type==='settings'){
    title='游戏设置';eyebrow='YOUR BATTLE, YOUR WAY';body=`<div class="setting-row"><div><strong>战斗音效</strong><p>技能、购买与界面交互音效</p></div><button id="sound-setting" class="toggle ${preferences.sound?'on':''}" aria-pressed="${preferences.sound}" aria-label="开启或关闭音效"><i></i></button></div><div class="setting-row"><div><strong>对局难度</strong><p>修改将在下一局生效</p></div><select id="setting-difficulty">${difficultyOptions()}</select></div><div class="guide-tip"><strong>轻量运行，无需下载客户端。</strong><p>游戏与美术资源均在本地运行。偏好和历史战绩保存在当前浏览器中。</p></div>`;footer='<button class="primary-button modal-primary" data-close>保存并返回</button>';
  }else if(type==='history'){
    title='你的远古征途';eyebrow='BATTLE RECORD';body=`<div class="record-stats"><div><strong>${history.matches}</strong><span>累计对局</span></div><div><strong>${history.wins}</strong><span>天辉胜利</span></div><div><strong>${history.bestKills}</strong><span>单局最高击杀</span></div></div><p class="record-caption">${history.matches?'每一场战斗，都是新的故事。':'战场尚未留下你的名字。选择一位英雄，开始第一场对局。'}</p>`;footer='<button class="primary-button modal-primary" data-close>返回战场</button>';
  }else if(type==='pause'||type==='restored'){
    title='稍作休整';eyebrow='BATTLE PAUSED';body=`<p class="pause-copy">兵线与战斗已暂停。准备好后，继续你的征程。</p><div class="pause-summary"><span>对局时间<strong>${clock(game.time)}</strong></span><span>英雄等级<strong>${game.player.level}</strong></span><span>击杀 / 阵亡<strong>${game.player.kills} / ${game.player.deaths}</strong></span></div>`;footer='<button class="primary-button modal-primary" data-close>继续战斗</button><div class="modal-secondary"><button id="restart-match">重新开始</button><button id="back-lobby">返回大厅</button></div>';
    if(game.isNetwork){body=body.replace('兵线与战斗已暂停。准备好后，继续你的征程。','联机比赛仍在继续，菜单只停止你的操作。离开会结束本次对局；真人断线会保留原英雄等待重连。');footer='<button class="primary-button modal-primary" data-close>返回战场</button><div class="modal-secondary"><button id="back-lobby">离开联机对局</button></div>';}
    if(type==='restored'){title='已恢复上次对局';eyebrow='BATTLE RESTORED';body=body.replace('兵线与战斗已暂停。准备好后，继续你的征程。','英雄、装备和战斗进度已从本地存档恢复。比赛保持暂停，点击继续战斗后开始。');}
  }else if(type==='result'){
    const won=game.status==='won';title=won?'天辉，赢得胜利。':'遗迹陨落，战意未熄。';eyebrow=won?'RADIANT VICTORY':'THE ANCIENT HAS FALLEN';
    body=`<div class="result-emblem ${won?'victory':''}">${icon(won?'flag':'shield')}</div><p class="record-caption">${won?'敌方远古遗迹已被摧毁，这片战场属于你。':'天辉的远古遗迹已被摧毁。下一次，让我们重新改写战局。'}</p><div class="record-stats"><div><strong>${game.player.kills} / ${game.player.deaths}</strong><span>击杀 / 阵亡</span></div><div><strong>${game.player.lastHits}</strong><span>补刀</span></div><div><strong>${clock(game.time)}</strong><span>对局时长</span></div></div>`;footer='<button id="play-again" class="primary-button modal-primary">再战一局</button><div class="modal-secondary"><button id="back-lobby">返回大厅</button></div>';
  }
  if(type==='settings'){body=keybindingsHTML()+body+developerModeHTML();footer='<button class="primary-button modal-primary" id="save-settings">保存并返回</button>';}
  if(type==='guide'){const bindings=getBindings();body=body.replaceAll('Q W E R',bindings.skills.map(k=>k.toUpperCase()).join(' ')).replaceAll('1–6',bindings.items.map(k=>k.toUpperCase()).join(' ')).replace('F / Tab / G',shopKey()+' / G').replace('D / F3',extraKey('D')+' / '+extraKey('T')+' / F3');}
  $('#modal-root').innerHTML=`<div class="modal-backdrop"><section class="modal ${type==='hero'?'hero-modal':type==='settings'?'keybindings-modal':''}" role="dialog" aria-modal="true" aria-labelledby="modal-title"><button class="icon-button modal-close" data-close aria-label="关闭">${icon('close')}</button><span class="eyebrow">${eyebrow}</span><h2 id="modal-title">${title}</h2><div class="modal-body">${body}</div><div class="modal-footer">${footer}</div></section></div>`;
  document.querySelectorAll('[data-close]').forEach(b=>b.onclick=closeModal);
  $('.modal-backdrop').onclick=e=>{if(e.target===e.currentTarget&&type!=='result')closeModal();};
  $('#restart-match')?.addEventListener('click',startGame);$('#play-again')?.addEventListener('click',startGame);$('#back-lobby')?.addEventListener('click',renderLobby);
  if(type==='settings'){$('#setting-difficulty').value=preferences.difficulty;$('#setting-difficulty').onchange=e=>{preferences.difficulty=e.target.value;save();if($('#difficulty'))$('#difficulty').value=preferences.difficulty;};$('#sound-setting').onclick=()=>{preferences.sound=!preferences.sound;save();$('#sound-setting').classList.toggle('on',preferences.sound);$('#sound-setting').setAttribute('aria-pressed',String(preferences.sound));$('.sound-toggle').innerHTML=icon(preferences.sound?'volume':'mute');};}
  bindingEditor=type==='settings'?mountKeybindings($('.modal'),{storage:browserStorage(),onSave:()=>{refreshBindingHints();closeModal();updateHud();toast('键位已保存');}}):null;
  if(type==='settings')mountDeveloperMode($('#developer-mode-settings'),game,{changed:()=>{updateHud();checkpointMatch();}});
  $('.modal [data-close]')?.focus();
}
function closeModal(){if(modal==='result'){renderLobby();return;}$('#modal-root').innerHTML='';modal=null;bindingEditor=null;if(game)game.setPaused(false);returnFocus?.focus();}
function refreshBindingHints(){
 const text=getBindings().skills.map(k=>k.toUpperCase()).join(' ');
 const hint=$('#skill-control-keys');if(hint)hint.textContent=text;
 if(view==='match')$('#battlefield')?.setAttribute('aria-label',`2D 对战战场，左键查看单位，右键移动与攻击，${text} 释放技能`);
 else if($('#lobby-skills'))selectHero(chosen,false);
}

window.addEventListener('keydown',async e=>{
  if(bindingEditor?.handleKey(e))return;
  if(modal){
    if(e.key==='Escape'){e.preventDefault();closeModal();return;}
    if(e.key==='Tab'){const focusable=[...document.querySelectorAll('.modal button:not(:disabled),.modal select:not(:disabled),.modal input:not(:disabled)')].filter(el=>el.getClientRects().length);const first=focusable[0],last=focusable.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}}return;
  }
  if(view!=='match'||!game)return;
  if(['INPUT','SELECT','TEXTAREA'].includes(document.activeElement?.tagName))return;
  const key=e.key.toLowerCase();
  if(['f1','f2','f4'].includes(key)&&!coreBinding(key)){e.preventDefault();if(key==='f1')restoreOwnHero();else{game.selectControlledGroup(key==='f2');updateHud();}return;}
  if([' ','arrowup','arrowdown','arrowleft','arrowright','escape','tab'].includes(key))e.preventDefault();
  if(e.repeat){if(!coreBinding(key)&&['arrowup','arrowdown','arrowleft','arrowright','a','s'].includes(key))keys.add(key);return;}
  if(key==='escape'&&pendingItem){e.preventDefault();cancelItemUse();return;}
  const binding=coreBinding(key);
  if(binding){e.preventDefault();if(binding.type==='item')useItem(binding.index,'inventory',e.altKey?game.controlledUnit:undefined);else if(e.ctrlKey)learn('learnAbility',binding.index);else cast(binding.index,e.altKey);return;}
  const extra=game.extraAbilities(game.controlledUnit).find(s=>extraKey(s.key).toLowerCase()===key);
  if(extra){e.preventDefault();castExtra(extra.id,e.altKey);return;}
  if(key==='f3'){e.preventDefault();const activeGame=game,result=await activeGame.courierCommand('deliver');if(game!==activeGame)return;toast(result.ok?'信使已收到运输指令':result.reason||'信使操作未完成');return;}
  if(key==='escape'){
    const tree=$('.talent-panel');if(tree&&!tree.hidden){tree.hidden=true;return;}
    const details=$('#hero-stat-tooltip');if(details&&!details.hidden){hideUnitDetails();return;}
  }
  if(key==='escape'||key==='p'){if(shopOpen)toggleShop();else openModal('pause');return;}
  if(key==='alt'){renderer.showCampBounds=true;return;}
  if(key==='m'){$('#map-overview').click();return;}
  if(key==='u'){toggleTalents($('.abilities'));return;}
  if(key==='g'){shopUI.buyQuick();return;}
  if(key==='h'){openModal('guide');return;}if(key===' '){$('#map-center').click();return;}if(key==='b'){recall();return;}if(key==='f'||key==='tab'){toggleShop();return;}
  keys.add(key);
});
window.addEventListener('keyup',e=>{keys.delete(e.key.toLowerCase());if(e.key==='Alt'&&renderer)renderer.showCampBounds=$('#camp-bounds')?.classList.contains('active')||false;});
window.addEventListener('resize',()=>document.querySelectorAll('.skill-tooltip').forEach(tip=>tip.hidden=true));
document.addEventListener('pointerdown',e=>{const tip=$('#hero-stat-tooltip');if(tip&&!tip.hidden&&tip.dataset.pinned==='true'&&!e.target.closest('.hero-hud,[data-inspect-hero]'))hideUnitDetails();});
window.addEventListener('blur',()=>{keys.clear();if(game&&!modal&&game.status==='playing')openModal('pause');});
document.addEventListener('visibilitychange',()=>{if(document.hidden&&game&&!modal&&game.status==='playing')openModal('pause');});
window.addEventListener('pagehide',()=>{disableDeveloperMode(game);checkpointMatch();});
window.addEventListener('pageshow',event=>{if(event.persisted&&game){updateHud();if(modal==='settings')mountDeveloperMode($('#developer-mode-settings'),game,{changed:()=>{updateHud();checkpointMatch();}});}});
window.addEventListener('beforeunload',event=>{
  if(matchTimeResetting||view!=='match'||!game||game.isNetwork||game.status!=='playing')return;
  checkpointMatch();event.preventDefault();event.returnValue='';
});
function tick(ms){
  // Keep later frames scheduled even if one simulation, HUD or render call throws.
  requestAnimationFrame(tick);
  const dt=Math.min((ms-lastFrame)/1000||0,1/20);lastFrame=ms;
  if(game&&view==='match'){
    if(resetExpiredMatch())return;
    const x=(keys.has('arrowright')?1:0)-((keys.has('a')&&!coreBinding('a'))||keys.has('arrowleft')?1:0),y=((keys.has('s')&&!coreBinding('s'))||keys.has('arrowdown')?1:0)-(keys.has('arrowup')?1:0);
    controlledAction('setMovement',[x,y]);game.step(dt);
    if(resetExpiredMatch())return;
    if(!game.isNetwork&&game.status==='playing'&&ms-checkpointAt>=2000)checkpointMatch();
    if(ms-hudAt>100){updateHud();hudAt=ms;}
    if(game.status!=='playing'&&lastStatus==='playing'){lastStatus=game.status;history.matches++;if(game.status==='won')history.wins++;history.bestKills=Math.max(history.bestKills,game.player.kills);save();if(!game.isNetwork){const cleared=clearMatch(browserStorage());if(!cleared.ok)toast(cleared.reason);}updateHud();openModal('result');}
  }
  renderer?.render(game,ms/1000);
}
renderLobby();requestAnimationFrame(tick);



