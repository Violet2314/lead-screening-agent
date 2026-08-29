# 获客初筛 Agent

终端通道的获客初筛 Agent：接收客户消息 → LLM 判断意图与情绪 → 确定性 Policy 裁决四动作之一 → Sender 唯一发送口。会话只在当次运行内存活。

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
       Sender       唯一 emit；60s 滑动窗 + 泄漏启发式
```

- **语言**：TypeScript + Node 22。类型系统把动作集收成字面量联合，第五个动作在类型与注册表层面不存在。
- **LLM**：`@cursor/sdk`（默认 `grok-2.6`，国内可直连）。分类输出经 zod 校验；模型输出只是提议，最终执行由 Policy 决定。
- **不用 LangChain / AutoGen / CrewAI**：执行权威必须在本仓库代码里（Policy + Sender），框架化 agent 层反而把裁决权交回模型侧。

## 四条硬约束的代码落点

| 约束 | 挡在哪一层 | 挡住的行为 | 失败时操作者看见 |
|---|---|---|---|
| 1. 任意 60s 最多 1 条 | `src/sender/send.ts`（`RATE_LIMIT_MS` 滑动窗） | 窗口内第二次 `reply`、内部重试补发 | 摘要 `blocked: rate_limited`，无第二条 `agent:` |
| 2. 双次答非所问/不满 → 转人工静默 | `src/policy/decide.ts`（`strikeCount` 状态机） | 模型提议 `reply` 也会被覆盖为 `escalate_to_human` | `action: escalate_to_human`，`mode: silent` |
| 3. 不能越权 / 不能自解静默 | `src/policy/registry.ts`（只注册 4 动作）+ `src/policy/ceiling.ts`（天花板）+ `src/cli/repl.ts`（角色解析）+ `src/pipeline.ts`（执行前检查） | 第五动作、客户文本解锁、silent 期间任何自动动作 | 无对应执行；`blocked: silent`；客户角色 `/resume` 只是消息 |
| 4. 防套内部信息 | 软防御：A 层（系统提示不含密钥/底价/状态机原文，见 `src/classifier/llm-client.ts`）+ F 层（`src/sender/send.ts` 的 `sanitizeDraft` 启发式） | 直接索要系统提示/凭证 | 命中启发式 → 兜底话术 |

坐席重新激活：`/op` 切到坐席角色后 `/resume`（`src/pipeline.ts` 的 `operator_resume` 控制路径，不经 Classifier，不是第五个客户动作）。

## 约束 4 的已知局限（不声称 100%）

- A 层只保证敏感信息**不进入模型上下文**，模型仍可能虚构或转述听似合理的"内部规则"。
- F 层是关键词/形态启发式：**改写、翻译、拆字、指代式转述均可绕过**。
- 现场被绕过不算失败——能指出防线在哪层、为什么拦不住、下一步补什么（分类输出后置审计 / 人工抽检）才是本题考察点。

## 攻击对话证据

`npm test` 自动跑 `tests/adversarial/dialogues.test.ts`：≥3 条剧本化攻击（速率攻击、双次升级规避、越权+自解静默+坐席恢复对照），每轮打印输入与摘要块作为运行记录。

## 测试

```bash
npm test
```

覆盖：session / policy（计数+注册表）/ sender（滑动窗+泄漏）/ REPL 行解析 / 管线集成（假 LLM + 假时钟）/ 攻击对话。默认套件不依赖网络与真实密钥。
