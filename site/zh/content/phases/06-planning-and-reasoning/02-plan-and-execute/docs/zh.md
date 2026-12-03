# 先规划后执行

> 让模型一次性写出完整计划，在任何东西运行之前用代码检查它，然后执行它，不再询问模型。你用适应性换取更少的调用次数和一份可读、可验证、可批准的规划。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 阶段 3 · 第 2 课和第 9 课；阶段 1 · 第 7 课
**Time:** 约 55 分钟

## 学习目标

- 实现先规划后执行：一次规划器调用返回一个 JSON 计划，进行校验，再由执行器执行它，不再调用模型。
- 用「预演」（dry run）校验计划：模拟每一步的前提条件和效果，在行动之前发现未知工具、顺序错误和未达成的目标。
- 将校验问题反馈给规划器进行一次修复，如果再次失败则安全停止。
- 对比每次只选择一步的 ReAct 智能体的模型调用次数与行为。

## 问题所在

ReAct 智能体（阶段 3 · 第 2 课）在每次行动前都会调用模型。对于一个六步的发布流程，这就是七次模型调用，每次都要重新读取不断增长的历史记录，而且在完成之前没人能看到完整的计划。如果第 4 步发布了不该发布的东西，你只能在事后才发现。

很多任务足够可预测，可以预先规划。发布就是发布：测试、升版本号、写变更日志、构建、发布、通知。如果模型一次性写出这个序列，代码就能在任何不可逆的事情发生之前检查它，人也能批准它，而执行过程不再需要模型调用。

风险在于计划可能以某种只有运行起来才会发现的方式出错。这就是为什么计划必须在运行前被检查，而不只是被解析。

## 核心概念

### 三个部分

| 部分 | 由谁完成 | 输出 |
|------|----------|------|
| **规划器（Planner）** | 一次模型调用 | `[{"tool": "run_tests"}, {"tool": "bump_version"}, ...]` |
| **校验器（Validator）** | 代码 | 问题列表，或「达成目标」 |
| **执行器（Executor）** | 代码（当步骤需要判断时，也可每步用一个小模型） | 结果 |

### 预演

每个工具都声明它需要什么、提供什么：

| 工具 | 需要 | 提供 |
|------|------|------|
| `run_tests` | 无 | tests_pass |
| `bump_version` | tests_pass | version_bumped |
| `write_changelog` | version_bumped | changelog |
| `build` | tests_pass, version_bumped | built |
| `publish` | built, changelog | published |
| `notify` | published | announced |

预演带着一组事实走遍计划，用前面步骤提供的事实检查每一步的需要。它能在没有副作用的情况下发现未知工具、顺序错误的步骤、永远无法达成目标的计划，以及过长的计划。这与经典 AI 规划的思路相同（STRIPS 的前提条件与效果），只不过这里把它当作检查器而非规划器使用。

### 各自何时胜出

| | 先规划后执行 | ReAct |
|---|--------------|-------|
| 模型调用次数 | 1 次（加上修复） | 每一步 1 次 + 1 次 |
| 行动前计划可见 | 是：可校验、可批准 | 否 |
| 适应意外 | 否：需要重新规划（第 8 课） | 是，每一步都适应 |
| 最适合 | 可预测、多步骤、撤销代价高的任务 | 探索性任务，每个结果都会改变下一步 |

## 动手构建

```bash
cd code
python3 main.py
```

```text
dry run of the first plan:
  x step 4: publish needs ['changelog'], which no earlier step provides

plan-and-execute: ok=True  model calls=2  version=1.5.0
  plan: ['run_tests', 'bump_version', 'write_changelog', 'build', 'publish', 'notify']
  ran:  ['run_tests', 'bump_version', 'write_changelog', 'build', 'publish', 'notify']

react (offline policy): ok=True  model calls=7  version=1.5.0
  ran:  ['run_tests', 'bump_version', 'write_changelog', 'build', 'publish', 'notify']
```

离线规划器返回两份手写计划：第一份在写变更日志之前就发布，以及收到反馈后修复过的计划。ReAct 一侧是一个策略，它挑选下一个前提条件已满足的工具。

- 预演在**任何东西运行之前**就抓到了顺序错误。如果按原样执行，第一份计划会在构建出一个没有变更日志的发布包后卡在 `publish` 上。
- 经过一次修复，先规划后执行用了 **2 次模型调用**。ReAct 用了 **7 次**：每步一次，外加一次判断已完成。两者都发布了 1.5.0。
- ReAct 不需要修复，因为它在每一步前都会查看状态。这是它真正的优势，在有意外事件的任务中，这一点很重要（第 8 课）。

### 第 1 步：世界

