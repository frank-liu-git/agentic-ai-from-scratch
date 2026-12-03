# 成本与步数预算

> 每一步都会重新发送整段历史。给它计数、设上限，并在上限*之前*而不是之后警告模型。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 3 · 第 1、3 课；阶段 0 · 第 3 课
**Time:** 约 35 分钟

## 学习目标

- 解释为什么智能体的输入 token 随每一步增长，以及为什么一次运行的总成本大致随其长度的平方增长。
- 实现一个带多个限制的预算（步数、输入 token、输出 token、美元、秒），并记录一张每步成本表。
- 当预算快用完时警告模型，让它收尾，而不是被硬切断。
- 测量真实的 token 数，并通过裁剪臃肿的观察来削减它们。

## 问题所在

第 3 课限制的是*步数*。步数只是一个代理指标。你真正付钱买的是 token，而每步的 token 并不恒定：每次模型调用都会重新发送系统提示词、任务、每条早先的回复和每个工具结果。一个返回 4,000 字符报告的工具，会让**之后的每一步**都贵 1,000 个 token。

所以十步的运行成本不是一步运行的十倍。历史在增长，它更接近五十倍。而步数上限 10 完全不能说明这 10 步是花了几分之一美分还是好几美元。

## 核心概念

### 为什么总量呈二次增长

如果每步大约给历史增加 *k* 个 token，第 *n* 步大约发送 *n·k* 个输入 token，而一次 *N* 步的运行总共发送 *k·(1 + 2 + … + N) ≈ k·N²/2*。

| 步数 | 每步输入 token（k = 500） | 累计输入 |
|-------|--------------------------------|------------------|
| 1 | 500 | 500 |
| 5 | 2,500 | 7,500 |
| 10 | 5,000 | 27,500 |
| 20 | 10,000 | 105,000 |

步数翻倍，输入 token 大致变成四倍。这就是为什么长智能体运行会突然变贵，以及为什么一个啰嗦的工具能主导整张账单。

### 预算是多个限制

| 限制 | 防止 |
|-------|------------------|
| `max_steps` | 循环（第 3 课） |
| `max_input_tokens` | 历史增长、巨大的观察 |
| `max_output_tokens` | 啰嗦的回复 |
| `max_usd` | 真实账单（token × 价格） |
| `max_seconds` | 慢工具、慢模型、用户等待 |

无论哪个限制先被触及，运行都会停止，停止原因会点名它：`budget:input_tokens`。

### 三个杠杆

1. **提前警告。** 在任一限制的 80% 处，告诉模型：「用你已有的信息收尾；最多再调用一次工具。」知道预算快用完的模型可以收尾，而不是被切断。
2. **裁剪观察。** 保留长工具输出的头部和尾部，并说明裁掉了多少。
3. **缓存前缀。** 服务方对重复的提示词前缀给予折扣（prompt caching）。它不会缩小 token，但会降低它们的价格。第 13 阶段会讲到。

## 动手构建

```bash
cd code
python3 main.py
```

脚本化运行先取一份长销售报告，然后基于它计算。这里的 token 数是估算值（字符数 ÷ 4）：

```text
full observations: final_answer, 3 steps
  step   input  output   cum input      usd
     1     170      39         170  0.00009
     2    1018      43        1188  0.00031
     3    1082      24        2270  0.00030
  total input 2270, output 106, $0.00070 at example-small rates

observations trimmed to 600 chars: final_answer, 3 steps
  step   input  output   cum input      usd
     1     170      39         170  0.00009
     2     392      43         562  0.00015
     3     457      24        1019  0.00014
  total input 1019, output 106, $0.00039 at example-small rates
```

报告在第 1 步只取了一次。它的成本出现在**之后每一步**里。

### 第 1 步：价格是配置

`PRICES_PER_MILLION` 保存每百万 token 的 `(input, output)` 美元价格。`example-*` 价格只是算术用的占位符，**不是任何服务方的真实价格**。从你的服务方定价页复制当前价格。本地模型每 token 花 $0，你付出的则是硬件和时间。

### 第 2 步：`Budget`

`charge(usage)` 加上一步的 `prompt_tokens` 和 `completion_tokens`（每个与 OpenAI 兼容的 API 都返回的字段），计算其成本，并在成本表中追加一行。`exceeded()` 返回第一个达到或超过 100% 的限制。`warning()` 在最接近耗尽的限制越过 `warn_at` 后，返回一条通知。

### 第 3 步：计量循环

每次模型调用前：如果有任何限制被突破就停止；否则，如果该发警告且还没发过，就把它作为 user 消息追加。每次调用后：计量 usage。工具结果经过 `trim_observation(text, max_chars)`，它从头部保留四分之三的预算、从尾部保留四分之一，中间插入 `[... N characters trimmed ...]` 标记。报告把关键事实放在顶部，所以裁剪会保留它。练习 3 问如果不这样会怎样。

### 第 4 步：测量真实 token 数

估算只是估算。`--measure` 把脚本化记录重放到真实端点，并读取每一步真实的 `usage.prompt_tokens`：

