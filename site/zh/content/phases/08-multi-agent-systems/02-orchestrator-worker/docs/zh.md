# 编排器—工作器（Orchestrator–Worker）

> 一个智能体做规划，多个智能体并行工作，一个智能体写出答案。这是最有用的多智能体模式，也是最容易滥用的模式。

**Type:** 构建（Build）
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 3 · 智能体循环（The Agent Loop），阶段 8 · 第 1 课（一个智能体不够用时）
**Time:** 约 55 分钟

## 学习目标

- 分三个阶段实现编排器—工作器模式：规划（扇出）、并行工作、综合（扇入）。
- 让编排器的计划可被机器检查：JSON 格式、经过校验、有一次修复机会和安全回退。
- 隔离工作器的失败，使一次崩溃或超时只会降低答案质量，而不会终止整个运行。
- 测量协调在模型调用和 token 上的成本，并判断何时值得付出。

## 问题

一个处理长任务的单智能体会按序完成所有事，上下文窗口不断增长。让它研究两个框架、比较它们、列出风险，你会在一份记录里得到三项工作。早期的研究挤占了分析的空间，而且没有任何东西并行运行。

显而易见的修复方案是多个智能体。但「多个智能体」如果没有结构就会变成群聊：智能体各说各话、重复工作、消耗 token。你需要一种形态。最可靠的是**一个做规划和委派的经理、独立工作的专家，以及一个合并结果的编辑。**

## 概念

![编排器将任务转化为经过校验的 JSON 计划，三个工作器在新的上下文中并行运行（其中一个失败），一个综合器合并发现；五次模型调用而非一次](assets/orchestrator-worker.svg)

### 三个阶段

| 阶段 | 谁 | 输入 | 输出 |
|-------|-----|-------|--------|
| **规划（Plan）** | 编排器 | 用户的任务 | 一份独立的子任务 JSON 列表，每个子任务带一个角色 |
| **工作（Work）** | 工作器，并行 | 每个工作器一个子任务，处于全新上下文 | 发现（findings） |
| **综合（Synthesize）** | 综合器 | 任务 + 每个工作器的发现（及失败） | 最终答案 |

工作器之间不交谈。这正是要点：每个工作器获得一个小的、聚焦的上下文，而且它们可以同时运行。

### 计划是一份契约

编排器的输出由代码解析，因此它必须是结构化的并经过**校验**：

- 只有 JSON，格式为 `{"subtasks": [{"role": ..., "task": ...}]}`
- 每个角色都来自一个固定列表（`researcher`、`analyst`、`critic`）
- 子任务数量在 1 到 `max_workers` 之间

校验失败时，*原因*会作为反馈返回给编排器进行一次性重试（「未知角色 'poet'」）。如果再次失败，则优雅降级为单个工作器。一个糟糕的计划绝不应让整个运行崩溃。

### 失败也是发现

工作器可能崩溃、超时或返回垃圾内容。编排器记录错误，并以 `FAILED: …` 的形式传给综合器。一个好的综合器随后会说明缺少什么，而不是悄悄假装分析已经完成。

### 协调有代价

单次调用的成本是 1 次模型调用。带 3 个工作器的编排器—工作器成本为 **5** 次：规划 + 3 个工作器 + 综合。每个工作器还要重新读取指令，综合器要重新读取所有内容。只有当子任务真正独立、并行速度或聚焦上下文能抵消开销时才使用该模式。否则，一个好的智能体更胜一筹。

## 动手构建

```bash
cd code
python3 main.py
```

### 第 1 步：解析并校验计划

`parse_plan` 即使模型把 JSON 包裹在散文中（「这是计划：{…}」）也能找到 JSON 对象，检查每个角色和任务，并抛出 `PlanError`，附带足够精确、可发回模型的原因。

### 第 2 步：编排

`orchestrate(task, llm)` 运行三个阶段：

```python
plan = parse_plan(call(planner, prompt), max_workers)       # 1. plan (+1 repair, then fallback)

with ThreadPoolExecutor(max_workers=max_workers) as pool:   # 2. fan out
    futures = [pool.submit(work, s) for s in plan]
    results = [fut.result(timeout=worker_timeout) ...]      #    plan order is preserved

answer = call(SYNTHESIZER, f"Task: {task}\n\nFindings:\n{findings}")   # 3. fan in
```

`work()` 用 `try/except` 包裹每个工作器，返回带有 `output` 或 `error` 的 `WorkerResult`。结果保持计划顺序，以便综合器按编排器预期的顺序阅读。

