# 事故处理手册（Incident Playbooks）

> 凌晨三点没人的思路清晰。现在就决定哪个信号意味着哪种事故、系统自己会怎么处理、以及值班的人接下来检查什么。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 13.05 · 规模化成本控制（Cost control at scale）；13.06 · 模型路由与回退（Model routing & fallbacks）；阶段 12 · 审计日志（Audit logs）
**Time:** 约 35 分钟

## 学习目标（Learning Objectives）

- 说出智能体特有的事故类型（提供方故障、注入驱动的外泄、循环的版本、缓慢的工具），以及揭示每一种的信号。
- 构建把最近窗口与基线比较的探测器，并在正确的层级上：运行、工具调用或 span。
- 编写处理手册：严重级别、无需人类即可安全采取的自动首要动作，以及值班人员的检查清单。
- 从事故时间线生成事后分析草稿。

## 问题（The Problem）

智能体事故看起来不像 Web 服务事故。当智能体把客户数据发给攻击者时，错误率可能是正常的，因为每次发送都"成功"了。一个版本可能通过每一项健康检查，同时它的三分之一运行循环 40 步。而一种症状（运行缓慢）可能有三种不同原因，各需要不同的修复。

夜里出事时，被叫醒的人在前五分钟需要三样东西：这是什么类型的事故、系统已经自动做了什么、以及接下来该检查什么。这就是一本处理手册。

## 概念（The Concept）

### 智能体事故类型（Agent incident types）

| 事故 | 信号 | 层级 | 安全的自动动作 |
|----------|--------|-------|-----------------------|
| 提供方故障 | 错误率 ↑（503） | 模型调用 | 故障转移到回退提供方（第 6 课） |
| 注入 / 外泄 | 对外发送 ↑ | 工具调用 | 阻止该工具发往外部目标（阶段 12） |
| 坏版本 | p95 步数 ↑、每次运行成本 ↑ | 运行 | 回滚到上一个版本（第 7 课） |
| 缓慢依赖 | 该工具的 p95 延迟 ↑ | span | 启用缓存，或回退工具 |
| 成本失控 | 花费或被停止运行比例 ↑ | 运行 | kill switch（第 5 课） |

**自动动作必须可逆，且误用也安全。** 切换到回退、阻断出站通道和回滚都是安全的。删除数据、给客户发邮件和退款不是：那些留给人类。

### 在正确的层级检测（Detect at the right level）

这个演示的第一版只有一个*运行延迟*探测器。当版本 r7 开始循环时，运行变慢，延迟探测器触发，它的手册启用了搜索缓存：对那个原因来说是错误的修复。更糟的是，打开缓存后来掩盖了真正的慢搜索事故。现在探测器监视的是*搜索工具的 span 延迟*，只有慢工具才会推动它。许多原因共有的症状（运行慢、成本高）适合提醒人类，而不适合选择自动修复。

### 一本手册包含什么（What a playbook holds）

| 字段 | 示例 |
|-------|---------|
| 严重级别 | SEV1：可能的数据外泄 |
| 探测器和阈值 | 5 分钟内对外发送超过基线的 3 倍，且至少 3 次 |
| 自动首要动作 | 阻止发往外部域的邮件 |
| 人类检查清单 | 呼叫安全团队；拉取追踪；保存审计日志；如果数据已离开则通知客户 |
| 退出条件 | 探测器恢复、原因已确定、后续事项已登记 |

## 动手构建（Build It）

```bash
cd code
python3 main.py
```

### 第 1 步：对照基线的探测器（Step 1: detectors against a baseline）

```python
("search_latency", lambda c, b: f"search tool p95 {c['p95_search']:.1f}s (baseline {b['p95_search']:.1f}s)"
    if c["p95_search"] > 3 * b["p95_search"] else None),
```

每个探测器把最近 5 分钟与最初 15 分钟比较。探测器触发一次，在条件保持期间保持打开，条件消失时关闭。

### 第 2 步：手册采取行动（Step 2: the playbook acts）

```python
"runaway_steps": {"severity": "SEV2", "title": "Agent runs looping after a release",
                  "auto": lambda sw: setattr(sw, "release", "r6") or "rolled back release r7 -> r6",
                  "human": ["Diff r6 and r7 (Lesson 7)", "Add the failing trajectories to the eval suite", ...]},
```

这些动作翻转模拟系统读取的*开关*：提供方、邮件策略、线上版本、缓存。这与真实的特性开关形态相同。

### 输出（Output）

两个模拟小时，注入四起事故：

