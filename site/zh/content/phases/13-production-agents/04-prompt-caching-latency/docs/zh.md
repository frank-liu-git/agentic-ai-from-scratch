# 提示词缓存与延迟（Prompt Caching & Latency）

> 智能体在每一步发送的提示词几乎相同。把永不变化的东西放前面，把总在变化的东西放后面，提供方就能跳过重新读取其中大部分内容。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 1 · Token 与上下文窗口（Tokens and the context window）；阶段 4 · 上下文压缩（Context compaction）
**Time:** 约 45 分钟

## 学习目标（Learning Objectives）

- 解释前缀缓存：为什么它奖励开头在每次调用间完全相同的提示词，以及什么会破坏它。
- 在一个模拟提供方上比较同一智能体提示词的三种布局：从缓存服务的输入 token、成本和首 token 时间。
- 识别智能体代码中的缓存破坏者：顶部的时间戳、不稳定的工具顺序、对早期历史的编辑。
- 用并行工具调用和只读工具结果缓存降低智能体延迟，并用真实时间衡量。

## 问题（The Problem）

一个智能体有 1,500 token 的系统提示词和 2,000 token 的工具 schema，它在每一步都把两者发送出去。到第 8 步，历史又增加了几千 token。每次提示词的大部分都与前一次相同，然而如果不复用任何东西，你要为全部内容付费，并等待全部内容被处理，重复八次。

托管提供方提供**提示词缓存（prompt caching）**：如果提示词的开头与他们最近处理过的一个匹配，他们就复用那部分工作，对这些 token 打折计费，并更早开始回答。问题在于"开头"这个词。顶部一个变化的值，比如系统提示词里的 `Current time: 10:03:41`，会让从那一点往后的每个提示词都变成全新的。

然后是等待。模型在一轮中要求三次独立查询，而循环一个接一个地运行它们。

## 概念（The Concept）

### 前缀缓存的行为（How prefix caching behaves）

各提供方的实现和定价不同，所以要查你所用的那家。共同的规律是：

| 属性 | 典型行为 | 在模拟器中 |
|----------|-------------------|------------------|
| 复用什么 | 之前见过的最长**前缀** | 相同 |
| 粒度 | token 块，达到最小长度之后 | 128-token 块，最小 1,024 token |
| 价格 | 缓存的输入 token 打折 | 正常输入的 10% |
| 延迟 | 首 token 前要处理的输入更少 | TTFT = 150 ms + 每 1,000 个未缓存 token 120 ms |
| 生命周期 | 数分钟，使用时刷新 | 永久（演示很短） |
| 显式还是自动 | 有些提供方自动缓存；有些需要你标记缓存断点 | 自动 |

模拟器的数字是说明性的单位。它们展示的是布局的*相对*效果，而不是任何一家的价格。

### 布局规则（Layout rules）

| 要做 | 不要做 |
|----|-------|
| 系统提示词，然后工具 schema，然后历史，然后任何动态内容 | 把日期、用户名或请求 id 放进系统提示词 |
| 以固定顺序序列化工具（`sort_keys=True`） | 从 set 或插件扫描构建工具列表 |
| 只向历史追加 | 重写或脱敏早期消息（如果可以避免） |
| 少压缩，大步压缩 | 每一步都重新总结一点：每次都会移动缓存边界 |

### 延迟（Latency）

| 手段 | 节省 |
|-------|-------|
| 前缀缓存 | 处理输入的时间（TTFT） |
| 并行独立工具调用 | 工具时间之和 → 最慢的那个 |
| 只读工具结果缓存（带 TTL） | 重复时省掉整个工具调用 |
| 简单步骤用更小的模型（第 6 课） | 生成时间和成本 |
| 流式传输（阶段 14） | 不是总时间，而是用户看到内容前的时间 |

## 动手构建（Build It）

```bash
cd code
python3 main.py
```

### 第 1 步：一个缓存前缀的提供方（Step 1: a provider that caches prefixes）

```python
for n in range(1, toks // BLOCK + 1):               # longest seen prefix, block by block
    if hash(prompt[: n * chars_per_block]) in self.seen:
        cached = n * BLOCK
    else:
        break
```

### 第 2 步：同一个提示词的三种布局（Step 2: three layouts of one prompt）

