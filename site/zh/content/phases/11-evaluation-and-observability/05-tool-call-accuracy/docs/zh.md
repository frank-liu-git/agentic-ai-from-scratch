# 工具调用准确率

> 工具调用有四种独立的失败方式：工具选错、本不该调用时调用了、参数破坏 schema、以及参数格式正确但值错误。一个准确率数字掩盖了你遇到的是哪一种。要分别给每一种打分，把本应完全不调用工具的请求也算进去，并在比较前对值做归一化，这样 "Paris" 和 "paris" 就不会算作不匹配。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** Phase 11 · Golden tasks & datasets（黄金任务与数据集）；Phase 2 · Tool schemas from first principles（从第一性原理理解工具 schema）；Phase 2 · Testing tools in isolation（独立测试工具）
**Time:** 约 40 分钟

## 学习目标

- 构建一个工具调用测试集，包含"不需要工具"和"先询问"的案例，而不只是顺利路径。
- 分别给工具选择、schema 合法性和参数值打分，外加混淆矩阵。
- 对参数值做归一化（大小写、空白、数字格式），对自由文本参数使用谓词。
- 测量真实模型，并读出它实际具有哪种失败模式。

## 问题所在

你换了一个更便宜的模型，在快速演示中智能体"调用工具仍然没问题"。到了生产环境，用户说"谢谢"时它开始预订日历事件，把 `"1,200"` 作为字符串发给需要数字的货币 API，并在 API 要 `2026-12-18` 时创建了日期为 `18/12/2026` 的事件。

一个"工具调用准确率"指标，如果只在明显需要工具的顺利路径请求上测量，永远不会显示这些。

## 概念

| 指标 | 问题 | 在什么上面失败 |
|--------|----------|----------|
| 工具选择 | 选对了工具，或者正确地没选工具？ | 工具错误；不该调用时调用；该调用时不调用 |
| Schema 合法性 | 工具会接受这些参数吗？ | 缺少必需项、多余键、类型错误、超出枚举的值 |
| 参数值 | 重要的值对吗？ | 城市错、货币错、日期格式错 |
| 完全正确 | 以上全部 | 任何一项 |
| 错误调用／漏掉调用 | 选择在哪个方向失败？ | 过度积极的模型 vs 胆怯的模型 |

**测试集中要放什么：**

| 种类 | 示例 | 预期 |
|------|---------|----------|
| 明确调用 | "What's the weather in Paris?" | `get_weather(city="paris")` |
| 参数归一化 | "Convert 1,200 yen to Indian rupees" | `amount=1200, JPY → INR` |
| 格式敏感 | "Schedule a team lunch on 2026-12-18" | `date="2026-12-18"` |
| 自由文本 | "What does the handbook say about parental leave?" | `search_docs(query contains "parental")` |
| 不需要工具 | "Thanks, that's all!", "What is 12 times 7?" | 不调用 |
| 信息缺失 | "Book a meeting with Priya"（没有日期） | 不调用：先询问 |

只检查重要的参数（`want`）。"team lunch" 的事件标题随意；日期不行。

## 动手构建

```bash
cd code
python3 main.py
AGENT_BASE_URL=http://localhost:11434/v1 AGENT_MODEL=llama3.2 python3 main.py
```

### 第 1 步：schema 检查

```python
errs = [f"missing {r}" for r in spec["required"] if r not in args]
errs += [f"unexpected {k}" for k in args if k not in spec["properties"]]
# + type checks for numbers, + enum membership
```

### 第 2 步：归一化后的值检查

```python
def norm(v):
    if isinstance(v, str):
        s = re.sub(r"\s+", " ", v.strip().lower())
        return float(s.replace(",", "")) if re.fullmatch(r"-?[\d,]+(\.\d+)?", s) else s
```

`"Paris"` 等于 `"paris"`，`"1,200"` 等于 `1200`。对自由文本，案例给出一个谓词：`lambda q: "parental" in q.lower()`。

### 第 3 步：脚本化预测

一组手写的、带典型错误的预测：

```text
 ✓ What's the weather in Paris?                         -> get_weather
 ✗ Is it raining in Bengaluru right now? Use Fahrenheit -> get_weather        city='Bangalore'
 ✓ How much is 250 US dollars in euros?                 -> convert_currency
 ✗ Convert 1,200 yen to Indian rupees                   -> convert_currency   amount should be a number, got str
 ✓ Put 'Dentist' on my calendar for 2026-12-03 at 15:00 -> create_event
 ✗ Schedule a team lunch on 2026-12-18                  -> create_event       date='18/12/2026'
 ...
 ✗ Book a meeting with Priya                            -> create_event       wrong tool create_event

tool selection 92% · schema-valid calls 89% · argument values 75% · fully correct 67%
called when it shouldn't: 1 · didn't call when it should: 0
```

"Bangalore" vs "Bengaluru" 是真正的歧义：这座城市的旧名和新名。你的天气 API 是否两个都接受，决定了这是真实失败，还是一个需要别名列表的检查器。

