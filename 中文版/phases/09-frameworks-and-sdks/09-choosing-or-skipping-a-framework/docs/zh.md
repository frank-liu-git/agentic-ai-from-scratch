# 选择（或跳过）框架

> 当一个框架能替你完成某件你需要做的难事时，它就值得：持久状态、权限、检索管道、经过校验的输出。对于一个你能用 100 行写出的循环，它就不值得。把需求写下来，用你能讲出道理的数字给选项打分，并把框架限制在代码库的一个角落，让选择保持可逆。

**Type:** 学习（Learn）
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 9 · 第 1—8 课
**Time:** 约 35 分钟

## 学习目标

- 把「用哪个框架？」变成一份具体需求清单和一次带评分的比较，包括「不用框架」这一项。
- 解释为什么分数是观点，以及如何用你团队的观点替换它们。
- 通过解析导入来审查代码库的框架锁定情况。
- 组织应用结构，让框架只存在于一个模块中，业务逻辑保持可移植。

## 问题

框架选择通常凭流行度，或者凭写了第一个原型的人来决定。六个月后，团队在调试一个他们并不需要的框架抽象，或者在重写一个手写的循环以加入他们确实需要的持久状态。无论哪种情况，这个决定从未被写下来，所以无法重新审视。

现在你已经亲手构建了七个框架的核心。你知道每一个增加了什么。本课把那些知识变成可重复的决策，以及让改变主意保持廉价的方法。

## 概念

**从需求出发，而不是从框架出发。**

| 需求 | 难手写吗？ | 谁擅长（第 2—8 课） |
|------|--------------------|----------------------------------|
| 持久状态、崩溃后恢复 | 难：检查点、线程、重放 | LangGraph |
| 危险动作前的人工审批 | 中等 | LangGraph 中断、Claude Agent SDK 权限 |
| 多智能体交接或团队 | 中等 | Agents SDK、CrewAI、AutoGen、LangGraph |
| 跨多个知识库的检索 | 难，如果你需要加载器和索引 | LlamaIndex |
| 类型化、经校验且可重试的输出 | 中等 | Pydantic AI、Agents SDK |
| 在仓库中编辑文件和运行 shell | 难，要安全地做 | Claude Agent SDK |
| 切换模型提供商 | 用 OpenAI 兼容端点很容易 | 大多数，特定提供商的 SDK 除外 |

**算清楚你承担了什么。** 每个框架都增加依赖、升级 churn、自己的词汇，以及你与提示之间的一层。第 3、5、7 和 8 课各有一个意外，只有在读取真实提示或运行真实库时才显现。这个成本是真实的，应该计入评分。

**本课所封装的规则：** 只有当框架在*你的*需求上明显优于手写循环时才选它。否则，就写循环。

**保持可逆。**

| 层 | 有框架导入？ | 原因 |
|-------|--------------------|-----|
| 工具／业务逻辑 | 没有 | 普通函数能移植到任何框架 |
| 智能体接线 | 有，仅此一处 | 换框架时只需重写一个文件 |
| API／UI | 没有 | 与你自己的接口对话，而非框架类型 |

## 动手构建

```bash
cd code
python3 main.py
python3 main.py --needs durable_state human_approval --avoid-deps
python3 main.py --audit path/to/your/repo
```

### 第 1 步：把观点写下来

```python
# 0 = you build it yourself, 1 = supported, 2 = a core strength. Opinions, not benchmarks.
CAPABILITIES = {
    "no framework": {"durable_state": 0, "human_approval": 1, ...},
    "LangGraph":    {"durable_state": 2, "human_approval": 2, ...},
    ...
}
```

这些数字来自我们在第 2—8 课构建和运行的东西。它们刻意粗略，而且会过时。重点不是它们正确，而是它们**被写下来了**，这样你的团队可以针对某个具体数字提出异议，而不是凭感觉。

### 第 2 步：打分，以「不用框架」为基线

```python
def recommend(needs, avoid_deps=False, margin=2.0):
    ranked = score(needs, avoid_deps)
    baseline = next(s for s in ranked if s.option == "no framework")
    best = next(s for s in ranked if s.option != "no framework")
    if best.total - baseline.total < margin:
        return "skip the framework ...", ranked
```

### 第 3 步：三个示例项目

