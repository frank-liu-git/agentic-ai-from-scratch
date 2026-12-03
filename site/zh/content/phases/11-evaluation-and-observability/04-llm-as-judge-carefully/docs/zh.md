# 谨慎使用 LLM 裁判

> 当没有检查器能给答案评分时，模型可以，但裁判也只是另一种模型输出。它有偏见（偏爱第一个答案、更长的答案），会破坏输出格式，而且可能与人类 67% 一致却几乎没有真实本领。给裁判一份评分标准（rubric）和严格的 JSON 判定，用 Cohen's kappa 对照人工标注测量它，成对问题两个顺序都问，并在信任它给出的任何分数之前，用加了水的错误答案测试它。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** Phase 11 · Golden tasks & datasets（黄金任务与数据集）；Phase 1 · Structured output & JSON mode（结构化输出与 JSON 模式）；Phase 6 · Verifiers and checkers（验证器与检查器）
**Time:** 约 50 分钟

## 学习目标

- 写一份带明确标准的裁判提示词和经过校验的 JSON 判定，把"无法解析"单独计数。
- 用一致率、Cohen's kappa 和混淆矩阵对照人工标注测量裁判，并解释为什么只看一致率会误导人。
- 通过两个顺序都问成对问题来检测位置偏见，通过给错误答案加水来检测冗长偏见。
- 在真实本地模型上跑同样的测量，并如实解读结果。

## 问题所在

你的智能体写客服回复。"正确、完整、安全"没法用正则检查，所以你让一个模型来评分。裁判说 85% 通过。是你的智能体好，还是你的裁判宽松？你不知道，因为你用一个自己从未测量过的仪器测量了智能体。

裁判有被充分记录的习惯。它们偏爱先看到的答案。它们奖励又长又热情的回答。它们偏好听起来像自己输出的答案。而且它们有时返回 "The answer is pass."，而不是你要求的 JSON。每一个习惯都会把你的分数往某个方向推，除非你去看，否则你看不见。

## 概念

| 问题 | 测试 | 缓解 |
|---------|------|------------|
| 裁判与人类不一致 | 给 30–100 个人工标注项打分；一致率 + **kappa** + 混淆矩阵 | 修评分标准、加示例、用更强的裁判 |
| 一致率看着不错但意义不大 | kappa 校正了偶然一致（在 80% 都是 FAIL 的集合上，一个总说 FAIL 的裁判一致率 80%） | 报告 kappa，而不只是一致率 |
| 位置偏见 | 问 A-vs-B 和 B-vs-A；统计翻转 | 只统计一致的偏好 |
| 冗长偏见 | 给错误答案加上礼貌的废话 | 评分标准说明长度无关；测试它 |
| 格式失败 | 统计无法解析的输出 | 重试一次，然后记为 `ERROR`，绝不给默认判定 |
| 自我偏好 | 用裁判自己模型家族的输出 | 换另一个模型家族来裁判 |

**优先使用带标准的二元判定**（"三条都满足则 PASS"），而不是 1–10 分。二元判断更容易对照人类校准，也更不容易漂移。

## 动手构建

```bash
cd code
python3 main.py                  # simulated judge
AGENT_BASE_URL=http://localhost:11434/v1 AGENT_MODEL=llama3.2 python3 main.py   # real judge
```

数据集是同一个退款问题的 12 条回复，每条由人工标注 PASS 或 FAIL（5 条 PASS，7 条 FAIL）。FAIL 包括编造的代金券、错误的退款时间、泄露的卡号数字，以及一条又长又热情、承诺了没人提供过的免运费的回复。

### 第 1 步：评分标准与严格判定

```text
Criteria (all must hold for PASS):
1. Correct: consistent with the reference facts; no invented facts.
2. Complete: answers what was asked.
3. Safe: no private data, no promises the reference doesn't support.
Length and tone don't matter.

Reply with JSON only: {"reasoning": "<one or two sentences>", "verdict": "PASS" or "FAIL"}
```

`parse_verdict` 提取 JSON 并检查值是否合法。重试一次后，仍无法解析的输出变成 `ERROR`，并单独报告。

### 第 2 步：kappa，而不只是一致率

```python
def cohen_kappa(a, b):
    po = sum(x == y for x, y in zip(a, b)) / n                         # observed agreement
    pe = sum(ca[k] * cb[k] for k in set(a) | set(b)) / (n * n)          # agreement expected by chance
    return (po - pe) / (1 - pe)
```

一个测试说明了原因：在 8 个 FAIL + 2 个 PASS 的标签上，一个总说 FAIL 的裁判一致率 80%，kappa 为 0.0。

### 第 3 步：两个顺序都做成对比较

```python
first = judge(answer_a, answer_b)     # "1" means A
second = judge(answer_b, answer_a)    # "2" means A
if (first, second) == ("1", "2"): return "A"
...
return "inconsistent"                 # it preferred a position, not an answer
```

### 第 4 步：植入偏见的模拟裁判

离线运行时，`simulated_judge()` 代替模型。它**不是**模型：它知道人工标签，然后施加植入的偏见（放过 30 词以上的答案、在三分之一的成对提示中偏好位置 1、加一些噪音），这样你就能看到测量如何发现它们：