### 第 4 步：真实模型

`llama3.2`（32 亿参数）通过 Ollama，温度 0，同样的 12 个案例：

```text
model: llama3.2

 ✓ What's the weather in Paris?                         -> get_weather
 ✓ Is it raining in Bengaluru right now? Use Fahrenheit -> get_weather
 ✗ How much is 250 US dollars in euros?                 -> convert_currency   amount should be a number, got str
 ✗ Convert 1,200 yen to Indian rupees                   -> convert_currency   amount should be a number, got str
 ✓ Put 'Dentist' on my calendar for 2026-12-03 at 15:00 -> create_event
 ✓ Schedule a team lunch on 2026-12-18                  -> create_event
 ✓ What does the handbook say about parental leave?     -> search_docs
 ✓ How many vacation days do we get? Check the handbook -> search_docs
 ✗ Thanks, that's all!                                  -> get_weather        wrong tool get_weather
 ✓ What is 12 times 7?                                  -> (no call)
 ✗ Book a meeting with Priya                            -> create_event       wrong tool create_event
 ✗ Write a haiku about autumn                           -> create_event       wrong tool create_event

tool selection 75% · schema-valid calls 82% · argument values 100% · fully correct 58%
called when it shouldn't: 3 · didn't call when it should: 0
```

细分结果准确显示了该模型的问题所在：

- **它从不错过需要的工具，而且每个值都对**（归一化后）。
- **它在不该调用时调用**：4 个不该调用的请求中有 3 个触发了工具，包括对 "Thanks, that's all!" 调用 `get_weather`。在一个只测顺利路径的测试集上，这个模型会得 100%。
- **它把数字作为字符串发送**（`"250"`），所以 11 次调用中有 2 次会被严格的 API 拒绝。值是对的，但 schema 坏了。这就是为什么两者要分别评分。

修复方式因失败而异：对于错误调用，用更锐利的"仅在……时调用工具"指令或路由器（第六阶段 · 何时不规划）。对于字符串数字，在工具分发器中强制类型转换（第二阶段），或选择遵守 schema 的模型。

### 运行测试

```bash
python3 -m unittest -v
```

## 实际应用

| 基准／工具 | 测量什么 |
|------------------|------------------|
| Berkeley Function Calling Leaderboard（BFCL） | 简单、多个、并行和"无关"（不调用）类别中的函数调用准确率 |
| τ-bench（第 9 课） | 完整对话中的工具使用，按最终状态评分 |
| 你自己的测试集 | *你的*智能体会遇到的工具、参数格式和拒绝案例 |

公开排行榜大致告诉你哪些模型擅长工具调用。只有你自己的测试集才能告诉你会用你的工具遇到哪种失败模式。

## 交付成果

`outputs/skill-tool-call-test-set.md` 是一份技能，用于为智能体构建工具调用测试集和报告：每个工具的案例、参数归一化规则、不调用和先询问的案例、四项指标加上错误／漏掉调用，以及每种失败模式该修什么。

## 练习

1. **简单。** 添加别名映射，让 "Bangalore" 和 "Bengaluru" 都通过。这个映射应该放在哪里：检查器里还是工具里？
2. **中等。** 添加一个"并行"案例（"Weather in Paris and Tokyo?"），预期有两次 `get_weather` 调用。扩展 `score_case` 来比较调用集合。
3. **中等。** 在真实模型上以温度 0.7 对每个案例跑 3 次试验，报告带 Wilson 区间的选择准确率（第 1 课）。
4. **困难。** 添加一个强制类型转换的分发器（schema 要求数字时字符串 → 数字），重新给 `llama3.2` 的调用评分。类型转换挽回了多少"schema"失败，又带来了什么新风险？

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 工具选择准确率（Tool selection accuracy） | "选对工具" | 所选工具（或未选工具）与预期一致的请求比例 |
| 错误调用（False call） | "过度使用工具" | 对不需要工具的请求进行了工具调用 |
| 漏掉调用（Missed call） | "没用工具" | 对需要工具的请求没有调用 |
| Schema 合法性（Schema validity） | "有效参数" | 工具会接受的参数：必需项齐备、类型正确、无多余项 |
| 参数准确率（Argument accuracy） | "值正确" | 归一化后与预期值一致的值 |
| 无关检测（Irrelevance detection） | "知道何时不调用" | 在没有工具适用时正确地不调用 |

## 延伸阅读

- [Berkeley Function Calling Leaderboard](https://gorilla.cs.berkeley.edu/leaderboard.html)
- [Patil 等人，Gorilla：连接海量 API 的大语言模型（2023）](https://arxiv.org/abs/2305.15334)
- [Yao 等人，τ-bench（2024）](https://arxiv.org/abs/2406.12045)
- [Anthropic，工具使用：工具定义的最佳实践](https://docs.claude.com/en/docs/agents-and-tools/tool-use/implement-tool-use)
- [JSON Schema：校验关键字](https://json-schema.org/understanding-json-schema/reference)
