import { HEROES, TEAM_COLORS } from './data.js';
import {drawLaneCreep} from './creep-visuals.js';
import { WORLD, BASES, MAP_IMAGE, CAMP_LAYOUT, MAP_OBJECTIVES, TREES } from './map-data.js';
import { drawCombatEffect, drawUnitCombatEffects, unitAuraRadius } from './combat-effects.js';
import {drawWorldObjectives} from './world-controls.js';
import { unitOpacity } from './combat-visuals.js';
import {fountainAreaRadius} from './collision.js';
import {drawWeaverBeetle} from './weaver-visuals.js';
import {loadHeroSprites,drawHeroSprite,heroSpriteScale,heroSpriteLabelHeight} from './hero-sprites.js';
import {HeroAttackAnimations} from './hero-attack-animation.js';
import {captureTeamVision,teamCanSeePoint} from './vision.js';
import {buildingSpriteHeight,buildingSpritesReady,drawBuildingGround,drawBuildingSprite,loadBuildingSprites} from './building-sprites.js';

const TAU = Math.PI * 2;
const MAX_RENDER_PIXELS = 1500000;
const MAX_CACHED_SHADING_PIXELS = 8300000;
const SLOW_RENDER_MS = 20;
const SLOW_RENDER_FRAMES = 8;
const clamp = (n,a,b) => Math.max(a,Math.min(b,n));
function random(seed=17) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }; }
function circle(c,x,y,r,fill,stroke,width=1) { c.beginPath(); c.arc(x,y,r,0,TAU); if(fill){c.fillStyle=fill;c.fill();} if(stroke){c.strokeStyle=stroke;c.lineWidth=width;c.stroke();} }
function poly(c,points,fill,stroke,width=1) { c.beginPath(); points.forEach((p,i)=>i?c.lineTo(...p):c.moveTo(...p)); c.closePath(); if(fill){c.fillStyle=fill;c.fill();} if(stroke){c.strokeStyle=stroke;c.lineWidth=width;c.stroke();} }
function line(c,points,color,width) { c.beginPath(); points.forEach((p,i)=>i?c.lineTo(p.x,p.y):c.moveTo(p.x,p.y)); c.strokeStyle=color;c.lineWidth=width;c.lineJoin='round';c.lineCap='round';c.stroke(); }
const BUILDINGS = new Set(['tower','barracks','ancient','fountain','filler']);
const CAMP_NAMES = {small:'小型',medium:'中型',large:'大型',ancient:'远古',flooded_small:'洪流 · 小型',flooded_medium:'洪流 · 中型'};
const CAMP_COLORS = {small:'#e0cc8e',medium:'#dbad6a',large:'#d18b60',ancient:'#d8acdf',flooded_small:'#8ecac6',flooded_medium:'#78b6bd'};
const unitColor = e => TEAM_COLORS[e.team] || (e.ancient ? '#cfb0e0' : '#e4bd77');
let sharedMapAsset;
let weaverRender;
function getWeaverRender(){
  if(!weaverRender&&typeof Image!=='undefined'){weaverRender=new Image();weaverRender.decoding='async';weaverRender.src='/assets/weaver.png';}
  return weaverRender;
}

// Share the overview and cropped camera images across renderer lifecycles.
function getMapAsset() {
  if(sharedMapAsset) return sharedMapAsset;
  const preview=document.createElement('canvas');preview.width=1024;preview.height=1024;
  const context=preview.getContext('2d');context.fillStyle='#18241e';context.fillRect(0,0,1024,1024);
  const asset={
    image:null,dimensions:{width:MAP_IMAGE.imageWidth,height:MAP_IMAGE.imageHeight},preview,
    ready:false,failed:false,blob:null,bitmaps:new Map(),pending:new Map(),
    unavailable:new Set(),retryAt:new Map(),activeDivisor:8,
  };
  sharedMapAsset=asset;
  const load=async()=>{
    if(typeof createImageBitmap==='function'){
      try{
        const response=await fetch(MAP_IMAGE.url);if(!response.ok)throw new Error('Map bitmap source unavailable');
        asset.blob=await response.blob();await prepareTerrainBitmap(asset,8);
      }catch{
        // Continue with the browser's image decoder when bitmap loading fails.
      }
    }
    if(!asset.bitmaps.has(8)){
      asset.blob=null;asset.image=new Image();asset.image.decoding='async';
      await new Promise((resolve,reject)=>{
        asset.image.onload=resolve;asset.image.onerror=reject;asset.image.src=MAP_IMAGE.url;
      });
      asset.dimensions={width:asset.image.naturalWidth,height:asset.image.naturalHeight};
    }
    const s=1024/WORLD.width;
    context.drawImage(asset.bitmaps.get(8)||asset.image,MAP_IMAGE.x*s,MAP_IMAGE.y*s,MAP_IMAGE.width*s,MAP_IMAGE.height*s);
    asset.ready=true;
  };
  load().catch(()=>{asset.failed=true;});
  return asset;
}

export function terrainResolution(image,pixelScale,rect=MAP_IMAGE){
  const imageWidth=image.naturalWidth||image.width,imageHeight=image.naturalHeight||image.height;
  if(!imageWidth||!imageHeight||!Number.isFinite(pixelScale)||pixelScale<=0)return 1;
  const texelScale=pixelScale*Math.max(rect.width/imageWidth,rect.height/imageHeight);
  let divisor=1;while(divisor<8&&texelScale*divisor*2<=1)divisor*=2;
  return divisor;
}

function prepareTerrainBitmap(asset,divisor,pixelScale=1,view){
  if(asset.pending.size||asset.unavailable.has(divisor)||!asset.blob||performance.now()<(asset.retryAt?.get(divisor)||0))return;
  const dimensions=asset.dimensions||asset.image;
  const imageWidth=dimensions.naturalWidth||dimensions.width,imageHeight=dimensions.naturalHeight||dimensions.height;
  const sourceWidth=Math.ceil(imageWidth/divisor),sourceHeight=Math.ceil(imageHeight/divisor);
  let x=0,y=0,width=sourceWidth,height=sourceHeight,worldRect=MAP_IMAGE;
  if(view){
    const rx=MAP_IMAGE.width/sourceWidth,ry=MAP_IMAGE.height/sourceHeight,padding=256/pixelScale;
    x=clamp(Math.floor((view.x-padding-MAP_IMAGE.x)/rx),0,sourceWidth);
    y=clamp(Math.floor((view.y-padding-MAP_IMAGE.y)/ry),0,sourceHeight);
    const right=clamp(Math.ceil((view.x+view.width+padding-MAP_IMAGE.x)/rx),0,sourceWidth);
    const bottom=clamp(Math.ceil((view.y+view.height+padding-MAP_IMAGE.y)/ry),0,sourceHeight);
    width=right-x;height=bottom-y;
    if(width<=0||height<=0)return;
    worldRect={x:MAP_IMAGE.x+x*rx,y:MAP_IMAGE.y+y*ry,width:width*rx,height:height*ry};
  }
  const pending=Promise.resolve()
    .then(async()=>{
      const decoded=await createImageBitmap(asset.blob,{resizeWidth:sourceWidth,resizeHeight:sourceHeight,resizeQuality:'high'});
      if(!view)return decoded;
      try{
        return await createImageBitmap(decoded,x,y,width,height);
      }finally{
        decoded.close();
      }
    })
    .then(bitmap=>{
      asset.retryAt?.delete(divisor);
      bitmap.worldRect=worldRect;
      if(view){bitmap.sourceSize={width:sourceWidth,height:sourceHeight};bitmap.sourceRect={x,y,width,height};}
      asset.bitmaps.get(divisor)?.close();
      asset.bitmaps.set(divisor,bitmap);
      while(asset.bitmaps.size>3){
        const oldest=[...asset.bitmaps.keys()].find(key=>key!==8&&key!==1&&key!==asset.activeDivisor);
        asset.bitmaps.get(oldest).close();asset.bitmaps.delete(oldest);
      }
    })
    .catch(()=>{
      if(view){asset.retryAt??=new Map();asset.retryAt.set(divisor,performance.now()+2000);}
      else asset.unavailable.add(divisor);
    })
    .finally(()=>asset.pending.delete(divisor));
  asset.pending.set(divisor,pending);return pending;
}