### 第 3 步：统计成本

每次模型调用都经过一个 `call()` 包装器，统计调用次数和字符数。字符数 ÷ 4 是粗略的 token 估计，足以比较不同模式。演示会打印：

```text
cost: 5 model calls, ~598 tokens (1 plan + 3 workers + 1 synthesis)
```

### 第 4 步：在真实模型上运行

```bash
AGENT_BASE_URL=http://localhost:11434/v1 AGENT_MODEL=llama3.2 python3 main.py
```

这是在撰写本课时，在一台配有 Ollama 的笔记本电脑上的一次真实运行：

```text
workers:
  [analyst   ] FAILED (timed out after 60.0s)
  [researcher] ok in 19.85s
  [critic    ] ok in 33.22s

cost: 5 model calls, ~4151 tokens (1 plan + 3 workers + 1 synthesis)
```

这段输出里有三个教训：

1. **「并行」取决于服务器。** Ollama 在这台机器上一次只处理一个工作器，因此排队的分析师超出了超时时间。并行性是推理后端的属性，而不是你的线程池的属性。
2. **隔离起到了作用。** 运行仍然完成，综合器的答案说明分析师超时、需要更多研究。这是诚实的降级。
3. **成本是真实的。** 约 4,150 个 token，而直接问一个问题只需几百个。小模型的答案也比脚本化的答案更含糊。更多智能体并不意味着更好的答案。

### 运行测试

```bash
python3 -m unittest -v test_main
```

七个测试覆盖：散文中的 JSON、每一种计划拒绝原因、计划大小限制、完整运行、一个工作器失败（且综合器被告知）、修复后回退，以及真正的并行且保持顺序。

## 使用它

| 框架 | 编排器—工作器的样子 |
|-----------|--------------------------------|
| LangGraph | `Send` API 扇出到工作器节点，由 reducer 收集结果 |
| OpenAI Agents SDK | 管理智能体将工作器智能体作为工具调用（`agent.as_tool()`） |
| Claude Agent SDK | 主智能体委派给子智能体，每个都有自己的上下文窗口 |
| CrewAI | `Process.hierarchical`，由管理 LLM 向团队分配任务 |

Anthropic 的多智能体研究系统采用这种形态。他们的文章报告称，在宽泛的研究问题上获得巨大收益，且 token 使用量远高于单智能体聊天。这正是你刚刚测量到的同一权衡。

## 交付它

`outputs/skill-orchestrator-worker.md` 是一项技能，帮助你的编码智能体判断某个任务*是否*需要编排器—工作器，然后用经过校验的计划、隔离的工作器和成本核算来搭建它。

## 练习

1. **简单。** 增加第四个角色 `coder` 和一个使用该角色的演示任务。规划器提示词有什么变化？
2. **中等。** 让每个工作器的超时从其实际*开始*运行时计时，而不是从编排器开始等待时计时。（提示：在 `work()` 内记录开始时间。）针对 Ollama 重新运行并对比。
3. **中等。** 给每个工作器阶段 3 · 第 1 课的智能体循环和一个 `lookup` 工具，使工作器能行动，而不仅仅是思考。
4. **困难。** 加入预算：一旦估算的 token 超过限制，就停止启动工作器，直接进入综合。综合器如何解释缺失的工作？

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 编排器 | 「管理智能体（manager agent）」 | 做规划和委派；其输出是经过机器检查的计划 |
| 工作器 | 「子智能体（sub-agent）」 | 在自己的全新上下文中运行一个子任务，与其他工作器独立 |
| 扇出／扇入 | 「并行化（parallelize）」 | 拆成独立子任务，再合并结果 |
| 综合器 | 「写作者（writer）」 | 看到每个结果和失败并写出答案的最后一次调用 |
| 协调成本 | 「开销（overhead）」 | 花在规划和合并而非实际工作上的额外调用和 token |

## 延伸阅读

- [Anthropic，《我们如何构建多智能体研究系统》](https://www.anthropic.com/engineering/multi-agent-research-system)
- [Anthropic，《构建有效的智能体》：编排器—工作器工作流](https://www.anthropic.com/research/building-effective-agents)
- [LangGraph，使用 Send API 进行 map-reduce](https://langchain-ai.github.io/langgraph/how-tos/map-reduce/)
- [OpenAI Agents SDK，将智能体作为工具](https://openai.github.io/openai-agents-python/tools/#agents-as-tools)
