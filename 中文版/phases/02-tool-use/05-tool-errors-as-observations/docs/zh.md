# 把工具错误当作观察结果

> 当工具失败时，错误消息是模型唯一能学到的东西。为模型写它：出了什么问题，重试是否有用，以及如果你能算出来，应该改发什么确切的值。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 阶段 2 · 课程 1–3；阶段 3 · 课程 1
**Time:** 约 40 分钟

## 学习目标

- 抛出带类型的工具错误（未找到、输入无效、速率受限），并附带提示和可选细节。
- 用四种方式渲染同一个错误（traceback、简略、规则、精确），并比较每种方式告诉了模型什么。
- 衡量真实模型的*下一次*调用从每种风格中恢复的频率。
- 知道什么时候更好的错误消息还不够，而应该让工具自己处理输入。

## 问题所在

阶段 3 确保了工具失败不会让循环崩溃：它们会变成观察结果。但观察结果可能是没用的。比较一下订单查询失败时模型收到的内容：

```text
Traceback (most recent call last):
  File "/home/you/agent/main.py", line 177, in failing_observation
    TOOLS[name](**args)
    ~~~~~~~~~~~^^^^^^^^
  File "/home/you/agent/main.py", line 79, in lookup_order
    raise NotFound(f"no order with id {order_id!r}", hint="Order ids look like 'A-1001' (letter A, dash, 4 digits).",
                   **extra)
main.NotFound: no order with id '1001'
```

```text
error: not found
```

```json
{"error": "not_found", "tool": "lookup_order", "message": "no order with id '1001'", "retryable": false,
 "hint": "Order ids look like 'A-1001' (letter A, dash, 4 digits).", "did_you_mean": {"order_id": "A-1001"}}
```

第一种是写给 Python 开发者的，第二种谁也没写。第三种是写给模型的。但模型真的会用吗？

## 概念

### 工具错误有四个部分

| 部分 | 示例 | 为什么模型需要它 |
|------|---------|------------------------|
| 类别（Kind） | `not_found`、`invalid_input`、`rate_limited` | 不同类别需要不同的修复 |
| 消息（Message） | `no order with id '1001'` | 发生了什么，并引用了出错的值 |
| 可重试（Retryable） | 仅对瞬时错误为 `true` | 告诉它再次发送同样的调用是否有用 |
| 提示 / did_you_mean | "ids look like A-1001" / `{"order_id": "A-1001"}` | 应该改发什么 |

### 本课中的四种风格

| 风格 | 包含 |
|-------|----------|
| traceback | Python 的完整堆栈跟踪 |
| terse（简略） | `error: not found` |
| rule（规则） | 类别、消息、是否可重试，以及一条通用提示 |
| exact（精确） | 同样的内容，再加上 `did_you_mean`：工具能算出来时的修正值 |

## 动手构建

```bash
cd code
python3 main.py              # the four styles for each failure
python3 main.py --live 3     # does llama3.2's next call recover?
```

### 第 1 步：带类型的错误

`ToolError` 携带一个 `kind`、`retryable`、一个 `hint` 和 `details`。`NotFound`、`InvalidInput` 和 `RateLimited` 一次性设定好它们的类别和可重试性，因此各个工具只需抛出正确的类并附上消息。

### 第 2 步：知道修复方法的工具

每个工具都真实地失败，而且有几个能算出正确的值：`lookup_order` 找到数字与 `1001` 匹配的订单；`get_weather` 知道 Bombay 现在叫 Mumbai；`convert` 把 "EURO" 映射为 "EUR"；`book_room` 用 `resolve_weekday` 把 "this Friday" 解析为 `2026-11-27`。那个值进入 `details["did_you_mean"]`，而且只有 `exact` 风格会显示它。

### 第 3 步：衡量下一次调用

每个场景都从这样一段对话开始：模型的第一次调用已经失败（因此每次运行都以同样的方式失败），随后是一条 "Continue" 用户回合，它保持 llama3.2 的工具可见（阶段 3 · 课程 4）。然后问一个问题：模型下一次调用是正确的修复吗？

```text
scenario             traceback       terse        rule       exact
wrong id format            0/3         0/3         0/3         0/3
renamed city               0/3         0/3         0/3         3/3
bad currency code          3/3         3/3         3/3         3/3
vague date                 0/3         0/3         0/3         0/3
rate limited               3/3         3/3         3/3         3/3
total                     6/15        6/15        6/15        9/15
```

早先的一次运行，在 rule/exact 拆分之前，只有一种"可行动"风格，它把替换后的城市放进提示里（"'Bombay' is now called 'Mumbai'"）。它同样得了 9/15，在改名城市上同样是 3/3。

