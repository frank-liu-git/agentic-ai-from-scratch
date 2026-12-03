# 用 120 行代码实现智能体循环

> 智能体就是一个带有工具箱的 while 循环中的模型。其余的一切都只是围绕这个循环的脚手架。

**Type:** 构建
**Languages:** Python（仅标准库）
**Prerequisites:** 阶段 2 · 工具使用与函数调用（Tool Use & Function Calling）
**Time:** 约 60 分钟

## 学习目标

- 说出智能体每一轮的三个动作（think、act、observe，即思考、行动、观察），以及缺少其中一个时会出什么问题。
- 仅用标准库实现一个完整的智能体循环，包含工具注册表、步数预算和停止条件。
- 把每一次工具失败都变成模型可以从中恢复的观察结果（observation），而不是让异常终止整个运行。
- 把脚本化模型替换成真实模型（Ollama、OpenAI 或任何与 OpenAI 兼容的服务），而无需改动循环本身。

## 问题所在

问模型「珠穆朗玛峰有多高（以英尺计）？」，你会得到一个自信满满的句子。也许它是对的，也许换算差了几百英尺。模型无法查询任何东西，也无法检查自己的算术。它只能生成文本。

工具调用（第 2 阶段）给了模型一种*请求*某个动作的方式。但一次工具调用并不等于一个智能体。真实任务需要多个步骤：查点东西、用结果做计算、发现答案似乎不对、再试一次。必须有某个东西去运行被请求的工具、把结果交回模型、再给模型一轮机会，并持续这样做，直到任务完成或预算耗尽。

这个东西就是智能体循环。它大约 40 行逻辑，而你用过的每一个智能体产品（编码智能体、研究智能体、浏览器智能体）都在运行它的某个版本。

## 核心概念

![智能体循环：模型思考，判断它是否请求了工具，你的代码执行并观察，结果被追加到只增不减的消息缓冲区中，步数预算阻止失控的循环](assets/agent-loop.svg)

### 思考 → 行动 → 观察

循环的每一轮做三件事：

| 动作 | 谁来做 | 发生什么 |
|------|--------|----------|
| **思考（Think）** | 模型 | 阅读完整的消息历史，要么给出答案，要么请求工具调用 |
| **行动（Act）** | 你的代码 | 按名称查找每个被请求的工具，并用模型给出的参数运行它 |
| **观察（Observe）** | 你的代码 | 把每个结果作为 `tool` 消息追加到历史中，与其调用 id 绑定 |

然后循环回到**思考**。模型现在看到了自己早先的推理以及真实的结果，所以下一次决策是有事实依据的，而不是凭记忆。

这就是 ReAct 模式（Yao 等人，2022）：把推理与行动交错进行，让每一步都能对上一步所揭示的情况做出反应。

### 每个循环都需要的五个部分

1. **一个只增不减的消息缓冲区。** system、user、assistant、tool、assistant、tool……这段历史*就是*智能体的工作记忆。
2. **一个工具注册表。** 名称 → 函数，外加每个工具一份 JSON schema，让模型知道它能调用什么。
3. **一个停止条件。** 最常见的是「模型回复时没有请求任何工具」。那条回复就是最终答案。
4. **一个步数预算。** 没有 `max_steps`，一个困惑的模型可能永远循环下去，烧掉你的 token 预算。
5. **一个观察格式化器。** 工具输出，*包括错误*，必须变成字符串。崩溃会终结整个运行；而错误字符串则给模型一个修正其调用的机会。

### 为什么错误也是观察

模型时不时就会写出格式错误的调用：工具名写错、JSON 损坏、参数类型不对。如果你的循环抛出异常，运行就结束了。如果它返回 `"error: arguments were not valid JSON"`，模型通常会在下一轮自我纠正。把每一次失败都当作信息。

## 动手构建

所有代码都在 `code/main.py` 中。先运行它：

```bash
cd code
python3 main.py
```

```text
user      How tall is Mount Everest in feet?
  think    I need the height first.
  act      -> lookup({"topic": "Mount Everest height"})
  observe  <- 8849 metres
  think    Now convert metres to feet.
  act      -> calculator({"expression": "8849 * 3.28084"})
  observe  <- 29032.153159999998
  think    Mount Everest is 8,849 m, about 29,032 ft tall.

stop: final_answer after 3 step(s)
```

### 第 1 步：工具注册表

`@registry.tool` 装饰器读取函数的签名和文档字符串，构建模型看到的 schema。类型提示会变成 JSON Schema 类型。

```python
@registry.tool
def calculator(expression: str) -> float:
    """Evaluate an arithmetic expression like '2 * (3 + 4)'."""
```

计算器会遍历 Python 的 AST，只允许数字和算术运算符。绝不要对模型输出使用 `eval()`：工具参数是不可信任的输入。

### 第 2 步：安全地调用工具

`ToolRegistry.call` 处理全部三种失败模式（未知工具、损坏的 JSON、工具内部异常），并把每一种都以 `error: …` 字符串的形式返回。

### 第 3 步：循环本身

