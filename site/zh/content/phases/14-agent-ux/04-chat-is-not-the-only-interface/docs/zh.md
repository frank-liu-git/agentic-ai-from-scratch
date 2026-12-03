# 聊天不是唯一的界面

> 当你还不知道自己想要什么时，聊天是正确的界面。当你知道时，表单更快；当工作自己找上门时，建议更合适；当量很大时，批处理更合适。构建一个智能体内核，然后在它外面套上各种界面。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 阶段 1 · 用 schema 解析与校验；14.03 · 审批与撤销
**Time:** 约 35 分钟

## 学习目标

- 给智能体一个类型化契约（结构化输入、结构化输出），使它能位于任意界面之后。
- 围绕一个内核构建四种界面：聊天、从 schema 生成的表单、事件触发的建议和批处理任务。
- 从用户付出的成本比较它们：轮次、澄清性问题，以及错误在哪里被捕获。
- 根据工作的形态选择界面，而不是出于习惯。

## 问题所在

退款智能体以聊天框的形式上线。客服人员每天使用它 200 次。每次他们都输入「refund order 1042, damaged, 39.90」，而漏掉细节时智能体会追问。财务发来一张包含 50 笔退款的电子表格，然后一条条粘贴进去。新工单堆在队列里，直到有人打开聊天框逐条询问智能体。

智能体本身没问题。在这四项工作中，有三项的界面是错的。

## 核心概念

### 让界面匹配工作

| 工作 | 最佳界面 | 原因 |
|------|----------|------|
| 探索、提问、目标不明确 | 聊天 | 目标在对话中逐渐浮现 |
| 已知任务、已知输入 | 表单（从 schema 生成） | 无需澄清；错误在运行前被捕获 |
| 自己到达的工作（工单、告警、PR） | 事件触发的建议 | 智能体起草；人审阅（接受、编辑、拒绝） |
| 大量相似条目 | 批处理 | 一次上传，逐行结果，坏行不阻塞好行 |
| 在另一个工具内部（编辑器、收件箱、CRM） | 内嵌 | 出现在工作本已存在的地方 |

### 一个契约

```python
SCHEMA = {"order_id": {"type": "string", "pattern": "^\\d{3,6}$"},
          "reason":   {"type": "string", "enum": ["damaged", "late", "wrong_item", "changed_mind"]},
          "amount":   {"type": "number", "min": 0.01, "max": 500}, ...}

def core(req: dict) -> Decision        # decision, amount, reply_draft, needs_human
```

schema 承担四项职责：生成表单、校验批处理、告诉聊天界面要询问什么，以及记录智能体的能力文档。`Decision` 类型意味着每种界面渲染相同的结果。这与阶段 1 的结构化输出是同一个思路，只不过应用在整个智能体上。

## 动手构建

```bash
cd code
python3 main.py
```

内核的决策逻辑是一个基于规则的模型调用替身，因此比较的是界面，而不是模型。

### 输出

```text
1. CHAT: free text, the agent has to ask

  user:  Hi, my kettle arrived broken, I want a refund
  agent: Could you tell me the order number and the amount (eur)?
  user:  it's order 1042
  agent: Could you tell me the amount (eur)?
  user:  it was 39.90 eur
  agent: We've refunded 39.90 EUR for order 1042. Sorry about that.
  -> approve 39.90 EUR after 3 user turns, 2 clarifying questions

2. FORM: generated from the same schema

  Order number *         [____________]
  Reason *               ( ) damaged  ( ) late  ( ) wrong_item  ( ) changed_mind
  Amount (EUR) *         [______]  0.01–500
  Customer's message     [____________]

  submitted with amount 'forty': ['Amount (EUR) must be a number']
  submitted correctly: {'decision': 'approve', 'amount': 39.9, 'reply_draft': "We've refunded 39.90 EUR for order 1042. Sorry about that.", 'needs_human': False}
  -> 1 submission, 0 clarifying questions; errors caught before the agent ran

3. EVENT: a new ticket arrives; the agent drafts, a person reviews

  T-88: suggested partial  -> edited   sent: Sorry for the delay! We've refunded 15.00 EUR.
  T-89: suggested escalate -> accepted sent: We're reviewing your refund for order 2211 and will reply within a day.
  T-90: suggested approve  -> accepted sent: We've refunded 25.00 EUR for order 2212. Sorry about that.

4. BATCH: a CSV from the finance team

  row 1: 1050  approve   12.00 EUR
  row 2: 1051  partial   16.00 EUR
  row 3: abc   error     Order number doesn't look right
  row 4: 1053  reject    0.00 EUR
  row 5: 1054  error     Amount (EUR) must be between 0.01 and 500
```

