# 开发进度与会话交接

最后更新于 2026-12-05。所有未完成的子项目持续推进。每批记录提交、测试、发布与尚缺证据，完成全部验收后再保存并发送一份总总结。

## 2026-12-05 B1 验收

- 向陈劝化生物发出的反补弹道在目标跨过半血后仍可命中。反补使用目标闪避，旧存档恢复的弹道适用同一判定。友方反补伤害不会触发支配头盔的换目标限制。22 条定向规则用例、Chromium 反补输入、`npm run build` 和 `npm run check:build` 通过，前端版本 `07a8b00b…a380`。[规则与用例](deny-runtime-sources.md)
- 原版十个有效玩家槽位的金币记录确认四级塔反补双方每人获得 37、50、62、75 金，近战、远程兵营分别只给敌方每人 125、100 金，附属建筑反补双方零金币。[原版建筑记账](research/denies/client-7.42a-7007-building-gold.tsv)
- 暗影突袭下恰好 25% 生命被拒绝，低于门槛的致命反补只把经验给施加减益的敌方英雄。阵容内的引燃、战斗饥渴、冰封禁制、虫群和两种常用持续伤害物品均有拒绝对照。B1 按现有十英雄阵容验收，阵容外特殊条件在来源文档保留。[英雄证据与采样范围](deny-runtime-sources.md#英雄资格与攻击修饰b12b13)
- 功能提交 `11a3557` 已推送到 `origin/main`。Actions 的规则与浏览器验证、GHCR 两架构镜像发布和 SSH 部署均成功。公网 `/healthz` 返回 `11a355751081fa4fa83cd28c6e950d4f0ece421f`，浏览器 Origin 的 WebSocket 握手返回 welcome。[发布记录](https://github.com/hyn-lei/dota2-2d/actions/runs/47455995804)

## 已上线的最近进度

| 范围 | 公网提交 | 验证 |
| --- | --- | --- |
| B3 地面高度、D1–D4 装备推荐 | `913f80e` | 原版地面坐标样本、装备推荐与购物用例通过。[发布记录](https://github.com/hyn-lei/dota2-2d/actions/runs/46121907005) |
| 双方建筑的隐藏范围回血 | `771312a`、`a1c8d16` | 两队五类建筑、指向治疗排除、界面隐藏和旧存档通过。公网及 WebSocket 已核对。[发布记录](https://github.com/hyn-lei/dota2-2d/actions/runs/46134243759) |
| B1 兵线、建筑、普通受控单位和封野守卫反补 | `8883add` | 已核对原版兵线半血、释放后回血和经验距离。29 项反补、5 项营地与收益回归、Chromium 定向用例和发布流程通过。公网版本及联机握手已核对。[发布记录](https://github.com/hyn-lei/dota2-2d/actions/runs/46137231750) |
| AI、战争迷雾、编织者与物品集成，受控单位半血反补 | `14c71b6` | Actions 验证、两架构镜像与 SSH 部署成功。公网 `/healthz` 返回提交 `14c71b69005103f8cec9002c9b40d95b586dae66`，浏览器 Origin 的 WebSocket 握手返回 welcome。[发布记录](https://github.com/hyn-lei/dota2-2d/actions/runs/46158718599) |
| 建筑 2D 清晰度、正面朝向与迷雾可见 | `5a31fcc` | Actions 验证、镜像发布及 SSH 部署均成功。公网版本与 WebSocket 握手已核对。[发布记录](https://github.com/hyn-lei/dota2-2d/actions/runs/46240909441) |
| 坚锐命中回血、B1 防御塔在途反补 | `d5f033a` | 规则、Chromium、大视口和联机检查通过。镜像发布和 SSH 部署成功，公网版本及 WebSocket 已核对。[发布记录](https://github.com/hyn-lei/dota2-2d/actions/runs/46248416387) |
| C2 虫群、B4 战争迷雾与大视口绘制 | `4b34ad9` | Actions 验证、镜像发布及 SSH 部署成功。公网版本和 WebSocket 已核对。2560×1340 的 CI 场景开局 45.14 FPS，移动 36.76 FPS。[发布记录](https://github.com/hyn-lei/dota2-2d/actions/runs/46251941992) |
| C3 缩地与 B1.3 兵营、附属建筑在途反补 | `b2c2f86` | 9 项缩地和 10 项反补定向验证通过，`build` 和 `check:build` 通过，前端版本 `e6aeb0de…d0e51`。Actions 验证、镜像发布及 SSH 部署成功，公网版本和 WebSocket 已核对。[发布记录](https://github.com/hyn-lei/dota2-2d/actions/runs/46271452247) |

## 正在推进

- 用户优先要求的建筑已接入 12 张原版资源生成的透明精灵及 52 处底图局部修复。双方正面朝向统一视角，五类建筑在迷雾中公开。高像素负载时画布保留 CSS 像素分辨率。定向验证覆盖双方单机与联机快照、Chromium 近景与废墟、敌方遗迹迷雾显示、7.42 导航和 AI 战术。发布构建和静态校验通过，前端版本 `71d2e95…b051c`。首轮 CI 的 WebSocket 用例仍预期敌方遗迹隐藏，按新规则修正后，实际 WebSocket 用例验证建筑公开和隐藏英雄状态过滤均通过。[素材](research/map-sources.md#2d-building-artwork) · [可见性](vision-runtime-sources.md) · [首轮 CI](https://github.com/hyn-lei/dota2-2d/actions/runs/46240110894)

- B1.3 既有建筑样本覆盖近战兵营、远程兵营和基地附属建筑。原版 9% 可反补，10% 和 11% 拒绝，弹道期间回到 11% 仍命中。二维让这些建筑共用防御塔的出手时血量检查，定向回归覆盖前摇与存档中的在途弹道。[建筑原始记录](research/denies/client-7.42a-barracks-filler.tsv)
- 已恢复原版 7.42a 正式对局采样。风行者反补一塔时，出手前回到 11% 拒绝攻击，较晚回到 11% 后仍命中。二维已更新，出手前仍检查门槛，在途仍遵循防御符文等保护。7 条规则回归、Chromium 反补场景及发布构建通过，前端版本 `109b673…0e697`。`6604a88` 的 CI 在大视口性能检查失败，公网仍为 `4a036cd`。后续采样建筑赏金、英雄反补和独立的编织者余项。[塔回血采样](research/denies/client-7.42a-tower-heal.tsv) · [Actions 46245858378](https://github.com/hyn-lei/dota2-2d/actions/runs/46245858378)
- 坚锐增加自定义攻击回血。所有带 `creep_siege` 的单位和建筑在普通攻击命中敌方后，按护甲、减伤、护盾及溢出伤害结算后扣除的生命值回复 20%，封顶于自身最大生命。防御塔、攻城兵、护盾全挡、弹道取消、反补和直接相关的攻击回归通过，Chromium 核对了塔与攻城兵的技能提示。发布构建和静态校验通过，前端版本 `84a2d99b…f2527`。[本批验证与发布](superpowers/plans/2026-11-25-parity-backlog.md#进度记录)
- `ea1e2ac` 的大视口 CI 开局 29.79 FPS、移动 26.51 FPS，低于 30 FPS 线。`4b34ad9` 复用雾层的平滑缩放结果及暗角画布，保持 2560×1340。CI 开局 45.14 FPS、移动 36.76 FPS，地面点选、持续移动和小窗口恢复 DPR 1.5 均通过。本机无头 Chromium 开局 28.45 FPS、移动 22.11 FPS，仍未达到 30 FPS。同帧像素对照的颜色通道差异均不超过 3 级。[优化前 CI](https://github.com/hyn-lei/dota2-2d/actions/runs/46250470968) · [优化后 CI](https://github.com/hyn-lei/dota2-2d/actions/runs/46251941992)
- B2 击杀与助攻收益已通过定向验证。覆盖官方基础赏金和助攻公式、拥有单位、近期与过期贡献、阵亡提供者、零伤害、有效直接治疗及满级经验边界。客户端未覆盖的例外见[击杀规则](hero-kill-sources.md)。
- A1–A5 已完成现有阵容的工程验收。A6 有固定阵容、净值采样和比较协议，仍须同条件的原版疯狂档完整对局证据。[AI 与对照协议](ai-strategy-sources.md)
- B4 的共享视野、遮挡、反隐和联机快照过滤通过工程验收。劝化与支配在换队当帧提供视野，联机快照过滤敌方建筑的传送记录和强化神符生成顺序。原版遮挡轮廓仍待取样。B5–B6 已验证共享、守卫合并与移交、多人传送及信使。B7–B8 已验证关键光环、两段矢量与鱼叉，原版的项目级边界仍逐项核对。[视野](vision-runtime-sources.md) · [物品](item-runtime-sources.md)
- C2 虫群对照已验收。7.42a 正式对局样本确认兵线单位与幻象每击 0.25 格、英雄每击 1 格、日夜视野 321、树线揭示和约 16 秒附着。二维 6 项虫群和 2 项地形视野用例通过，增加真实兵线近战命中回归。继续 C3 缩地的攻击、施法、物品与魔晶时序。B1 建筑赏金仍缺可记账的原版两队玩家，本轮专用实例未生成有效玩家槽位。[编织者验证](verification/2026-11-27-weaver-parity.md#742a-虫群生命格树线和持续时间)
- 原版实例在加 `-console` 启动并等待新一局选人后恢复取样。C3 已核对普攻、虫群、达贡破隐、臂章切换保留隐身，以及无真视和有岗哨时的引燃命中差异。二维增加了虫群释放和施法中断的新回归。保留魔晶同帧优先级等精确边界，继续 C4 和 B1。[缩地证据与边界](verification/2026-11-27-weaver-parity.md#742a-缩地破隐与追踪弹道)
- C4 已复验 7 项定向场景，涵盖远距离发射、手动和自动施放、阵营变化、缴械、散失威力、高攻速重叠及诡计之雾。原版连击探针启动时在载入地图前以 `0xC000013A` 退出，无地图启动对照也在同一阶段退出。实例稳定后继续手动施放、缴械和移出射程的原版采样。[连击对照范围](verification/2026-11-27-weaver-parity.md#对照用例)
- 集成提交 `977e970` 的发布停在时钟回归用例，`c063cd8` 为该场景补上守卫视野。第二轮发布在 HUD 用例尝试点击迷雾中敌方头像时超时。[首轮发布](https://github.com/hyn-lei/dota2-2d/actions/runs/46142258953) · [第二轮发布](https://github.com/hyn-lei/dota2-2d/actions/runs/46142720092)
- `ef17f49` 在 Chromium 验证迷雾禁用敌方检查、友方守卫提供视野后可以检查、Space 恢复己方 HUD。编织者目标转为友军时取消待发连击，休眠珍品强化不羁甲壳反击至 104%。直接相关的 5 条规则用例、物品离线生成、`build` 与 `check:build` 通过，前端版本 `1f13f67f…3d387`。CI 已通过规则、构建和 HUD 检查，随后因单位技能用例中的中立生物缺视野而停止。[发布记录](https://github.com/hyn-lei/dota2-2d/actions/runs/46150502711)
- `05fe4c3` 为单位技能用例的野怪和肉山布置侦察守卫。CI 通过该用例，后续追踪物品用例因目标缺少视野超时。加上友方守卫后，定向 Chromium 验证虚灵之刃、否决坠饰和鱼叉的选取、弹道及命中均通过。[发布记录](https://github.com/hyn-lei/dota2-2d/actions/runs/46151640337)
- B1.3 取得原版 7.42a 正式对局样本。一塔 9% 可反补、10% 和 11% 拒绝。昆卡反补兵线兵后潮汐使者冷却仍为 0。陈劝化的人马在恰好 50% 可反补，`6e693ca` 已更新二维普通受控生物门槛。5 条定向规则用例和发布构建验证通过，前端版本 `10b7a332…93f7`。CI 通过追踪物品检查，停在风行者的特效用例。英雄反补的阳性对照、建筑赏金及其余攻修仍待采样。[塔与潮汐使者](research/denies/client-7.42a-hero-and-tidebringer.tsv) · [受控生物](research/denies/client-7.42a-controlled.tsv) · [发布记录](https://github.com/hyn-lei/dota2-2d/actions/runs/46152915036)
- `5991447` 为风行者束缚击目标提供视野，Chromium 的实际绳索、驱散和弹道躲避均通过。代达罗斯之殇原版对照各做 16 次，友方兵均承受 172 伤害，敌方兵有 4 次承受 387 伤害。CI 通过特效与九 AI 性能用例，后续 AI 防塔场景因敌方英雄缺视野停止。[暴击取样](research/denies/client-7.42a-daedalus.tsv) · [发布记录](https://github.com/hyn-lei/dota2-2d/actions/runs/46154334019)
- `6a4bcfc` 用真实侦察守卫修正 AI 防塔、避战和等兵线，以及食人魔引燃、卓尔游侠特效、英雄点选的测试条件。5 个受影响的 Chromium 场景均通过，英雄点选同时通过静止及攻击动画模式。[发布记录](https://github.com/hyn-lei/dota2-2d/actions/runs/46155451688)
- `ad1feb8` 修正陈的远距离命令用例，两项定向检查及 CI 中的单机和真实 WebSocket 场景均通过。后续五人联机用例误从受迷雾过滤的可见实体统计五名对手。[发布记录](https://github.com/hyn-lei/dota2-2d/actions/runs/46156322418)
- 五人联机从公开阵容核对五名对手，并检查开局快照隐藏对手动态状态。Chromium 的 6 组联机回归通过。常规延迟与抖动测试从服务器核对负载，两次均有 9 名 AI、250 个实体，客户端可见 85 个，首次可见移动为 50.1 和 53.5 毫秒，现有性能阈值通过。下一步继续原版英雄反补阳性对照、建筑赏金与攻修采样。[发布记录](https://github.com/hyn-lei/dota2-2d/actions/runs/46158718599)
- 新会话从本文件和[完整验收表](superpowers/plans/2026-11-25-parity-backlog.md)恢复，先核对最新提交与发布，再推进能完成的余项。回答“做了什么”时读本文件、验收表及其证据链接。
