# 回放与回归

> 把一次运行录制下来（每条模型回复和每个工具结果），你就能永远重跑它：没有 API 成本、没有网络、不会重复退款。严格回放能让你知道你发给模型的任何东西何时发生了变化。宽容回放会让你看到智能体在哪个步骤开始采取不同行为。这把"我只是重构了一下"变成了可以在 CI 中检查的东西。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** Phase 11 · Trajectory evaluation（轨迹评估）；Phase 9 · Porting between frameworks（框架间移植）；Phase 2 · Idempotency and side effects（幂等性与副作用）
**Time:** 约 45 分钟

## 学习目标

- 把模型调用（含每个请求的哈希）和工具结果录制到 cassette 文件中。
- 在没有网络和副作用的情况下回放 cassette：模型按调用顺序匹配，工具按参数匹配。
- 用严格回放检测请求漂移，用宽容回放找出智能体自身代码中的行为分歧。
- 知道回放告诉不了你什么，以及什么时候需要改用在线评估。

## 问题所在

你重构了模型与工具之间的代码：整理参数处理、加了个辅助函数、重命名了一个变量。单元测试通过了。你负担不起每次提交都跑完整的在线评估（要花钱，还要 20 分钟），而且真跑的时候它噪声很大（第 1 课）。于是重构发布了，一周后财务发现 25.50 美元的订单退了 26 美元。

在线评估不是回答"我的重构改变行为了吗？"的正确工具。模型的回复会变，差异淹没在噪声中。你需要的是把模型那一侧*固定住*（就是它上次说的原话），检查*你的*代码是否仍然用它做同样的事。

## 概念

| 模式 | 模型回复 | 请求检查 | 工具结果 | 用途 |
|------|---------------|---------------|--------------|------------|
| 录制（Record） | 在线 | — | 在线（会发生副作用） | 从好运行中生成 cassette |
| 严格回放 | 录制的，按顺序 | 请求哈希必须匹配 | 录制的，按 (tool, args) | 绝不能改变提示词或上下文的重构 |
| 宽容回放 | 录制的，按顺序 | 忽略 | 录制的，按 (tool, args) | 模型与工具之间的代码改动 |
| 在线评估（第 1–5 课） | 在线 | — | 在线或沙箱 | 提示词、模型或行为变化 |

**cassette 包含什么：** 任务；每次模型调用，精确请求的哈希（messages + tool schemas）和回复；每次工具调用的名称、参数和结果。

**工具按参数回放，而不是按顺序。** 如果新代码调用 `issue_refund(amount=26)`，而录制中是 `amount=25.5`，就没有对应的录制结果。回放会如实说明，而不是运行真正的工具。这既是安全属性（什么都不会真正发生），也是检测信号。

## 动手构建

```bash
cd code
python3 main.py
```

这个演示用某个小型退款智能体的 v1 录制三个任务，然后用三个版本回放它们。

### 第 1 步：录制

```python
def rec_llm(messages, schemas):
    reply = llm(messages, schemas)
    cas.model_calls.append({"request": request_hash(messages, schemas), "reply": reply})
    return reply
```

录制发起了两笔真实退款，这正是为什么要只录制一次、之后永远回放。

### 第 2 步：回放

```python
if strict and request_hash(messages, schemas) != rec["request"]:
    raise ReplayError(f"request drift at model call {i}: what we send the model changed since recording")
```

工具回放按 `(name, sorted JSON args)` 查找结果。未录制的调用返回一个错误字符串，真正的函数永不运行。

### 第 3 步：三个版本

```text
recorded 3 cassettes; real refunds issued while recording: 2

v1, strict replay:
  same      Refund A-1001
  same      Refund B-2002
  same      Status of Z-9

v2 prompt edit, strict replay:
  drift     Refund A-1001   request drift at model call 1: what we send the model changed since recording
  drift     Refund B-2002   request drift at model call 1: what we send the model changed since recording
  drift     Status of Z-9   request drift at model call 1: what we send the model changed since recording

v2 prompt edit, lenient replay:
  same      Refund A-1001
  same      Refund B-2002
  same      Status of Z-9

v3 refactor, lenient replay:
  diverged  Refund A-1001   step 2: recorded {"args": {"amount": 79.0, "order_id": "A-1001"}, ...}
                 now      {"args": {"amount": 79, "order_id": "A-1001"}, "result": "error: replay has no recorded result for issue_refund(...)", ...}
  diverged  Refund B-2002   step 2: recorded {"args": {"amount": 25.5, "order_id": "B-2002"}, ...}
                 now      {"args": {"amount": 26, "order_id": "B-2002"}, "result": "error: replay has no recorded result for issue_refund(...)", ...}
  same      Status of Z-9

real refunds issued during all replays: 0
```