export function terrainImageForScale(asset,pixelScale,view){
  const divisor=terrainResolution(asset.dimensions||asset.image,pixelScale);asset.activeDivisor=divisor;
  const bounds=view?{
    x:Math.max(view.x,MAP_IMAGE.x),y:Math.max(view.y,MAP_IMAGE.y),
    right:Math.min(view.x+view.width,MAP_IMAGE.x+MAP_IMAGE.width),
    bottom:Math.min(view.y+view.height,MAP_IMAGE.y+MAP_IMAGE.height),
  }:null;
  const covers=bitmap=>{
    if(!bitmap)return false;
    const rect=bitmap.worldRect||MAP_IMAGE;
    return !bounds||rect.x<=bounds.x+.001&&rect.y<=bounds.y+.001&&rect.x+rect.width>=bounds.right-.001&&rect.y+rect.height>=bounds.bottom-.001;
  };
  if(!covers(asset.bitmaps.get(divisor)))prepareTerrainBitmap(asset,divisor,pixelScale,view);
  const chosen=[...asset.bitmaps.keys()].filter(key=>key<=divisor&&covers(asset.bitmaps.get(key))).sort((a,b)=>b-a)[0];
  const bitmap=asset.bitmaps.get(chosen);
  if(!bitmap)return view?(asset.bitmaps.get(8)||asset.image):(asset.image||asset.bitmaps.get(8));
  asset.bitmaps.delete(chosen);asset.bitmaps.set(chosen,bitmap);return bitmap;
}

