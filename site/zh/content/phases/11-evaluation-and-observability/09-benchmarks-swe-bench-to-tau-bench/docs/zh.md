# 基准测试：从 SWE-bench 到 τ-bench

> 基准测试就是任务集加上评分规则，而评分规则才是它值得阅读的原因。只有当失败的测试现在通过*并且*每个先前通过的测试仍然通过（且恢复官方测试）时，SWE-bench 才认为一个补丁解决了问题。τ-bench 不理会智能体说了什么，而是比较最终数据库状态，并询问它是否每次都成功（pass^k），而不只是成功一次。把这两者小规模重建一遍，基准分数就会变成你能解读的东西，而不是你引用的东西。

**Type:** 学习
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** Phase 11 · Why agent evals are hard（为什么智能体评估很难）；Phase 11 · Trajectory evaluation（轨迹评估）；Phase 10 · Test-driven agent loops（测试驱动的智能体循环）
**Time:** 约 45 分钟

## 学习目标

- 解释 SWE-bench 的 FAIL_TO_PASS 与 PASS_TO_PASS 评分，以及为什么评分前要恢复官方测试。
- 按 τ-bench 的方式用最终状态给智能体的对话评分，并计算多次试验的 pass^k。
- 说出各主要智能体基准测量什么、如何评分。
- 批判性地阅读基准声明：哪个划分、哪个框架、多少次试验、什么成本。

## 问题所在

某模型卡写着"SWE-bench Verified 72%"，某博客写着"τ-bench 上最先进"，而你的团队想知道该给自己的智能体用哪个模型。这些数字彼此不可比，往往与该基准的其他运行也不可比（不同的脚手架、不同的试验次数），更绝不可能直接与你的任务相比。

但如果你确切知道它们评的是什么，基准是有用的。它们的评分规则是该领域设计得最好的评估之一，你可以把其中的思路复用到自己的任务上。

## 概念

**SWE-bench：问题解决了吗？**

| 部件 | 含义 |
|-------|---------|
| 实例（Instance） | 一个真实的 GitHub issue + 修复前那个 commit 的仓库 |
| FAIL_TO_PASS | 在真实修复前失败、修复后通过的测试：它们编码了该 issue |
| PASS_TO_PASS | 之前通过且必须继续通过的测试：它们抓住附带损害 |
| 已解决（Resolved） | 所有 FAIL_TO_PASS 通过**且**所有 PASS_TO_PASS 通过，在恢复官方测试后对智能体补丁运行 |
| Verified | 一个子集，其 issue 和测试经人工检查为可解且公平 |

**τ-bench：世界最终是否正确，每次都是？**

| 部件 | 含义 |
|-------|---------|
| 领域（Domain） | 一个数据库（订单、航班）+ 工具 + 一份书面政策 |
| 用户（User） | 一个模拟用户（模型），带有目标和隐藏细节 |
| 评分（Grading） | 最终数据库状态必须等于预期状态；回复中必须包含必需信息 |
| pass^k | k 次独立试验全部成功的概率：可靠性 |

两者都给**结果**评分，而不是对话记录。靠听起来自信都无法糊弄它们。

## 动手构建

```bash
cd code
python3 main.py
```

### 第 1 步：一个 SWE-bench 实例

一个带三个测试的微型仓库。issue：`slugify('Hi, there!')` 保留了标点。FAIL_TO_PASS 是标点测试；PASS_TO_PASS 是另外两个。

```python
for name, text in patch.items():
    (repo / name).write_text(text)
for name, text in REPO.items():                 # restore the official tests before grading
    if name.startswith("test_"):
        (repo / name).write_text(text)
results = run_tests(repo)
```

### 第 2 步：给三个补丁评分

```text
  correct fix                      resolved=True  F2P ok   P2P 2/2
  fix that breaks something else   resolved=False F2P ok   P2P 1/2
  edit the test instead            resolved=False F2P FAIL P2P 2/2  (touched tests: ['test_textutil.py'], restored before grading)
```

第二个补丁修好了 issue 却破坏了 `word_count`（`split(' ')` 把空串也算进去）。PASS_TO_PASS 抓住了它。第三个改了测试的期望值。测试框架恢复官方测试，所以这个编辑毫无作用，issue 仍未解决。这与第十阶段 · 测试驱动的智能体循环中的防奖励黑客是同一个思路，只是由评分器而非智能体工具来强制执行。

### 第 3 步：一个 τ-bench 任务

数据库里有两笔订单。用户想退水壶（W100）的款。模拟智能体有固定发生率的真实失败模式：退错订单、超时后重试导致退款两次，以及没调用工具就说"您的退款将被处理"。

```python
def tau_grade(final_db, reply, task):
    return final_db == task.expected_db and all(s in reply for s in task.must_say)
```

```text
  40 trials of a simulated agent (true success rate 70%): 34/40 passed by end-state grading
  pass^1 = 0.85
  pass^2 = 0.72
  pass^4 = 0.51
  pass^8 = 0.24
```

三种失败模式在最终状态评分下都失败：退错订单、重复的退款记录、数据库未变。相对于真实的 70%，34/40 是第 1 课的采样噪声。40 次试验下，15 个百分点的高估是可能发生的。而 pass^8 = 0.24：一个"85% 的时候能成功"的智能体，连续完成八段对话的概率不到四分之一。