```python
"timestamp first":     [now, SYSTEM, tools_sorted, history]
"unstable tool order": [SYSTEM, tools_shuffled, history, now]
"stable prefix":       [SYSTEM, tools_sorted, history, now]
```

每种布局包含完全相同的文本。只有顺序不同。

### 输出（Output）

```text
PART 1: one 8-step agent run, three prompt layouts (simulated provider, illustrative units)

  layout                 prompt tok cached tok hit rate    cost  sum TTFT
  timestamp first            19,848          0       0%   21.77    3582ms
  unstable tool order        19,848      7,424      37%   15.09    2691ms
  stable prefix              19,848     16,256      82%    7.14    1631ms

  editing one early tool result at step 7 (e.g. redaction or compaction): cached 1,792 of 2,934 tokens; everything after the edit is a miss
```

同样的 token、同样的智能体，成本约三分之一、等待约一半，只因为移动了一行。不稳定的工具顺序仍得到 37%，因为某些洗牌碰巧重复了之前的某个顺序。在真实插件系统中，顺序可能在每次部署、甚至每次调用时改变。

```text
PART 2: three independent tool calls the model asked for in one turn (real time)

  in series:   1.01s  (the sum)
  in parallel: 0.46s  (the slowest one)
  read-only result cache: first call 0.45s, repeat within TTL 0.01ms
```

只缓存只读工具的结果，并给缓存一个 TTL。缓存 `refund` 会是一个 bug。

### 运行测试（Run the tests）

```bash
python3 -m unittest -v
```

## 实际应用（Use It）

| 提供方特性 | 文档里要查什么 |
|------------------|-----------------------------|
| Anthropic 提示词缓存 | 显式 `cache_control` 断点、最小长度、缓存生命周期、读取和写入定价 |
| OpenAI 提示词缓存 | 超过最小长度后自动；usage 对象中的 `cached_tokens` |
| Google Gemini 上下文缓存 | 隐式和显式缓存、存储定价 |
| 自托管（vLLM） | 服务器上的自动前缀缓存 |

无论用哪家，都从每个响应的 usage 字段读取缓存 token 数，并把每个智能体的命中率作为指标跟踪。突然下降意味着有人改了提示词布局。

## 交付（Ship It）

`outputs/skill-prompt-cache-audit.md` 是一个技能，用真实响应中的缓存 token 数审查智能体的提示词组装中的缓存破坏者和串行等待。

## 练习（Exercises）

1. **简单。** 添加第四种布局，把用户名放进系统提示词。它在其他三种之间处于什么位置？
2. **中等。** 模拟每 3 步压缩一次（阶段 4），衡量它因丢失缓存命中而付出的成本。然后改为每 6 步压缩一次。哪种总体更便宜？
3. **中等。** 在阶段 15 的框架中运行第 2 部分的并行工具：修改 `Agent._act`，让一条回复中的独立调用在线程池中运行。hook 调用的顺序会怎样？
4. **困难。** 用一个会报告缓存 token 的真实提供方。把"timestamp first"和"stable prefix"布局各发送五次，把报告的缓存 token 和延迟与模拟器的预测对比。

## 关键术语（Key Terms）

| 术语 | 人们常说 | 实际含义 |
|------|-----------------|------------------------|
| 前缀缓存（Prefix caching） | "提示词缓存" | 复用提供方对最近见过的提示词开头所做的工作 |
| 缓存命中率（Cache hit rate） | "缓存了多少" | 缓存输入 token ÷ 总输入 token |
| 缓存破坏者（Cache-breaker） | "缓存为什么停了" | 提示词前部的改动，使后面每个 token 都未命中 |
| TTFT | "延迟" | 首 token 时间：响应多久开始 |
| 结果缓存（Result cache） | "记忆化（Memoisation）" | 在 TTL 内复用只读工具的较早结果 |

## 延伸阅读（Further Reading）

- [Anthropic，提示词缓存（Prompt caching）](https://docs.anthropic.com/en/docs/build-with-claude/prompt-caching)
- [OpenAI，提示词缓存（Prompt caching）](https://platform.openai.com/docs/guides/prompt-caching)
- [Google，用 Gemini API 做上下文缓存（Context caching with the Gemini API）](https://ai.google.dev/gemini-api/docs/caching)
- [vLLM，自动前缀缓存（Automatic prefix caching）](https://docs.vllm.ai/en/latest/features/automatic_prefix_caching.html)
