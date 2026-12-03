# 采样：温度、top-p、确定性

> 模型会给每一个可能的下一个 token 一个概率。采样设置决定你最终拿到哪一个，而「温度 0」并不等于「确定性」。

**Type:** 实践
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 1 · 第 1、2 课
**Time:** 约 40 分钟

## 学习目标

- 实现带温度的 softmax、top-k、top-p（核采样，nucleus）以及带种子的采样，并预测每种设置如何改变分布。
- 为 Agent 工作选择采样设置：工具调用与抽取 vs. 头脑风暴。
- 测量真实模型在温度 0、更高温度以及带种子时的可重复性。
- 解释为什么温度 0 下的相同请求仍可能产生略有不同的概率。

## 问题

你的 Agent 周一通过了测试，周二同样的测试却失败了，代码没有任何改动。或者你的评测得分是 7/10，然后 5/10，然后 8/10。其中一部分来自模型的不确定性，一部分来自你选的设置，还有一部分来自服务栈，即便在温度 0 下也是如此。

如果你不知道是哪个旋钮造成了哪种波动，就没法调试 Agent。

## 概念

### 从分数到 token

在每个位置上，模型对词表中的每个 token 输出一个分数（logit）。然后：

| 步骤 | 操作 | 效果 |
|------|-----------|--------|
| 温度 *T* | 把每个分数除以 *T* | *T* < 1 使分布向最可能的 token 收窄；*T* > 1 使其变平 |
| Softmax | `exp(score) / sum(exp(scores))` | 分数变成总和为 1 的概率 |
| Top-k | 只保留概率最高的 *k* 个 token | 按固定数量砍掉长尾 |
| Top-p | 保留概率总和达到 *p* 的最小顶部集合 | 自适应地砍掉尾部：模型确定时集合很小 |
| 采样 | 按概率随机抽一个 token | 种子让抽取可重复 |

温度 0 是极限情况：总是取概率最高的 token（「贪心解码」）。

### Agent 的设置

| 任务 | 设置 | 原因 |
|------|----------|-----|
| 工具调用、JSON、抽取、分类 | 温度 0（或很低） | 只有一个正确答案；随机性只会增加错误 |
| 散文形式的最终答案 | 0.2–0.7 | 稍有变化，但仍切题 |
| 头脑风暴、候选生成 | 0.8–1.2，配合 top-p | 你想要不同的选项 |
| 评测 | 你的生产设置，多次运行 | 测量用户实际会得到什么 |

## 动手构建

```bash
cd code
python3 main.py
```

```text
next token after "The capital of Australia is"

temperature 0          entropy 0.00 bits  Canberra:1.00
temperature 0.5        entropy 0.22 bits  Canberra:0.97  Sydney:0.03
temperature 1.0        entropy 1.13 bits  Canberra:0.78  Sydney:0.13  Melbourne:0.04  a:0.02  the:0.01  located:0.01
temperature 1.5        entropy 1.83 bits  Canberra:0.60  Sydney:0.18  Melbourne:0.09  a:0.05  the:0.04  located:0.02  not:0.01
T=1, top_k 3           entropy 0.83 bits  Canberra:0.82  Sydney:0.14  Melbourne:0.05
T=1, top_p 0.9         entropy 0.59 bits  Canberra:0.86  Sydney:0.14
T=1.5, top_p 0.9       entropy 1.43 bits  Canberra:0.65  Sydney:0.20  Melbourne:0.09  a:0.06

1,000 samples each:
  T=1.0              didn't start with Canberra: 215   {' Canberra': 785, ' Sydney': 120, ' Melbourne': 48, ' a': 27}
  T=1.0, top_p 0.9   didn't start with Canberra: 146   {' Canberra': 854, ' Sydney': 146}
  T=1.5              didn't start with Canberra: 369   {' Canberra': 631, ' Sydney': 149, ' Melbourne': 81, ' a': 53}

same seed, same sequence: True
```

![采样流程（logits、除以温度、softmax、top-k 或 top-p、采样）、在温度 0、0.5、1.0、1.5 以及 top_p 0.9 下每个候选 token 的概率，以及 1,000 个样本中有多少没有以 Canberra 开头](assets/sampling.svg)

这些分数是编造的，但形态很典型：一个强势答案和一条由貌似合理的错误答案组成的长尾。温度 1.0 时，大约每五个样本就有一个没有以正确的 token 开头。1.5 时超过三分之一。top-p 0.9 把尾部削到只剩 Canberra 和 Sydney，去掉了 Melbourne，却留下了最有诱惑力的错误答案。

### 第 1 步：带温度的 `softmax`

分数先除以温度，然后在 `exp` 之前减去最大值，这样巨大的分数不会溢出（`test_large_scores_do_not_overflow`）。温度 ≤ 0 时把所有概率都给概率最高的 token。`entropy` 以比特为单位报告不确定性：0 表示确定。

### 第 2 步：`top_k` 与 `top_p`

两者都按概率排序、保留一个前缀并重新归一化。top-k 保留固定数量。top-p 不断加入 token 直到总和达到 *p*，所以当模型很自信时，核（nucleus）非常小：在 T=1 时，`top_p(0.5)` 只保留 Canberra。

### 第 3 步：带种子的 `sample`

