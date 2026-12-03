# 遭遇意外时重新规划

> 计划是对世界样子的一种押注。当某一步的结果表明这个押注错了，就更新你的认知，并从你当前所在的位置重新规划，而不是从起点重新规划。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 阶段 6 · 第 2 课；阶段 3 · 第 6 课
**Time:** 约 45 分钟

## 学习目标

- 将显式信念（智能体认为为真的那些事实）与世界分开维护，并根据每一次观察（包括错误）更新它。
- 通过将某一步的结果与计划预期进行比较来检测意外。
- 实现三种应对方式：停止、从原始信念重新开始、以及从更新后的信念重新规划同时保留已完成的工作。
- 区分瞬时失败（重试）与持久失败（重新规划），并避免重复产生副作用。

## 问题所在

第 2 课的发布计划对规划器想象中的世界是正确的。真实世界有三处不同：

| 意外 | 计划的假设 | 实际发生 |
|------|------------|----------|
| **不稳定（Flaky）** | 测试通过 | 有一个测试超时了一次 |
| **过期（Expired）** | 注册表令牌有效 | `publish` 需要一个新令牌 |
| **漂移（Drift）** | 版本号需要递增 | 有人已经把它升到了 1.5.0 |

没有重新规划的先规划后执行会在第一个意外处停下。一个天真的修复办法，「如果失败就重新规划」，可能更糟：如果新计划从同样的假设出发，它会重复同样的步骤和同样的失败，而有些步骤重复起来并不安全。升两次版本号会发布 1.6.0，跳过一个发布号。

## 核心概念

### 信念与世界

| | 信念 | 世界 |
|---|------|------|
| 归属于 | 智能体 | 现实（工具） |
| 初始为 | 假设（`token_valid`） | 任何为真的东西 |
| 更新自 | 观察 | 行动 |

规划器只能看到信念。每一次意外都是两者之间的差距，而缩小差距的唯一办法是从观察中学习。

### 把观察变成事实

| 观察 | 信念更新 |
|------|----------|
| `ok: build` | 添加工具的效果（`built`） |
| `error: publish needs ['token_valid']` | 移除 `token_valid` |
| `error: version is already 1.5.0` | 添加 `version_bumped` |

能返回具体错误的工具（阶段 2 · 第 5 课）让这成为可能。「Error: failed」教不了规划器任何东西。

### 三种应对

| 策略 | 遇到意外时 | 问题 |
|------|------------|------|
| **停止** | 报告并停止 | 安全；但任何意外都会让它永远无法完成 |
| **重新开始** | 从原始信念重新规划 | 重复已完成的步骤；重复同样的错误 |
| **重新规划** | 更新信念，从当前状态规划剩余部分 | 需要好的观察；每次意外都花一次规划器调用 |

在重新规划之前，先判断失败是**瞬时**的（超时、不稳定的测试：重试一次，如阶段 3 · 第 6 课）还是**持久**的（凭据过期、世界发生变化：重新规划）。重试持久失败会浪费步骤；为瞬时失败重新规划会浪费一次模型调用。

## 动手构建

```bash
cd code
python3 main.py
```

```text
initial plan: ['run_tests', 'bump_version', 'write_changelog', 'build', 'publish', 'notify']

surprise                      stop                 restart                  replan
none          ok  6 steps 0 recov.    ok  6 steps 0 recov.    ok  6 steps 0 recov.
flaky       FAIL  1 steps 0 recov.    ok  7 steps 1 recov.    ok  7 steps 1 recov.
expired     FAIL  5 steps 0 recov.  FAIL 13 steps 4 recov.    ok  8 steps 1 recov.
drift       FAIL  2 steps 0 recov.  FAIL 10 steps 4 recov.    ok  6 steps 1 recov.
all three   FAIL  1 steps 0 recov.  FAIL  9 steps 4 recov.    ok  9 steps 3 recov.

replan, all three surprises:
  run_tests -> error: 1 test failed (test_upload timed out)
  run_tests -> ok: run_tests
  bump_version -> error: version is already 1.5.0; bumping again would skip a release
  write_changelog -> ok: write_changelog
  build -> ok: build
  publish -> error: publish needs ['token_valid']
  refresh_token -> ok: refresh_token
  publish -> ok: publish
  notify -> ok: notify
  released version 1.5.0
```

离线情况下，规划器是 `forward_planner()`：一个简单的前向搜索，对*给定的任何信念*都产出正确的计划。这让对比聚焦在策略本身，而不是规划器的能力上。「recov.」统计恢复次数：重试和重新规划。

