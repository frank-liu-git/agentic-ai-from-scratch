# 面向 Agent 工作的模型选型

> 不要根据排行榜选模型。先排除做不了这件事的，再在形如你真实任务的题目上给其余模型打分，并把权重作为一项决定写下来。

**Type:** 实践
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 1 · 第 1–8 课
**Time:** 约 40 分钟

## 学习目标

- 把硬性要求（能力、上下文、延迟、成本）与打分项分开，先筛选再打分。
- 构建形如 Agent 工作的小型探查任务：工具调用、多步骤工具使用、结构化抽取、遵循指令。
- 用明确的权重给候选模型排名，并观察权重或预算的变化如何改变赢家。
- 识别一套太简单、无法区分模型的探查题。

## 问题

基准测试在通用任务上给模型排名，而你的 Agent 不做通用任务。它执行的是*你的*工具调用，基于*你的* Schema，受*你的*延迟和预算约束。一个模型可以高居榜首，却无法连续调用两次工具。一个小型本地模型也许完全够你用来做路由，但对规划而言太弱。

模型选择也是最晚改动代价最高的决定：提示词、Schema 和评测都会围绕某个模型的怪癖做调优。所以它值得有一个小型、可重复的流程，而不是靠猜。

## 概念

### 先要求，再打分，再加权

| 阶段 | 问题 | 示例 |
|-------|----------|---------|
| 筛选 | 它到底能不能做这件事？ | 支持工具调用；上下文 ≥ 8K；延迟中位数 ≤ 10 秒；成本 ≤ 每次运行 $0.05 |
| 打分 | 在类似我们的任务上做得有多好？ | 工具调用 3/3、多步骤 0/3、JSON 3/3、格式 3/3 |
| 加权 | 这里什么最重要？ | 多步骤 30%、工具调用 30%、JSON 20%、格式 20% |

一项要求不通过就是最终结论。任何分数都弥补不了一个不能调用工具、放不下你的提示词、或者成本超出预算十倍的模型。

### 形如 Agent 工作的探查题

| 探查题 | 检查什么 | 为什么重要 |
|-------|--------|----------------|
| 工具调用 | 用正确的参数调用正确的工具，且是原生调用 | Agent 的基本动作 |
| 多步骤 | 拿到一个工具结果后，发起*下一次*调用 | 大多数 Agent 任务需要多个步骤（阶段 3） |
| JSON | 在 JSON 模式下从文本中抽取确切的字段 | 抽取与路由（第 6–7 课） |
| 格式 | 遵循精确的输出指令 | 契约（第 5 课） |

## 动手构建

```bash
cd code
python3 main.py
```

```text
default requirements and weights
  big-hosted       0.963
  small-hosted     0.871
  local-3b         0.644
  local-vision-1b  OUT: lacks tools; context 2,048 < 8,192

budget cap $0.01/run
  small-hosted     0.871
  local-3b         0.644
  big-hosted       OUT: $0.042 > $0.01 per run
  local-vision-1b  OUT: lacks tools; context 2,048 < 8,192

single-call tasks only (no multi_step weight)
  big-hosted       0.97
  small-hosted     0.892
  local-3b         0.854
  local-vision-1b  OUT: lacks tools; context 2,048 < 8,192
```

四个候选模型及其分数是**说明性示例**，不是测量结果。它们展示了机制：预算上限淘汰了最高分；一个没有多步骤工作的 Agent 缩小了小型本地模型与托管模型之间的差距。

### 第 1 步：`Requirements` 与 `screen`

能力缺失、上下文太小、太慢、太贵：每一种都会产生一条原因字符串。被筛掉的模型会带着*原因*出现在排名末尾，这样决策记录里就写明了它为什么落选。

### 第 2 步：`rank`

对测得的分数做加权平均，并对权重归一化。缺失的分数算作零：如果你没测，就得不到分。

### 第 3 步：探查每个已安装的模型

```bash
python3 main.py --live
```

它列出 Ollama 中安装的模型，从 `/api/show` 读取每个模型的能力和上下文长度，并探查所有能生成文本的模型：

```text
nomic-embed-text    137M  caps=['embedding']  skipped: not a text-generation model
moondream             1B  caps=['completion', 'vision'] context=2,048  scores={'tool_calls': 0.0, 'multi_step': 0.0, 'json': 1.0, 'instructions': 0.0}  median 0.61s
                         tools request -> HTTP 400: {"error":"registry.ollama.ai/library/moondream:latest does not support
llama3.2            3.2B  caps=['completion', 'tools'] context=131,072  scores={'tool_calls': 1.0, 'multi_step': 0.0, 'json': 1.0, 'instructions': 1.0}  median 2.21s

  llama3.2           0.7
  moondream          OUT: lacks tools; context 2,048 < 8,192
```

