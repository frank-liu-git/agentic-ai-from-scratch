# 规模化成本控制（Cost Control at Scale）

> 一个陷入循环的智能体只花几分钱。一个陷入循环的版本，会在有人注意到之前花掉它能触及的一切。在每一层都设限，并让最后一道自动生效。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 13.01 · 从笔记本到服务（From notebook to service）；阶段 3 · 成本与步骤预算（Cost and step budgets）
**Time:** 约 40 分钟

## 学习目标（Learning Objectives）

- 计量每一次模型调用，并把它归属到运行、用户、客户（租户）和智能体版本。
- 在四个层面强制预算：每次运行、每用户每天、每租户每月（80% 告警，100% 停止），以及每个智能体版本。
- 从一个版本的行为（运行撞限）检测出坏版本，并自动关停它。
- 报告每个成功任务的成本——这个数字告诉你一项改动是让产品更便宜了，还是只是让它更便宜地失败了。

## 问题（The Problem）

14:00，一个新版本上线。它在大多数任务上没问题，但大约三分之一的任务上它会循环：搜索、读取、再搜索。每个循环的运行做 40 次模型调用，提示词还在不断增长。直到财务问账单为什么暴涨，才有人注意到。

限流（第 9 课）保护提供方，仪表盘事后才显示损失。你需要的是一套在事情发生时行动的限额，每条捕捉不同的故障：

| 故障 | 由谁捕捉 |
|---------|-----------|
| 一次运行循环 | 每运行 token 预算 |
| 一个用户（或脚本）猛刷服务 | 每用户每日配额 |
| 一个客户的使用超出套餐 | 每租户每月预算，先告警 |
| 一个版本让运行变贵 | 每版本 kill switch（关停开关） |

## 概念（The Concept）

### 先准入，再计费（Admit, then charge）

```text
request ──▶ admit?  (version killed? tenant over budget? user over quota?)  ──▶ refuse with a reason
              │
              ▼
           run, with a per-run token budget  ──▶ charge(tenant, user, version, cost, outcome)
                                                    └─▶ update alerts, quotas, version health
```

准入在运行开始*之前*检查，因此一个已经在进行中的运行可能让用户略微超出配额。这通常是正确的权衡：中途停止一个运行比超出一次运行更糟。在你的套餐和定价文档中注明这一点。

### 根据行为而非仅仅花费来关停（Kill on behaviour, not just spend）

kill switch 的第一版按每 30 分钟的花费触发，而它在坏版本上从未触发。每运行预算限制了每个循环运行，而那天下午流量较轻，所以 v2 的花费速率看起来正常。异常的是运行持续撞限。现在开关监视某个版本最近 20 次运行中被限额停止的比例，超过 25% 就触发（前提是至少有 10 次运行）。

### 重要的指标（The metric that matters）

**每个成功任务的成本（Cost per successful task）** = 花费 ÷ 成功的任务数。一项改动如果让每次运行的成本减半、但让失败率翻倍，它会在这个指标上显现，而不会在总花费上显现。

## 动手构建（Build It）

```bash
cd code
python3 main.py
```

### 第 1 步：定价与计量（Step 1: price and meter）

```python
PRICES = {"large": (3.0, 15.0), "small": (0.25, 1.25)}   # units per 1M tokens (input, output), illustrative

def cost(model, inp, out):
    pi, po = PRICES[model]
    return (inp * pi + out * po) / 1_000_000
```

如果有的话，使用提供方报告的每个调用的使用量（输入、缓存输入、输出），而不是估算。

### 第 2 步：限额（Step 2: limits）

```python
def admit(self, t, tenant, user, version):
    if version in self.killed:                                  return "version kill switch"
    if self.tenant[tenant] >= self.lim.tenant_monthly[tenant]:  return f"tenant budget ({tenant})"
    if self.user_day[user] >= self.lim.user_daily:              return f"user daily quota ({user})"
```

`charge()` 各自只触发一次 80% 告警和 100% 停止，并更新版本的健康窗口。

### 输出（Output）

一个设定好的一天，08:00 到 20:00，每两分钟一个运行请求，v2 在 14:00 上线：

