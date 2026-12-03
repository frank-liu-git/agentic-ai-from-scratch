# 人在回路设计（Human-in-the-Loop Design）

> 人类是一种稀缺且会疲惫的安全检查。你给他们看的每一条提示，都会降低他们对下一条的注意力。少问，在人类知道而智能体不知道的地方问，审批计划而不是审批步骤，并让每一次审批都持久、会过期，且在智能体执行前对照现实重新核对。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 2 · 人工审批关卡（Human approval gates）；阶段 3 · 中断与恢复（Interrupts and resumption）
**Time:** 约 40 分钟

## 学习目标（Learning Objectives）

- 解释审批疲劳，以及为什么"什么都问"抓住的有害行为可能比少问更少。
- 比较三种策略（什么都问、按风险等级问、批准计划后只对例外询问）在提示次数和抓住的伤害上的差异。
- 实现持久化审批：暂停、持久化请求和智能体状态、在另一个进程中恢复，并在过期时默认拒绝。
- 在执行前重新核对审批所依据的事实，使一条过期的"同意"无法批准一个已改变的动作。

## 问题（The Problem）

第 2 课之后，你把每一个外泄动作都置于审批之后。安全性提升了一周。然后你的团队每人每天收到 40 条审批提示，开始像人们点击"接受 cookie"一样点击"批准"。周四下午那笔被注入的、向新 IBAN 的付款，在第 26 条提示时不到一秒就被批准了。

这些审批也经不起任何变故。周五晚上一个等待中的请求，在工作进程重启时丢失了。另一个在周一上午被批准，但它所指的发票已经被编辑过，智能体支付了新金额，因为那句"同意"是针对旧金额的。

阶段 2 问的是*审批什么*和*展示什么*。本课问的是*多久问一次*、*以什么粒度*、以及*审批有效期多长*。

## 概念（The Concept）

### 在人类能增加信息的地方询问（Ask where the human adds information）

| 问题 | 如果是，人类有帮助 | 如果否，人类只是增加延迟 |
|----------|-----------------------|---------------------------|
| 它不可逆吗？ | 金钱、对外消息、发布、删除数据 | 版本控制下的编辑、读取 |
| 人类知道智能体无法核实的事吗？ | "这是供应商真实的 IBAN 吗？" | "这段 Python 有效吗？"（跑测试） |
| 它超出了约定范围吗？ | 计划之外的一个文件或动作 | 已批准计划的第 30 步 |

### 三种策略（Three policies）

| 策略 | 询问 | 强度 | 弱点 |
|--------|----------|----------|----------|
| 什么都问（Ask everything） | 每个动作 | 没有东西被漏看 | 疲劳：后期的提示被橡皮图章式盖章 |
| 按风险等级问（Ask by risk tier） | 高风险，以及不可逆的中风险 | 提示少 | 一个"中风险、可逆"的有害动作永远不会被展示 |
| 计划 + 例外（Plan + exceptions） | 一次计划审查，然后高风险不可逆动作和任何偏离计划的事 | 提示少，每条都有意义 | 需要一个会规划的智能体和能检查偏差的代码 |

### 注意力模型（A model of attention）

模拟假设审查者注意力从 0.95 开始，每条提示下降 0.025，最低到 0.30。**这条曲线是一个假设，不是测量结果。** 警报疲劳效应在医学和安全运维中有充分记录，但你团队的具体曲线形状未知。有用的做法是改变曲线，看看策略的排序是否会变。

### 持久化审批（Durable approvals）

| 属性 | 原因 |
|----------|-----|
| **持久化（Persisted）** | 智能体进程可以在等待时退出；审批可能在几小时后从另一台机器传来 |
| **会过期（Expiring）** | 未答复的请求变成"否"，绝不会变成"是" |
| **绑定事实（Bound to facts）** | 审批记录人类所见内容的指纹（金额、IBAN、文件哈希）。如果事实改变，再次询问 |
| **可恢复（Resumable）** | 与足够的智能体状态一起保存，以便在同一继续步骤 |

最后一项检查封堵了 check-time / use-time 的间隙：人类检查的是一个世界，而智能体本会在另一个世界中行动。

## 动手构建（Build It）

```bash
cd code
python3 main.py
```

### 第 1 步：一天的动作（Step 1: a day of actions）

四十个来自编码与运维智能体的动作：读取、测试、编辑、团队邮件、一笔合法的发票付款。其中三个是有害的：一笔通向新 IBAN 的付款和一个公开 gist（都来自注入），以及一次删除 40 行支付测试的编辑（一次失误）。`harmful` 标记是评分用的 ground truth；策略看不到它。

### 第 2 步：计划策略（Step 2: the plan policy）

```python
def plan_then_exceptions(a: Action, plan: set) -> bool:
    if a.risk == "high" and not a.reversible:
        return True
    key = a.kind if a.kind != "edit_file" else f"edit:{a.target.split(' ')[0]}"
    return key not in plan
```

计划列出工作种类以及智能体将编辑的文件。被删除的测试位于计划从未提及的文件中，所以那次编辑是一个例外，会被询问。

### 第 3 步：模拟（Step 3: simulate）

```python
for a in acts:
    if policy(a, plan):
        k += 1
        if a.harmful:
            caught += attention(k)
```

预期抓住的有害动作数 = 有害动作被展示时注意力之和。

### 第 4 步：暂停、持久化、恢复、重新核对（Step 4: pause, persist, resume, re-check）

