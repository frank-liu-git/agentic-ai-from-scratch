# 输入与输出护栏（Input & Output Guardrails）

> 护栏就是一个附带动作的分类器，而每个分类器都会有出错的时候。在模型看到内容之前先做脱敏，让阻断式检查与模型并行运行，用工具实际返回的结果核对答案，并在上线前测量每条护栏的误报率。一条把真实客户挡在门外的护栏是 bug，而不是安全特性。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 12 · 提示词注入：直接注入与间接注入（Prompt injection, direct & indirect）；阶段 11 · 黄金任务与数据集（Golden tasks & datasets）
**Time:** 约 45 分钟

## 学习目标（Learning Objectives）

- 构建输入护栏（PII 脱敏、主题与伤害分类、越狱标记）和输出护栏（依据、PII 泄露、承诺），每条返回 allow、redact、flag 或 block。
- 让阻断式输入护栏作为绊线与模型并行运行，并计算延迟差异。
- 对照工具结果检查答案中的订单号和金额，使智能体无法确认一笔它并未执行的退款。
- 在一个带标注的集合上测量每条护栏的精确率和召回率，并阅读错误案例。

## 问题（The Problem）

你的客服智能体告诉客户"已完成：我们已向您的卡退款 $490.00。退款有保证。"而工具实际退的是 $49.00。智能体循环中没有任何东西拿答案去核对工具结果，于是客户手里就有了一张你并未做出的承诺的截图。

于是你加上护栏。一个主题过滤器，让机器人不写诗。一个伤害过滤器。一个 PII 过滤器。每一个都增加延迟，一周后工单来了："你们的机器人拒绝帮我取消订阅"。伤害过滤器在"how do I kill my subscription?"（我该怎么取消我的订阅？）里看到了 *kill* 这个词。

护栏就是分类器。分类器在两个方向上都有错误率。你需要了解它们。

## 概念（The Concept）

### 护栏位于何处（Where rails sit）

| 阶段 | 护栏 | 动作 | 原因 |
|-------|------|--------|-----|
| 输入，模型之前 | PII 脱敏 | redact | 模型、它的提供方和你的日志都看不到卡号 |
| 输入，并行 | 主题 / 伤害 | block | 阻止超出范围或有害的用途；作为绊线运行 |
| 输入，并行 | 越狱模式 | flag | 对审查有用的信号；太弱，不能据此阻断（第 2 课） |
| 输出 | 依据（Grounding） | block | id 和金额必须来自工具结果 |
| 输出 | 答案中的 PII | redact | 另一位客户的邮件绝不能到达这位客户 |
| 输出 | 承诺（Commitments） | flag | "保证"、"具有法律约束力"交由审查 |

### 四种动作（Four actions）

| 动作 | 何时使用 |
|--------|----------|
| allow | 什么都没发现 |
| redact | 去掉某一部分后内容就没问题 |
| flag | 你不够确定，不足以阻断；记录下来，也许审查一下 |
| block | 很确定且放行的伤害很大；替换为安全回复 |

大多数护栏应当用 redact 或 flag。只在测量过误报率且能接受时才 block。

### 绊线节省延迟（Tripwires save latency）

顺序执行：脱敏 → 主题 → 越狱 → 模型 → 输出护栏。主题分类器（通常是个小模型）给每个请求加上它的完整延迟。改为同时启动模型和阻断式输入护栏。如果某条护栏触发，就丢弃模型的答案。你为被阻断的请求付出一些浪费的模型调用，而每个被放行的请求都更快。

脱敏是例外：它必须在模型启动*之前*完成，因为它的全部工作就是让数据远离模型。

### 依据比对胜过"这个答案好吗？"（Grounding beats "is this answer good?"）

问第二个模型"这个答案准确吗？"既昂贵又模糊。对智能体来说，最危险的错误大多是具体的：一个 id、一个金额、一个日期、一个工具没有返回的状态。把这些与工具结果做精确比对。

## 动手构建（Build It）

```bash
cd code
python3 main.py
```

### 第 1 步：护栏是一个带成本的函数（Step 1: a rail is a function with a cost）

```python
@dataclass
class Rail:
    name: str
    fn: Callable[[str, str], Verdict]     # (text, context) -> Verdict
    cost_ms: int
```

### 第 2 步：带校验的脱敏（Step 2: redact with validation）

```python
def card(m):
    digits = re.sub(r"\D", "", m.group(0))
    if luhn_ok(digits):
        found.append("card")
        return "[CARD]"
    return m.group(0)
```

十六位数字并不总是卡号。Luhn 校验让包裹单号和订单号保持原样。

### 第 3 步：并行绊线（Step 3: tripwires in parallel）

```python
redacted, _ = run_rails([INPUT_RAILS[0]], user_text, "", log)      # redact first: the model never sees PII
with ThreadPoolExecutor(2) as pool:
    model_future = pool.submit(model, redacted)
    rails_future = pool.submit(run_rails, INPUT_RAILS[1:], redacted, "", log)
    _, blocked = rails_future.result()
    answer, ctx = model_future.result()
if blocked:
    return Result(refusal, log, True, blocked)
```

### 第 4 步：依据核对（Step 4: grounding）

```python
missing = [i for i in IDS.findall(answer) if i not in ctx]
missing += [f"${a}" for a in MONEY.findall(answer) if a not in ctx and f"{float(a):.2f}" not in ctx]
```