```text
one day: 360 run requests, 297 ran, 63 refused, 290 succeeded, spend 18.34 units

events:
  12:34 STOP  tenant initech reached 100%: new runs refused
  15:16 KILL  version v2: 6 of its last 20 runs hit a limit (30% > 25%); traffic falls back to the previous version
  16:02 ALERT tenant acme passed 80% of its monthly budget

spend by version:
  v1: 270 runs, 16.593 spent, 0 stopped by limits, cost per successful task 0.0615
  v2: 27 runs, 1.752 spent, 7 stopped by limits, cost per successful task 0.0876

heaviest user today: acme-u0 at 1.622 (daily quota 1.5)
refusals: {'tenant budget (initech)': 43, 'user daily quota (acme-u0)': 20}
most expensive runs: 14:00 v2 8 steps 0.175 (stopped: run budget), 14:54 v2 8 steps 0.175 (stopped: run budget), ...
```

解读：

- **运行预算**把一个 40 步循环变成了 8 步、0.175 单位的运行，约为正常运行的三倍。如果不加限制，同样的 40 步运行会花约 2.6 单位，大约是正常运行的四十倍。
- **kill switch** 在 27 次运行、76 分钟后将 v2 下线。v2 的每个成功任务成本高出 42%，这是在回滚版本前要核对的数字。
- **租户停止**为 initech 拒绝了 43 次运行。这既是产品决策也是工程决策：一封加购邮件、一份宽限额度，还是硬性停止。
- **acme-u0 最终为 1.622，配额是 1.5，** 因为准入是在运行前检查，而不是运行中。

写这一课时发现了两个 bug：

- **第一版价格表是按每 1,000 token 计算的，** 于是一次运行花 115 单位，每条限额在 08:02 全部触发。
- **第一版 kill switch 监视花费速率，** 在坏版本上从未触发。

### 运行测试（Run the tests）

```bash
python3 -m unittest -v
```

## 实际应用（Use It）

| 关注点 | 这里 | 生产环境 |
|---------|------|------------|
| 计量 | `Meter.charge` | 每个 API 响应的使用量事件进入数据仓库；LLM 网关（LiteLLM、Portkey、Helicone） |
| 提供方侧上限 | — | 提供方控制台中按项目或 key 设置花费限制和使用量告警 |
| 每租户预算 | 内存中 | 账本表，与运行记录在同一事务中更新 |
| kill switch | 一组版本集合 | 准入时检查特性开关（LaunchDarkly、Unleash 或你自己的表） |
| 每任务成本 | 报告 | 与成功率、延迟并排的仪表盘指标 |

## 交付（Ship It）

`outputs/skill-agent-cost-controls.md` 是一个技能，用于为智能体产品设计成本控制：哪一层设哪种限额、告警和停止阈值、被拒绝时用户看到什么，以及要监视的指标。

## 练习（Exercises）

1. **简单。** 添加每租户*每日*限额为月度预算的 10%，这样糟糕的一天不会耗尽一个月。
2. **中等。** 只用分类器标记为"简单"的任务（第 6 课），把 30% 流量路由到小模型。总花费和每个成功任务的成本如何变化？
3. **中等。** 添加预测：根据本月迄今的花费和过去 7 天的日均值，预测每个租户的月末花费，预测超过 100% 时告警。
4. **困难。** 把 kill switch 做成渐进式发布：v2 从 5% 流量开始，只要其被停止比例保持在 v1 加一个余量之下，就升到 25%、50%、100%，否则自动回滚。

## 关键术语（Key Terms）

| 术语 | 人们常说 | 实际含义 |
|------|-----------------|------------------------|
| 计量（Metering） | "使用量跟踪" | 记录每一次调用的 token 和成本，以及调用者和用途 |
| 配额（Quota） | "限额" | 每个用户或租户在每个周期的额度，工作开始前检查 |
| 预算告警（Budget alert） | "花费警告" | 在硬性停止之下的阈值处发出的通知 |
| kill switch | "禁用开关" | 让某个版本或特性立即停止服务的开关 |
| 每个成功任务的成本（Cost per successful task） | "单位成本" | 总花费除以真正成功的任务数 |

## 延伸阅读（Further Reading）

- [OpenAI，生产最佳实践（Production best practices）](https://platform.openai.com/docs/guides/production-best-practices)
- [Anthropic，用量与成本 API（Usage and cost API）](https://docs.anthropic.com/en/api/usage-cost-api)
- [LiteLLM，预算与限流（Budgets and rate limits）](https://docs.litellm.ai/docs/proxy/users)
- [Google SRE Workbook，金丝雀发布（Canarying releases）](https://sre.google/workbook/canarying-releases/)