### 第 4 步：模型实际做了什么

看看表格背后的调用：

1. **对任何错误的默认反应都是把同样的调用再发一次。** 在"id 格式错误"之后，每种风格都再次得到 `lookup_order({"order_id": "1001"})`。在"日期含糊"之后，每种风格都再次得到 `book_room({"date": "this Friday"})`。
2. **这就是为什么"速率受限"到处都是 3/3。** 在那里，重试同样的调用*就是*修复方法，所以即使是 traceback 也"有用"。不要把通过当成模型理解了的证据。
3. **"货币代码错误"到处都是 3/3，因为模型本来就知道答案。** 它不需要提示就发了 `EUR`。
4. **确切的值只帮上了一次：改名的城市。** 有了 `did_you_mean: {"city": "Mumbai"}`，模型 3/3 地切换到了 Mumbai。仅靠通用规则从未做到这一点。
5. **确切的值对订单 id 和日期没有帮助**，尽管 `A-1001` 和 `2026-11-27` 就摆在错误里。模型保留了用户自己的措辞。对于为什么城市不一样，我们没有确信的解释；重要的是测量结果。

### 第 5 步：那该怎么办

用 `exact` 风格写错误：它从未得分更低，而且是唯一胜过其他风格的风格。但对 llama3.2 来说，更好的消息只修好了五分之一的情况。当工具能毫不含糊地算出正确的值时，考虑让工具*接受*它：`book_room("this Friday")` 可以自己解析日期，并在结果中说明（"booked 2026-11-27, this Friday"）。那是工具设计，属于课程 6。强大的托管模型使用提示要可靠得多；测量你自己的模型。

### 运行测试

```bash
python3 -m unittest -v test_main
```

十个测试：traceback 和简略风格、rule 与 exact 的输出、可重试标志、每个场景第一次都失败、计算出的建议、星期解析、速率限制后成功、恢复检查（包括实时重复调用），以及对话形状。

## 运用它

| 位置 | 错误约定 |
|-------|------------------|
| MCP | 工具结果带 `isError: true`，以及模型读取的文本内容块 |
| Anthropic | `tool_result` 带 `is_error: true` |
| OpenAI Agents SDK | `failure_error_function` 控制工具抛出时模型得到的文本 |
| LangChain / LangGraph | `ToolException`、`handle_tool_error` 把异常转成消息 |

大多数框架都让你控制错误*文本*。用它：一条结构化、具体的消息，永远不要是原始 traceback（它还会泄露文件路径和内部结构）。

## 交付它

`outputs/skill-tool-error-messages.md` 是一项技能，它把项目的工具错误重写成面向模型的带类型观察结果：包含类别、可重试标志、提示，以及工具能算出正确值时的 `did_you_mean`，并在真实模型上衡量恢复情况。

## 练习

1. **简单。** 添加一个 `PermissionDenied` 错误类别（不可重试）和一个抛出它的工具。什么提示会有帮助？
2. **中等。** 让 `book_room` 通过自己解析来接受 "this Friday"，并返回 "booked 2026-11-27 (this Friday)"。重跑该场景。现在模型对用户说什么？
3. **中等。** 从 `conversation()` 中移除 "Continue" 用户回合。分数如何变化？（提示：阶段 1 · 课程 4。）
4. **困难。** 把 `next_call` 指向某个托管模型的 API，对它运行同一张表。在那里 exact 风格会胜过 rule 风格吗？

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 工具错误观察结果（Tool error observation） | "错误消息" | 工具失败时模型得到的文本 |
| 可重试（Retryable） | "瞬时的" | 再次发送同样的调用可能会成功 |
| 提示（Hint） | "错误帮助" | 修复输入的通用规则 |
| did_you_mean | "建议" | 由工具算出的、确切的修正值 |
| 恢复（Recovery） | "自我纠正" | 模型的下一次调用修复了问题 |

## 延伸阅读

- [Anthropic, Tool use: handling errors with `is_error`](https://docs.anthropic.com/en/docs/agents-and-tools/tool-use/implement-tool-use#handling-tool-use-and-tool-result-content-blocks)
- [Model Context Protocol, Tools: error handling](https://modelcontextprotocol.io/docs/concepts/tools#error-handling-2)
- [Anthropic Engineering, *Writing effective tools for agents*](https://www.anthropic.com/engineering/writing-tools-for-agents)
- [OpenAI Agents SDK, Handling errors in function tools](https://openai.github.io/openai-agents-python/tools/#handling-errors-in-function-tools)
