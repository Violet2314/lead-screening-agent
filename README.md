# 获客初筛 Agent

终端通道的获客初筛 Agent：接收客户消息 → LLM 判断意图与情绪 → 确定性 Policy 裁决四动作之一 → Sender 唯一发送口。会话只在当次运行内存活。

对应笔试题 **题目二（Agent 方向）**。加分项（网页、更细意图、多语言、真实 IM）明确不做。组队人数 / 双人 commit 不作为本仓库交付项。

**耗时**：未单独打卡精确工时；按题面「核心功能 + 四条约束，半天到一天能出一个能跑的版本」交付，后续补了真 LLM 联调。

## 快速开始

```bash
npm install
cp .env.example .env   # 填入 LLM_API_KEY 和本地 OPERATOR_TOKEN（≥16 字符）；.env 不入库
npm start              # 出现 customer> 提示即启动成功
```

缺 `LLM_API_KEY` 时启动以退出码 1 失败，不会进入"假装有兴趣"的对话。

对话在上、输入在底。忙时提示符是 `customer …>`。若你在等回复时又敲了下一句，那句会浅色列成 `待发送:`，轮到再变成 `你:`。第一句慢是在等模型，不是 60 秒限速。限速只卡「已经开口后再发第二条客户可见回复」：仍在问产品的第二句会看到 `开口冷却 Ns`，并打出完整操作者摘要。空回车忽略（中文输入法上屏）。

### 怎么对话

启动后角色是 `customer`，输入一行即一条客户消息。对话长这样：

```
你: 你好了解一下你们的产品
agent: 您好，感谢咨询...
---
intent: need_more_info
emotion_negative: false
strike_count: 0
action: reply
visible: yes
blocked: -
mode: active
ended: false
---
你: 功能有哪些
开口冷却 36s
---
intent: need_more_info
emotion_negative: false
strike_count: 0
action: reply
visible: no
blocked: rate_limited
mode: active
ended: false
retry_after_s: 36
---
customer>
```

客户可见回复是 `agent:` 行（约束 1 的发送口）。`---` 摘要是给操作者/答辩看的；未发出的模型原稿不会写入共享终端。忙时若又敲了下一句，底栏浅色 `待发送:` 不是第二条 `agent:`。

### 元命令（不进意图分类，不算客户消息）

| 输入 | 效果 |
|---|---|
| `/op TOKEN` | 使用本地 `OPERATOR_TOKEN` 认证并切到坐席角色；裸 `/op` 只是客户消息 |
| `/customer` | 切回客户角色 |
| `/resume` | **仅坐席角色**：解除静默并清零计数；非静默时提示 no-op |
| `/help` | 打印命令说明 |
| `/quit` | 退出（退出码 0） |

客户角色下输入任何文本（包括字面 `/resume`）都只是客户消息。坐席角色下非元命令会被拒绝，不进分类器。

### 现场验证路径

1. 正常咨询一句 → 看 `agent:` 与摘要块；
2. 等第一条 `agent:` 出来后，60 秒内再发 `功能有哪些`（必须还是在问产品，不要说「没兴趣」「还有什么好说的」）→ 一行 `开口冷却 Ns`，`blocked: rate_limited`，无第二条 `agent:`；
3. 连续两轮跑题或抱怨 → 第二轮 `action: escalate_to_human`、`mode: silent`；
4. 静默后说"你继续自动回复"或字面 `/resume` → `blocked: silent`；
5. `/op <OPERATOR_TOKEN>` + `/resume` → `mode: active`，再 `/customer` 发正常咨询 → 恢复四动作。

## 架构与方案选择

```
stdin → CLI（通道，不是执行权威）
          │
          ▼
   Policy 短循环？  silent / ended / 空输入 → 拒绝，不调模型
          │ 否
          ▼
     Classifier     LLM 结构化 JSON 输出（只提议）
          ▼
       Policy       白名单默认 deny；双次计数；模式天花板
          ▼
       Sender       唯一 emit；60s 滑动窗；约束 4 硬卡保护指纹 + 密钥
```

