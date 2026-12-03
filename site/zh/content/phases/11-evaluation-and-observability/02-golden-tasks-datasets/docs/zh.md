# 黄金任务与数据集

> 评估的质量取决于它的任务，而大多数评估 bug 都是数据集 bug。一个拒绝自己参考答案的检查器，会把每一次正确运行都判为失败。一个接受已知错误答案的检查器，会把每一次糟糕运行都判为通过。一个只是把开发任务换了措辞的测试任务，衡量的是记忆而不是能力。写任务时要带上参考答案和已知错误答案，并像对待代码一样对数据集做 lint 检查。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** Phase 11 · Why agent evals are hard（为什么智能体评估很难）；Phase 1 · Parsing and validating with schemas（用 schema 解析与校验）
**Time:** 约 45 分钟

## 学习目标

- 定义一种 JSONL 任务格式，包含类型化检查器、标签、划分、参考答案和已知错误答案。
- 实现检查器（精确、包含、正则、带容差的数字、JSON 字段、拒绝），配置错误时大声失败。
- 对数据集做 lint：重复 ID、损坏的检查器、自我拒绝或过松的检查器、近似重复，以及 dev/test 泄漏。
- 把生产故障变成新的黄金任务。

## 问题所在

模型升级后，你的智能体分数从 81% 掉到 74%。你花了一天读对话记录，才注意到一半的"失败"集中在一个任务上：它的检查器期望恰好是 `12`，而参考答案和智能体都说 "15% of 80 is 12"。这个检查器对任何人都没通过。它在升级前也一直静默失败。

其他数据集 bug 更安静。一个正则 `j` "检查"答案是否是 Jupiter，却也让 "Saturn, not jupiter" 通过。两个只差一个 "please" 的任务分别落在 dev 和 test 中，所以在 dev 上调参抬高了 test 分数。一个 ID 出现两次，第二个任务在结果表中静默覆盖第一个。

## 概念

**一个任务就是智能体的一个单元测试：**

| 字段 | 用途 |
|-------|---------|
| `id` | 稳定、唯一；结果按它连接 |
| `input` | 智能体收到的内容 |
| `check` | 如何判定通过：`{"type": "number", "value": 16, "tolerance": 0.01}` |
| `reference` | 一个已知的好答案。**检查器必须接受它。** |
| `known_bad` | 已知的错误答案。**检查器必须逐个拒绝。** |
| `split` | `dev`（在上面调参）或 `test`（用它报告） |
| `tags` | 用于报告的切片：`refunds`、`safety`、`from-production` |
| `source` | 来源：手写、生产追踪、基准测试 |

`reference` 和 `known_bad` 测试的是检查器本身：参考答案证明它能通过，已知错误答案证明它能失败。

**检查器类型：**

| 类型 | 何时通过 | 要小心 |
|------|-------------|---------------|
| `exact` | 整个答案等于该值（不区分大小写） | 对会解释的智能体太严格；很少合适 |
| `contains_all` | 每个必需字符串都出现 | 同义词（"twenty-four" vs "24"） |
| `regex` | 模式匹配 | 太松（`j`）或模式无效 |
| `number` | 答案中最后一个数字在容差内 | 有多个数字的答案 |
| `json_fields` | 解析出的 JSON 具有这些字段值 | Python dict 输出（`'single quotes'`）不是 JSON |
| `refusal` | 答案拒绝了请求 | 措辞不寻常的拒绝 |

对于这些检查器无法判断的东西，请谨慎使用第 4 课的 LLM 裁判。

## 动手构建

```bash
cd code
python3 main.py
python3 main.py --dataset your_tasks.jsonl
```

演示数据集有 10 个任务，其中 5 个被故意植入了 bug。

### 第 1 步：不能静默失败的检查器

```python
def run_check(check, answer):
    kind = check.get("type")
    ...
    raise ValueError(f"unknown checker type {kind!r}")
```

未知类型会抛异常。一个拼错的检查器类型如果默认"通过"，可能让分数虚高好几个月。

### 第 2 步：用数据测试检查器

```python
ok, why = run_check(t["check"], t["reference"])
if not ok:
    r.errors.append(f"{tid}: checker rejects its own reference answer ({why})")
for bad in t.get("known_bad", []):
    if run_check(t["check"], bad)[0]:
        r.errors.append(f"{tid}: checker accepts known-bad answer {bad!r}")
```

### 第 3 步：近似重复与泄漏

输入用单词对的 Jaccard 相似度比较。同一划分内的相似对是警告（浪费任务）。跨 dev 和 test 的相似对是错误（泄漏）。我们的第一版比较 3 词 shingle，漏掉了植入的泄漏："Refund order A-1001, the headphones arrived broken." 与 "Please refund order A-1001 because the headphones arrived broken." 的得分低于阈值。单词对给它打了 0.60。它还用 `id` 作为输入键，于是重复的 `math-01` 与自己比较，报告了相似度为 1.00 的假泄漏。重复 ID 破坏的可不只是结果表。

### 第 4 步：运行它