export class Renderer {
  constructor(canvas) {
    this.canvas=canvas;this.ctx=canvas.getContext('2d');this.camera={x:BASES[0].x,y:BASES[0].y};
    this.zoom=.45;this.pointer={x:0,y:0};this.marker=null;this.lookUntil=0;this.followPlayer=true;this.lobby=true;
    this.hoverId=null;this.showCampBounds=false;this.mapAsset=getMapAsset();
    this.buildingAssets=loadBuildingSprites();
    this.pixelBudget=Infinity;this.slowRenderFrames=0;
    this.heroAttacks=new HeroAttackAnimations();
    loadHeroSprites();
    this.terrain=this.createTerrain();this.frame=0;
    this.resizeObserver=new ResizeObserver(()=>this.resize());this.resizeObserver.observe(canvas);this.resize();
  }
  resize(){
    this.slowRenderFrames=0;
    const bounds=this.canvas.getBoundingClientRect();
    this.w=Math.max(1,bounds.width);this.h=Math.max(1,bounds.height);
    this.dpr=Math.min(window.devicePixelRatio||1,2,Math.max(1,Math.sqrt(this.pixelBudget/(this.w*this.h))));
    this.canvas.width=Math.round(this.w*this.dpr);this.canvas.height=Math.round(this.h*this.dpr);
    const pixels=this.canvas.width*this.canvas.height;
    this.cacheShading=this.pixelBudget!==Infinity&&pixels>MAX_RENDER_PIXELS&&pixels<=MAX_CACHED_SHADING_PIXELS;
    this.vignette=null;
    this.fogRaster=null;
  }
  screenToWorld(x,y){return {x:(x-this.w/2)/this.zoom+this.camera.x,y:(y-this.h/2)/this.zoom+this.camera.y};}
  worldToScreen(x,y){return {x:(x-this.camera.x)*this.zoom+this.w/2,y:(y-this.camera.y)*this.zoom+this.h/2};}
  mark(x,y){this.marker={x,y,at:performance.now()};}
  center(player){if(!player)return;this.camera.x=player.x;this.camera.y=player.y;this.lookUntil=0;this.followPlayer=true;this.clampCamera();}
  lookAt(x,y){if(!Number.isFinite(x)||!Number.isFinite(y))return;this.camera.x=x;this.camera.y=y;this.lookUntil=Infinity;this.followPlayer=false;this.clampCamera();}
  setZoom(mult,anchor){
    if(!Number.isFinite(mult)||mult<=0)return this.zoom;
    const before=anchor?this.screenToWorld(anchor.x,anchor.y):null;
    this.zoom=clamp(this.zoom*mult,.18,1.05);
    if(before){const after=this.screenToWorld(anchor.x,anchor.y);this.camera.x+=before.x-after.x;this.camera.y+=before.y-after.y;}
    this.clampCamera();return this.zoom;
  }
  pan(dx,dy){if(!Number.isFinite(dx)||!Number.isFinite(dy))return;this.camera.x+=dx/this.zoom;this.camera.y+=dy/this.zoom;this.followPlayer=false;this.lookUntil=Infinity;this.clampCamera();}
  clampCamera(){
    const halfW=this.w/2/this.zoom,halfH=this.h/2/this.zoom;
    this.camera.x=halfW*2>=WORLD.width?WORLD.width/2:clamp(this.camera.x,halfW,WORLD.width-halfW);
    this.camera.y=halfH*2>=WORLD.height?WORLD.height/2:clamp(this.camera.y,halfH,WORLD.height-halfH);
  }
  createTerrain(){return getMapAsset().preview;}
  drawTree(c,x,y,s,dire,rnd){
    c.save();c.translate(x,y);c.scale(s,s);c.fillStyle='rgba(10,20,17,.24)';c.beginPath();c.ellipse(12,15,28,12,-.4,0,TAU);c.fill();
    if(dire){line(c,[{x:0,y:18},{x:-2,y:-29},{x:12,y:-50}],'#514e40',8);line(c,[{x:-1,y:-7},{x:-20,y:-29},{x:-25,y:-47}],'#615b49',4);line(c,[{x:0,y:-24},{x:20,y:-30},{x:26,y:-44}],'#615b49',4);if(rnd()>.45)poly(c,[[-21,-36],[0,-58],[24,-40],[13,-24],[-14,-20]],rnd()>.5?'#51574a':'#565343');}
    else {c.fillStyle='#555741';c.fillRect(-4,-3,8,25);poly(c,[[-27,4],[-18,-18],[-26,-14],[-12,-38],[-18,-33],[0,-67],[18,-33],[12,-38],[26,-14],[18,-18],[27,4],[0,14]],'#233b30');poly(c,[[-23,0],[-13,-24],[-17,-21],[0,-61],[16,-22],[10,-26],[23,0],[0,8]],rnd()>.5?'#3c5740':'#415e43');poly(c,[[-11,-28],[0,-60],[8,-34],[0,-39]],'#6a7850');line(c,[{x:0,y:5},{x:0,y:-46}],'rgba(139,150,93,.15)',1);}
    c.restore();
  }
  render(game,time){
    if(this.slowRenderFrames>=SLOW_RENDER_FRAMES){
      this.pixelBudget=MAX_RENDER_PIXELS;
      // Resize before painting so the completed frame is never cleared.
      this.resize();
    }
    const startedAt=performance.now();
    const owner=game;game=game?.renderView?.()||game;
    this.frame++;const c=this.ctx;c.setTransform(this.dpr,0,0,this.dpr,0,0);
    if(!game){this.renderLobby(c,time);return;}
    this.heroAttacks.update(game,owner);
    const p=game.player;
    if(this.followPlayer&&p){this.camera.x+=(p.x-this.camera.x)*.08;this.camera.y+=(p.y-55/this.zoom-this.camera.y)*.08;}
    this.clampCamera();
    const halfW=this.w/2/this.zoom,halfH=this.h/2/this.zoom;
    c.fillStyle='#1b2927';c.fillRect(0,0,this.w,this.h);c.save();c.translate(this.w/2,this.h/2);c.scale(this.zoom,this.zoom);c.translate(-this.camera.x,-this.camera.y);
    if(this.mapAsset.ready){
      const source=terrainImageForScale(this.mapAsset,this.zoom*this.dpr,{x:this.camera.x-halfW,y:this.camera.y-halfH,width:halfW*2,height:halfH*2});
      if(source.sourceRect){
        const rect=source.sourceRect;
        c.save();c.translate(MAP_IMAGE.x,MAP_IMAGE.y);c.scale(MAP_IMAGE.width/source.sourceSize.width,MAP_IMAGE.height/source.sourceSize.height);
        c.drawImage(source,rect.x,rect.y,rect.width,rect.height);c.restore();
      }else c.drawImage(source,MAP_IMAGE.x,MAP_IMAGE.y,MAP_IMAGE.width,MAP_IMAGE.height);
    }
    else c.drawImage(this.terrain,0,0,WORLD.width,WORLD.height);
    const buildingsReady=this.mapAsset.ready&&buildingSpritesReady(this.buildingAssets);
    if(buildingsReady)drawBuildingGround(c,this.buildingAssets.ground,this.camera.x-halfW,this.camera.y-halfH,this.camera.x+halfW,this.camera.y+halfH);
    // The terrain reference is a baked image. Overlay clear ground and stumps where trees were cut.
    for(const [index]of game.cutTrees||[]){const tree=TREES[index];if(Math.abs(tree.x-this.camera.x)>halfW+100||Math.abs(tree.y-this.camera.y)>halfH+100)continue;circle(c,tree.x,tree.y,64,'#384936');circle(c,tree.x,tree.y,13,'#817052','#b0a079',2);}
    for(const tree of game.plantedTrees||[])if(tree.until>game.time)this.drawTree(c,tree.x,tree.y,1.3,false,random(17));
    if(p)this.drawFog(c,owner,p.team,halfW,halfH);
    BASES.forEach((b,team)=>{
      if(Math.abs(b.x-this.camera.x)>halfW+300||Math.abs(b.y-this.camera.y)>halfH+300)return;
      const glow=c.createRadialGradient(b.x,b.y,30,b.x,b.y,300);
      glow.addColorStop(0,team?'rgba(204,103,75,.12)':'rgba(126,202,162,.12)');
      glow.addColorStop(1,'transparent');circle(c,b.x,b.y,300,glow);
    });
    const camps=game.camps||CAMP_LAYOUT;
    for(const camp of camps){
      if(Math.abs(camp.x-this.camera.x)>halfW+500||Math.abs(camp.y-this.camera.y)>halfH+500)continue;
      const color=CAMP_COLORS[camp.type]||'#d8ba83';
      if(this.showCampBounds){c.save();c.globalAlpha=.16;poly(c,camp.spawnBox.map(v=>[v.x,v.y]),color);c.globalAlpha=.9;c.setLineDash([10/this.zoom,7/this.zoom]);poly(c,camp.spawnBox.map(v=>[v.x,v.y]),null,camp.blocked?'#e89879':color,1/this.zoom);c.restore();}
      c.save();c.globalAlpha=this.showCampBounds ? .85 : .5;circle(c,camp.x,camp.y,Math.max(18,1.4/this.zoom),null,color,1/this.zoom);c.restore();
    }
    const selected=game.entities.find(e=>e.id===(game.selectedId||p?.id));
    const hovered=game.entities.find(e=>e.id===this.hoverId);
    for(const e of new Set([selected,hovered])){
      if(!e||e.dead||!e.range||p&&!game.canSee(p,e))continue;c.save();
      c.globalAlpha=e===hovered ? .5 : .22;c.setLineDash([7/this.zoom,7/this.zoom]);
      circle(c,e.x,e.y,e.range,null,unitColor(e),1/this.zoom);c.restore();
    }
    for(const hero of game.entities)if(hero.xMark){
      const mark=hero.xMark,target=game.entities.find(e=>e.id===mark.targetId&&!e.dead);
      if(!target||p&&(!game.canSee(p,hero)||!game.canSee(p,target)))continue;
      c.save();const col=hero.team?'#df967c':'#dfc28b';c.globalAlpha=.6;c.setLineDash([5,8]);line(c,[mark,target],col,1);c.setLineDash([]);c.globalAlpha=.85;
      circle(c,mark.x,mark.y,52,null,col,2/this.zoom);line(c,[{x:mark.x-25,y:mark.y-25},{x:mark.x+25,y:mark.y+25}],col,3/this.zoom);line(c,[{x:mark.x+25,y:mark.y-25},{x:mark.x-25,y:mark.y+25}],col,3/this.zoom);
      c.font=`${11/this.zoom}px Consolas,monospace`;c.textAlign='center';c.fillStyle=col;c.fillText(`${Math.max(0,mark.expiresAt-game.time).toFixed(1)}s`,mark.x,mark.y+52+14/this.zoom);c.restore();
    }
    const {entities,auraEntities}=visibleRenderUnits(game,p,this.camera,halfW,halfH);
    drawWorldObjectives(c,game,this.zoom);
    for(const e of auraEntities)drawUnitCombatEffects(c,e,game,this.zoom,'ground');
    for(const e of entities){if(this.zoom<.15)this.drawOverviewEntity(c,e);else if(BUILDINGS.has(e.kind))this.drawBuilding(c,e,game,time,buildingsReady);else this.drawUnit(c,e,game,time);}
    for(const e of auraEntities)drawUnitCombatEffects(c,e,game,this.zoom,'above');
    for(const e of game.effects||[]){const padding=(e.radius||80)+300;
      if(Math.max(e.x,e.tx??e.x)<this.camera.x-halfW-padding||Math.min(e.x,e.tx??e.x)>this.camera.x+halfW+padding||Math.max(e.y,e.ty??e.y)<this.camera.y-halfH-padding||Math.min(e.y,e.ty??e.y)>this.camera.y+halfH+padding)continue;
      if(p&&e.team!==p.team&&!teamCanSeePoint(owner,p.team,e))continue;
      const pathHidden=p&&e.team!==p.team&&e.path?.some(point=>!teamCanSeePoint(owner,p.team,point));
      this.drawEffect(c,pathHidden?{...e,path:undefined}:e,game.time,game);
    }
    if(this.marker){const age=(performance.now()-this.marker.at)/1000;if(age<.8){c.save();c.translate(this.marker.x,this.marker.y);c.scale(1/this.zoom,1/this.zoom);c.globalAlpha=1-age/.8;const r=10+age*22;circle(c,0,0,r,null,'#d2e5a3',1.5);for(let i=0;i<4;i++){c.save();c.rotate(i*TAU/4);poly(c,[[0,-r],[-3,-r-5],[3,-r-5]],'#d2e5a3');c.restore();}c.restore();}else this.marker=null;}
    if(p?.recallTimer>0){circle(c,p.x,p.y,90+Math.sin(time*8)*6,null,'#9bd9d6',2/this.zoom);c.save();c.translate(p.x,p.y);c.rotate(time*2);poly(c,[[-55,-55],[55,-55],[55,55],[-55,55]],null,'#b4e4d9',1/this.zoom);c.restore();}
    c.restore();
    this.drawVignette(c);
    for(const e of entities)this.drawEntityLabel(c,e,game,buildingsReady);
    for(const shop of MAP_OBJECTIVES.ent_dota_shop.slice(2)){const point=this.worldToScreen(shop.x,shop.y);circle(c,point.x,point.y,8,'#b9934d','#f0d28c',2);if(this.zoom>.15)this.label(c,'神秘商店',point.x,point.y-20,'#e1c486',11);}
    if(this.showCampBounds)for(const camp of camps){const screen=this.worldToScreen(camp.x,camp.y);if(screen.x<-100||screen.y<-50||screen.x>this.w+100||screen.y>this.h+50)continue;const name=this.zoom<.15?`${camp.campId} ${CAMP_NAMES[camp.type]||'野怪'}`:`${CAMP_NAMES[camp.type]||'野怪'}营地 · ${camp.campId}${camp.blocked?' · 封野':''}`;this.label(c,name,screen.x,screen.y-18,CAMP_COLORS[camp.type]||'#dfc58d',11);}
    if(p?.dead){c.fillStyle='rgba(17,23,24,.4)';c.fillRect(0,0,this.w,this.h);}
    if(!this.mapAsset.ready)this.label(c,this.mapAsset.failed?'地图图片加载失败':'正在载入战场地图…',this.w/2,this.h/2,'#e5ddc1',13);
    if(this.pixelBudget===Infinity&&this.canvas.width*this.canvas.height>MAX_RENDER_PIXELS){
      this.slowRenderFrames=performance.now()-startedAt>SLOW_RENDER_MS?this.slowRenderFrames+1:0;
    }
  }
  drawFog(ctx,game,team,halfW,halfH){
    if(!game.canSee)return;
    const size=Math.max(128,96/this.zoom);
    const left=Math.floor((this.camera.x-halfW)/size)-1,top=Math.floor((this.camera.y-halfH)/size)-1;
    const cols=Math.ceil(2*halfW/size)+3,rows=Math.ceil(2*halfH/size)+3;
    const previous=this.fogLayer;
    if(!previous||previous.game!==game||previous.team!==team||previous.left!==left||previous.top!==top||
       previous.size!==size||previous.cols!==cols||previous.rows!==rows||game.time<previous.time||game.time-previous.time>=.25){
      const canvas=previous?.canvas||document.createElement('canvas');
      if(canvas.width!==cols)canvas.width=cols;
      if(canvas.height!==rows)canvas.height=rows;
      const fog=canvas.getContext('2d');
      fog.clearRect(0,0,cols,rows);
      fog.fillStyle='rgba(10,16,17,.47)';
      for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){
        if(!teamCanSeePoint(game,team,{x:(left+x+.5)*size,y:(top+y+.5)*size}))fog.fillRect(x,y,1,1);
      }
      this.fogLayer={canvas,game,team,left,top,size,cols,rows,time:game.time};
    }
    if(!this.cacheShading){ctx.drawImage(this.fogLayer.canvas,left*size,top*size,cols*size,rows*size);return;}
    const scale=this.dpr*this.zoom;
    if(this.fogRaster?.layer!==this.fogLayer||this.fogRaster.scale!==scale){
      const canvas=this.fogRaster?.canvas||document.createElement('canvas');
      const width=cols*size*scale,height=rows*size*scale;
      if(canvas.width!==Math.ceil(width))canvas.width=Math.ceil(width);
      if(canvas.height!==Math.ceil(height))canvas.height=Math.ceil(height);
      const fog=canvas.getContext('2d');
      fog.clearRect(0,0,canvas.width,canvas.height);
      fog.drawImage(this.fogLayer.canvas,0,0,width,height);
      this.fogRaster={canvas,layer:this.fogLayer,scale};
    }
    // Pre-scale the low-resolution fog mask with smoothing once per visibility update.
    const x=Math.round((left*size-this.camera.x)*scale+this.w*this.dpr/2);
    const y=Math.round((top*size-this.camera.y)*scale+this.h*this.dpr/2);
    ctx.save();ctx.resetTransform();ctx.drawImage(this.fogRaster.canvas,x,y);ctx.restore();
  }
  drawVignette(ctx){
    if(!this.cacheShading){this.paintVignette(ctx);return;}
    if(!this.vignette){
      const canvas=document.createElement('canvas');
      canvas.width=this.canvas.width;canvas.height=this.canvas.height;
      const shade=canvas.getContext('2d');shade.scale(this.dpr,this.dpr);
      this.paintVignette(shade);
      this.vignette=canvas;
    }
    ctx.save();ctx.resetTransform();ctx.drawImage(this.vignette,0,0);ctx.restore();
  }
  paintVignette(ctx){
    const vignette=ctx.createRadialGradient(this.w/2,this.h/2,this.h*.4,this.w/2,this.h/2,this.w*.8);
    vignette.addColorStop(0,'transparent');vignette.addColorStop(1,'rgba(8,16,17,.25)');
    ctx.fillStyle=vignette;ctx.fillRect(0,0,this.w,this.h);
  }
  label(c,text,x,y,color='#e6e5cf',size=11){
    c.save();c.font=`500 ${size}px "Segoe UI","Microsoft YaHei",sans-serif`;c.textAlign='center';c.textBaseline='middle';
    const width=c.measureText(text).width+12;c.fillStyle='rgba(11,18,17,.82)';c.fillRect(x-width/2,y-9,width,18);c.fillStyle=color;c.fillText(text,x,y);c.restore();
  }
  drawEntityLabel(c,e,game,spritesReady){
    const selected=(game.selectedIds||[game.selectedId||game.player?.id]).includes(e.id),hovered=e.id===this.hoverId,hero=e.kind==='hero'||e.kind==='illusion',building=BUILDINGS.has(e.kind),neutral=e.kind==='neutral';
    if(e.dead&&!selected&&!hovered)return;
    if(this.zoom<.15){if(selected||hovered){const p=this.worldToScreen(e.x,e.y);circle(c,p.x,p.y,7,null,'#f4e9af',1.3);this.label(c,e.name||HEROES[e.heroId]?.name||'单位',p.x,p.y-16,unitColor(e),11);}return;}
    const p=this.worldToScreen(e.x,e.y),color=unitColor(e),worldRadius=e.selectionRadius||e.radius||24;
    const visualRadius=building?Math.max(18,worldRadius*this.zoom):hero?23:neutral?(e.ancient?25:19):13;
    if(selected||hovered){
      const r=visualRadius+5;c.save();c.strokeStyle=selected?'#f4e9af':'#e4e8ce';c.lineWidth=selected?1.7:1.2;
      c.beginPath();for(const [x,y] of [[-1,-1],[1,-1],[-1,1],[1,1]]){c.moveTo(p.x+x*(r-7),p.y+y*r);c.lineTo(p.x+x*r,p.y+y*r);c.lineTo(p.x+x*r,p.y+y*(r-7));}c.stroke();
      circle(c,p.x,p.y,Math.max(5,(e.radius||24)*this.zoom),null,selected?'rgba(241,232,171,.6)':'rgba(228,232,206,.4)',1);c.restore();
    }
    const roshan=e.isRoshan||e.neutralId==='roshan'||e.sourceId==='npc_dota_roshan'||e.name==='肉山';
    const buildingTop=building&&spritesReady&&!e.dead?Math.max(visualRadius,buildingSpriteHeight(e)*this.zoom):visualRadius;
    const modelTop=hero?Math.max(26,heroSpriteLabelHeight(e,game.time)*this.zoom):neutral?Math.max(22,35*(roshan?5:e.ancient?3.3:2.5)*this.zoom):building?buildingTop:Math.max(14,22*2.3*this.zoom);
    const y=p.y-modelTop-9,width=hero?62:building?(e.kind==='ancient'?84:58):neutral?46:30;
    if(!e.dead&&e.kind!=='filler'&&e.kind!=='fountain'){
      this.healthbar(c,p.x,y,e.hp/e.maxHp,width,color,hero||building?5:4);
      if(Object.values(e.statuses||{}).some(s=>s.bountyTarget&&s.until>game.time))this.label(c,'悬赏',p.x,y-17,'#ee9b78',9);
      if(e.pipHealth||e.kind==='ward'||e.kind==='courier'){
        c.save();c.strokeStyle='#142126';c.lineWidth=1;
        for(let i=1;i<Math.min(e.maxHp,20);i++){const x=p.x-width/2+width*i/e.maxHp;c.beginPath();c.moveTo(x,y);c.lineTo(x,y+4);c.stroke();}
        if(e.fragile&&game.player?.range<=200){c.strokeStyle='#f3c288';c.lineWidth=1.5;for(let i=0;i<e.maxHp;i+=2){const x=p.x-width/2+width*i/e.maxHp,w=width*Math.min(2,e.maxHp-i)/e.maxHp;c.beginPath();c.moveTo(x,y+6);c.lineTo(x+w,y+6);c.stroke();}}
        c.restore();
      }
      if(hero)this.healthbar(c,p.x,y+7,(e.mana||0)/(e.maxMana||1),width,'#7eafca',2);
    }
    let name=hero?(HEROES[e.heroId]?.name||e.name):e.name;
    if(hero)name=`${name}${e.isPlayer?' · 你':''}  ${e.level||1}`;
    if(e.dead)name=`${name||'建筑'} · 已摧毁`;
    if(hero||neutral||selected||hovered)this.label(c,name||'单位',p.x,y-14,e.dead?'#ada99c':selected?'#f2e7ba':color,11);
    else if(e.kind==='tower'){
      c.save();c.font='600 10px "Segoe UI",sans-serif';c.textAlign='center';c.fillStyle='#e7e2cb';c.shadowColor='#12211a';c.shadowBlur=4;c.fillText(`T${e.tier}`,p.x,y-5);c.restore();
    }
    if(building&&!e.dead&&game.isProtected?.(e)){
      c.save();c.translate(p.x+width/2+7,y+2);c.strokeStyle='#d0d6c3';c.lineWidth=1.1;c.beginPath();c.arc(0,-2,2.5,Math.PI,0);c.stroke();c.fillStyle='#bcc6b0';c.fillRect(-3,-2,6,5);c.restore();
    }
  }
  drawOverviewEntity(c,e){
    const size=((e.kind==='hero'||e.kind==='illusion')?3:e.kind==='ancient'?4:2)/this.zoom,color=e.dead?'#77766b':e.isPlayer?'#fff1b7':unitColor(e);
    c.save();if(e.kind==='tower'||e.kind==='barracks'){c.fillStyle=color;c.fillRect(e.x-size,e.y-size,size*2,size*2);}
    else if(e.kind==='hero'||e.kind==='illusion'||BUILDINGS.has(e.kind))circle(c,e.x,e.y,size,color,'#17251e',.8/this.zoom);c.restore();
  }
  renderLobby(c,t){
    const w=this.w,h=this.h;const sky=c.createLinearGradient(0,0,0,h);sky.addColorStop(0,'#1d2b2b');sky.addColorStop(.45,'#415650');sky.addColorStop(1,'#142321');c.fillStyle=sky;c.fillRect(0,0,w,h);
    const rnd=random(87);const moon=c.createRadialGradient(w*.73,h*.24,2,w*.73,h*.24,w*.5);moon.addColorStop(0,'rgba(165,181,142,.24)');moon.addColorStop(1,'transparent');c.fillStyle=moon;c.fillRect(0,0,w,h);
    for(let layer=0;layer<5;layer++){const y=h*(.32+layer*.12),points=[[0,h]];for(let x=0;x<=w+120;x+=100)points.push([x,y+(rnd()-.5)*h*.18]);points.push([w,h]);poly(c,points,['#3b4d49','#31423e','#293b35','#20332d','#192a26'][layer]);}
    for(let layer=0;layer<3;layer++){const amount=22+layer*8;for(let i=0;i<amount;i++){const x=rnd()*w,y=h*(.58+layer*.14)+rnd()*h*.15,s=(.7+layer*.8)*(w/1440);c.save();c.translate(x,y);c.scale(s,s);poly(c,[[-25,0],[-12,-40],[-20,-32],[-8,-65],[-14,-57],[0,-110],[14,-57],[8,-65],[20,-32],[12,-40],[25,0]],['#33443a','#26382f','#152820'][layer]);c.restore();}}
    // Distant watchtower silhouette.
    const tx=w*.82,ty=h*.54;c.fillStyle='#1c2c29';c.fillRect(tx,ty-118,48,128);poly(c,[[tx-14,ty-110],[tx+24,ty-151],[tx+62,ty-110]],'#253831');c.fillRect(tx-5,ty-95,58,13);c.fillStyle='rgba(196,156,88,.3)';c.fillRect(tx+18,ty-88,9,20);
    for(let i=0;i<38;i++){const x=((i*137.7+t*(4+i%5))%(w+100))-50,y=h*.15+((i*79.1+Math.sin(t*.3+i)*35)%(h*.75));circle(c,x,y,i%3===0?1.6:.7,`rgba(223,189,122,${.15+Math.sin(t+i)*.1})`);}
    const dark=c.createLinearGradient(0,0,w,0);dark.addColorStop(0,'rgba(14,20,21,.97)');dark.addColorStop(.34,'rgba(14,20,21,.79)');dark.addColorStop(.65,'rgba(14,20,21,.12)');dark.addColorStop(1,'rgba(14,20,21,.2)');c.fillStyle=dark;c.fillRect(0,0,w,h);
  }
  drawBuilding(c,e,game,t,spritesReady){
    const color=unitColor(e),ancient=e.kind==='ancient',radius=Math.max(55,e.radius||72);c.save();c.translate(e.x,e.y);
    if(e.dead){
      const r=spritesReady?radius*1.12:Math.max(e.kind==='filler'?95:155,radius*1.65);
      const rnd=random([...e.id].reduce((a,v)=>a+v.charCodeAt(0),19));
      if(!spritesReady){
        const scar=c.createRadialGradient(0,-r*.15,r*.65,0,-r*.15,r*1.25);
        scar.addColorStop(0,'#30382f');scar.addColorStop(.68,'#30382f');scar.addColorStop(1,'rgba(34,42,34,0)');
        circle(c,0,-r*.15,r*1.25,scar);
        poly(c,[[-r*.83,-r*.28],[-r*.61,-r*.81],[r*.12,-r*.91],[r*.79,-r*.51],[r*.91,r*.24],[r*.24,r*.65],[-r*.63,r*.53]],e.team?'#3f3933':'#424a3c','#262d26',2);
      }
      for(let i=0;i<11;i++){const x=(rnd()-.5)*r*1.4,y=(rnd()-.5)*r,s=12+rnd()*r*.22;poly(c,[[x-s,y],[x-s*.4,y-s*.7],[x+s*.65,y-s*.6],[x+s,y+s*.4],[x-s*.2,y+s*.65]],i%3?'#686955':'#898672','#343c31',1);}
      c.globalAlpha=.6;line(c,[{x:-24,y:-24},{x:24,y:24}],'#b0a58a',3/this.zoom);line(c,[{x:24,y:-24},{x:-24,y:24}],'#b0a58a',3/this.zoom);c.restore();return;
    }
    if(spritesReady)drawBuildingSprite(c,this.buildingAssets.sprite,e);
    c.globalAlpha=e.kind==='filler' ? .22 : .5;
    if(e.kind==='barracks'){
      poly(c,[[-radius,-radius*.7],[radius,-radius*.7],[radius,radius*.7],[-radius,radius*.7]],null,color,1.4/this.zoom);
      c.globalAlpha=.85;c.save();c.translate(0,radius*.85);c.scale(1/this.zoom,1/this.zoom);
      circle(c,0,0,8,'#1e2c25',color,1);
      if(e.barracksType==='melee'){line(c,[{x:-3,y:4},{x:3,y:-4}],color,1.5);line(c,[{x:-3,y:1},{x:0,y:4}],color,1.5);}
      else{c.beginPath();c.arc(-1,0,4.5,-1.25,1.25);c.strokeStyle=color;c.lineWidth=1;c.stroke();line(c,[{x:0,y:-4},{x:0,y:4}],color,1);}
      c.restore();
    }else if(e.kind==='fountain'){
      const r=fountainAreaRadius(e);circle(c,0,0,r,null,color,1.5/this.zoom);c.globalAlpha=.2;
      const glow=c.createRadialGradient(0,0,20,0,0,r);glow.addColorStop(0,e.team?'#de9b78':'#90e1d3');glow.addColorStop(1,'transparent');circle(c,0,0,r,glow);
      c.globalAlpha=.65;for(let i=0;i<6;i++){const a=t*.4+i*TAU/6;circle(c,Math.cos(a)*r*.7,Math.sin(a)*r*.7,3/this.zoom,color);}
    }else{
      const r=ancient?Math.max(210,radius):radius+24;circle(c,0,0,r,null,color,(ancient?1.8:1.2)/this.zoom);
      if(ancient){c.globalAlpha=.18;circle(c,0,0,r+12+Math.sin(t*1.3)*6,null,color,5/this.zoom);}
      if(e.kind==='tower'){c.globalAlpha=.85;for(let i=0;i<(e.tier||1);i++)circle(c,(i-((e.tier||1)-1)/2)*13/this.zoom,r+8/this.zoom,2/this.zoom,color);}
    }
    c.restore();
  }
  healthbar(c,x,y,value,width,color,height=5){c.fillStyle='#1b2522';c.fillRect(x-width/2-1,y-1,width+2,height+2);c.fillStyle=color;c.fillRect(x-width/2,y,width*clamp(value,0,1),height);c.fillStyle='rgba(255,255,255,.16)';c.fillRect(x-width/2,y,width*clamp(value,0,1),1);}
  drawUnit(c,e,game,t){
    if(game.paused)t=game.time;
    if(e.kind==='illusion'&&e.heroId){
      const canvas=this.illusionCanvas??=document.createElement('canvas');if(canvas.width!==384){canvas.width=canvas.height=384;}
      const buffer=canvas.getContext('2d');buffer.setTransform(1,0,0,1,0,0);buffer.clearRect(0,0,384,384);buffer.save();buffer.translate(192,192);
      buffer.filter='grayscale(1)';this.drawUnit(buffer,{...e,kind:'hero',x:0,y:0,isPlayer:false},game,t);buffer.restore();buffer.filter='none';
      buffer.globalCompositeOperation='source-atop';buffer.globalAlpha=.65;const blue=buffer.createLinearGradient(0,60,0,300);blue.addColorStop(0,'#80d8ff');blue.addColorStop(.5,'#318fdf');blue.addColorStop(1,'#185dbb');buffer.fillStyle=blue;buffer.fillRect(0,0,384,384);buffer.globalAlpha=1;buffer.globalCompositeOperation='source-over';
      c.drawImage(canvas,e.x-192,e.y-192);return;
    }
    const hero=e.kind==='hero'||e.kind==='illusion',neutral=e.kind==='neutral'||e.kind==='summon'&&e.nativeKind==='neutral',color=unitColor(e);
    const invisible=Object.values(e.statuses||{}).some(s=>s.invisible&&s.startedAt<=game.time&&s.until>game.time);
    const floor=(e.team===game.player?.team||(invisible&&game.canSee?.(game.player,e))) ? 0.24 : 0;
    c.save();c.translate(e.x,e.y);c.globalAlpha*=unitOpacity(e,game.time,floor);
    if(e.kind==='weaverBeetle'){drawWeaverBeetle(c,e,t,this.zoom);c.restore();return;}
    if(e.creatureTornado){for(let i=0;i<5;i++){c.save();c.rotate(t*5+i);c.scale(1,.45);circle(c,0,-i*11,35-i*5,null,'#c4dcd0',3);c.restore();}c.restore();return;}
    if(neutral){this.drawNeutral(c,e,t);c.restore();return;}
    if(e.kind==='creep'||e.kind==='summon'&&e.nativeKind==='creep'){drawLaneCreep(c,e,t,e.statuses?.ogreBloodlust?.until>game.time?1+(e.statuses.ogreBloodlust.modelScale||0)/100:1);c.restore();return;}
    if(e.kind==='droppedItem'){poly(c,[[0,-22],[25,0],[0,22],[-25,0]],'#8b713c','#ead08c',3);circle(c,0,0,7,'#f3dfa8');c.restore();return;}
    if(e.kind==='courier'){
      c.scale(1.8,1.8);if(e.flying){const flap=Math.sin(t*10)*5;poly(c,[[-6,0],[-30,-15-flap],[-22,8],[0,8]],'#c2c9b5',color,1);poly(c,[[6,0],[30,-15-flap],[22,8],[0,8]],'#c2c9b5',color,1);}
      c.fillStyle='#826b4f';c.fillRect(-12,-6,25,18);circle(c,9,-11,9,'#aa9270',color,2);poly(c,[[4,-17],[4,-32],[9,-19]],'#b6a07c');poly(c,[[12,-17],[17,-31],[17,-15]],'#b6a07c');c.fillStyle='#244a40';c.fillRect(-14,-9,15,13);circle(c,12,-13,1.7,'#17241d');c.restore();return;
    }
    if(e.kind==='ward'){
      if(e.healRadius)circle(c,0,0,e.healRadius,null,'rgba(149,196,112,.16)',2);
      c.fillStyle='#594d31';c.fillRect(-7,-30,14,55);poly(c,[[-24,-25],[0,-49],[24,-25],[0,-9]],'#91bc73','#dae3a2',3);
      circle(c,0,-28,7,'#e2eab1');circle(c,0,16,30,null,'rgba(146,204,121,.55)',2);c.restore();return;
    }
    const scale=hero?heroSpriteScale(e,game.time):2.3*(e.statuses?.ogreBloodlust?.until>game.time?1+(e.statuses.ogreBloodlust.modelScale||0)/100:1);c.scale(scale,scale);
    c.fillStyle='rgba(7,17,14,.34)';c.beginPath();c.ellipse(3,9,hero?22:12,hero?10:6,0,0,TAU);c.fill();
    if(e.isPlayer){circle(c,0,4,26,null,'#d8de99',2);circle(c,0,4,29,null,'rgba(212,223,156,.18)',3);}
    const buffs=e.buffs||{};
    const unholy=hero&&e.inventory?.some((id,i)=>['armlet','berserkers_sabatons'].includes(id)&&e.inventoryMeta?.[i]?.mode==='on'&&(e.inventoryMeta[i].readyAt||0)<=game.time);
    if(unholy){
      c.save();c.globalAlpha*=.65;circle(c,0,0,30+Math.sin(t*4)*2,null,'#ed6852',2);
      for(let i=0;i<3;i++){const a=t*1.8+i*TAU/3;line(c,[{x:Math.cos(a)*26,y:Math.sin(a)*14-8},{x:Math.cos(a)*29,y:Math.sin(a)*14-20}],'#ff9768',2);}c.restore();
    }
    if(e.statuses?.barrier?.until>game.time)circle(c,0,-8,31,null,'rgba(143,196,237,.7)',2);
    if(buffs.shieldUntil>game.time)circle(c,0,-8,30,null,'rgba(179,213,201,.55)',2);
    if(buffs.tideUntil>game.time){c.save();c.rotate(e.angle||0);line(c,[{x:14,y:-24},{x:37,y:-4}],'#b1e2e4',3);circle(c,24,-13,21,null,'rgba(151,212,217,.25)',2);c.restore();}
    if(game._tauntSource?.(e)){c.strokeStyle='#e4a277';c.lineWidth=2;line(c,[{x:-9,y:-65},{x:0,y:-58},{x:9,y:-65}],'#e4a277',2);}
    c.save();const angle=e.angle??(e.team?2.3:-.7);c.rotate(angle+Math.PI/2);
    const bob=e.moving?Math.sin(t*14+Number(String(e.id).replace(/\D/g,'')))*2:Math.sin(t*2)*.6;c.translate(0,bob);
    if(hero){
      if(drawHeroSprite(c,e,angle,this.heroAttacks.pose(e,game.time))){
        // Shared atlas has painted the character; overlays remain in this pass.
      }else if(e.heroId==='weaver'){
        const image=getWeaverRender();
        if(image?.complete&&image.naturalWidth){
          c.save();c.rotate(-angle-Math.PI/2);if(Math.cos(angle)>0)c.scale(-1,1);
          c.drawImage(image,0,290,1440,860,-42,-46,84,50);c.restore();
        }else{
          poly(c,[[-18,-6],[-12,-22],[0,-31],[13,-22],[20,-5],[12,17],[-12,17]],'#299ac3','#99dcdf',2);
          for(const side of [-1,1])for(let i=0;i<3;i++)line(c,[{x:side*12,y:(i-1)*12},{x:side*28,y:(i-1)*18},{x:side*35,y:(i-1)*23+10}],'#b876b0',2);
          line(c,[{x:-8,y:-23},{x:-17,y:-43}],'#df80b2',2);line(c,[{x:8,y:-23},{x:17,y:-43}],'#df80b2',2);
        }
      }else if(e.heroId==='chaos_knight'){
        poly(c,[[-20,22],[-26,9],[-20,-10],[-9,-21],[9,-19],[22,-7],[22,15],[12,28]],'#382c2e','#bb714f',2);
        poly(c,[[-18,13],[-18,35],[-11,35],[-7,13],[5,13],[10,35],[17,35],[19,13]],'#35282a','#8b674d',1.5);
        poly(c,[[10,-17],[13,-36],[23,-43],[32,-35],[30,-18],[21,-7]],'#543932','#c88654',1.5);
        poly(c,[[14,-37],[8,-45],[21,-39],[24,-48],[29,-39]],'#bd6948','#3d2c2c',1);circle(c,24,-32,2,'#f4a668');
        poly(c,[[-18,-12],[-24,9],[-13,18],[7,15],[13,-10],[3,-20]],'#a14932','#291e28',2);
        poly(c,[[-13,-18],[-13,-31],[0,-39],[13,-31],[14,-16],[6,-22],[-6,-22]],'#50363b','#cc8a5a',2);
        poly(c,[[-10,-30],[-19,-43],[-13,-23],[0,-38],[14,-25],[19,-43],[10,-32]],'#be7951','#322531',1);
        line(c,[{x:-8,y:-27},{x:-3,y:-25}],'#ffbd66',2);line(c,[{x:3,y:-25},{x:8,y:-27}],'#ffbd66',2);
        poly(c,[[-20,-16],[-32,-19],[-26,-2],[-14,0]],'#6b3c32','#d29056',1.5);
        c.save();c.translate(-29,1);c.rotate(e.attackFlash>0?1.1:.2);line(c,[{x:0,y:22},{x:0,y:-38}],'#725347',4);
        poly(c,[[-2,-38],[-15,-49],[-20,-34],[-11,-18],[0,-25],[9,-19],[15,-34],[9,-47],[2,-38]],'#b8a69c','#482e2f',1.5);
        line(c,[{x:-18,y:-35},{x:-12,y:-22}],'#efb37b',2);c.restore();
      }else if(e.heroId==='chen'){
        poly(c,[[-18,23],[-24,12],[-21,-6],[-12,-18],[8,-22],[23,-6],[21,17],[12,27]],'#d4c9a8','#504a35',2);
        poly(c,[[-18,13],[-16,35],[-9,35],[-6,12],[7,12],[10,35],[17,35],[19,13]],'#bfb99a','#665e48',1.5);
        poly(c,[[9,-15],[12,-34],[22,-40],[30,-33],[29,-19],[20,-8]],'#ded7ba','#726a51',1.5);circle(c,22,-30,2,'#403a29');
        poly(c,[[-16,-5],[-22,16],[-7,21],[8,15],[10,-9]],'#386b6a','#d9c586',2);
        poly(c,[[-12,-12],[-8,-22],[6,-22],[12,-12],[8,5],[-10,5]],'#c9b469','#f4e6bb',2);
        circle(c,0,-25,9,'#c8ab86','#62563b',1);poly(c,[[-9,-24],[-8,-34],[0,-40],[9,-34],[10,-24],[4,-28],[-3,-28]],'#e4dabb','#9a895c',1.5);
        poly(c,[[-16,-12],[-20,-20],[-8,-23],[-5,-12]],'#e4d6a2','#947947',1.5);
        line(c,[{x:-24,y:14},{x:-24,y:-43}],'#d2bd74',4);poly(c,[[-32,-43],[-24,-52],[-16,-43],[-24,-35]],'#fff3c3','#a58c46',1.5);circle(c,-24,-43,3,'#fcf6dd');
      }else if(e.heroId==='ogre_magi'){
        poly(c,[[-22,-9],[-27,10],[-15,24],[16,24],[28,10],[22,-9]],'#558cc0','#2d4b65',2);
        poly(c,[[-23,10],[-16,29],[0,24],[16,29],[24,11],[8,6],[-6,8]],'#a05b39','#5f442d',2);
        poly(c,[[-24,-4],[-34,2],[-31,15],[-21,12]],'#5f9acb');poly(c,[[24,-4],[34,2],[31,15],[21,12]],'#689cca');
        for(const x of [-12,11]){circle(c,x,-18,12,'#75aad4','#31546b',1.5);poly(c,[[x-8,-13],[x-6,-5],[x+5,-4],[x+9,-12]],'#c1ad8a','#5c695f',1);line(c,[{x:x-6,y:-19},{x:x+6,y:-19}],'#253b4b',2);poly(c,[[x-8,-26],[x-2,-34],[x+6,-29],[x+8,-24]],'#3b5364');}
        line(c,[{x:-21,y:14},{x:20,y:14}],'#d6b678',3);
        c.save();c.translate(31,3);c.rotate(e.attackFlash>0?-1.25:-.3);line(c,[{x:0,y:23},{x:0,y:-28}],'#8a633a',6);poly(c,[[-9,-25],[-14,-40],[-6,-51],[8,-49],[14,-36],[9,-24]],'#957249','#493a28',2);for(const [x,y]of [[-13,-38],[-4,-50],[12,-37]])poly(c,[[x-3,y],[x,y-7],[x+3,y]],'#ddd8b9');c.restore();
      }else if(e.heroId==='drow_ranger'){
        poly(c,[[-19,-14],[-28,29],[-12,24],[0,31],[15,26],[27,29],[18,-16]],'#25446b','#92bddd',1.5);
        poly(c,[[-16,8],[-14,-15],[-5,-24],[9,-23],[17,-12],[15,10],[6,18],[-6,18]],'#68889f','#192d48',2);
        poly(c,[[-14,-20],[-20,-12],[-22,-26]],'#a1c8e3');poly(c,[[14,-20],[20,-12],[22,-26]],'#a1c8e3');
        circle(c,0,-20,11,'#b9d3e4','#395169',1);poly(c,[[-15,-13],[-13,-29],[0,-37],[14,-29],[16,-13],[8,-23],[0,-28],[-8,-23]],'#d7e6ed','#537288',1.5);
        line(c,[{x:-8,y:-21},{x:-2,y:-20}],'#53c9ed',2);line(c,[{x:3,y:-20},{x:9,y:-21}],'#53c9ed',2);
        poly(c,[[-14,13],[-12,28],[-5,28],[-2,15]],'#415b77');poly(c,[[3,15],[6,28],[13,28],[14,12]],'#415b77');
        c.save();c.translate(28,-4);c.rotate(e.attackFlash>0?-.2:.18);c.beginPath();c.moveTo(0,-31);c.quadraticCurveTo(28,0,0,31);c.strokeStyle='#c5dde9';c.lineWidth=3;c.stroke();line(c,[{x:0,y:-31},{x:e.attackFlash>0?-10:1,y:0},{x:0,y:31}],'#d1edff',1);line(c,[{x:-10,y:0},{x:30,y:0}],'#cceaf5',1.5);poly(c,[[34,0],[25,-4],[25,4]],'#b2eaff');c.restore();
      }else if(e.heroId==='juggernaut'){
        poly(c,[[-14,8],[-17,-7],[-6,-18],[7,-18],[17,-7],[12,12],[3,7]],'#9c5a3f','#303b30',2);
        poly(c,[[-12,12],[-15,22],[-5,19],[0,11],[5,19],[14,22],[11,10]],'#b57148');
        poly(c,[[-9,-14],[-5,-24],[5,-24],[9,-14],[5,-2],[-5,-2]],'#e7ddbb','#6e634f',1.5);
        line(c,[{x:-5,y:-16},{x:5,y:-16}],'#8b4233',2);line(c,[{x:0,y:-12},{x:0,y:-3}],'#8b4233',2);
        c.save();c.translate(16,-1);c.rotate(e.attackFlash>0?-1:-.25);poly(c,[[-2,10],[-3,-38],[1,-51],[4,-38],[2,10]],'#d7dbca','#697e77',1);line(c,[{x:-7,y:5},{x:7,y:5}],'#ccac67',3);c.restore();
      }else if(e.heroId==='crystal_maiden'){
        poly(c,[[-5,-15],[-16,16],[0,24],[16,16],[5,-15]],'#6898ae','#293c44',2);poly(c,[[-5,-10],[0,18],[12,15],[6,-8]],'#91c2d0');
        circle(c,0,-13,9,'#d2bca0');poly(c,[[-10,-12],[-10,-23],[0,-28],[10,-23],[11,-9],[4,-18],[-4,-18]],'#d3dcdb','#587d88',1);
        line(c,[{x:17,y:17},{x:17,y:-33}],'#b2c5bc',3);poly(c,[[11,-33],[17,-45],[23,-33],[17,-24]],'#b9e9ed','#608d9b',1);
      }else if(e.heroId==='kunkka'){
        poly(c,[[-13,-14],[-20,6],[-15,25],[-4,18],[0,22],[5,18],[17,25],[19,7],[12,-15]],'#365a73','#263d43',2);
        poly(c,[[-10,-11],[-12,8],[0,17],[11,7],[9,-11]],'#e0d4b1','#8b8c6c',1);
        poly(c,[[-18,-13],[-22,-7],[-13,-2],[-8,-10]],'#c4a56a','#776b43',1);
        poly(c,[[18,-13],[22,-7],[13,-2],[8,-10]],'#c4a56a','#776b43',1);
        circle(c,0,-17,9,'#cbab83','#5e5946',1);
        poly(c,[[-8,-15],[-6,-7],[0,-3],[7,-8],[8,-15],[4,-12],[-3,-12]],'#433c2d');
        poly(c,[[-16,-24],[-10,-30],[-3,-27],[2,-34],[8,-28],[16,-25],[12,-19],[-12,-19]],'#29485f','#bdad7b',1.5);
        line(c,[{x:-9,y:-22},{x:10,y:-22}],'#d4bf7f',1.5);
        c.save();c.translate(17,1);c.rotate(e.attackFlash>0?-1:-.15);
        poly(c,[[-2,9],[-2,-27],[5,-40],[9,-42],[5,-24],[2,9]],buffs.tideUntil>game.time?'#c0e9e8':'#d2d7cb','#6d9296',1);
        c.beginPath();c.arc(1,8,7,-.8,2.7);c.strokeStyle='#d2b577';c.lineWidth=3;c.stroke();c.restore();
      }else if(e.heroId==='axe'){
        // Heavy red armor, broad shoulders and a double-edged axe distinguish the strength hero.
        poly(c,[[-16,14],[-22,-8],[-12,-20],[12,-20],[22,-8],[16,14],[0,22]],'#a8523d','#483b31',2);
        poly(c,[[-14,10],[-18,23],[-5,25],[0,15],[5,25],[18,23],[14,10]],'#6d4434','#2f3029',1.5);
        poly(c,[[-22,-9],[-24,-20],[-11,-23],[-7,-12]],'#806b50','#c1ae7d',1.5);
        poly(c,[[22,-9],[24,-20],[11,-23],[7,-12]],'#806b50','#c1ae7d',1.5);
        circle(c,0,-17,9,'#bd6b48','#5a3e2c',1);
        poly(c,[[-7,-14],[-4,-7],[0,-4],[5,-8],[7,-14],[3,-11],[-3,-11]],'#332d24');
        poly(c,[[-2,-26],[-3,-32],[2,-35],[5,-27]],'#282b24');
        c.save();c.translate(22,-1);c.rotate(e.attackFlash>0?-1.1:-.25);
        line(c,[{x:0,y:23},{x:0,y:-40}],'#99774c',4);
        poly(c,[[-2,-39],[-16,-44],[-23,-33],[-20,-20],[-5,-24],[0,-30],[5,-24],[20,-20],[23,-33],[16,-44],[2,-39]],'#b5b9a7','#45534b',1.5);
        line(c,[{x:-22,y:-33},{x:-20,y:-22},{x:-7,y:-25}],'#dedfc6',2);
        line(c,[{x:22,y:-33},{x:20,y:-22},{x:7,y:-25}],'#dedfc6',2);c.restore();
      }else{
        poly(c,[[-8,-17],[-17,13],[-9,23],[3,16],[14,19],[12,-6]],'#578552','#2b4533',2);poly(c,[[-12,-8],[-14,-20],[0,-27],[11,-17],[6,-9]],'#a6a04e');circle(c,0,-10,7,'#d7b995');poly(c,[[-10,-14],[-2,-24],[10,-17],[7,-3],[2,-15]],'#ba7843');
        c.beginPath();c.arc(10,-2,23,-1.5,1.5);c.strokeStyle='#c5ad6a';c.lineWidth=3;c.stroke();line(c,[{x:11,y:-25},{x:11,y:21}],'#d2ccb0',1);line(c,[{x:6,y:0},{x:37,y:0}],'#cdd0b1',2);
      }
    }else{
      poly(c,[[-7,7],[-9,-5],[0,-12],[9,-5],[7,7]],e.team?'#985d51':'#8caa73','#2f3b30',1.5);circle(c,0,-10,5,'#c3bd9c','#4c5546',1);line(c,[{x:7,y:3},{x:10,y:-18}],e.ranged?'#bfc18e':'#b8c2af',2);if(!e.ranged)poly(c,[[-12,-3],[-6,-6],[-5,4],[-9,8],[-13,3]],e.team?'#834c43':'#577755','#b4b397',1);
    }
    c.restore();
    if(e.attackFlash>0&&e.range<=200&&!hero){c.save();c.rotate(e.angle||0);c.beginPath();c.arc(13,0,18,-.7,.7);c.strokeStyle='rgba(244,226,177,.85)';c.lineWidth=3;c.stroke();c.restore();}
    c.restore();
  }
  drawNeutral(c,e,t){
    if(e.isTormentor){
      c.save();c.rotate(Math.PI/4);poly(c,[[-45,-45],[45,-45],[45,45],[-45,45]],'#5c6973','#b4c6c7',4);poly(c,[[-34,-34],[34,-34],[34,34],[-34,34]],'#223a4b','#72c6d9',2);line(c,[{x:-34,y:-34},{x:34,y:34}],'#bde9ee',2);line(c,[{x:34,y:-34},{x:-34,y:34}],'#bde9ee',2);c.restore();return;
    }
    const roshan=e.isRoshan||e.neutralId==='roshan'||e.sourceId==='npc_dota_roshan'||e.name==='肉山';
    const ancient=e.ancient||roshan,color=roshan?'#dba58a':ancient?'#d5b2df':'#e3c188';
    const ranged=e.ranged||e.attackType==='ranged'||e.range>250;
    const size=roshan?5:ancient?3.3:2.5;
    c.save();c.scale(size,size);c.fillStyle='rgba(12,17,13,.4)';c.beginPath();c.ellipse(0,7,18,11,0,0,TAU);c.fill();
    c.rotate((e.angle||0)+Math.PI/2);if(e.moving)c.translate(0,Math.sin(t*9)*1.2);
    if(ancient){
      poly(c,[[-14,14],[-20,-1],[-15,-17],[-6,-24],[7,-25],[17,-15],[21,0],[14,14],[0,20]],roshan?'#6d453c':'#695b77','#282a2a',1.5);
      poly(c,[[-14,-12],[-26,-25],[-22,-5],[-13,1]],'#b4a08c','#3c3731',1);
      poly(c,[[14,-12],[26,-25],[22,-5],[13,1]],'#b4a08c','#3c3731',1);
      poly(c,[[-8,-18],[-6,-30],[0,-35],[7,-30],[9,-18],[0,-11]],roshan?'#98694e':'#a18ca5','#35312f',1);
      line(c,[{x:-5,y:-25},{x:5,y:-25}],color,2);line(c,[{x:0,y:-11},{x:0,y:13}],color,1.4);
      if(roshan){poly(c,[[-16,0],[-31,-9],[-32,15],[-17,12]],'#8c5541','#302d28',1);poly(c,[[16,0],[31,-9],[32,15],[17,12]],'#8c5541','#302d28',1);}
    }else{
      poly(c,[[-11,13],[-16,0],[-12,-13],[-4,-19],[8,-15],[15,-3],[11,13],[0,18]],ranged?'#767556':'#87704f','#34392c',1.5);
      circle(c,0,-13,9,'#ac9870','#4b4c37',1);poly(c,[[-9,-16],[-13,-25],[-3,-19]],'#d0bd89');poly(c,[[9,-16],[13,-25],[3,-19]],'#d0bd89');
      line(c,[{x:-4,y:-14},{x:4,y:-14}],'#e7cf9b',1.5);
      if(ranged){line(c,[{x:15,y:13},{x:15,y:-22}],'#9d8058',2);circle(c,15,-24,4,'#b9c496');}
      else{poly(c,[[-12,1],[-21,4],[-20,13],[-12,12]],'#b79d70','#4b4b34',1);poly(c,[[12,1],[21,4],[20,13],[12,12]],'#b79d70','#4b4b34',1);}
    }
    if(e.attackFlash>0){c.beginPath();c.arc(0,-5,28,-2.2,-.7);c.strokeStyle=color;c.lineWidth=3;c.stroke();}
    c.restore();
  }
  drawEffect(c,e,t,game={time:t,entities:[]}){
    if(drawCombatEffect(c,e,game,this.zoom))return;
    const k=clamp(e.life/(e.maxLife||1),0,1),color=e.color||'#e4ca8f';
    c.save();c.globalAlpha=Math.min(1,k*2);
    if(e.type==='text'){
      c.font=`bold ${(e.critical?18:13)/this.zoom}px "Segoe UI",sans-serif`;c.textAlign='center';
      c.shadowColor='#13201a';c.shadowBlur=3/this.zoom;c.fillStyle=color;
      c.fillText(e.text||'',e.x,e.y-(1-k)*26/this.zoom);
    }else circle(c,e.x,e.y,(e.radius||65)*(1-k*.6),null,color,2);
    c.restore();
  }
  minimap(canvas,game){
    const owner=game;
    game=game?.renderView?.()||game;
    if(!canvas||!game)return;const c=canvas.getContext('2d'),{side,x:offsetX,y:offsetY}=this.minimapBounds(canvas),scale=side/WORLD.width;
    c.clearRect(0,0,canvas.width,canvas.height);c.fillStyle='#111b18';c.fillRect(0,0,canvas.width,canvas.height);
    c.save();c.translate(offsetX,offsetY);c.beginPath();c.rect(0,0,side,side);c.clip();c.drawImage(this.terrain,0,0,side,side);
    c.fillStyle='rgba(7,15,14,.19)';c.fillRect(0,0,side,side);
    for(const camp of game.camps||CAMP_LAYOUT){const x=camp.x*scale,y=camp.y*scale,r=camp.type==='ancient'?2.2:1.6;poly(c,[[x,y-r],[x+r,y],[x,y+r],[x-r,y]],CAMP_COLORS[camp.type]||'#d9bb7c','#263227',.6);}
    const player=game.player;
    if(player){
      if(!owner.isNetwork&&owner.canSee&&(!this.visionMemory||this.visionMemory.game!==owner||
         owner.time<this.visionMemory.time||owner.time-this.visionMemory.time>=.5)){
        this.visionMemory={game:owner,time:owner.time,lastSeen:captureTeamVision(owner,player.team).lastSeen};
      }
      for(const seen of owner.isNetwork?owner.lastSeen||[]:this.visionMemory?.lastSeen||[]){
        c.globalAlpha=.5*Math.min(1,Math.max(0,1-(game.time-seen.seenAt)/15));
        circle(c,seen.x*scale,seen.y*scale,3,null,TEAM_COLORS[seen.team],.8);
      }
      c.globalAlpha=1;
    }
    const entities=game.entities.filter(e=>(!e.dead||BUILDINGS.has(e.kind))&&(e.team===player?.team||!game.canSee||game.canSee(player,e)));
    for(const e of entities){
      const x=e.x*scale,y=e.y*scale,color=e.dead?'#77766b':e.isPlayer?'#fff1b7':unitColor(e);
      c.fillStyle=color;
      if(e.kind==='tower'){const r=e.tier===4?2.1:2.4;c.fillRect(x-r,y-r,r*2,r*2);c.strokeStyle=e.dead?'#363c32':'#18281e';c.lineWidth=.7;c.strokeRect(x-r,y-r,r*2,r*2);}
      else if(e.kind==='barracks'){c.fillRect(x-1.5,y-1,3,2);}
      else if(e.kind==='ancient'){poly(c,[[x,y-4.3],[x+4.3,y],[x,y+4.3],[x-4.3,y]],color,'#14241d',1);}
      else if(e.kind==='fountain')circle(c,x,y,2.4,null,color,1);
      else if(e.kind==='filler')circle(c,x,y,1,color);
      else if(e.kind==='hero'){circle(c,x,y,e.isPlayer?3.2:2.6,color,'#13221b',.8);}
      else if(e.kind==='neutral'){if(e.isRoshan||e.sourceId==='npc_dota_roshan')circle(c,x,y,2.6,'#dca185','#241f1a',.7);}
      else if(e.kind==='creep')circle(c,x,y,.9,color);
      if(e.id===game.selectedId&&!e.dead)circle(c,x,y,e.kind==='ancient'?5.8:4.7,null,'#fff4cb',1);
    }
    c.strokeStyle='rgba(243,243,215,.88)';c.lineWidth=1;c.strokeRect((this.camera.x-this.w/2/this.zoom)*scale,(this.camera.y-this.h/2/this.zoom)*scale,this.w/this.zoom*scale,this.h/this.zoom*scale);
    c.restore();c.strokeStyle='#78816a';c.lineWidth=1;c.strokeRect(offsetX+.5,offsetY+.5,side-1,side-1);
  }
  minimapBounds(canvas){const side=Math.min(canvas.width,canvas.height);return {side,x:(canvas.width-side)/2,y:(canvas.height-side)/2};}
  minimapToWorld(canvas,x,y){
    const rect=canvas.getBoundingClientRect(),bounds=this.minimapBounds(canvas),px=x/rect.width*canvas.width,py=y/rect.height*canvas.height;
    if(px<bounds.x||py<bounds.y||px>bounds.x+bounds.side||py>bounds.y+bounds.side)return null;
    return {x:clamp((px-bounds.x)/bounds.side,0,1)*WORLD.width,y:clamp((py-bounds.y)/bounds.side,0,1)*WORLD.height};
  }
  destroy(){this.resizeObserver.disconnect();}
}

// Bounds reject invisible work before querying visibility; aura sources keep
// their full radius even when the source model itself is outside the viewport.
export function visibleRenderUnits(game,player,camera,halfW,halfH){
  const entities=[],auraEntities=[];
  for(const e of game.entities){
    if(e.dead&&!BUILDINGS.has(e.kind))continue;
    const dx=Math.abs(e.x-camera.x),dy=Math.abs(e.y-camera.y);
    const model=dx<=halfW+450&&dy<=halfH+450;
    const padding=e.dead?0:Math.max(450,unitAuraRadius(e,game.time));
    const aura=!e.dead&&dx<=halfW+padding&&dy<=halfH+padding;
    if(!model&&!aura)continue;
    if(e.team!==player?.team&&game.canSee&&!game.canSee(player,e))continue;
    if(model)entities.push(e);
    if(aura)auraEntities.push(e);
  }
  entities.sort((a,b)=>a.y-b.y);
  return {entities,auraEntities};
}