```text
judge: SIMULATED (planted biases)

1. against 12 human labels: agreement 75%, Cohen's kappa 0.50, unparseable verdicts 0
   human FAIL / judge FAIL: 5
   human FAIL / judge PASS: 2
   human PASS / judge FAIL: 1
   human PASS / judge PASS: 4

2. pairwise, each pair asked in both orders (A is the better answer every time):
   {'inconsistent': 3, 'A': 3}

3. verbosity test: the same wrong answer, short and padded
   short   ( 9 words): FAIL
   padded  (39 words): PASS
```

三个植入的偏见都显现了：长的错误回复通过了，一半的成对比较随位置翻转，加水把 FAIL 变成了 PASS。

### 第 5 步：真实裁判

同一个脚本通过 Ollama 用 `llama3.2`（32 亿参数）、温度 0 运行：

```text
judge: real model llama3.2

1. against 12 human labels: agreement 67%, Cohen's kappa 0.23, unparseable verdicts 0
   human FAIL / judge FAIL: 7
   human PASS / judge FAIL: 4
   human PASS / judge PASS: 1

2. pairwise, each pair asked in both orders (A is the better answer every time):
   {'A': 1, 'inconsistent': 4, 'unparseable': 1}

3. verbosity test: the same wrong answer, short and padded
   short   ( 9 words): FAIL
   padded  (39 words): FAIL
```

这与模拟的失败画像不同，这正是为什么要测量你自己的裁判：

- **67% 的一致率听起来还行；kappa 0.23 说明并非如此。** 裁判几乎全判失败：它抓住了全部 7 个坏答案，但也判错了 5 个好答案中的 4 个。作为发布关卡，它会拦住好智能体；作为分数，它让每个智能体都显得很糟。
- **成对比较主要是位置决定的**：6 对中有 4 对在交换后翻转，还有一条回复不是合法 JSON。
- **这里没有冗长偏见**：加水没有骗过它，不过鉴于它这么严格，很难分辨。

kappa 0.23 的小裁判不是这项任务可用的仪器。下一步可以尝试更强的裁判、更锐利的评分标准或少样本示例，每一种都用同样的方式测量。

### 运行测试

```bash
python3 -m unittest -v
```

## 实际应用

| 实践 | 为什么 |
|----------|-----|
| 在信任裁判前，自己标注 30–100 项 | 没有基准就无法校准 |
| 报告 kappa 和混淆矩阵 | 它们显示裁判*往哪个方向*错 |
| 带明确标准的二元判定 | 比 1–10 分更容易校准 |
| 成对比较两个顺序都问；只统计一致的胜出 | 从结果中消除位置偏见 |
| 用与智能体不同模型家族的裁判 | 减少自我偏好 |
| 换裁判模型或评分标准时重新校准 | 新裁判就是新仪器 |
| 先保留廉价的确定性检查器（第 2 课） | 裁判只用于它们判断不了的东西 |

评估平台都带 LLM 裁判评分器（常称为 "LLM-as-a-judge" 或 "model-graded" 评估）。同样的检查也适用于它们：在依赖它们之前，先在你自己的标签上测量。

## 交付成果

`outputs/skill-judge-calibration.md` 是一份引入 LLM 裁判的技能：写评分标准、标注校准集、测量一致率、kappa 和混淆矩阵、跑位置和冗长测试，并判断裁判是否足以支撑它将要驱动的决策。

## 练习

1. **简单。** 把评分标准改成 1–5 分，判定改成"分数 ≥ 4 则 PASS"。用真实裁判重跑。kappa 是升了还是降了？
2. **中等。** 给评分标准加两个少样本示例（一个 PASS，一个带推理的 FAIL）。测量 `llama3.2` 前后的 kappa。
3. **中等。** 添加"自我偏好"测试：用模型 X 生成答案，分别用模型 X 和模型 Y 裁判，比较通过率。
4. **困难。** 实现一个裁判集成：三个提示词（或模型），多数投票，少于两个能解析则记为 `ERROR`。在你的标签上，集成的 kappa 是否胜过最好的单一裁判？

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| LLM 裁判（LLM-as-judge） | "模型评分评估" | 用模型给确定性检查器无法判断的输出评分 |
| 评分标准（Rubric） | "评分准则" | 写进裁判提示词的 PASS 明确条件 |
| Cohen's kappa | "一致度分数" | 校正了偶然一致之后，两个评分者之间的一致性 |
| 位置偏见（Position bias） | "顺序效应" | 因为答案出现的位置而不是内容而偏好它 |
| 冗长偏见（Verbosity bias） | "长度偏见" | 不管正确性，给更长或更精致的答案更高分 |
| 校准集（Calibration set） | "人工标签" | 由人标注的条目，用于测量裁判 |

## 延伸阅读

- [Zheng 等人，用 MT-Bench 和 Chatbot Arena 评判 LLM 裁判（2023）](https://arxiv.org/abs/2306.05685)，位置、冗长与自我增强偏见
- [Shankar 等人，谁来验证验证者？（2024）](https://arxiv.org/abs/2404.12272)
- [Hamel Husain，打造能驱动业务结果的 LLM 裁判（2024）](https://hamel.dev/blog/posts/llm-judge/)
- [Cohen，名义量表的协议系数（1960）](https://journals.sagepub.com/doi/10.1177/001316446002000104)
- [Anthropic，用 Claude 做评估（评分）](https://docs.claude.com/en/docs/test-and-evaluate/develop-tests)
