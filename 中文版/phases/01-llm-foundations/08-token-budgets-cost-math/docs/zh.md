# Token 预算与成本计算

> 价格是 token 数乘以费率，延迟是 token 数除以速度，而 Agent 会把两者都乘以步骤数。先算好账再选模型，不要等账单来了才算。

**Type:** 实践
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 1 · 第 1、2 课
**Time:** 约 35 分钟

## 学习目标

- 计算一次调用的成本，区分输入、输出和缓存输入。
- 计算多步骤 Agent 运行的成本，以及前缀缓存能省下多少。
- 测量模型的预填充（prefill）和解码（decode）速度，拟合延迟模型并检验其预测。
- 根据延迟截止时间选择 `max_tokens`，而不是靠猜。

## 问题

「这个模型每百万 token 只要 3 美元」听起来很便宜。然后 Agent 跑了八步，每一步都重新发送 3,000 token 的系统提示词和工具列表，再加上不断增长的历史，一次「便宜」的运行就花了 13 美分。每天跑一千次，一个月就是 4,000 美元。

时间也是一样。一个本地模型「每秒能做 20 个 token」听起来很快，直到一个 3,000 token 的提示词要花 13 秒读完，第一个输出 token 才出现。

阶段 3 · 第 11 课在运行中的 Agent 里强制执行预算。本课做的是更靠前的规划算术：这会花多少钱、要多久，以及哪些旋钮会改变这些数字。

## 概念

### 成本

| 部分 | 典型费率 | 说明 |
|------|--------------|------|
| 输入 token | 1× | 你发送的一切：系统、工具、历史、工具结果 |
| 输出 token | 输入的 3–5× | 数量更少，但通常占单次调用成本的大头 |
| 缓存输入 | 约输入的 0.1×（视情况而定） | 服务商最近处理过的前缀 |

`cost = (fresh_input × input_rate + cached_input × cached_rate + output × output_rate) / 1,000,000`

### Agent 运行

第 *n* 步会重新发送第 1 步到第 *n − 1* 步的所有内容。如果历史每步增长 *k* 个 token，那么 *N* 步的总输入大约是 `N × fixed + k × N²/2`。步骤数翻倍，成本大约变成三到四倍。

**前缀缓存**特别适合 Agent：每一步的提示词都以上一步的完整提示词开头。如果服务商缓存了它，只有新 token 按全价计费。

### 延迟

| 阶段 | 速度 | 成本驱动因素 |
|-------|-------|-------------|
| 预填充 | 每秒数百到数千 token | 输入长度 |
| 解码 | 每秒几十到一百 token | 输出长度 |
| 开销 | 固定 | 网络、排队、调度、模型加载 |

`latency ≈ overhead + input / prefill_speed + output / decode_speed`。解码每 token 更慢，但输入通常大得多。

## 动手构建

```bash
cd code
python3 main.py
```

```text
one call, 2,000 in / 500 out, 'large' example rates: $0.0135  (output is 56% of it)

an 8-step agent run: input per step [2850, 3450, 4050, 4650, 5250, 5850, 6450, 7050]
  total input 39,600 tokens, output 960
  small: $0.0111 per run, $0.0028 with prefix caching (74% less); 1,000 runs/day for 30 days: $333 vs $85
  large: $0.1332 per run, $0.0340 with prefix caching (74% less); 1,000 runs/day for 30 days: $3,996 vs $1,019
   4 steps: $0.052 per run (large, no caching)
   8 steps: $0.133 per run (large, no caching)
  16 steps: $0.382 per run (large, no caching)
  32 steps: $1.224 per run (large, no caching)
```

**这些价格是编造的示例费率**，只是为了让算术具体化。请换成你的服务商当前的价格。

1. **单次调用中输出占主导**：500 个输出 token 比 2,000 个输入 token 还贵。
2. **Agent 运行中输入占主导**：39,600 个输入 token 对 960 个输出 token。
3. **步骤数翻倍，成本接近三倍**（8 → 16 步：$0.13 → $0.38），32 步的成本是 4 步的 23 倍。
4. **前缀缓存在这次运行中省了 74%**，因为几乎每个输入 token 都是上一步提示词的重复。

### 第 1 步：`Price.cost`

新输入、缓存输入和输出，各自按自己的费率计费。如果模型没有缓存费率，缓存 token 按普通输入计费。

### 第 2 步：`run_tokens` 与 `run_cost`

`RunShape` 描述一个 Agent：步骤数、系统提示词、工具、任务、每步往历史里加什么，以及每步写什么。`run_tokens` 列出每一步的输入、输出，以及与上一步提示词相同（因而可缓存）的部分。第一步没有任何缓存。

### 第 3 步：测量速度

```bash
python3 main.py --live      # llama3.2 on Ollama, four prompt sizes
```

Ollama 分别报告每个阶段的耗时（`prompt_eval_duration`、`eval_duration`、`total_duration`），所以预填充和解码可以直接测量。每个提示词以不同的标签开头，这样服务器的提示词缓存（第 3 课）就无法跳过预填充。