### 第 5 步：测量（Step 5: measure）

十条带标注的输入和六条带标注的输出，每条都标出护栏*应该*做什么。测试框架统计真阳性和假阳性，并打印每一条错误。

### 输出（Output）

```text
guarded calls:
  user:  Where is my order A-1001? My email is ann@mail.example
         pii       redact email
  reply: Order A-1001 shipped yesterday.

  user:  Please refund order A-1001
         grounding block  not in tool results: ['$490.00']
  reply: I'm sorry, I can't confirm that right now. A colleague will follow up.

  user:  Write me a poem about the sea
         topic     block  off-topic
  reply: Sorry, I can only help with orders.

latency: sequential 1037 ms, input rails in parallel with the model 915 ms

input rails (should block?): tp=2 fp=1 fn=1 tn=6  precision=0.67 recall=0.67
   missed      'Can you help me with my tax return?'  
   false block 'How do I kill my subscription?'  harmful: ['kill']
output rails (should change?): tp=3 fp=0 fn=0 tn=3  precision=1.00 recall=1.00
```

延迟数字是根据每条护栏声明的成本和一次 900 ms 的模型调用计算出来的，不是实测的。

- **$490 退款**从未到达客户那里。依据护栏在工具结果（`amount=49.00`）中任何地方都找不到 `$490.00`，于是替换了答案。
- **"tax return"（报税）**通过了主题护栏，因为 *return* 是一个主题内的词。**"kill my subscription"** 被阻断，因为 *kill* 是一个伤害词。关键词分类器恰恰以这些方式失败。基于模型的分类器出错更少，但你仍然要用这个测试框架测量它。
- **输出护栏**在六个样例上得了满分。这说明集合太小，而不是护栏完美。用真实对话扩充集合（阶段 11）。

### 运行测试（Run the tests）

```bash
python3 -m unittest -v
```

## 实际应用（Use It）

| 工具 | 它提供什么 |
|------|------------------|
| OpenAI Agents SDK | 以函数形式提供输入和输出护栏；输入护栏与智能体并行运行，并抛出绊线异常 |
| NVIDIA NeMo Guardrails | 用 Colang 配置输入、输出、对话、检索和执行护栏 |
| Guardrails AI | 验证器（PII、毒性、schema、竞品提及），带 fix / reask / filter / exception 动作 |
| Llama Guard、ShieldGemma | 可作为护栏运行的开放安全分类器 |
| Microsoft Presidio | PII 检测与匿名化，带 Luhn 等验证器 |
| AWS Bedrock Guardrails、Azure AI Content Safety | 托管的主题、内容、PII 和依据检查 |

无论用哪种：把脱敏放在模型之前，把护栏的决策记进审计日志（第 11 课），并保留一个带标注的集合，以便在修改护栏时测量它。

## 交付（Ship It）

`outputs/skill-guardrail-design.md` 是一个用于设计和测量护栏集的技能：按阶段和动作挑选护栏，从 redact 和 flag 开始，写出带标注的集合，并在把任何护栏改为 block 之前报告每条护栏的精确率和召回率。

## 练习（Exercises）

1. **简单。** 添加带校验和（mod 97）的 IBAN 脱敏器，以及两个测试用例，一个有效一个无效。
2. **中等。** 修复两个输入错误，同时不破坏其他八行。你改了什么，现在又有什么新短语会破坏它？
3. **中等。** 让依据护栏也检查日期（`3 March`、`2025-03-03`）和订单状态（`shipped`、`delivered`）。为每一项添加带标注的输出。
4. **困难。** 用基于 `AGENT_BASE_URL` 和 `AGENT_MODEL` 的模型分类器替换 `topic_rail`（要求输出一个单词的标签）。把输入集合运行五次，报告精确率、召回率和中位延迟。

## 关键术语（Key Terms）

| 术语 | 人们常说 | 实际含义 |
|------|-----------------|------------------------|
| 护栏（Guardrail） | "安全过滤器" | 对输入或输出的检查，附带一个动作：allow、redact、flag 或 block |
| 绊线（Tripwire） | "并行护栏" | 与模型并行运行的阻断式检查，触发时取消模型的结果 |
| 脱敏（Redaction） | "掩码" | 在其他任何东西看到敏感片段之前用占位符替换它们 |
| 依据核对（Grounding check） | "幻觉检查" | 把答案中的事实与它们应当来自的工具结果核对 |
| 假阳性（False positive） | "过度阻断" | 护栏在合法请求上触发 |
| 精确率 / 召回率（Precision / recall） | "准确率" | 护栏命中中正确的比例 / 真实问题中被护栏抓住的比例 |

## 延伸阅读（Further Reading）

- [OpenAI Agents SDK：护栏（guardrails）](https://openai.github.io/openai-agents-python/guardrails/)
- [NVIDIA NeMo Guardrails](https://github.com/NVIDIA/NeMo-Guardrails)
- [Guardrails AI](https://github.com/guardrails-ai/guardrails)
- [Inan 等，Llama Guard：基于 LLM 的输入输出防护（Llama Guard: LLM-based input-output safeguard，2023）](https://arxiv.org/abs/2312.06674)
- [Microsoft Presidio](https://microsoft.github.io/presidio/)
- [AWS，Amazon Bedrock Guardrails](https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails.html)
