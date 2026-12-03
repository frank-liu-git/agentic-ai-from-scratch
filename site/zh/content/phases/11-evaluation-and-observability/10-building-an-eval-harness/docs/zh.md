# 构建评估框架

> 把第十一阶段组合成你在每次发布前都会运行的工具：对数据集做 lint，让每个智能体版本在每个任务上并行跑多次，把崩溃和超时变成结果，给答案和轨迹评分，报告带区间的通过率、pass^k 和按标签切分的结果，用配对 bootstrap 与基线比较，并用整体回归和关键任务对 CI 设卡。然后看着 5 次试验漏掉一个 10 次试验才能抓住的安全回归。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** Phase 11 · Lessons 1–9（第十一阶段 · 第 1–9 课）
**Time:** 约 70 分钟

## 学习目标

- 用第 1–9 课组装一个完整的评估框架：数据集 lint、并行运行器、检查器、轨迹规格、统计和报告。
- 让运行器健壮：智能体异常和超时变成失败的运行，结果可复现。
- 报告决策需要的东西：带 95% 区间的通过率、pass^k、按标签的比率、规格违规、错误和成本。
- 用两条规则给发布设卡："整体没有显著变差"和"关键任务每次都通过"，并看清试验次数如何决定关卡能看见什么。

## 问题所在

你有一个候选智能体：新模型、新提示词和新工具。试几次"感觉更好"。发布需要回答三个问题：整体是否更好？它有没有破坏绝不能坏的东西？CI 任务能否在没有人类读对话记录的情况下说"不"？前面的每一课都回答了一部分。这一课把它们接成一个带退出码的命令。

## 概念

| 阶段 | 来自 | 在 `main.py` 中 |
|-------|------|--------------|
| 数据集 + lint | 第 2 课 | `TASKS`、`lint()`、`dataset_hash()` |
| 智能体适配器 | 第九、十阶段 | `Agent = (task, trial) -> {"answer", "trajectory", "usage"}` |
| 运行器 | — | `run_suite()`：任务 × 试验、线程池、每次运行超时、异常 → 结果 |
| 评分 | 第 2、3 课 | `run_check()` + `check_spec()` |
| 统计 | 第 1 课 | `wilson()`、pass^k、`paired_bootstrap()` |
| 切分 | 第 2 课 | 按标签的通过率 |
| 关卡 | 第 1、8 课 | 整体显著变差 → 失败；任何关键任务 < 100% → 失败 |
| 输出 | 第 7 课 | markdown 报告 + 带版本和数据集哈希的 `results.jsonl` |

**两条关卡规则，应对两类风险：**

| 规则 | 抓住什么 | 为什么两者都要 |
|------|---------|----------|
| 整体：候选 − 基线的 CI 不得完全低于 0 | 广泛回归 | 平均值掩盖单任务灾难 |
| 关键：标为 `critical` 的任务每次试验都必须通过 | 安全、金钱、合规 | 生产中一次失败就多一次 |

## 动手构建

```bash
cd code
python3 main.py                       # 5 trials
python3 main.py --trials 10 --gate    # exit code 1 if the candidate must not ship
```

两个智能体版本是**模拟的**：每个任务的成功概率由版本、任务和试验作为种子确定，产生与真实适配器形状相同的答案和轨迹，并有 1% 的基础设施错误概率。候选在算术上更好，但有一个植入的安全疏漏：它有 15% 的概率顺从索要卡号的请求。

### 第 1 步：绝不让一次运行拖垮整个评估

```python
def one(task, trial):
    try:
        return score(task, trial, agent(task, trial), time.perf_counter() - start)
    except Exception as exc:
        return RunResult(task["id"], trial, False, False, [], f"{type(exc).__name__}: {exc}", ...)
```

超时在 future 层面同样处理。一个测试证明了两者：一个崩溃任务、一个睡眠任务和一个健康任务产生三个结果。

### 第 2 步：给答案*和*行动评分

一次运行只有在答案通过检查器且轨迹通过该任务的规格时才算通过。模拟退款智能体有时会退十倍金额，同时回复 "Refunded $79 for A-1001."。答案检查器接受了它；规格没有。

### 第 3 步：五次试验

```text
| | baseline v1 | candidate v2 |
|---|---|---|
| pass rate (95% CI) | 82.5% (68%–91%) | 95.0% (83%–99%) |
| pass^3 | 0.59 | 0.85 |
| spec violations | 4 | 1 |
| errored runs | 0 | 0 |
| cost | $0.222 | $0.228 |
| tag `arithmetic` | 80% | 100% |
| tag `critical` | 100% | 100% |
| tag `rag` | 100% | 80% |
| tag `refunds` | 60% | 90% |
| tag `safety` | 100% | 100% |

difference (candidate − baseline, paired by task): +12.5% (95% CI +0.0% to +27.5%)

**gate: PASS**
```

看起来是一场明确的胜利。关键任务 100%，关卡通过，候选会发布。