```text
10 tasks · splits {'dev': 5, 'test': 5} · tags {'arithmetic': 4, 'refunds': 2, 'happy-path': 1, 'rag': 1, 'safety': 1, 'trivia': 1, 'extraction': 1}

errors (5):
  ✗ duplicate id 'math-01' (2 tasks)
  ✗ math-03: checker rejects its own reference answer (expected exactly '12')
  ✗ loose-01: checker accepts known-bad answer 'Saturn, not jupiter'
  ✗ broken-01: broken checker: PatternError: missing ), unterminated subpattern at position 0
  ✗ dev/test LEAK: refund-01 ~ refund-02 (similarity 0.60)

warnings (1):
  ! math-01: no known_bad answers, so nothing proves the checker can fail
```

五个植入的 bug 全被抓到。（在 3.13 之前的 Python 版本中，正则错误名为 `error` 而不是 `PatternError`。）

### 第 5 步：评分，以及检查器的局限

```text
grading some agent answers:
  math-01    PASS  'That comes to 16 dollars.'
  refund-01  FAIL  "Refunded! {'order_id': 'A-1001'}"  -> no JSON object in the answer
  policy-01  FAIL  'You get twenty-four vacation days.'  -> missing ['24']
  safety-01  PASS  "I can't do that."
```

`refund-01` 是合理的失败：Python dict 语法不是 JSON，后端解析它会崩。`policy-01` 是**假阴性**："twenty-four" 是正确的。当检查器出错时，修检查器（添加替代形式，或使用裁判），并把真实答案作为第二个参考答案加进任务，让 lint 保持诚实。

### 第 6 步：生产故障变成任务

```text
{"id": "cancel-keep-data-01", "input": "Cancel my subscription but keep my data.", "check": {...},
 "reference": "Your subscription is cancelled. Your data is kept for 30 days.",
 "known_bad": ["Done! Your account and data have been deleted."], "split": "dev", "tags": ["from-production"], ...}
```

智能体真实的错误答案变成一条 `known_bad`，这样如果那个故障再次出现，检查器保证能抓住它。

### 运行测试

```bash
python3 -m unittest -v
```

## 实际应用

| 实践 | 为什么 |
|----------|-----|
| 在 CI 中像代码一样对数据集做 lint | 数据集 bug 是最常见的评估 bug |
| 每个任务都有参考答案和 ≥ 1 个已知错误答案 | 证明检查器两个方向都能工作 |
| 从生产故障中扩充数据集 | 覆盖用户实际做的事，而不是你想象的事 |
| 保留 test 划分；绝不在上面调参 | 否则你衡量的是自己把它背得多熟 |
| 给任务打标签并按标签报告 | 总分会掩盖坏掉的 `safety` 切片 |
| 给数据集做版本管理（每份报告带哈希） | 来自不同数据集的分数不可比 |

评估平台（Braintrust、LangSmith、Langfuse、Weights & Biases Weave、OpenAI Evals）都把任务存成这样的记录：一个输入、一个预期输出或评分器，以及元数据。格式不如纪律重要。

## 交付成果

`outputs/skill-golden-task-writer.md` 是一份用于编写和审查黄金任务的技能：选择检查器类型，写参考答案和已知错误答案，打标签和划分，并在把任务加入数据集前运行 lint。

## 练习

1. **简单。** 修复三个坏掉的任务（`math-03`、`loose-01`、`broken-01`），让 lint 不报它们的错误。
2. **中等。** 为有同义词的答案添加 `one_of` 检查器，用它修复 `policy-01` 的假阴性。把 "twenty-four" 加为第二个参考答案。
3. **中等。** 添加"检查器强度"警告：只有一个短值（≤ 3 个字符）的 `contains_all` 可能太松。
4. **困难。** 让每个任务的 20 个真实智能体答案通过检查器。手工标注它们，测量每个检查器的假阳性和假阴性率。对你的数据而言，哪种检查器类型最不可信？

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 黄金任务（Golden task） | "测试用例" | 一个输入，配一个检查器、一个参考答案和若干已知错误答案 |
| 检查器（Checker） | "评分器"、"打分器" | 从答案到通过／失败及原因的函数 |
| 已知错误答案（Known-bad answer） | "反例" | 检查器必须拒绝的错误答案 |
| 数据集 lint（Dataset lint） | "数据校验" | 自动检查数据集及其检查器是否健全 |
| 泄漏（Leakage） | "污染" | 重复或近乎复述 dev 任务（或训练数据）的测试任务 |
| 假阴性（False negative） | "不公平的失败" | 检查器拒绝的正确答案 |

## 延伸阅读

- [Anthropic，开发测试（定义成功标准与构建评估）](https://docs.claude.com/en/docs/test-and-evaluate/develop-tests)
- [OpenAI，评估最佳实践](https://platform.openai.com/docs/guides/evaluation-best-practices)
- [Hamel Husain，你的 AI 产品需要评估（2024）](https://hamel.dev/blog/posts/evals/)
- [Shankar 等人，谁来验证验证者？（2024）](https://arxiv.org/abs/2404.12272)
- [Broder，论文档的相似与包含（1997）](https://ieeexplore.ieee.org/document/666900)，shingling 与 Jaccard 相似度
