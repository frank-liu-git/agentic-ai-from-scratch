# 一个智能体不够用时

> 当你能明确指出压力所在时才拆分智能体：需要在过多工具之间选择、上下文多到一个窗口装不下、可以并行运行的独立工作，或者不同部分需要不同权限。没有上述任一理由的拆分只会增加调用、交接和新的失败途径。

**Type:** 构建（Build）
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 3 · 第 1 和 11 课；阶段 4 · 第 1 课；阶段 2 · 第 6 课
**Time:** 约 35 分钟

## 学习目标

- 测量一个拥有 24 个工具的智能体与「路由器 + 领域专家」之间的工具选择错误，看看每种设计各错在哪里。
- 计算独立工作共享一个窗口与分属不同窗口时的峰值上下文和读取的总 token 数。
- 说出证明需要多个智能体的四种压力，以及应优先尝试的更廉价的修复方案。
- 写一条决策规则，能返回「单智能体」或「多智能体」并给出理由。

## 问题

多智能体系统很容易画出来：一个规划器框、三个工作器框、几条箭头。但运行起来昂贵，调试困难，因为每一条箭头都是一次模型调用、一次上下文交接，也是一个信息丢失的地方（阶段 8 · 第 11 和 12 课）。大多数看似需要团队的任务，其实用一个拥有良好工具的智能体处理得更好。

但有些任务并非如此。一个被赋予公司所有工具的智能体会选错 `search`。一个研究三家供应商的智能体会把三家供应商的页面拖过之后每一次调用，直到窗口溢出。一个读取不可信邮件的智能体不该同时持有支付工具。问题不是「多几个智能体是不是很酷？」而是「我这里有上述哪种压力，拆分是不是最便宜的修复方案？」

## 概念

| 压力 | 症状 | 优先尝试 | 何时拆分 |
|----------|---------|-----------|------------|
| 工具过载 | 在相似工具中选错；每次调用都带长长的工具列表 | 改进工具名称和描述（阶段 2 · 第 6 课）；按任务选择工具（阶段 7 · 第 9 课） | 工具能分成具有各自词汇的清晰领域 |
| 上下文过载 | 早期结果挤占后期工作；窗口溢出 | 总结或压缩结果（阶段 4） | 工作能拆成各自适合一个窗口的独立部分 |
| 并行性 | 独立工作的长时间串行运行 | 在单个智能体内并行调用工具（阶段 2 · 第 4 课） | 每个部分都需要自己的多步循环 |
| 信任隔离 | 不可信输入与危险工具处于同一上下文 | 审批门（approval gates）（阶段 2 · 第 8 课） | 某一部分绝不能被另一部分的输入所操控（阶段 12） |

每一次拆分都会增加一个**本身可能出错的路由或委派步骤**、更多模型调用，以及一个细节可能丢失的交接。路由器是一个新的分类器，有自己的错误率；选对工具的整体概率大约等于路由器的准确率乘以专家的准确率。

## 动手构建

```bash
cd code
python3 main.py
```

这里的选择工具器（tool picker）只是一个替代品：它选择名称和描述与请求共享最多词汇的选项，平局时取第一个选项。它混淆相似工具的原因与模型相同（名称和描述重叠），但它的数字描述的是这个玩具示例，而非任何真实模型。`--live` 则让真实模型来选择。

### 第 1 步：24 个工具，其中四个叫 `search`

四个领域（文档、工单、CRM、日历），每个领域六个工具，每个领域都使用相同的动词：`search`、`get`、`create`、`update`。24 个请求，每个都有正确答案。

### 第 2 步：单智能体与路由器对比

```python
def single_agent(request, pick):
    options = all_tools()
    return pick(request, options), 1, tokens(options)

def routed(request, pick, domain_text=DOMAINS):
    domains = {d: f"Handles {desc}." for d, desc in domain_text.items()}
    domain = pick(request, domains)
    tools = {f"{domain}.{t}": desc for t, desc in TOOLS.get(domain, {}).items()}
    return pick(request, tools), 2, tokens(domains) + tokens(tools)
```

```text
Tool choice with 24 tools (word-overlap stand-in)
  one agent, all tools                     19/24 right, 24 calls, ~335 tokens of options per request
  router (vague domains) + specialist      15/24 right, 48 calls, ~153 tokens of options per request
  router (specific domains) + specialist   20/24 right, 48 calls, ~194 tokens of options per request
```

用模糊的领域描述进行拆分让情况**变糟了**：路由器把五个请求发给了错误的专家，而任何专家都无法从中恢复。当领域描述使用请求实际使用的词汇（如 `INC-311` 这样的 ID、「报告一个 bug」这样的动词）时，路由修复了跨领域混淆，并以两倍调用量比单智能体多答对一个请求。

### 第 3 步：阅读错误样本

```text
  one agent misses:
    'Open document DOC-88': picked docs.search, wanted docs.get
    'Fix a typo in the travel policy document': picked docs.search, wanted docs.update
    'Which incidents are still open?': picked tickets.create, wanted tickets.list_open
    'Show event EVT-3': picked calendar.search, wanted calendar.get
    'Set up a meeting with Ana and Ben on Friday': picked crm.log_call, wanted calendar.create
```

```text
  specific router misses:
    'Open document DOC-88': picked docs.search, wanted docs.get
    'Fix a typo in the travel policy document': picked docs.search, wanted docs.update
    'Which incidents are still open?': picked docs.search, wanted tickets.list_open
    'Show event EVT-3': picked calendar.search, wanted calendar.get
```

