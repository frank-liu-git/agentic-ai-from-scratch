# 监督器层级（Supervisor Hierarchies）

> 当一个监督器管理太多工作器时，它的上下文会被它们的报告填满。中间加入团队负责人，吸收细节并向上传递摘要。你要为此付出额外调用和延迟的代价，所以层级必须值回票价：让顶层监督器的上下文保持很小，并给预算和升级提供一个去处。

**Type:** 构建（Build）
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 8 · 第 1 和 2 课；阶段 3 · 第 11 课
**Time:** 约 50 分钟

## 学习目标

- 构建两层层级（顶层监督器、团队负责人、工作器），并与单一扁平监督器在路由、调用、监督器上下文和深度方面进行比较。
- 解释为什么深度会带来延迟：每一层都会在关键路径上增加模型调用。
- 将预算沿树向下传递，在顶层为超支保留储备。
- 将失败沿树向上升级到能决策的层级，而不是在底层永远重试。

## 问题

第 2 课的编排器处理三个工作器。扩大项目规模：研究、工程和运营，各有三个专家。现在一个监督器要为九个工作器做规划，并在写任何东西之前阅读九份报告。每份报告几百到一千 token，加上它自己的计划和指令，它的上下文大部分是其他智能体的输出，第七份报告里的重要一行要与其他一切竞争。

预算和失败也变得更糟。扁平监督器只有一个总预算：当测试套件需要重跑时，除了顶层没人能决定是否多花。当部署持续失败时，工作器要么永远重试，要么悄悄放弃。人类组织用团队和负责人解决了这个问题。智能体系统出于同样的原因借用这种形态，也继承了它的成本。

## 概念

![一个扁平监督器阅读九份工作器报告，旁边是一棵两层树：顶层监督器阅读三份负责人摘要，每个负责人管理三个工作器](assets/hierarchies.svg)

| | 扁平 | 两层 |
|---|---|---|
| 顶层上下文 | 每个工作器的报告 | 每个团队一份摘要 |
| 调用 | 规划 + 工作器 + 综合 | 再加上每个负责人的一次规划和一次摘要 |
| 深度（串行调用） | 3 | 5 |
| 路由 | 在所有工作器中做一次选择 | 先选团队，再选工作器：两次较小的选择 |
| 预算 | 一个池子 | 按团队分配，顶层留有储备 |
| 失败 | 在发生地处理，或丢失 | 升级到能做决策的最低层级 |

**深度就是延迟。** 并行的工作器只消耗一次调用的挂钟时间，但各层之间并不并行：顶层规划，然后负责人规划，然后工作器工作，然后负责人总结，然后顶层写作。每一层增加两次串行调用。

**升级规则。** 每一层处理它能在预算和权限内决策的事，并把不能处理的向上传递：请求更多预算、无法绕过的失败、团队之间的冲突。每次升级携带一份简短摘要，而不是完整记录。

## 动手构建

```bash
cd code
python3 main.py
```

路由使用第 1 课的词重叠替代品来模拟模型在描述之间做选择。工作器结果是脚本化的。延迟是按假设每次模型调用 2 秒计算出来的算术结果，而非实测。

### 第 1 步：扁平与两层对比

```python
def two_level(subtasks):
    teams = {t: spec["desc"] for t, spec in TEAMS.items()}
    for text, gold in subtasks:
        team = pick(text, teams)
        got = pick(text, TEAMS[team]["workers"])
    ...
    top_context = LEAD_SUMMARY_TOKENS * len(by_team) + ...
```

```text
Routing 12 subtasks to 9 workers
  design                      right  calls  top context  depth  latency
  flat: 1 supervisor          12/12     14         9451      3       6s
  two levels: top + 3 leads   12/12     20         1118      5      10s
  team leads' contexts: {'research': 3700, 'engineering': 3400, 'operations': 2200}
```

两种设计都正确路由了每个子任务：九个描述清晰的工作器并不算多到难以选择。第 1 课表明，当描述重叠且数量增长时，路由的优势才会显现。这里变化的是上下文：顶层监督器读取 1,118 个 token，而不是 9,451 个，且没有负责人读取超过 3,700 个 token。代价是增加了六次调用和两个串行步骤。

### 第 2 步：预算向下

```python
plan = {"research": 10, "engineering": 17, "operations": total - reserve - 27}
...
if lead.spent + cost > lead.budget:
    need = lead.spent + cost - lead.budget
    if need <= pool:
        pool -= need
        lead.budget += need
```

顶层将 45 次调用分配到各团队，保留 6 次。将要超出分配的负责人向顶层请求，顶层从储备中批准，或决定削减范围。

