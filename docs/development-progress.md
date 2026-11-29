# 开发进度与会话交接

最后更新于 2026-11-29。所有未完成的子项目持续推进。每批记录提交、测试、发布与尚缺证据，完成全部验收后再保存并发送一份总总结。

## 已上线的最近进度

| 范围 | 公网提交 | 验证 |
| --- | --- | --- |
| B3 地面高度、D1–D4 装备推荐 | `913f80e` | 原版地面坐标样本、装备推荐与购物用例通过。[发布记录](https://github.com/hyn-lei/dota2-2d/actions/runs/46121907005) |
| 双方建筑的隐藏范围回血 | `771312a`、`a1c8d16` | 两队五类建筑、指向治疗排除、界面隐藏和旧存档通过。公网及 WebSocket 已核对。[发布记录](https://github.com/hyn-lei/dota2-2d/actions/runs/46134243759) |
| B1 兵线、建筑、普通受控单位和封野守卫反补 | `8883add` | 已核对原版兵线半血、释放后回血和经验距离。29 项反补、5 项营地与收益回归、Chromium 定向用例和发布流程通过。公网版本及联机握手已核对。[发布记录](https://github.com/hyn-lei/dota2-2d/actions/runs/46137231750) |
| AI、战争迷雾、编织者与物品集成，受控单位半血反补 | `14c71b6` | Actions 验证、两架构镜像与 SSH 部署成功。公网 `/healthz` 返回提交 `14c71b69005103f8cec9002c9b40d95b586dae66`，浏览器 Origin 的 WebSocket 握手返回 welcome。[发布记录](https://github.com/hyn-lei/dota2-2d/actions/runs/46158718599) |
| 建筑 2D 清晰度、正面朝向与迷雾可见 | `5a31fcc` | Actions 验证、镜像发布及 SSH 部署均成功。公网版本与 WebSocket 握手已核对。[发布记录](https://github.com/hyn-lei/dota2-2d/actions/runs/46240909441) |

## 正在推进

- 用户优先要求的建筑已接入 12 张原版资源生成的透明精灵及 52 处底图局部修复。双方正面朝向统一视角，五类建筑在迷雾中公开。高像素负载时画布保留 CSS 像素分辨率。定向验证覆盖双方单机与联机快照、Chromium 近景与废墟、敌方遗迹迷雾显示、7.42 导航和 AI 战术。发布构建和静态校验通过，前端版本 `71d2e95…b051c`。首轮 CI 的 WebSocket 用例仍预期敌方遗迹隐藏，按新规则修正后，实际 WebSocket 用例验证建筑公开和隐藏英雄状态过滤均通过。[素材](research/map-sources.md#2d-building-artwork) · [可见性](vision-runtime-sources.md) · [首轮 CI](https://github.com/hyn-lei/dota2-2d/actions/runs/46240110894)

- B1 剩余的英雄反补适用条件与攻修、建筑边界。已保留 7.42a 兵线原始样本。优先取得当前阵容和可用原版客户端的证据。
- 已恢复原版 7.42a 正式对局采样。风行者反补一塔时，出手前回到 11% 拒绝攻击，较晚回到 11% 后仍命中。二维已更新，出手前仍检查门槛，在途仍遵循防御符文等保护。7 条规则回归、Chromium 反补场景及发布构建通过，前端版本 `109b673…0e697`。`6604a88` 的 CI 在大视口性能检查失败，公网仍为 `4a036cd`。后续采样建筑赏金、英雄反补和独立的编织者余项。[塔回血采样](research/denies/client-7.42a-tower-heal.tsv) · [Actions 46245858378](https://github.com/hyn-lei/dota2-2d/actions/runs/46245858378)
- 坚锐增加自定义攻击回血。所有带 `creep_siege` 的单位和建筑在普通攻击命中敌方后，按护甲、减伤、护盾及溢出伤害结算后扣除的生命值回复 20%，封顶于自身最大生命。防御塔、攻城兵、护盾全挡、弹道取消、反补和直接相关的攻击回归通过，Chromium 核对了塔与攻城兵的技能提示。发布构建和静态校验通过，前端版本 `84a2d99b…f2527`。下一步核对发布并跟进大视口性能。[本批验证与发布](superpowers/plans/2026-11-25-parity-backlog.md#进度记录)
- B2 击杀与助攻收益已通过定向验证。覆盖官方基础赏金和助攻公式、拥有单位、近期与过期贡献、阵亡提供者、零伤害、有效直接治疗及满级经验边界。客户端未覆盖的例外见[击杀规则](hero-kill-sources.md)。
- A1–A5 已完成现有阵容的工程验收。A6 有固定阵容、净值采样和比较协议，仍须同条件的原版疯狂档完整对局证据。[AI 与对照协议](ai-strategy-sources.md)
- B4 的共享视野、遮挡、反隐和联机快照过滤已接入。B5–B6 已验证共享、守卫合并与移交、多人传送及信使。B7–B8 已验证关键光环、两段矢量与鱼叉，原版的项目级边界仍逐项核对。[视野](vision-runtime-sources.md) · [物品](item-runtime-sources.md)
- C1 原版逐项对照表已保存。编织者视觉和行为已验收的部分见对照表，连击组合、回溯及音画仍有原版样本未取得。[编织者验证](verification/2026-11-27-weaver-parity.md)
- 集成提交 `977e970` 的发布停在时钟回归用例，`c063cd8` 为该场景补上守卫视野。第二轮发布在 HUD 用例尝试点击迷雾中敌方头像时超时。[首轮发布](https://github.com/hyn-lei/dota2-2d/actions/runs/46142258953) · [第二轮发布](https://github.com/hyn-lei/dota2-2d/actions/runs/46142720092)
- `ef17f49` 在 Chromium 验证迷雾禁用敌方检查、友方守卫提供视野后可以检查、Space 恢复己方 HUD。编织者目标转为友军时取消待发连击，休眠珍品强化不羁甲壳反击至 104%。直接相关的 5 条规则用例、物品离线生成、`build` 与 `check:build` 通过，前端版本 `1f13f67f…3d387`。CI 已通过规则、构建和 HUD 检查，随后因单位技能用例中的中立生物缺视野而停止。[发布记录](https://github.com/hyn-lei/dota2-2d/actions/runs/46150502711)
- `05fe4c3` 为单位技能用例的野怪和肉山布置侦察守卫。CI 通过该用例，后续追踪物品用例因目标缺少视野超时。加上友方守卫后，定向 Chromium 验证虚灵之刃、否决坠饰和鱼叉的选取、弹道及命中均通过。[发布记录](https://github.com/hyn-lei/dota2-2d/actions/runs/46151640337)
- B1.3 取得原版 7.42a 正式对局样本。一塔 9% 可反补、10% 和 11% 拒绝。昆卡反补兵线兵后潮汐使者冷却仍为 0。陈劝化的人马在恰好 50% 可反补，`6e693ca` 已更新二维普通受控生物门槛。5 条定向规则用例和发布构建验证通过，前端版本 `10b7a332…93f7`。CI 通过追踪物品检查，停在风行者的特效用例。英雄反补的阳性对照、建筑赏金及其余攻修仍待采样。[塔与潮汐使者](research/denies/client-7.42a-hero-and-tidebringer.tsv) · [受控生物](research/denies/client-7.42a-controlled.tsv) · [发布记录](https://github.com/hyn-lei/dota2-2d/actions/runs/46152915036)
- `5991447` 为风行者束缚击目标提供视野，Chromium 的实际绳索、驱散和弹道躲避均通过。代达罗斯之殇原版对照各做 16 次，友方兵均承受 172 伤害，敌方兵有 4 次承受 387 伤害。CI 通过特效与九 AI 性能用例，后续 AI 防塔场景因敌方英雄缺视野停止。[暴击取样](research/denies/client-7.42a-daedalus.tsv) · [发布记录](https://github.com/hyn-lei/dota2-2d/actions/runs/46154334019)
- `6a4bcfc` 用真实侦察守卫修正 AI 防塔、避战和等兵线，以及食人魔引燃、卓尔游侠特效、英雄点选的测试条件。5 个受影响的 Chromium 场景均通过，英雄点选同时通过静止及攻击动画模式。[发布记录](https://github.com/hyn-lei/dota2-2d/actions/runs/46155451688)
- `ad1feb8` 修正陈的远距离命令用例，两项定向检查及 CI 中的单机和真实 WebSocket 场景均通过。后续五人联机用例误从受迷雾过滤的可见实体统计五名对手。[发布记录](https://github.com/hyn-lei/dota2-2d/actions/runs/46156322418)
- 五人联机从公开阵容核对五名对手，并检查开局快照隐藏对手动态状态。Chromium 的 6 组联机回归通过。常规延迟与抖动测试从服务器核对负载，两次均有 9 名 AI、250 个实体，客户端可见 85 个，首次可见移动为 50.1 和 53.5 毫秒，现有性能阈值通过。下一步继续原版英雄反补阳性对照、建筑赏金与攻修采样。[发布记录](https://github.com/hyn-lei/dota2-2d/actions/runs/46158718599)
- 新会话从本文件和[完整验收表](superpowers/plans/2026-11-25-parity-backlog.md)恢复，先核对最新提交与发布，再推进能完成的余项。回答“做了什么”时读本文件、验收表及其证据链接。
