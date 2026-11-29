import test from 'node:test';
import assert from 'node:assert/strict';
import {Renderer} from '../src/renderer.js';

test('an adaptive pixel budget preserves native CSS pixel detail on a large battlefield',()=>{
 const view={width:2560,height:1440};
 const globalWindow=globalThis.window;
 globalThis.window={devicePixelRatio:2};
 try{
  const renderer={pixelBudget:1500000,canvas:{getBoundingClientRect:()=>view}};
  Renderer.prototype.resize.call(renderer);
  assert.ok(renderer.canvas.width>=view.width&&renderer.canvas.height>=view.height);
 }finally{
  if(globalWindow===undefined)delete globalThis.window;
  else globalThis.window=globalWindow;
 }
});