单智能体的错误中只有一个跨了领域（「安排会议」跑到了 CRM 的 `log_call`）。其余都是同一领域内的 `get` 与 `search` 之争：这是工具描述的问题，拆分无法解决。「按 id 获取文档」从未说过「打开」。改进描述后两种设计都会改善，且不增加调用。

### 第 4 步：上下文压力

三条独立的研究线索各自产生几千 token 的工具结果。

```text
Context: three research threads (16000-token window)
  one agent holds every result:   peak 31100 tokens (over the window)
  worker 'pricing':       peak 10100 tokens
  worker 'security':      peak 9100 tokens
  worker 'integrations':  peak 11900 tokens
  lead agent reads 3 summaries:   1200 tokens
  tokens read over all model calls: one agent 166600, split 71600
  (each call re-reads its own context; workers never re-read each other's results)
```

每次模型调用都会重新读取整个上下文，所以一个智能体在研究集成时还要为定价页面再付一次钱。独立的窗口避免了这一点，主智能体只读取三份各 400 token 的摘要。不要过度解读总数：实践中，智能体团队完成的工作比单个智能体更多（更多搜索、更多检查）。Anthropic 报告其多智能体研究系统消耗的 token 约为聊天的 15 倍，而单智能体约为 4 倍。拆分节省的是单位工作的 token，然后通常会做更多工作。

### 第 5 步：决策

```python
def assess(t, tool_limit=12, window=WINDOW):
    if t["separate_permissions"]: ...   # isolate
    if t["independent_parts"] > 1 and t["context_tokens"] > window: ...   # orchestrator-worker
    if t["tools"] > tool_limit: ...     # route to specialists, or select tools per task
    if t["context_tokens"] > window and t["independent_parts"] == 1: ...  # compress, don't split
```

```text
Decisions
  Answer a question about the expense policy
    -> one agent: fits one agent: small tool set, one window
  Triage a support inbox using tickets, docs and CRM (24 tools)
    -> multi-agent: 24 tools > 12: route to specialists (or select tools per task)
  Research 3 vendors on pricing, security and integrations
    -> multi-agent: 3 independent parts and 34000 tokens > 16000 window: orchestrator-worker
  Read untrusted emails and also send payments
    -> multi-agent: parts need different trust levels: isolate them (reader without side-effect tools)
  Refactor one function and run its tests
    -> one agent: fits one agent: small tool set, one window
```

阈值（12 个工具、16000 token 的窗口）只是占位符。请根据自己的追踪记录（traces）来设定：选择错误开始上升的工具数量，以及你的模型的有效窗口。

### 运行测试

```bash
python3 -m unittest -v
```

### 试试真实模型

```bash
export AGENT_BASE_URL=http://localhost:11434/v1
export AGENT_MODEL=llama3.2
python3 main.py --live
```

真实运行会进行 72 次模型调用（24 次单智能体选择和 48 次路由选择）。对比真实模型混淆的请求与替代品（stand-in）的错误样本。

## 使用它

| 模式 | 解决的问题 | 课程 |
|---------|-----------|--------|
| 编排器—工作器（Orchestrator–worker） | 上下文过载、并行的独立工作 | 8.2 |
| 交接（Handoffs） | 按领域划分的工具过载；在专家之间流转的对话 | 8.3 |
| 监督器层级 | 专家众多，多到一个路由器管不过来 | 8.4 |
| 共享黑板（Shared blackboard） | 多位专家共同贡献于一幅不断演进的图景 | 8.5 |
| 辩论与评判 | 用第二个独立上下文检查工作 | 8.6 |
| 读取者／执行者拆分 | 信任隔离 | 阶段 12 |

## 交付它

`outputs/skill-should-i-split-my-agent.md` 是一项技能，用于判断一个智能体是否应该拆成多个：它从追踪记录中测量工具选择错误和上下文增长，优先尝试单智能体修复方案，在拆分合理时指出压力和模式，并估算额外的调用。

## 练习

1. **简单。** 重写四条 `get` 描述，使其提到「打开」和「显示」。每种设计各有多少错误消失？
2. **中等。** 增加第五个领域（`hr`），使用相同的四个动词。画出工具数量从 6 增长到 30 时单智能体准确率的变化曲线。
3. **中等。** 修改 `tokens_read`，使主智能体进行三次调用（规划、检查、写作），每个工作器重新读取一份 2000 token 的共享背景。盈亏平衡点在哪里？
4. **困难。** 用小模型和大模型分别运行 `--live`。路由器对小模型的帮助是否大于大模型？结合错误样本解释原因。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 工具过载 | 「工具太多了」 | 随相似工具数量增长的选择错误和上下文成本 |
| 上下文过载 | 「上下文腐坏（context rot）」 | 在一个窗口中，较早的材料挤占或干扰后期工作 |
| 路由器 | 「分诊智能体（triage agent）」 | 决定由哪个专家处理请求的一步；其错误无法在下游恢复 |
| 专家 | 「子智能体（sub-agent）」 | 拥有狭窄工具集和面向单一领域指令的智能体 |
| 信任隔离 | 「隔离（isolation）」 | 让不可信输入远离持有危险工具的上下文 |

## 延伸阅读

- [Anthropic，我们如何构建多智能体研究系统（2025）](https://www.anthropic.com/engineering/multi-agent-research-system)
- [Anthropic，构建有效的智能体（2024）](https://www.anthropic.com/engineering/building-effective-agents)
- [Cognition，不要构建多智能体（2025）](https://cognition.ai/blog/dont-build-multi-agents)
- [Cemri 等，为什么多智能体 LLM 系统会失败？（2025）](https://arxiv.org/abs/2503.13657)
- [OpenAI，构建智能体实用指南（2025）](https://cdn.openai.com/business-guides-and-resources/a-practical-guide-to-building-agents.pdf)