`World` 保存版本号、一组事实和日志。`execute()` 会拒绝前提条件不满足的工具，真实的发布管线也是如此（没有构建产物就无法发布）。

### 第 2 步：`parse_plan()` 与 `dry_run()`

`parse_plan()` 找出回复中的第一个 JSON 列表，接受以 `{"tool": ...}` 形式或纯字符串形式书写的步骤。`dry_run()` 返回一份人类可读的问题列表。这些问题是写给规划器在修复时看的，因此每条都会点明是哪一步、缺了什么。

### 第 3 步：`plan_and_execute()`

规划、校验、最多修复一次，然后运行。如果某一步在运行期仍然失败（世界与模型对它的认知不同），它会停下并报告；第 8 课将在这里加入重新规划。这里也是加入人工批准（阶段 2 · 第 8 课）的自然位置：展示校验通过的计划，得到「同意」后再运行。

### 第 4 步：一个真实的规划器

```bash
export AGENT_BASE_URL=http://localhost:11434/v1
export AGENT_MODEL=llama3.2
python3 main.py --live
```

模型会得到任务以及每个工具的需要与提供，并给出计划。它的第一份计划能通过预演吗？如果不能，是哪种错误：顺序、缺失的步骤，还是凭空捏造的工具？修复是否恰好解决反馈中指出的问题？（ReAct 那一行仍使用离线策略；它放在这里只是为了对比调用次数。）

### 运行测试

```bash
python3 -m unittest -v test_main
```

七个测试：前提条件被强制执行、版本号递增、宽松的计划解析、每一种预演问题、修复后执行、修复预算用尽后放弃，以及 ReAct 的调用次数。

## 应用场景

| 工具 | 先规划后执行 |
|------|--------------|
| LangGraph | Plan-and-execute 教程（规划器节点、执行器节点、重新规划器） |
| LLMCompiler | 规划器输出一个可并行执行的工具调用 DAG |
| ReWOO | 生成带有观察结果占位符的计划，执行时无需中间模型调用 |
| Claude Code、Cursor | 「计划模式」：智能体在编辑前提出计划供批准 |

## 交付成果

`outputs/skill-plan-and-execute.md` 是一项技能，它将多步骤智能体任务转换为先规划后执行：工具的前提条件与效果、JSON 计划格式、预演校验器、带反馈的一次修复、可选的人工批准，以及与 ReAct 的调用次数对比。

## 练习

1. **简单。** 给规划器一份包含重复步骤的计划（`run_tests` 出现两次）。预演应该拒绝它吗？如果你这么认为，就添加一条规则。
2. **中等。** 给计划添加参数（`{"tool": "notify", "channel": "#releases"}`），并按每个工具的 schema 校验参数（阶段 1 · 第 7 课）。
3. **中等。** 让 `run_tests` 在第一次执行时失败。先规划后执行会怎么做？ReAct 又会怎么做？分别统计调用次数。
4. **困难。** 实现 ReWOO 风格的占位符：计划步骤可以引用前面步骤的输出（`{"tool": "notify", "message": "#E3"}` 表示第 3 步的结果）。校验每个占位符都指向更早的步骤。

## 关键术语

| 术语 | 常见说法 | 实际含义 |
|------|----------|----------|
| 先规划后执行（Plan-and-execute） | 「先做计划」 | 一次模型调用写出完整的步骤序列，由代码执行它 |
| 预演（Dry run） | 「模拟计划」 | 在不运行任何工具的情况下，对照前提条件和效果检查计划 |
| 前提／效果 | 「需要／提供」 | 工具运行前所需的事实，以及它使之成立的事实 |
| 计划修复 | 「修正计划」 | 将校验器发现的问题发回规划器，让它给出修正后的计划 |
| ReAct | 「思考、行动、观察」 | 在看到上一步结果后，通过一次模型调用选择下一步 |

## 延伸阅读

- [Wang 等人，Plan-and-Solve Prompting（2023）](https://arxiv.org/abs/2305.04091)
- [Xu 等人，ReWOO: Decoupling Reasoning from Observations for Efficient Augmented Language Models（2023）](https://arxiv.org/abs/2305.18323)
- [Kim 等人，An LLM Compiler for Parallel Function Calling（2023）](https://arxiv.org/abs/2312.04511)
- [Fikes 与 Nilsson，STRIPS: A New Approach to the Application of Theorem Proving to Problem Solving（1971）](https://ai.stanford.edu/~nilsson/OnlinePubs-Nils/PublishedPapers/strips.pdf)
- [LangGraph，Plan-and-Execute 教程](https://langchain-ai.github.io/langgraph/tutorials/plan-and-execute/plan-and-execute/)