```text
 input output prefill s decode s total s
    86     50      0.42     2.76    3.78
   436     55      1.83     2.61    5.04
  1236     64      6.51     3.71   11.33
  2436     57     12.44     3.58   16.83

fitted: prefill 198 tok/s, decode 17.9 tok/s, overhead 0.78 s
new request: 1836 in / 58 out -> predicted 13.31 s, measured 11.86 s
max_tokens that fits a  5 s deadline after a 3,000-token prompt: 0
max_tokens that fits a 15 s deadline after a 3,000-token prompt: 0
max_tokens that fits a 30 s deadline after a 3,000-token prompt: 251
```

1. **预填充时间随输入增长，并主导长提示词。** 在 2,436 个输入 token 时，读提示词花了 12.4 秒；写 57 个 token 花了 3.6 秒。
2. **模型对新请求的预测相当不错。** 在这条命令的三次运行中，对同一个新请求的预测误差分别是 −1%、−8% 和 +12%（预测对实测）。足够用于规划，但不是保证。
3. **速度在多次运行和不同日期之间变化。** 同一台机器上拟合出的预填充速度在 198 到 235 tok/s 之间，解码在 18 到 22 tok/s 之间，而阶段 0 · 第 3 课在另一天测得的解码速度是 37 tok/s。要在你实际会用的硬件和负载上测量。
4. **有些截止时间根本不可能。** 在这里，3,000 token 的提示词不可能在 5 秒甚至 15 秒内得到回答：光预填充就要约 15 秒。没有任何 `max_tokens` 设置能解决；只有更短的提示词、提示词缓存或更快的硬件才行。

测量时我们还发现另一件事：**改变 `num_ctx` 会重新加载模型**。在 2,048、8,192 和 4,096 之间交替，每次都要花 1.5–2.6 秒的 `load_duration`。每个模型选定一个上下文大小并保持不变。

### 第 4 步：`max_tokens_for`

它把延迟模型反过来用：用总时间减去开销和预填充，再乘以解码速度。用它根据面向用户的截止时间设置 `max_tokens`，并看出截止时间何时根本无法满足。

### 运行测试

```bash
python3 -m unittest -v test_main
```

七个测试：有无缓存费率时的调用成本、历史增长和每步可缓存 token、成本增长快于步骤数、长运行从缓存中获益更多、月度推算、延迟拟合与预测，以及截止时间。

## 应用

| 服务商 / 工具 | 成本与延迟特性 |
|-----------------|---------------------------|
| Anthropic | 用 `cache_control` 断点做提示词缓存；usage 报告缓存读写；批处理 API 打折 |
| OpenAI | 对长前缀自动做提示词缓存（usage 中的 `cached_tokens`）；Batch API；`service_tier` |
| Google Gemini | 隐式和显式上下文缓存 |
| Ollama / vLLM | 服务端前缀（KV）缓存；`keep_alive` 避免重新加载；Ollama 响应中有各阶段耗时 |
| LiteLLM | 内置模型价格表和 `completion_cost()` |

各家的缓存规则不同：最小前缀长度、缓存条目存活多久，以及什么会让它失效（改动工具定义往往会）。把稳定的部分（系统提示词、工具）放在提示词开头，并且在运行中途绝不要改动它们。

## 交付

`outputs/skill-cost-latency-estimate.md` 是一个技能（skill），在 Agent 设计成型之前估算其成本和延迟：每步 token、有缓存和无缓存的运行成本、月度推算、实测速度，以及哪些截止时间是可实现的。

## 练习

1. **简单。** 把你使用的两个模型的真实当前价格放进 `EXAMPLE`，比较一次运行的成本。
2. **中等。** 给 `RunShape` 加一个「每 4 步摘要历史」选项（历史缩减到 300 token）。它与前缀缓存如何相互作用？
3. **中等。** 在输出长度为 50、200 和 800 token 时测量解码速度。它是恒定的吗？
4. **困难。** 把同一个 2,000 token 的前缀发给 Ollama 两次，结尾不同。第二次 `prompt_eval_count` 和预填充时间下降了多少？把它加进延迟模型。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 预填充（Prefill） | 「处理提示词」 | 在第一个输出 token 之前计算所有输入 token |
| 解码（Decode） | 「生成速度」 | 一个一个地产生输出 token |
| 首 token 时间 | 「延迟」 | 开销加预填充：输出开始之前要等多久 |
| 前缀缓存 | 「提示词缓存」 | 复用最近见过的前缀的计算，通常按折扣计费 |
| 单位经济性 | 「每次运行成本」 | 一次 Agent 运行花多少钱，再乘到真实规模上 |

## 延伸阅读

- [Anthropic，Prompt caching](https://docs.anthropic.com/en/docs/build-with-claude/prompt-caching)
- [OpenAI，Prompt caching](https://platform.openai.com/docs/guides/prompt-caching)
- [OpenAI，Latency optimization](https://platform.openai.com/docs/guides/latency-optimization)
- [Ollama API，Response fields and durations](https://github.com/ollama/ollama/blob/main/docs/api.md#response)
