# 定向装备弹道与命中结算

2026-11-08 按 Valve 7.41f 物品字段补齐虚灵刀（1400/秒）、否决挂饰（1800/秒）和鱼叉（2000/秒）的追踪弹道。原始物品查询、补丁历史与 URL 保存在 `docs/research/items/projectiles/`。生成目录保留官方原值，运行时代码位于 `item-projectiles.js` 与 `item-runtime.js`。

施放时支付魔法和物品冷却，飞行时保留位置、目标生命期、物品实例和制造者。追踪移动目标，不在飞行途中重复检查施法距离；仅变为不可见不会直接丢失已经锁定的目标。命中时检查林肯抵挡、莲花反射，再应用伤害、状态或牵引。反射有实际返回弹道，避免反射递归；食人魔多重施法也发射独立弹道，不重复支付资源。已出手的弹道不会因施法者死亡而自动消失。

虚灵刀、否决和鱼叉的追踪弹均响应引擎的躲避计数。目标死亡、变为无敌或生命期改变时取消。旧存档中的在途鱼叉应用同一判定，定时选树鱼叉继续按原有存档字段恢复。弹道状态使用 `itemZones` 与 `effects`，随暂停、存档和网络快照保存。

## 官方历史与旧文案冲突

- 7.33 的发布说明将鱼叉写为不可躲避。当前运行时依据下方 7.42a 的实际发射和命中对照。[Valve 7.33](https://www.dota2.com/datafeed/patchnotes?version=7.33&language=english)
- [7.34](https://www.dota2.com/datafeed/patchnotes?version=7.34&language=english) 明确否决不再驱散减益免疫目标。否决状态可施加，免疫期间暂停驱散/减速，免疫结束后在剩余持续时间内恢复。
- [7.37](https://www.dota2.com/datafeed/patchnotes?version=7.37&language=english) 将虚化冲击弹速改为 1400；本次采用现有 7.41f 字段。
- [7.40](https://www.dota2.com/datafeed/patchnotes?version=7.40&language=english) 明确否决不能选中无敌单位，并将虚化冲击伤害改为施法者全属性之和加基础伤害。当前 Datafeed 的否决旧备注仍写可以选中无敌单位，运行时采用较新的明确补丁。之前允许对已经吹风的单位使用否决的实现与测试已纠正。
- 7.41 明示选树后向树位置牵引并摧毁沿途树木。二维在开始向树牵引时清理路径并批量更新导航。原版逐步清树的时间和轮廓还待对照。[Valve 7.41](https://www.dota2.com/patches/7.41)

## 验证与边界

7.42a 的原版鱼叉样本中，缠绕的施法者能牵引敌人，减益免疫敌人能被选中并牵引施法者。7007 对照用物品开始冷却标记发射时刻。闪烁、`ProjectileDodge` 和早期幻影斧均让弹道落空，普通坐标移动后仍命中。早期幻影斧的无敌已在预期命中前结束。[早期原版样本](research/items/742/client-7.42a.tsv) · [7007 精确顺序](research/items/742/client-7.42a-7007-item-behavior.tsv)

对相距 600 的原版肉山连续投掷三次。首次命中使 15 秒法术抵挡进入冷却，两端位置不变。冷却期间的两次复投只带动施法者，肉山仍停在原处。二维通过同一个命中抵挡入口计时并结算牵引方向。[原版三次投掷](research/items/742/client-7.42a-7007-item-behavior.tsv)

`tests/item-tracking.test.mjs` 覆盖速度、飞行途中移动、闪烁躲避、旧存档幻影斧躲避、命中时获得林肯或莲花、多重施法、暂停、减益免疫及死亡取消。浏览器检查使用实际物品快捷键、可见弹道、命中伤害、敌方共享 HUD 状态和鱼叉牵引。截图保存在 `artifacts/ethereal-item-flight-1366.png`，报告保存在 `artifacts/item-tracking-browser-report.json`。

2026-11-08 初次发布前的完整规则检查共 499 项，498 通过，1 项 Docker Compose 环境检查跳过。`browser-item-tracking.mjs`、`browser-items.mjs`、`browser-ogre.mjs` 及当时的发布构建通过。历史规则日志保存在 `artifacts/item-tracking-rules.log`。[当前批次交接记录](development-progress.md)

Canvas 绘制虚灵能量波、否决光球和鱼叉外形，实际位置来自同一份战斗状态；它们仍是二维绘制，不是原版 Source 2 粒子资源。否决及虚灵刀的所有躲避、可见性、目标无敌转换例外还缺当前客户端的逐项采样认证。血腥榴弹等其他物品的线性飞行、施法前摇及所有特殊目标例外未在本次扩大实现。其余边界见 [装备核对](item-parity-audit.md)。
