import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,extname,basename,sep} from 'node:path';
import {chromium} from 'playwright';

const work=resolve(process.argv[2]||'artifacts/building-sprites');
const entities=JSON.parse(await readFile('docs/research/maps/7.42/entities.json','utf8'));
const kinds={npc_dota_tower:'tower',npc_dota_barracks:'barracks',npc_dota_fort:'ancient',npc_dota_building:'filler',ent_dota_fountain:'fountain'};
// Orient each model's entrance or facade toward the same screen-facing camera.
const frontFacingYaw={
 '0-tower':0,'1-tower':180,'0-melee':0,'1-melee':180,'0-ranged':0,'1-ranged':0,
 '0-ancient':180,'1-ancient':135,'0-fountain':270,'1-fountain':0,'0-filler':90,'1-filler':0,
};
const jobs=new Map();
for(const entity of entities){
 const kind=kinds[entity.classname];
 if(!kind)continue;
 const model=basename(entity.model,'.vmdl'),team=model.startsWith('dire')?1:0;
 const variant=kind==='barracks'?(model.includes('melee')?'melee':'ranged'):kind;
 const key=team+'-'+variant;
 const yaw=frontFacingYaw[key];
 if(!Number.isFinite(yaw))throw new Error('Missing front-facing orientation for '+model);
 if(!jobs.has(key))jobs.set(key,{key,model,yaw});
}
const html=`<!doctype html><meta charset="utf-8">
<script type="importmap">{"imports":{"three":"/package/build/three.module.js"}}</script>
<script type="module">
import * as T from 'three';
import {GLTFLoader} from '/package/examples/jsm/loaders/GLTFLoader.js';

const renderer=new T.WebGLRenderer({alpha:true,antialias:true,preserveDrawingBuffer:true});
const size=1024,pixelsPerMeter=38;
renderer.setSize(size,size);
renderer.setClearColor(0,0);
renderer.toneMapping=T.ACESFilmicToneMapping;
renderer.toneMappingExposure=1.3;
const scene=new T.Scene();
scene.add(new T.HemisphereLight(0xffefd9,0x74728c,2.25));
const key=new T.DirectionalLight(0xffecce,2.5);key.position.set(-8,14,6);scene.add(key);
const fill=new T.DirectionalLight(0xb7d6f5,1.05);fill.position.set(5,8,-9);scene.add(fill);
const extent=size/(2*pixelsPerMeter);
const camera=new T.OrthographicCamera(-extent,extent,extent,-extent,.1,200);
camera.position.set(0,51,30);camera.lookAt(0,0,0);
const loader=new GLTFLoader();
window.drawBuilding=async ({model,yaw})=>{
 const {scene:mesh}=await loader.loadAsync('/models/'+model+'/'+model+'.glb');
 mesh.rotation.y=yaw*Math.PI/180;
 mesh.traverse(node=>{
  if(!node.isMesh)return;
  const materials=Array.isArray(node.material)?node.material:[node.material];
  for(const material of materials){
   if(material.map)material.map.anisotropy=renderer.capabilities.getMaxAnisotropy();
   if(!material.isMeshStandardMaterial)continue;
   material.metalness=0;
   material.roughness=.9;
  }
 });
 scene.add(mesh);renderer.render(scene,camera);
 const result=renderer.domElement.toDataURL('image/png').split(',')[1];
 scene.remove(mesh);
 return result;
};
</script>`;
const contentType={'.js':'text/javascript','.png':'image/png','.glb':'model/gltf-binary'};
const server=createServer(async(req,res)=>{
 try{
  const path=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
  if(path==='/'){res.setHeader('Content-Type','text/html');res.end(html);return;}
  if(!path.startsWith('/models/')&&!path.startsWith('/package/')){res.writeHead(404).end();return;}
  const file=resolve(work,'.'+path);
  if(!file.startsWith(work+sep)){res.writeHead(404).end();return;}
  const data=await readFile(file);
  res.setHeader('Content-Type',contentType[extname(file)]||'application/octet-stream');
  res.end(data);
 }catch{res.writeHead(404).end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
 const page=await browser.newPage();
 page.on('pageerror',error=>console.error(error.message));
 await page.goto('http://127.0.0.1:'+server.address().port);
 await page.waitForFunction(()=>typeof window.drawBuilding==='function');
 const out=resolve(work,'renders');
 await mkdir(out,{recursive:true});
 for(const job of jobs.values()){
  const data=await page.evaluate(job=>window.drawBuilding(job),job);
  await writeFile(resolve(out,job.key+'.png'),Buffer.from(data,'base64'));
  console.log(job.key,job.model,job.yaw);
 }
 await writeFile(resolve(out,'source.json'),JSON.stringify([...jobs.values()],null,2)+'\n');
}finally{
 await browser.close();
 server.close();
}