```text
support bot: refunds need approval, must survive restarts
  needs: durable_state, human_approval
       4  LangGraph          strong at durable_state; strong at human_approval
       3  Claude Agent SDK   strong at human_approval
       2  OpenAI Agents SDK  
  -> use LangGraph: +3 over a hand-rolled loop

one agent that extracts typed invoices, few dependencies
  needs: typed_output + avoid dependencies
       1  no framework       
       1  OpenAI Agents SDK  strong at typed_output; dependency weight -1
       1  Pydantic AI        strong at typed_output; dependency weight -1
  -> skip the framework: the best option (OpenAI Agents SDK) beats a hand-rolled loop by only 0 point(s)

automation that edits a repo and runs tests
  needs: file_and_shell, human_approval
       4  Claude Agent SDK   strong at file_and_shell; strong at human_approval
       2  OpenAI Agents SDK  
       2  LangGraph          you build file_and_shell; strong at human_approval
  -> use Claude Agent SDK: +3 over a hand-rolled loop
```

中间那个案例很重要。一次带严格依赖预算的类型化抽取：Pydantic AI 擅长类型化输出，但第 8 课约 150 行的 `Agent` 已经能校验—重试。跳过是一个正当答案，工具也是这么说的。

### 第 4 步：审查锁定

`audit()` 用 `ast` 解析每个 `.py` 文件（它从不导入或运行它们），找到框架导入，并统计每个被导入名字的使用：

```text
lock-in audit of sample_app/: 3 Python files
  agent.py       imports LangGraph
  api.py         imports LangGraph
  portable (no framework imports): tools.py
  framework surface: 6 symbols, 6 uses
      1  LangGraph.StateGraph
      1  LangGraph.START
      1  LangGraph.tools_condition
      1  LangGraph.ToolNode
      1  LangGraph.InMemorySaver
      1  LangGraph.END
```

`tools.py` 是干净的。`agent.py` 正是框架应该待的地方。但 `api.py` 导入了 `END` 并自己构建 LangGraph 的 `{"configurable": {"thread_id": ...}}` 配置，所以框架泄漏到了 HTTP 层。现在切换框架意味着改两个文件而不是一个。这种泄漏正是审查要发现的。

### 运行测试

```bash
python3 -m unittest -v
```

## 使用它

一份可以粘贴进你仓库的决策记录：

| 字段 | 示例 |
|-------|---------|
| 需求（排序） | durable_state、human_approval |
| 评分的选项 | 不用框架 1、LangGraph 4、Claude Agent SDK 3 |
| 决策 | LangGraph |
| 为什么不手写 | 检查点和中断／恢复将需要约 500 行由我们维护的代码 |
| 边界 | 只有 `agent.py` 导入 LangGraph；工具和 API 不导入 |
| 何时重审 | 我们不再需要持久状态，或框架的主版本发生变化 |

## 交付它

`outputs/skill-framework-decision.md` 是一项为真实项目运行这一流程的技能：列出需求、用写明观点的分数给包括「不用框架」在内的选项打分、推荐或推荐跳过、审查现有代码的锁定情况，并写一页决策记录。

## 练习

1. **简单。** 对你工作的一个仓库运行 `--audit`。哪些文件导入了框架？哪些不该导入？
2. **中等。** 根据你自己在第 2—8 课的经验，改动 `CAPABILITIES` 中你不同意的三个数字。有哪个示例的推荐改变了吗？
3. **中等。** 修复 `sample_app/api.py`，使其不再导入 LangGraph：给 `agent.py` 一个隐藏配置形态的 `run(user, text)` 函数。重新运行审查。
4. **困难。** 增加一个 `team_knows` 输入，为你团队已使用的框架加 1 分，并对过去 6 个月发过主版本的框架加一个 `maturity` 惩罚。写下这些数字的来源。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 锁定 | 「我们被 X 困住了（we're stuck with X）」 | 切换需要改多少代码，用导入和使用的符号来衡量 |
| 框架接触面 | 「我们用了多少 X（how much of X we use）」 | 你的代码引用的不同框架名称 |
| 边界模块 | 「适配器（adapter）」 | 唯一允许框架代码存在的地方 |
| 决策记录 | 「ADR」 | 对一项选择、其理由和何时重审的简短书面记录 |
| 基线 | 「什么都不做（do nothing）」 | 每个框架都必须胜过手写循环 |

## 延伸阅读

- [Anthropic，构建有效的智能体（2024）](https://www.anthropic.com/engineering/building-effective-agents)，特别是「何时以及如何使用框架」一节
- [Michael Nygard，记录架构决策（2011）](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions)
- [Alistair Cockburn，六边形架构](https://alistair.cockburn.us/hexagonal-architecture/)
- [Kapoor 等，真正重要的 AI 智能体（2024）](https://arxiv.org/abs/2407.01502)