解读：

- **聊天**用了三轮才收集到三个信息。
- **表单**只用了一轮，并且在任何模型调用之前就捕获了「forty」。
- **事件界面**把队列变成了审阅工作。人修改了一份草稿、接受了两份。接受／编辑／拒绝率就是衡量草稿质量的指标。
- **批处理**完成了每一行好的数据并报告了每一行坏的数据，而不是在第 3 行停下来。

### 运行测试

```bash
python3 -m unittest -v
```

## 应用场景

| 界面 | 这里 | 其他地方 |
|------|------|----------|
| 聊天 | `chat()`，带槽位填充 | 聊天 UI；对开放式帮助仍是合适的默认选择 |
| 表单 | 从 schema 生成的 `render_form()` | JSON Schema 表单库（react-jsonschema-form 等） |
| 事件 | `on_ticket()` | 来自帮助台或 Git 服务商的 webhook；审阅队列 |
| 批处理 | 对 CSV 的 `batch()` | 服务商的批处理 API（更便宜、更慢），用于大型离线任务 |
| 内嵌 | — | 编辑器和收件箱扩展；作为 MCP 工具暴露给其他智能体 |

因为内核有契约，第五种界面成本很低：把它暴露为 MCP 工具（阶段 7），其他智能体也能使用。

## 交付成果

`outputs/skill-choose-agent-surface.md` 是一项关于为智能体选择和设计界面的技能：工作形态、契约、每种工作对应的界面、每种界面的衡量指标，以及错误如何报告。

## 练习

1. **简单。** 让聊天界面使用 schema 的 enum：当缺少原因时，把四个选项作为按钮提供，而不是用自由文本提问。
2. **中等。** 从自由文本预填表单：对粘贴的消息运行 `extract`，显示表单并填入找到的字段，让人确认。这结合了聊天的灵活性与表单的检查。
3. **中等。** 按决策类型跟踪事件界面的接受、编辑和拒绝率，展示人们最常纠正哪些决策。
4. **困难。** 增加内嵌界面：一个小型 HTTP 端点，浏览器扩展可从帮助台页面调用，返回草稿和置信度分数。置信度低时应该怎么办？

## 关键术语

| 术语 | 常见说法 | 实际含义 |
|------|----------|----------|
| 界面（surface） | 「那个 UI」 | 人（或系统）接触智能体的一种方式：聊天、表单、事件、批处理、内嵌 |
| 契约 | 「那个 API」 | 智能体的类型化输入和输出，由每种界面共享 |
| 槽位填充 | 「追问」 | 通过对话收集必填字段 |
| 建议 | 「待审阅的草稿」 | 智能体的输出，在生效前由人接受、编辑或拒绝 |
| 接受率 | 「草稿质量」 | 建议被原样发送的比例；一个直接的质量指标 |

## 延伸阅读

- [Amelia Wattenberger，为什么聊天机器人不是界面的未来](https://wattenberger.com/thoughts/boo-chatbots)
- [Google PAIR，People + AI 指南：心智模型](https://pair.withgoogle.com/chapter/mental-models/)
- [JSON Schema](https://json-schema.org/)
- [OpenAI，批处理 API](https://platform.openai.com/docs/guides/batch)