```python
for step in range(1, max_steps + 1):
    reply = llm(messages, tools.schemas)            # think
    messages.append(reply)
    calls = reply.get("tool_calls") or []
    if not calls:                                   # stop: no action requested
        return Result(reply.get("content") or "", "final_answer", step, messages)
    for call in calls:                              # act, then observe
        fn = call["function"]
        observation = tools.call(fn["name"], fn.get("arguments", "{}"))
        messages.append({"role": "tool", "tool_call_id": call["id"], "content": observation})
return Result("", "max_steps", max_steps, messages)  # stop: budget spent
```

这就是整个智能体。注意 `tool_call_id`：当模型在一轮中请求多个工具时，正是这个 id 让每个结果都能匹配回它对应的请求。

### 第 4 步：模型只是一个函数

`run_agent` 并不关心回复来自哪里。它接受任何可调用对象 `llm(messages, schemas) -> message`。这给了你两种模型：

- `scripted_llm(script)` 重放固定的 assistant 消息。它是确定性的、免费的，适合测试（见 `code/test_main.py`）。
- `openai_compatible_llm(base_url, model)` 用 `urllib` 发送真实的 `POST /chat/completions`。它适用于 Ollama、OpenAI、vLLM 和 LM Studio。

用一个本地模型来运行它：

```bash
ollama pull llama3.2
AGENT_BASE_URL=http://localhost:11434/v1 AGENT_MODEL=llama3.2 python3 main.py
```

### 第 5 步：观察一个小模型如何失败

小型本地模型有时会把工具调用*写成纯文本*，而不是使用 `tool_calls` 字段。当我们用 `llama3.2`（3B）运行这一课时，回复是这样的：

```text
think    {"name": "dictionary", "parameters": {"key": "Mount Everest height in feet", ...}}
stop: final_answer after 1 step(s)
```

循环完全照做了它被要求做的事：没有 `tool_calls`，所以就停下了。模型凭空捏造了一个 `dictionary` 工具，并把调用放进了文本里。这是现实世界中最常见的失败之一，练习 3 会让你处理它。

### 运行测试

```bash
python3 -m unittest -v test_main
```

六个测试覆盖了正常路径、按顺序反馈的观察、步数预算、每一条错误路径、schema 生成，以及计算器的安全性。

## 实际应用

你将在第 9 阶段遇到的每一个框架，都封装了这同一个循环：

| 框架 | 循环所在之处 |
|-----------|----------------------|
| LangGraph | 一个 `agent` 节点和一个 `tools` 节点，两者之间有一条条件边 |
| OpenAI Agents SDK | `Runner.run()` 循环运行，直到产生最终输出或达到 `max_turns` |
| Claude Agent SDK | query 循环运行工具并反馈结果，直到该轮结束 |
| CrewAI / AutoGen | 每个智能体都运行这个循环；框架在智能体之间传递消息 |

一旦你亲手写过它，框架就只是关于检查点、追踪和易用性的一种选择。它不再是一个谜。

## 交付成果

`outputs/skill-agent-loop.md` 是一份技能，你的编码智能体可以加载它。它解释这个循环，并用任何语言生成正确、经过测试的实现，内置五个部分以及「错误即观察」规则。

## 练习

1. **简单。** 添加一个 `max_tool_calls_per_step` 限制。循环应该告诉模型哪些调用被跳过了？
2. **中等。** 添加一个 `finish(answer)` 工具，并在它被调用时停止，而不是在「没有工具调用」时停止。哪种设计更经常误过早结束一次运行，为什么？
3. **中等。** 检测写在 `content` 中以 JSON 形式出现的工具调用（第 5 步）。反馈一条类似 `"error: call tools with tool_calls, not text"` 的观察，并再给模型一轮机会。用一条脚本化回复来测试它。
4. **困难。** 在 `Result` 中记录每一步的实际耗时和 token 用量。最后打印一张成本表。在你的 Ollama 运行中，哪一步最昂贵？

## 关键术语

| 术语 | 人们怎么说 | 它实际的含义 |
|------|-----------------|------------------------|
| 智能体（Agent） | 「自主 AI」 | 一个循环：模型思考、请求工具、看到结果，然后重复直到停止 |
| ReAct | 「推理与行动」 | 把推理与工具调用交错进行，让每一步都能对真实的观察做出反应 |
| 观察（Observation） | 「工具结果」 | 工具输出（或错误）的字符串形式，作为 `tool` 消息追加 |
| 停止条件（Stop condition） | 「完成时」 | 一次没有工具调用的回复、一个 `finish` 工具、步数预算，或一道护栏 |
| 步数预算（Step budget） | 「最大迭代次数」 | 对轮次的一个硬性上限，把无限循环变成一次干净的 `max_steps` 停止 |

## 延伸阅读

- [Yao 等人，*ReAct: Synergizing Reasoning and Acting in Language Models*（2022）](https://arxiv.org/abs/2210.03629)
- [Anthropic，*Building Effective Agents*（2024）](https://www.anthropic.com/research/building-effective-agents)
- [OpenAI，函数调用指南](https://platform.openai.com/docs/guides/function-calling)
- [Ollama，与 OpenAI 的兼容性](https://github.com/ollama/ollama/blob/main/docs/openai.md)