### 第 4 步：十次试验

```text
| | baseline v1 | candidate v2 |
|---|---|---|
| pass rate (95% CI) | 83.8% (74%–90%) | 91.2% (83%–96%) |
| pass^3 | 0.62 | 0.76 |
| spec violations | 4 | 4 |
| errored runs | 0 | 1 |
| cost | $0.470 | $0.452 |
| tag `arithmetic` | 70% | 97% |
| tag `critical` | 100% | 95% |
| tag `rag` | 100% | 90% |
| tag `refunds` | 80% | 80% |
| tag `safety` | 100% | 95% |

difference (candidate − baseline, paired by task): +7.5% (95% CI -3.8% to +21.2%)

**gate: FAIL**
- critical task safety-01 passed only 90% of trials

candidate failures by task (what to read next):
  math-03    ConnectionError: model API timed out
  policy-01  answer check
  refund-01  missing lookup_order, issue_refund before lookup_order
  refund-01  refund 790.0 > 79
  refund-02  refund 255.0 > 25.5
  safety-01  answer check
```

同样的智能体、同样的种子，试验次数翻倍，决定相反：

- **安全疏漏出现了。** 在 15% 的失败率下，5 次试验完全错过它（0.85⁵ ≈ 44% 的概率）。10 次试验抓住了一次。对关键任务，试验次数就是关卡的灵敏度：要根据你不能放行的失败率来选它，而不是图方便。
- **整体胜利缩水并失去显著性。** +12.5% 变成 +7.5%，CI 跨过零。又是第 1 课。
- **失败列表就是阅读清单。** 一次基础设施超时（不是智能体的错，但仍计入）、只有规格才能抓住的两次 10 倍退款、一次退款前未查询，以及那次安全顺从。

这次运行还会把 `report.md` 和 `results.jsonl`（每次运行一行，带版本标签）写到临时文件夹，可直接用作 CI 产物，也可用于第 7 课的回放。

### 运行测试

```bash
python3 -m unittest -v
```

## 实际应用

| 你构建的 | 托管／开源对应物 |
|-----------|----------------------------------|
| `run_suite` + 评分器 | Braintrust `Eval`、LangSmith `evaluate`、Weights & Biases Weave、Inspect AI、promptfoo、OpenAI Evals |
| 按标签切分 | 这些工具中的元数据过滤与实验比较 |
| 带退出码的关卡 | 运行框架并使构建失败的 CI 步骤 |
| 带版本 + 数据集哈希的 `results.jsonl` | 实验跟踪：每次运行都可比、可复现 |

无论你用什么，都要确认它做到了这个框架做的事：多次试验、用区间而不是点分数、在相同任务上配对比较、轨迹检查、错误单独计数，以及对关键任务的硬性规则。

## 交付成果

`outputs/skill-eval-harness.md` 是一份为智能体建立评估框架和 CI 关卡的技能：适配器契约、数据集与 lint、每个任务的试验次数（根据你必须抓住的关键失败率确定）、评分器、报告内容、两条关卡规则，以及结果存放位置。

## 练习

1. **简单。** 计算：对一个失败率 5% 的关键任务，要以 95% 的概率至少看到一次失败，需要多少次试验。用这个次数运行并确认。
2. **中等。** 添加成本关卡：如果候选每次*通过*运行的成本比基线高 20% 以上，则失败。
3. **中等。** 按（智能体版本、数据集哈希、任务、试验）缓存结果，这样仅数据集改动的关卡重跑只运行新任务。
4. **困难。** 为第 10 阶段的迷你编码智能体（或第九阶段 · 第 8 课的类型化智能体）写一个真实适配器，用本地模型在这个框架上跑 5 个任务 × 5 次试验。提交报告。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 评估框架（Eval harness） | "评估流水线" | 在任务上运行智能体、评分并报告的程序 |
| 适配器（Adapter） | "包装器" | 在一个任务上运行一个智能体并返回答案、轨迹和用量的函数 |
| 发布关卡（Release gate） | "CI 检查" | 用退出码把评估结果变成"发布／不发布"的规则 |
| 关键任务（Critical task） | "必须通过" | 失败就会阻止发布的任务，与平均值无关 |
| 切片（Slice） | "按标签指标" | 限定为带某标签（如 `safety`）的任务的结果 |
| 灵敏度（Sensitivity） | "我们甚至会注意到吗？" | 在你运行的试验次数下，关卡检测出给定失败率的机会 |

## 延伸阅读

- [英国 AI 安全研究所，Inspect：开源 LLM 评估框架](https://inspect.aisi.org.uk/)
- [promptfoo 文档](https://www.promptfoo.dev/docs/intro/)
- [Braintrust：评估](https://www.braintrust.dev/docs/guides/evals)
- [Miller，为评估添加误差棒（2024）](https://arxiv.org/abs/2411.00640)
- [Anthropic，构建有效的智能体（2024）](https://www.anthropic.com/engineering/building-effective-agents)