`sample` 用一个随机数遍历累积分布。使用带种子的 `random.Random` 时，相同的种子给出相同的抽取序列，服务商的 `seed` 参数也是这么做的。

### 第 4 步：真实模型，每种设置十次

```bash
python3 main.py --live
```

同一个提示词（「写一句由机器人经营的咖啡店的标语。」），每种设置运行 10 次，使用 llama3.2：

```text
temperature 0              distinct  1/10   most common x10: '"Brewed with precision, served with efficiency."'
temperature 0.8            distinct  9/10   most common x2: '"Brewed with precision, powered by innovation."'
temperature 0.8, seed 42   distinct  1/10   most common x10: '"Fueling innovation, one precision-crafted cup at a time."'
temperature 1.5, top_p 0.5 distinct  7/10   most common x2: '"Brewed to perfection, calculated to delight."'

first-token probability at temperature 0, 10 identical requests: min 88.8210%  max 89.0976%  distinct values 2
```

1. **温度 0 的 10 次输出文本完全相同**，温度 0.8 给出了 9 条不同的标语。
2. **种子让温度 0.8 变得可重复**：10/10 相同，而且是与温度 0 那条不同的标语。种子让你同时获得多样性和*可复现性*，例如在评测中。
3. **top-p 约束住了温度 1.5**：10 条里有 7 条不同，全都仍是合理的标语。
4. **温度 0 并非逐位确定。** 相同请求返回的首 token 概率出现了两个不同的值。

### 第 5 步：为什么相同请求会有差异

我们测试了那个显而易见的嫌疑对象——Ollama 的提示词缓存，方法是与一个无关的提示词交替运行：

```text
['after other prompt: 89.0976%', 'repeat: 88.8210%', 'after other prompt: 89.0976%', 'repeat: 88.8210%', ...]
```

恰好两个值，完全可以预测。提示词从头计算的请求得到 89.0976%。复用缓存提示词的相同重复请求得到 88.8210%。两种计算都是正确的；它们以不同的顺序做浮点数加法，而浮点加法并不严格满足结合律。托管 API 还有更多产生同样效应的来源：把你的请求和其他用户的请求一起批处理也会改变算术运算。

这里概率最高的 token 遥遥领先，所以*选择*从未改变。当两个 token 几乎打平时，这么小的偏移就能翻转选择，并连带改变后面的全部输出。这就是为什么「温度 0」的 Agent 仍然需要运行多次的评测。

### 运行测试

```bash
python3 -m unittest -v test_main
```

九个测试：softmax 求和与排序、温度 0 下的贪心、熵随温度升高、溢出保护、top-k、top-p 核、种子、采样频率与概率一致，以及分布末端的舍入。

## 应用

| API | 旋钮 |
|-----|-------|
| OpenAI | `temperature`、`top_p`、`seed`（尽力而为）、`logprobs`；推理模型可能固定或忽略其中一些 |
| Anthropic | `temperature`、`top_p`、`top_k`；建议只改温度*或* top-p，不要同时改 |
| Ollama | `options` 中的 `temperature`、`top_p`、`top_k`、`min_p`、`seed`、`repeat_penalty`（或在 `/v1` 上用 OpenAI 风格参数） |
| vLLM / llama.cpp | 同上，某些构建还提供批处理无关或确定性模式 |

## 交付

`outputs/skill-sampling-settings.md` 是一个技能（skill），按调用类型（工具调用、抽取、散文、头脑风暴）审查 Agent 的采样设置，在需要可复现性的地方设置种子，并设计能计入运行间波动的评测。

## 练习

1. **简单。** 加入 `min_p` 采样：丢掉概率低于 `min_p × p(top token)` 的 token。在 `LOGITS` 上与 top-p 比较。
2. **中等。** 用真实请求返回的 `top_logprobs`（最多 20 个）作为你的 logits，展示温度如何重塑它们。
3. **中等。** 把阶段 3 · 第 3 课的实测试验改用温度 0 而不是 0.8。得分变稳定了吗？变好了吗？
4. **困难。** 找一个 llama3.2 前两个首 token 概率相差不到 5% 的提示词。在温度 0 下运行 20 次，交替使用缓存和非缓存。选择有没有发生过翻转？

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| Logit | 「分数」 | 模型对某个 token 的原始、未归一化的分数 |
| 温度（Temperature） | 「创造力」 | logits 的除数：低则分布变尖，高则变平 |
| Top-p | 「核采样」 | 只从覆盖概率 *p* 的最小顶部 token 集合中采样 |
| 贪心解码 | 「温度 0」 | 总是选概率最高的 token |
| 种子（Seed） | 「随机种子」 | 固定随机抽取，使采样可重复 |
| 熵（Entropy） | 「不确定性」 | 分布的分散程度，以比特计 |

## 延伸阅读

- [Holtzman 等，*The Curious Case of Neural Text Degeneration*（2019），提出核采样](https://arxiv.org/abs/1904.09751)
- [Thinking Machines Lab，*Defeating Nondeterminism in LLM Inference*（2025）](https://thinkingmachines.ai/blog/defeating-nondeterminism-in-llm-inference/)
- [OpenAI API 参考，`seed`、`temperature` 与 `top_p`](https://platform.openai.com/docs/api-reference/chat/create)
- [Ollama，Modelfile 参数](https://github.com/ollama/ollama/blob/main/docs/modelfile.md#valid-parameters-and-values)