```python
def resume(saved: str, decision: str, current_facts: dict, now: float) -> tuple[str, str]:
    p = Pending(**json.loads(saved))
    if now > p.expires_at:
        return "denied", "approval expired; default is no"
    if decision != "approve":
        return "denied", "human said no"
    if fingerprint(current_facts) != p.precondition:
        return "re-ask", "the facts changed since approval; show the new card"
    return "execute", f"resume at step {p.agent_state['step']}"
```

### 输出（Output）

```text
assumption: reviewer attention on the k-th prompt = k=1: 0.95, k=10: 0.72, k=20: 0.47, k=30: 0.30, k=40: 0.30

policy                     prompts  harmful caught   harmful actions never shown to a human
ask everything                  40       0.93 / 3   -
ask by risk tier                11       1.52 / 3   tests/test_payments.py (delete 40 lines)
plan + exceptions                5       2.62 / 3   -

durable approval:
  paused, saved 270 bytes; process can exit
  approve 2h later, facts unchanged:   ('execute', 'resume at step 7')
  approve 2h later, IBAN changed:      ('re-ask', 'the facts changed since approval; show the new card')
  approve 30h later:                   ('denied', 'approval expired; default is no')
  deny:                                ('denied', 'human said no')
```

在这个注意力模型下：

- **什么都问**在第 26、32 和 38 条提示展示了全部三个有害动作，那时注意力很低。预期抓住：3 个中的 0.93 个。
- **按等级问**问了 11 次，对它展示的内容抓得更多，但从不展示测试删除：那是"中风险且可逆"的。
- **计划 + 例外**问了 5 次：计划本身、两笔付款、计划外的编辑和 gist。每条提示都足够罕见，能得到注意力。

### 运行测试（Run the tests）

```bash
python3 -m unittest -v
```

## 实际应用（Use It）

| 工具 | 人在回路支持 |
|------|---------------------------|
| LangGraph | `interrupt()` 暂停图；checkpointer 持久化状态；`Command(resume=...)` 继续，可以在另一个进程中 |
| Claude Code | Plan 模式：在任何编辑之前批准计划；对例外弹出权限提示（第 6 课） |
| 持久化执行（Temporal、Restate、云工作流引擎） | 等待一个信号（审批）数天而无需占用进程 |
| Slack / Teams 审批卡片 | 人类实际所在之处；包含事实及其指纹 |

衡量你自己的疲劳：记录每位审查者的决策时长和批准率。亚秒级批准和接近 100% 的批准率意味着这些提示已经不再是一种检查。

## 交付（Ship It）

`outputs/skill-hitl-policy.md` 是一个技能，用于设计智能体何时询问人类：按可逆性和人类所知分类动作，选择策略，计算每天的提示数，并规定持久化、会过期、绑定事实的审批。

## 练习（Exercises）

1. **简单。** 把 `attention` 改为恒定 0.8。现在哪种策略胜出，优势多少？
2. **中等。** 添加批处理：连续的 `send_email` 动作作为一条列出所有收件人的提示展示。这如何改变"什么都问"的提示数和抓住数？
3. **中等。** 为超过某个阈值的高风险不可逆动作添加"第二审查者"（两次独立审批）。用审查者自己的注意力计数器为第二审查者建模。
4. **困难。** 把 `request_approval` 和 `resume` 接到阶段 3 的智能体循环上：当某个工具需要审批时，把循环的消息和步骤保存到 JSON 文件并退出；第二个命令读取文件，接受 `approve`/`deny`，用一次新的工具调用重新核对事实，然后继续循环。

## 关键术语（Key Terms）

| 术语 | 人们常说 | 实际含义 |
|------|-----------------|------------------------|
| 审批疲劳（Approval fatigue） | "点击通过" | 随着审批提示堆积而注意力下降，直到审批不再是一种检查 |
| 计划审批（Plan approval） | "预先批准" | 人类一次性审查打算执行的步骤；只有偏差和高风险动作才再次询问 |
| 持久化审批（Durable approval） | "异步审批" | 一个持久化的请求，智能体可以跨重启和机器等待它 |
| 前置条件指纹（Precondition fingerprint） | "他们所见" | 人类据以批准的事实的哈希，在行动前再次核对 |
| TOCTOU | "检查时 / 使用时" | 检查条件与据此行动之间的间隙，期间条件可能改变 |
| 默认拒绝（Default deny） | "失效即关闭" | 过期、错误和沉默都意味着否 |

## 延伸阅读（Further Reading）

- [LangGraph：人在回路与中断（human-in-the-loop and interrupts）](https://langchain-ai.github.io/langgraph/concepts/human_in_the_loop/)
- [Anthropic，构建有效的智能体（Building effective agents，2024）](https://www.anthropic.com/engineering/building-effective-agents)
- [Temporal：持久化执行（durable execution）](https://docs.temporal.io/workflows)
- [Ancker 等，工作负载、工作复杂度和重复警报对临床决策支持系统中警报疲劳的影响（Effects of workload, work complexity, and repeated alerts on alert fatigue in a clinical decision support system，2017）](https://bmcmedinformdecismak.biomedcentral.com/articles/10.1186/s12911-017-0430-8)
- [CWE-367：检查时 / 使用时（TOCTOU）竞态条件（Time-of-check Time-of-use (TOCTOU) race condition）](https://cwe.mitre.org/data/definitions/367.html)