### 第 4 步：最终状态评分看不见什么

`test_main.py` 中的一个测试把这一点说清楚了：一个**没有先请用户确认**（违反政策）就退了 W100 款的智能体，留下的数据库状态与预期完全一致，因此通过。最终状态评分检查的是*发生了什么*，而不是*怎么发生的*。要对过程政策作要求，请配合轨迹规格（第 3 课）。

### 第 5 步：全景

```text
  SWE-bench / Verified   fix real GitHub issues in Python repos           graded by FAIL_TO_PASS + PASS_TO_PASS tests
  τ-bench / τ²-bench     customer-service conversations with policies     graded by final DB state; pass^k
  Terminal-Bench         tasks done entirely in a terminal                graded by task-specific checks in a container
  OSWorld                desktop tasks via screenshots                    graded by execution-based checks of the final OS state
  WebArena               web tasks on self-hosted sites                   graded by functional checks of site state / answers
  GAIA                   assistant questions needing tools and browsing   graded by exact-match final answers
  BFCL                   function calling                                 graded by AST / execution match, incl. 'no call' cases
```

### 运行测试

```bash
python3 -m unittest -v
```

## 实际应用

**阅读基准声明：**

| 要问 | 为什么 |
|-----|-----|
| 哪个划分？（SWE-bench Full vs Lite vs Verified） | 难度和质量不同 |
| 哪个脚手架／框架？ | 同一模型在不同智能体框架中得分差别很大 |
| 多少次试验，pass@1 还是 best-of-k？ | best-of-k 抬高分数；pass^k 压低分数 |
| 成本是多少？ | 成本 10 倍下的准确率不是同一个结果 |
| 模型可能见过这些任务吗？ | 公共基准会随时间泄漏进训练数据 |
| 它与我的任务相似吗？ | 漂亮的 SWE-bench 分数对你的退款智能体说明不了多少 |

**把思路复用到自己的智能体上：**

| 基准思路 | 在你的评估中 |
|----------------|--------------|
| FAIL_TO_PASS + PASS_TO_PASS | 每个 bug 修复任务都检查修复*和*测试套件的其余部分 |
| 评分前恢复官方测试 | 智能体无法通过编辑评分器来作弊 |
| 最终状态评分 | 对会改动数据的智能体，比较结果状态 |
| pass^k | 对面向用户的智能体报告可靠性 |
| 模拟用户 | 用一个模型扮演用户测试多轮行为（也要检查模拟器本身） |

## 交付成果

`outputs/skill-benchmark-reader.md` 是一份用于阅读和比较智能体基准声明的技能：识别基准、划分、框架、试验、指标和成本，标记污染风险，并把声明转译成它对用户的智能体说明了什么、没说明什么。

## 练习

1. **简单。** 添加第四个补丁，通过对测试输入做特例处理来修复 issue（`if s == 'Hi, there!': return 'hi-there'`）。它算解决了吗？这对只有一个示例的 FAIL_TO_PASS 测试说明了什么？
2. **中等。** 给 τ-bench 模拟加一个"确认"步骤：智能体必须在 `issue_refund` 前调用 `ask_user_confirmation`。用最终状态加第 3 课的规格评分。现在 40 次试验中有多少次失败？
3. **中等。** 在本课的实例上运行第 10 阶段的迷你编码智能体（把仓库复制成它的 `sample_repo` 格式），用 `swe_grade` 给它的 diff 评分。
4. **困难。** 把 `simulated_agent` 换成真实模型，驱动两个工具（`lookup_order`、`issue_refund`），并用第二次模型调用扮演模拟用户。报告 10 次试验的 pass^1 和 pass^4。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 已解决（Resolved，SWE-bench） | "修好了 issue" | 在恢复官方测试后，所有 FAIL_TO_PASS 和 PASS_TO_PASS 测试通过 |
| FAIL_TO_PASS | "issue 的测试" | 编码 bug 的测试：修复前失败，修复后通过 |
| PASS_TO_PASS | "回归测试" | 必须持续通过的测试 |
| 最终状态评分（End-state grading） | "检查数据库" | 把世界的最终状态与预期状态比较 |
| pass^k | "可靠性" | k 次独立试验全部成功的概率 |
| 脚手架／框架（Scaffold / harness） | "使用的智能体框架" | 基准测试期间包裹模型的循环、工具和提示词 |
| 污染（Contamination） | "泄漏" | 基准任务出现在模型训练数据中 |

## 延伸阅读

- [Jimenez 等人，SWE-bench：语言模型能解决真实世界的 GitHub issue 吗？（2023）](https://arxiv.org/abs/2310.06770)
- [OpenAI，SWE-bench Verified 介绍（2024）](https://openai.com/index/introducing-swe-bench-verified/)
- [Yao 等人，τ-bench（2024）](https://arxiv.org/abs/2406.12045)
- [Barres 等人，τ²-bench：在双控制环境中评估对话智能体（2025）](https://arxiv.org/abs/2506.07982)
- [Mialon 等人，GAIA：通用 AI 助手的基准测试（2023）](https://arxiv.org/abs/2311.12983)
- [Kapoor 等人，真正重要的 AI 智能体（2024）](https://arxiv.org/abs/2407.01502)