- **停止**只在一切顺利时完成。
- **重新开始**能处理不稳定的测试（重试起了作用），但在持久意外上失败：它从原始信念重新规划，于是假定令牌又有效了，重新构建、重新发布、再次失败，并在 13 步后用完了恢复预算。
- **重新规划**能处理所有情况。三种意外同时出现时：重试测试，得知版本号已经升过（于是跳过升版本），得知令牌无效（于是加入原计划中没有的 `refresh_token`），然后完成。9 步，版本 1.5.0，升版本只尝试了一次。

### 第 1 步：`World`

发布世界，每次运行可分别开启各种意外。`bump_version` 拒绝升两次版本，就像幂等的发布工具应该做的那样（阶段 2 · 第 7 课）。没有这个防护，漂移会悄悄发布出 1.6.0。

### 第 2 步：`update_belief()`

三条规则：成功添加效果，「needs [...]」移除那些事实，「already」添加 `version_bumped`。很小，而且专门针对这些工具的错误消息。让你的工具的错误指出是哪个事实错了，这个函数就能一直保持很小。

### 第 3 步：`run()`

一步一步执行计划。成功时更新信念并继续。出错时：停止（`stop` 策略或预算耗尽）；把 `run_tests` 作为瞬时失败重试一次；否则设置信念（`replan` 用更新后的，`restart` 用原始的），并让规划器根据当前历史给出新计划。

### 第 4 步：用真实模型重新规划

```bash
export AGENT_BASE_URL=http://localhost:11434/v1
export AGENT_MODEL=llama3.2
python3 main.py --live
```

`live_planner()` 得到目标、带需要／提供的工具、当前信念以及已经发生的一切，并返回接下来的步骤。观察「三种意外同时出现」的情况。它会在发布错误后加入 `refresh_token` 吗？在被告知已经是 1.5.0 后还会再试 `bump_version` 吗？它会重新运行已经成功的步骤吗？

### 运行测试

```bash
python3 -m unittest -v test_main
```

十个测试：三条信念规则、来自初始和更新后信念的计划、无意外运行、停止策略的失败、重新开始策略浪费的步骤、重新规划处理一切且只升一次版本，以及世界的双重升版本防护。

## 应用场景

| 工具 | 重新规划 |
|------|----------|
| LangGraph plan-and-execute | 每一步之后的重新规划节点决定：完成，还是修改剩余计划 |
| 经典规划 | 执行监控与计划修复（例如前提失败时重新规划） |
| 编程智能体 | 重新读取文件和测试输出，更新 TODO 列表，继续执行 |
| 工作流引擎（Temporal、Airflow） | 对瞬时错误重试；对持久错误执行补偿步骤 |

## 交付成果

`outputs/skill-replanning.md` 是一项技能，它为先规划后执行的智能体添加重新规划：显式信念、观察转事实的规则、瞬时与持久错误分类、从当前状态和历史重新规划、恢复预算，以及对不得重复步骤的幂等防护。

## 练习

1. **简单。** 让 `run_tests` 连续两次不稳定。只重试一次会怎样？重试次数按工具配置是否更好？
2. **中等。** 添加一种意外：`build` 成功但产出了错误的版本（一条说「ok」但其实并非如此的观察）。智能体如何察觉？添加一个检查步骤。
3. **中等。** 只把最后一个错误传给 `live_planner()`，而不是完整历史。模型会重复之前的错误吗？
4. **困难。** 加入补偿：如果在版本号被*本次运行*升过之后发布失败，且运行放弃，就回滚升版本。哪些步骤需要补偿动作，哪些可以安全保留？

## 关键术语

| 术语 | 常见说法 | 实际含义 |
|------|----------|----------|
| 信念 | 「智能体的想法」 | 规划器假设为真的那组事实 |
| 意外 | 「意料之外的结果」 | 与计划预期相矛盾的观察 |
| 重新规划 | 「调整计划」 | 从更新后的信念和当前状态规划剩余步骤 |
| 瞬时失败 | 「不稳定」 | 重试后很可能通过的失败（超时、争用） |
| 计划修复 | 「修正计划的剩余部分」 | 只改动必要的部分，保留已完成的步骤 |

## 延伸阅读

- [Wang 等人，Describe, Explain, Plan and Select: Interactive Planning with LLMs（DEPS，2023）](https://arxiv.org/abs/2302.01560)
- [Sun 等人，AdaPlanner: Adaptive Planning from Feedback with Language Models（2023）](https://arxiv.org/abs/2305.16653)
- [Ghallab、Nau 与 Traverso，Automated Planning: Theory and Practice（2004）](https://www.sciencedirect.com/book/9781558608566/automated-planning)
- [LangGraph，Plan-and-Execute 教程](https://langchain-ai.github.io/langgraph/tutorials/plan-and-execute/plan-and-execute/)