### 第 3 步：问题向上

```text
Budgets flow down, problems escalate up
  top: budget 45 calls -> research 10, engineering 17, operations 12, reserve 6
  research: web_researcher done (3 calls, team spent 3/10)
  research: paper_reader done (4 calls, team spent 7/10)
  research: data_analyst done (3 calls, team spent 10/10)
  engineering: backend_dev done (6 calls, team spent 6/17)
  engineering: frontend_dev done (5 calls, team spent 11/17)
  engineering: needs 3 more calls for tester; top grants it from reserve (3 left)
  engineering: tester done (9 calls, team spent 20/20)
  operations: deployer failed (attempt 1/2)
  operations: deployer failed (attempt 2/2)
  operations: escalates to top: 'deployer keeps failing; staging untested'
  top: decision: hold the release, page the on-call engineer
  operations: monitor done (2 calls, team spent 6/12)
  top: spent 36 of 45 calls; unused reserve 3
```

测试人员那份不稳定的测试套件需要重跑；储备覆盖了它。部署器失败两次；运营负责人重试一次（其权限之内），然后用一句话升级。暂停发布是顶层才能做的决策，因为它看到整个项目。

### 第 4 步：没有储备的情况

```text
The same run without a reserve
  top: budget 45 calls -> research 10, engineering 17, operations 18, reserve 0
  engineering: backend_dev done (6 calls, team spent 6/17)
  engineering: frontend_dev done (5 calls, team spent 11/17)
  engineering: needs 3 more calls for tester; reserve has 0; top decides: skip tester
  operations: deployer failed (attempt 1/2)
  operations: deployer failed (attempt 2/2)
  operations: escalates to top: 'deployer keeps failing; staging untested'
  top: decision: hold the release, page the on-call engineer
  operations: monitor done (2 calls, team spent 6/18)
  top: spent 27 of 45 calls; unused reserve 0
```

同样的总预算，更糟的结果：测试从未运行，而 12 次运营调用因为预先分配而闲置。一开始就分配掉所有预算是典型的错误。保留储备，或者让负责人归还未用的预算，以便顶层调配。

### 运行测试

```bash
python3 -m unittest -v
```

## 使用它

| 框架 | 层级 |
|-----------|------------|
| LangGraph | 一个监督器图，其节点本身也是监督器图（子图） |
| CrewAI | 层级流程（hierarchical process），由管理智能体委派给团队成员 |
| AutoGen / AG2 | 嵌套群聊，每组有一个聊天管理器 |
| Claude Code 及类似系统 | 主智能体派生子智能体，子智能体向其返回摘要 |

大多数生产系统停留在一到两层。每增加一层都会增加延迟，并在摘要中多一处丢失信息的地方。

## 交付它

`outputs/skill-agent-hierarchy-design.md` 是一项技能，用于决定是否以及如何增加层级：把工作器分组为团队、负责人向上总结什么、带储备的预算分配、每层的升级规则，以及衡量顶层上下文、调用和关键路径延迟。

## 练习

1. **简单。** 给每个团队再加三个工作器并重新运行。在这个替代品下，工作器数量达到多少时扁平路由开始出错？
2. **中等。** 让负责人在团队完成时归还未使用的预算，并把它给下一个请求的团队。重新运行无储备的情况。
3. **中等。** 让运营负责人的升级包含部署日志（500 token）而不是一句话。如果三个团队都这样升级，顶层上下文如何变化？
4. **困难。** 增加第三层（工程下面的「导出功能」负责人），计算深度、调用和延迟。写一条规则，说明新层级何时能值回成本。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 监督器 | 「管理智能体（manager agent）」 | 委派工作并整合结果的智能体 |
| 团队负责人 | 「子监督器（sub-supervisor）」 | 中层监督器，拥有一组工作器并向上汇报 |
| 深度 | 「层数（levels）」 | 关键路径上串行模型调用的数量 |
| 预算传递 | 「委派的预算（delegated budget）」 | 把总预算分配到各团队，并在上层保留储备 |
| 升级 | 「踢给上层（kick it upstairs）」 | 把决策交给拥有权限和上下文去做决策的最低层级 |

## 延伸阅读

- [LangGraph，层级智能体团队](https://langchain-ai.github.io/langgraph/tutorials/multi_agent/hierarchical_agent_teams/)
- [CrewAI，层级流程](https://docs.crewai.com/concepts/processes)
- [Anthropic，我们如何构建多智能体研究系统（2025）](https://www.anthropic.com/engineering/multi-agent-research-system)