1. **能力元数据省时间。** 服务器知道 `nomic-embed-text` 只能做嵌入，`moondream` 不支持工具。给 moondream 发工具请求会返回 HTTP 400「does not support tools」，所以筛选在任何打分之前就淘汰了它。
2. **moondream**（一个 10 亿参数的视觉模型）仍然正确地抽取出了 JSON，但一条格式指令都没遵循。
3. **llama3.2 的多步骤得分是 0/3。** 给定「比较浦那和奥斯陆的天气」以及浦那的结果，它从未请求奥斯陆。这正是阶段 3 反复遇到的问题。第 4 课把它追溯到聊天模板：模板在工具结果之后隐藏了工具。

### 第 4 步：那套太简单的探查题

本课的初版没有多步骤探查题，llama3.2 得分 **1.0：全项满分**。而阶段 3 早就表明这个模型在大多数真实 Agent 任务上都会失败。这里的满分意味着探查题太简单，而不是模型很好。

加上唯一一个匹配真实工作负载的探查题（三个多步骤案例）后，它的总分从 1.0 降到 0.7，恰好暴露了真正重要的弱点。当所有候选模型都在你的探查题上拿到满分时，就加入更难的、从真实记录里抄来的题目，尤其是那些出过错的题目。

### 运行测试

```bash
python3 -m unittest -v test_main
```

七个测试：每一条硬性要求、通过筛选、被筛掉的模型带原因列在最后、高分不能覆盖失败的要求、权重改变差距、权重归一化，以及缺失分数算作零。

## 应用

| 来源 | 用途 |
|--------|------------|
| 服务商模型页面 | 能力、上下文窗口、价格、速率限制：用来筛选 |
| Berkeley Function Calling Leaderboard（BFCL） | 比较工具调用准确率，包括多轮 |
| τ-bench / τ²-bench | 在模拟客服领域中带工具和策略的 Agent |
| 你自己的探查题集 | 唯一能反映你真实任务的分数 |
| OpenRouter / LiteLLM | 通过一个 API 尝试多个托管模型 |

公开排行榜帮你建立候选名单。你自己的探查题来做决定。

## 交付

`outputs/skill-model-selection.md` 是一个技能（skill），为一个真实 Agent 运行这个流程：写下硬性要求，从 Agent 的真实记录中构建 10–20 个探查题，多次测量每个候选模型，并记录加权决策及每一次淘汰的原因。

## 练习

1. **简单。** 在 live 运行中加一条 2.0 秒的 `max_seconds` 要求。llama3.2 还能通过吗？
2. **中等。** 在温度 0.7 下把每个探查题运行 5 次，报告通过率而不是单次结果。
3. **中等。** 再拉一个支持工具的小型模型（例如 `ollama pull qwen2.5:3b`）并重新运行 `--live`。它会发起第二次工具调用吗？
4. **困难。** 把阶段 3 · 第 4 课的 `keep_tools_visible` 包装器加到多步骤探查题上。llama3.2 的分数变化了吗？这说明给一个模型打分和给「模型 + 你的框架」打分有什么区别？

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 硬性要求 | 「必备项」 | 无论分数多高都会排除某个模型的约束 |
| 探查题（Probe） | 「测试提示词」 | 一个带有可检查答案的小任务，形如真实工作负载 |
| 天花板效应 | 「人人都通过」 | 探查题太简单，无法区分候选模型 |
| 加权分数 | 「总体评分」 | 测得的分数与你选择并写下来的权重相结合 |
| 能力（Capabilities） | 「特性」 | 模型支持什么：补全、工具、视觉、嵌入 |

## 延伸阅读

- [Berkeley Function Calling Leaderboard](https://gorilla.cs.berkeley.edu/leaderboard.html)
- [Yao 等，*τ-bench: A Benchmark for Tool-Agent-User Interaction*（2024）](https://arxiv.org/abs/2406.12045)
- [Anthropic，Choosing a model](https://docs.anthropic.com/en/docs/about-claude/models/choosing-a-model)
- [Ollama，Show model information](https://github.com/ollama/ollama/blob/main/docs/api.md#show-model-information)