```bash
python3 main.py --measure       # llama3.2 via Ollama
```

```text
full observations: real prompt tokens per step from llama3.2 (estimate in brackets)
  step 1:    222 (170)
  step 2:   1240 (1018)
  step 3:   1275 (1082)
  total: 2737 (2270)

trimmed to 600 chars: real prompt tokens per step from llama3.2 (estimate in brackets)
  step 1:    222 (170)
  step 2:    337 (392)
  step 3:    372 (457)
  total: 931 (1019)
```

裁剪把真实总量削减了 **66%**（2,737 → 931）。÷4 的估算偏差为 17–30%，两个方向都有：它低估了完整报告（数字和短行的 token 很密集），高估了裁剪后的版本。估算用于粗略规划；预算要用 `usage`。

### 第 5 步：真实数字里的一个意外

实时运行智能体（`--live`）得到：

```text
  step   input  output   cum input
     1     222      30         222
     2     142      45         364
```

第 2 步报告的输入 token 比第 1 步**少**，尽管它的历史更长。原因在模型的聊天模板里（`ollama show llama3.2 --template`）：

```text
{{- if and $.Tools $last }}
Given the following functions, please respond with a JSON for a function call ...
{{ range $.Tools }}{{- . }}{{ end }}
```

`llama3.2` 的模板只把工具定义插入**最后一条 user 消息**。一旦最后一条消息是工具结果，工具连同它们的 token 就从提示词里消失了。同一个模板很可能解释了前面几课的一个模式：在第 5 课和第 12 课，`llama3.2` 几乎从不做第二次工具调用。在它的第一次调用之后，就不再向它展示任何工具了。

一个奇怪数字带来两条教训。token 数取决于聊天模板，而不只是你的消息，所以要测量而不是假设。而且模板会在运行中悄悄改变模型看到的东西。

（实时运行还展示了一个熟悉的失败：第 1 步用表达式 `total_revenue + (Q2_revenue ...)` 调用 `calculator`，那是它从没查过的变量名。出错后，它向用户要那些数字。）

### 运行测试

```bash
python3 -m unittest -v test_main
```

十一个测试：成本算术、跨步骤的历史增长、裁剪（节省和保留关键事实）、每个预算限制（token、美元、假时钟下的秒）、单次的 80% 警告、缺失的 `usage`，以及计算器安全。

## 实际应用

| 工具 | 预算特性 |
|------|----------------|
| OpenAI Agents SDK | `max_turns`；每次响应上的 usage |
| LangGraph | `recursion_limit`；通过回调或 LangSmith 跟踪 token |
| LiteLLM | 每个 key 或用户的 `max_budget`、内置模型价格表、`completion_cost()` |
| Langfuse / LangSmith / Phoenix | 按 trace 和 span 计成本，来自 token usage 和价格表 |
| Anthropic / OpenAI prompt caching | 对重复前缀折扣；查看 `usage` 中的缓存 token 字段 |

## 交付成果

`outputs/skill-agent-budget.md` 是一份给智能体循环添加多限制预算的技能：它逐步计量 `usage`，打印成本表，发送提前警告，裁剪长观察，并加入假时钟测试。

## 练习

1. **简单。** 给 `Budget` 添加一个 `max_tool_calls` 限制。它应该产生什么停止原因？
2. **中等。** 把报告的关键事实移到文档中间。带裁剪运行。模型现在答什么？设计一种保留与任务关键词匹配行的裁剪策略。
3. **中等。** 不在工具调用时裁剪，而是在历史中保留完整观察，但把超过 2 步的观察替换成一行摘要。用 `--measure` 比较总量。
4. **困难。** 对一个 15 步的脚本化运行，把累计输入 token 对步数作图，并拟合 `a·n²`。这个二次模型有多接近？

## 关键术语

| 术语 | 人们怎么说 | 它实际的含义 |
|------|-----------------|------------------------|
| 输入 token（Input tokens） | 「提示词大小」 | 一次调用发送的一切：system、历史、工具结果、工具定义 |
| 上下文增长（Context growth） | 「历史变长了」 | 每一步都增加之后每一步必须重新发送的内容 |
| 预算（Budget） | 「限制」 | 对步数、token、美元和时间的上限；第一个被触及的会停止运行 |
| 观察裁剪（Observation trimming） | 「截断」 | 在工具输出进入历史前缩短它，并带一个标记 |
| 聊天模板（Chat template） | 「提示词格式」 | 模型把消息和工具变成一个 token 序列的配方 |

## 延伸阅读

- [OpenAI，Prompt caching](https://platform.openai.com/docs/guides/prompt-caching)
- [Anthropic，Prompt caching](https://docs.anthropic.com/en/docs/build-with-claude/prompt-caching)
- [Ollama，Modelfile `TEMPLATE` 参考](https://github.com/ollama/ollama/blob/main/docs/modelfile.md#template)
- [LiteLLM，预算与支出跟踪](https://docs.litellm.ai/docs/proxy/users)