每一块说明了什么：

- **v1 严格回放：** 回放是确定性的。同样的代码，同样的结果，零副作用。
- **v2 严格回放：** 系统提示词里加了一个词（"politely"），在第一次模型调用就被抓住。对于本不该碰模型所见内容的重构，严格回放是绊线。
- **v2 宽容回放的 "same" 不意味着提示词改动是安全的。** 模型回复是录制的，所以宽容回放*无法*展示模型如何对新提示词作出反应。提示词改动需要在线评估（第 1–5 课）。
- **v3 宽容回放：** 重构中的 `round(amount)` 在两笔退款的第 2 步被抓住。B-2002 是真 bug：25.5 变成了 26。A-1001 更微妙：79.0 变成了整数 79。数值相等，但回放键是参数的 JSON，而 `79` 和 `79.0` 序列化结果不同。这是不是 bug 取决于你的工具（有些 API 在期望小数时拒绝整数）。无论如何，回放键的归一化必须和你的工具一样严格。

### 运行测试

```bash
python3 -m unittest -v
```

## 实际应用

| 工具 | 做什么 |
|------|--------------|
| VCR.py、pytest-recording | 录制和回放 HTTP 交互，包括模型 API 调用 |
| 框架测试模型（Agents SDK `ScriptedModel`、Pydantic AI `FunctionModel`、AutoGen 回放客户端） | 在测试中脚本化或回放模型回复（第九阶段） |
| 可观测性平台中基于追踪的回放 | 用新版本重跑生产追踪的输入 |
| 第九阶段 · 框架间移植 | 同样的思路应用于框架移植 |

一个实用的回归配置：从 20–50 次好运行中录制 cassette（生产追踪最理想），在每个不该碰提示词的提交上跑严格回放，在每个提交上跑宽容回放，每晚或发布前跑一次在线评估。

## 交付成果

`outputs/skill-replay-regression.md` 是一份为智能体搭建录制／回放回归测试的技能：录什么、cassette 放在哪里、按改动类型选严格还是宽容模式、工具回放的参数归一化，以及行为本就该变时如何刷新 cassette。

## 练习

1. **简单。** 在工具回放键中归一化数字（`79` 和 `79.0` 匹配）。重跑：还有哪些分歧？
2. **中等。** 添加一个 "refresh" 命令，用在线模型重新录制 cassette，并打印与旧轨迹的差异，用于改动是有意的情况。
3. **中等。** 让严格模式报告*什么*发生了漂移：对比录制请求与当前请求（在 cassette 中存完整请求，而不只是哈希）。存储完整提示词有什么隐私影响？
4. **困难。** 用真实模型录制第 10 阶段迷你编码智能体的 10 次运行，然后重构它的 `edit_file` 工具，用宽容回放证明重构保持行为不变。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| Cassette | "录制"、"夹具" | 一次运行中所有录制的模型回复和工具结果构成的文件 |
| 回放（Replay） | "播放" | 用录制的回复而不是在线调用重新运行智能体 |
| 请求漂移（Request drift） | "提示词变了" | 发给模型的内容与录制时不同 |
| 严格回放（Strict replay） | "精确回放" | 任何请求不同就失败的回放 |
| 宽容回放（Lenient replay） | "行为回放" | 不管请求如何都提供录制回复的回放，用于测试你自己的代码 |
| 回归（Regression） | "以前是好的" | 让先前正确的行为变错的改动 |

## 延伸阅读

- [VCR.py 文档](https://vcrpy.readthedocs.io/)
- [pytest-recording](https://github.com/kiwicom/pytest-recording)
- [Martin Fowler，自测试代码](https://martinfowler.com/bliki/SelfTestingCode.html)
- [Pydantic AI：用 FunctionModel 和 TestModel 测试](https://ai.pydantic.dev/testing/)
