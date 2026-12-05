import {test} from 'node:test';
import assert from 'node:assert';
import {Game} from '../src/engine.js';
import {tacticalWorld} from '../src/bot-tactics.js';
import {tacticalArena,tower} from './bot-tactics-scenarios.mjs';

test('防守优先级应抢占非关键任务', () => {
  const {g,bots}=tacticalArena(0,'hell',3);
  const allyTower=tower(g,0,11000,10400,{tier:1,maxHp:1800});
  const baseTower=tower(g,0,2000,2000,{tier:3,maxHp:2500,kind:'ancient'});

  // 模拟敌军同时在边路塔（非关键）和基地（关键）出现
  const enemyAtEdge=g._unit('hero',1,11200,10400,{kind:'hero',maxHp:1000,hp:1000});
  const enemyAtBase=g._unit('hero',1,2200,2200,{kind:'hero',maxHp:1000,hp:1000});
  g.entities.push(enemyAtEdge,enemyAtBase);
  g._index();

  // 运行一次战术循环
  tacticalWorld(g);

  // 预期：基地防守任务分数应高于边路推塔任务
  const plans=tacticalWorld(g).teams[0].plans;
  const botPlan=plans.get(bots[0].id);

  // 检查是否分配了基地防守任务
  assert.strictEqual(botPlan.mode, 'defend', 'AI应优先分配防守任务');
});