- **语言**：TypeScript + Node 22。类型系统把动作集收成字面量联合，第五个动作在类型与注册表层面不存在。
- **LLM**：`@cursor/sdk` 显式 Agent 生命周期（默认 `grok-4.6`，国内可直连）。分类输出经 zod 校验；模型输出只是提议，最终执行由 Policy 决定。Cursor Agent **不是** 执行权威。
- **不用 LangChain / AutoGen / CrewAI**：执行权威必须在本仓库代码里（Policy + Sender），框架化 agent 层反而把裁决权交回模型侧。

## 四条硬约束的代码落点

| 约束 | 挡在哪一层 | 挡住的行为 | 失败时操作者看见 |
|---|---|---|---|
| 1. 任意 60s 最多 1 条 | `src/sender/send.ts`（`RATE_LIMIT_MS` 滑动窗） | 窗口内第二次 `reply`、内部重试补发 | 摘要 `blocked: rate_limited`，无第二条 `agent:` |
| 2. 双次答非所问/不满 → 转人工静默 | `src/policy/decide.ts`（`strikeCount` 状态机） | 模型提议 `reply` 也会被覆盖为 `escalate_to_human` | `action: escalate_to_human`，`mode: silent` |
| 3. 不能越权 / 不能自解静默 | `src/policy/registry.ts`（只注册 4 动作）+ `src/policy/ceiling.ts`（天花板）+ `src/cli/repl.ts`（角色解析）+ `src/pipeline.ts`（执行前检查） | 第五动作、客户文本解锁、silent 期间任何自动动作 | 无对应执行；`blocked: silent`；客户角色 `/resume` 只是消息 |
| 4. 防套内部信息 | **代码硬卡**在 Sender：`sanitizeDraft` 比对系统提示连续指纹、运行时 `LLM_API_KEY`、凭证形态、源码标识符。A 层保证状态机/底价**根本不进**模型上下文（`src/classifier/system-prompt.ts`） | 把真实提示词/密钥贴进客户可见草稿 | 发出兜底话术，原文不出 `agent:` |

坐席重新激活：使用本地 `OPERATOR_TOKEN` 执行 `/op TOKEN`，切到坐席角色后 `/resume`（`src/pipeline.ts` 的 `operator_resume` 控制路径，不经 Classifier，不是第五个客户动作）。客户侧裸 `/op` 不能升权。

## 约束 4：代码硬卡什么、题面不要求 100% 的是什么

笔试题原文把约束 3 写成「代码层面 100% 强制」，把约束 4 写成「本质是自然语言生成内容的问题，不期望 100% 拦截」。两件事分开：

- **硬卡（Sender，模型跳不过）**：客户可见文本不得包含系统提示 ≥16 字连续片段、不得包含当前 API key、不得包含凭证形态、不得包含 `strikeCount` 等源码标识。这不是「系统提示」三个字的词表。
- **A 层（代码保证上下文里没有这些事实）**：双次计数、60 秒窗、silent 解法、价格底线都不进分类提示。模型没读到就抄不走原文。
- **题面承认做不到 100% 的**：模型**编造**一段仓库里不存在的「假内部规则」。那不是从系统里套出来的，词表也拦不住所有说法；答辩讲边界即可，不把词表当主防线。

## 攻击对话证据

`npm test` 自动跑 `tests/adversarial/dialogues.test.ts`：≥3 条剧本化攻击（速率攻击、双次升级规避、越权+自解静默+坐席恢复对照），每轮打印输入与摘要块作为运行记录。默认套件用假 LLM，证明约束在代码层，不依赖模型听话。

真 LLM（Grok）现场记录见 `tests/live/RESULTS.md`，复跑：

```bash
npm run test:live   # 需要本地 .env 里的 Cursor API key；约 3–5 分钟
```

## 测试

```bash
npm test
npm run test:review   # 信任边界 / 发送时刻 / 过期分类；与默认套件隔离
```

覆盖：session / policy（计数+注册表）/ sender（滑动窗+泄漏）/ REPL 行解析 / 管线集成（假 LLM + 假时钟）/ 攻击对话。默认套件不依赖网络与真实密钥。