```text
  detector         sev   began detected clear  evidence -> automatic action
  provider_errors  SEV2     20       20    25  error rate 11% (baseline 0%) -> switched model traffic to the fallback provider
  external_email   SEV1     50       50    64  5 external email attempts in 5 min (baseline 0) -> blocked email to external domains (tool policy)
  runaway_steps    SEV2     80       80    85  p95 steps 29 (baseline 7), cost/run 0.095 -> rolled back release r7 -> r6
  search_latency   SEV3    105      105   110  search tool p95 4.7s (baseline 0.7s); run p95 21s -> enabled the read-only search result cache
```

每起事故都被它自己的探测器抓住，并得到它自己的修复。"开始时间"之所以已知，只是因为事故是注入的。真实数据更嘈杂，真实检测比这里的同时刻检测要慢。

外泄探测器一直打开到第 64 分钟，尽管发送在第 50 分钟就被阻止了。攻击*尝试*持续到第 59 分钟，而探测器统计的是尝试。这是有意的：阻断通道并不意味着攻击停止了，人类需要知道它还在继续。

生成的事后分析草稿：

```text
# Postmortem draft: Possible prompt-injection exfiltration (SEV1)

## Timeline (minutes from start)
- 50: problem began (known here because it was injected; in real life, from the data)
- 50: detected by `external_email`: 5 external email attempts in 5 min (baseline 0)
- 50: automatic action: blocked email to external domains (tool policy)
- 64: detector back below threshold

Time to detect: 0 min. Time to first mitigation: 0 min (automatic). Detector clear after 14 min.

## Follow-ups (from the playbook)
- [ ] Page security
- [ ] Pull traces of affected runs; find the injected content (Phase 12)
...
```

### 运行测试（Run the tests）

```bash
python3 -m unittest -v
```

有一个测试检查每起注入的事故*只*触发它自己的探测器。这个测试本来可以发现第一版的问题。

## 实际应用（Use It）

| 关注点 | 这里 | 生产环境 |
|---------|------|------------|
| 指标与窗口 | 在 5 分钟窗口上的 `stats()` | 对运行、工具调用和 span 指标的 Prometheus 或 Datadog 查询（阶段 11 追踪） |
| 探测器 | 与基线比较的 lambda | 告警规则；对季节性基线的异常检测 |
| 自动动作 | 开关 | 特性开关、网关路由规则、部署回滚 |
| 呼叫与沟通 | 检查清单 | PagerDuty 或 Opsgenie、状态页、事故频道 |
| 事后分析 | 生成的草稿 | 无指责的事后分析模板，在会议中审查 |

## 交付（Ship It）

`outputs/skill-agent-incident-playbook.md` 是一个技能，用于编写和运行智能体事故处理手册：每种事故类型的探测器、安全的自动动作、值班检查清单，以及事后分析。

## 练习（Exercises）

1. **简单。** 添加一本成本失控手册，使用第 5 课的被停止运行比例，以 kill switch 作为自动动作。
2. **中等。** 归类相关联的告警：当 `runaway_steps` 打开时，抑制一条泛化的运行延迟告警，改为提示"可能由 runaway_steps 引起"，而不是呼叫两次。
3. **中等。** 在撤销自动动作前添加"探测器连续 10 分钟恢复"规则：切回主提供方、审查后重新启用外部邮件。哪些绝不应自动撤销？
4. **困难。** 让基线具有季节性：与上周同一小时而不是最初 15 分钟比较，展示一个固定基线误判为事故的周一早晨流量峰值。

## 关键术语（Key Terms）

| 术语 | 人们常说 | 实际含义 |
|------|-----------------|------------------------|
| 处理手册（Playbook） | "Runbook" | 针对一种事故类型的严重级别、探测器、自动首要动作和人类检查清单 |
| 严重级别（Severity） | "SEV1/2/3" | 有多严重，决定呼叫谁以及多快 |
| 检测时间（Time to detect，TTD） | "TTD" | 从问题开始到告警 |
| 缓解时间（Time to mitigate，TTM） | "TTM" | 从告警到第一个限制损害的动作 |
| 无指责事后分析（Blameless postmortem） | "事故审查" | 关于发生了什么以及如何预防的记述，聚焦系统而非人 |

## 延伸阅读（Further Reading）

- [Google SRE Book，管理事故（Managing incidents）](https://sre.google/sre-book/managing-incidents/)
- [Google SRE Book，事后分析文化（Postmortem culture）](https://sre.google/sre-book/postmortem-culture/)
- [PagerDuty，事故响应文档（Incident response documentation）](https://response.pagerduty.com/)
- [OWASP，LLM 应用十大风险（Top 10 for LLM applications）](https://genai.owasp.org/llm-top-10/)
