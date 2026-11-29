import {BUILDING_SPRITES,BUILDING_GROUND} from './building-sprite-data.js';

let shared;
export function loadBuildingSprites(){
 if(!shared){
  const sprite=new Image(),ground=new Image();
  sprite.decoding=ground.decoding='async';
  sprite.src='/assets/building-sprites.webp';
  ground.src='/assets/building-ground.webp';
  shared={sprite,ground};
 }
 return shared;
}

export function buildingSpritesReady(assets){
 return assets.sprite.complete&&assets.sprite.naturalWidth>0&&assets.ground.complete&&assets.ground.naturalWidth>0;
}

export function drawBuildingGround(ctx,atlas,left,top,right,bottom){
 for(const [sx,sy,sw,sh,x,y,w,h] of BUILDING_GROUND){
  if(x+w<left||y+h<top||x>right||y>bottom)continue;
  ctx.drawImage(atlas,sx,sy,sw,sh,x,y,w,h);
 }
}

function spriteFor(entity){
 const variant=entity.kind==='barracks'?entity.barracksType:entity.kind;
 return BUILDING_SPRITES[entity.team+'-'+variant];
}

export function buildingSpriteHeight(entity){
 return -(spriteFor(entity)?.[5]??0);
}

export function drawBuildingSprite(ctx,atlas,entity){
 const sprite=spriteFor(entity);
 if(sprite)ctx.drawImage(atlas,...sprite);
}
