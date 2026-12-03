# 核心循环与工具注册表

> 循环只写一次，留出五个接入点。之后每个功能都是钩子或工具，绝不是重写。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 15.01 · 为什么要构建一个框架；阶段 3 · 120 行的智能体循环
**Time:** 约 70 分钟

## 学习目标

- 构建一个工具注册表，能从 Python 函数推断 schema、校验参数，并把每个失败变成观察结果。
- 构建带路径牢笼、分页和「先读后改」的工作区文件工具。
- 编写带五个钩子点、共享 token 预算和六种停止原因的框架循环。
- 展示循环能扛住未知工具、损坏的 JSON、缺失参数、路径逃逸和不停重复的模型。

## 问题所在

在 15.01 中，裸循环遇到损坏的 JSON 会崩溃、遇到未知工具会崩溃，调用五十次 `list_files` 也毫不知觉。在循环内部逐个修这些问题，正是循环变成没人敢碰的 600 行函数的原因。

另一条路是现在就决定循环做什么、把什么委派出去。循环掌管操作顺序和停止条件。**注册表**掌管与调用工具有关的一切。其它一切（上下文、权限、追踪）得到一个**钩子**：步骤中一个定义好的、会被调用的位置。如果这件事做对了，15.03 到 15.07 就能在不编辑一次 `loop.py` 的情况下增加功能。

## 核心概念

![循环的一步：messages、before_model、模型调用、after_model，然后对每个工具调用执行 before_tool、registry.call、after_tool 和追加；外加各种停止原因](assets/hook-points.svg)

### 五个钩子点

| 钩子 | 调用时机 | 能做什么 | 使用者 |
|------|--------|-----|---------|
| `before_model(state, messages)` | 每次模型调用前 | 改写历史 | 上下文管理器（15.03） |
| `after_model(state, reply)` | 每次回复后 | 观察 | 追踪器（15.07）、CLI 打印器 |
| `before_tool(state, name, args)` | 每次工具调用前 | 阻止它：返回的字符串成为观察结果 | 权限（15.06）、子智能体深度（15.05） |
| `after_tool(state, name, args, result)` | 每次调用后 | 改写结果 | 追踪器、脱敏 |
| `on_end(state, result)` | 运行结束时 | 观察 | 追踪器 |

任何钩子都可以抛出 `StopRun(reason)` 来干净地结束运行。钩子按列表顺序运行，第一个阻止调用的 `before_tool` 生效。这就是为什么追踪器排在最前：即使权限阻止了调用，它也应该看到。

### 停止原因

| 原因 | 何时 |
|--------|------|
| `final_answer` | 模型回复时没有工具调用 |
| `max_steps` | 达到步数上限 |
| `budget` | 共享 token 预算耗尽（从 15.05 起子智能体也从中取用） |
| `repeated_call` | 同一工具带同样参数，出现三次 |
| `model_error` | 模型调用失败：HTTP 错误、超时、坏回复 |
| 任意值 | 某个钩子抛出了 `StopRun` |

调用第二次重复时，框架会在观察结果里加一条提示（「你之前已经做过完全相同的调用」）。这通常足以让模型在第三次重复导致运行停止前跳出死循环。

### 注册表的保证

| 失败 | 模型得到的观察结果 |
|---------|----------------------------|
| 未知工具 | `error: unknown tool 'grep'. Available: ...` |
| 无效 JSON | `error: arguments were not valid JSON (Expecting ',' delimiter): ...` |
| 缺失、未知或类型错误的参数 | `error: missing required argument(s): path` |
| 工具抛出异常 | `error: ValueError: '../../../etc/passwd' is outside the workspace` |
| 巨大输出 | 保留头部和尾部，中间是 `[... 12,345 characters cut ...]` |

## 动手构建

```bash
cd code
python3 main.py          # scripted
python3 main.py --real   # with AGENT_BASE_URL / AGENT_MODEL
```

### 第 1 步：工具与 schema（`harness/tools.py`）

`Tool` 由名字、描述、JSON Schema、函数，以及后续课程需要的三个标志组成：`read_only`（计划模式和探索者依赖它）、`source`（builtin、`mcp:<server>`、subagent），以及 `match_arg`（权限规则用来匹配的参数）。

```python
@registry.tool(read_only=True)
def read_file(path: str, offset: int = 1, limit: int = 200) -> str:
    """Read a text file with line numbers.

    path: file relative to the workspace root
    """
```

`schema_from_function` 读取函数签名：没有默认值的参数是必填的，注解变成 JSON 类型（包括来自 `from __future__ import annotations` 的字符串注解），docstring 中 `name: text` 形式的行变成描述。

### 第 2 步：安全调用

```python
def call(self, name, args) -> ToolResult:
    tool = self.tools.get(name)
    if tool is None:
        return ToolResult(f"error: unknown tool {name!r}. Available: ...", True)
    parsed, err = parse_args(args)
    if err is None:
        err = validate(parsed, tool.parameters)
    if err:
        return ToolResult(f"error: {err}", True)
    try:
        out = tool.fn(parsed)
    except Exception as e:
        return ToolResult(f"error: {type(e).__name__}: {e}", True)
    return ToolResult(self.clip(out))
```

校验检查 schema 的顶层：必填键、未知键、类型和枚举。在这里抓到的类型不匹配只让模型多花一步。同样的不匹配如果在工具内部才被抓到，可能就赔上一个损坏的文件。

### 第 3 步：工作区工具（`harness/builtin_tools.py`）

每条路径都经过 `Workspace.resolve`，它先解析再检查结果是否位于根目录内。先解析可以同时挡住 `../` 和指向外部的符号链接。`read_file` 给行编号并分页（`offset`、`limit`），因此长文件绝不会整份到达。`edit_file` 只替换一处精确且唯一的片段，而且只针对智能体在本运行中读过的文件。这与阶段 10 用的是同一条规则，出于同样的理由：模型编辑它看过的东西，而不是它想象的东西。

### 第 4 步：循环（`harness/loop.py`）

```python
while state.step < self.max_steps:
    if self.budget.exhausted:
        reason = "budget"; break
    state.step += 1
    for h in self.hooks:
        messages = h.before_model(state, messages)
    reply = self.llm(messages, self.tools.schemas())
    self._count(state, messages, reply)          # provider usage if reported, else an estimate
    for h in self.hooks:
        h.after_model(state, reply)
    messages.append(reply)
    if not reply.get("tool_calls"):
        reason, answer = "final_answer", reply["content"]; break
    for c in reply["tool_calls"]:
        messages.append(self._act(state, c, seen))   # before_tool -> registry.call -> after_tool
    if any(n >= self.repeat_limit for n in seen.values()):
        reason = "repeated_call"; break
```

预算是一个对象，而不是一个数字，因此子智能体可以共享父智能体的预算（15.05）。用量在服务商报告时取自其 `usage` 字段，未报告时按每 token 4 个字符估算。

### 输出

脚本化模型在正确做事之前会犯五个错误：

```text
5 tools: list_files, read_file, search, write_file, edit_file

task: What does restock() in this project do, and is there anything wrong with it?
  think   Let me grep for it.
  error   grep({"pattern": "restock"}) -> error: unknown tool 'grep'. Available: edit_file, list_files, read_file, search, write_file
  error   search({}) -> error: arguments were not valid JSON (Expecting ',' delimiter): {"pattern": "def restock"
  error   read_file({}) -> error: missing required argument(s): path
  error   read_file({"path": "../../../etc/passwd"}) -> error: ValueError: '../../../etc/passwd' is outside the workspace
  ok      search({"pattern": "def restock"}) -> inventory/stock.py:4: def restock(levels: dict, item: str, qty: int) -> dict:
  ok      read_file({"path": "inventory/stock.py"}) -> 1  """Stock levels for a small shop. Levels are plain dicts: {item: quantity}."""

answer: restock() returns a copy of the levels with `new[item] = qty` (inventory/stock.py:9). That replaces the existing quantity instead of adding to it, so restocking 2 apples onto 3 gives 2, not 5.
stop: final_answer after 7 steps · 6 tool calls · ~1,346 tokens

stop reasons, one run each:
  final_answer   after 1 step(s)
  max_steps      after 3 step(s)
  repeated_call  after 3 step(s)
  budget         after 4 step(s)
  model_error    after 1 step(s)   (scripted model ran out of replies)
```

用 `--real` 对着 llama3.2（3B，通过 Ollama）时，循环跑得很顺畅，但模型没干活。它调用了一次 `list_files`，从没打开 `stock.py`，然后凭想象回答：

```text
  ok      list_files({"pattern": "*.py"}) -> inventory/__init__.py

answer: The `restock()` function in the provided project is used to update the quantity of an item in the inventory. ...
2.  No validation for negative quantities: The function allows any value to be passed as the new quantity, ...
stop: final_answer after 2 steps · 1 tool calls · ~880 tokens
```

这个函数*确实*会拒绝非正数数量，而真正的 bug（替换而不是累加）根本没被提到。循环无法让模型在回答前先去看一眼。后面的课程会加上能抓住这一点的部件：评估（15.07）和验证（15.08）。

### 运行测试

```bash
python3 -m unittest -v
```

16 个测试覆盖：
- schema 推断；
- 注册表转成观察结果的每一种失败；
- 裁剪；
- 路径牢笼，包括符号链接逃逸；
- 分页和先读后改；
- 工具调用 id 的匹配；
- 每一种停止原因；
- 使用服务商所报用量的共享预算；
- 阻止与停止的钩子；
- 从历史继续对话。

## 应用场景

| 关注点 | 这里 | 生产环境中的对应物 |
|---------|------|------------------------|
| 从函数生成 schema | `schema_from_function` | OpenAI Agents SDK 的 `@function_tool`、Pydantic AI 工具、LangChain 的 `@tool` |
| 错误作为观察结果 | `ToolRegistry.call` | 大多数 SDK 默认把工具错误返回给模型；检查一下你的 |
| 钩子点 | `Hook` | Claude Code 钩子（`PreToolUse`、`PostToolUse`）、LangGraph 节点、SDK 生命周期钩子 |
| 停止条件 | `max_steps`、`Budget`、`repeat_limit` | Agents SDK 的 `max_turns`、LangGraph 的递归限制 |

## 交付成果

`outputs/skill-harness-core.md` 是一项用于审查智能体核心循环的技能：它检查本课的钩子点、停止原因、错误处理和注册表保证，并指出缺失之处。

## 练习

1. **简单。** 为没有内容也没有工具调用的回复增加一个 `empty_reply` 停止原因。应该停止还是重试一次？
2. **中等。** 用线程池并行执行同一回复中彼此独立的工具调用，但让结果保持原始顺序。哪些钩子需要线程安全？
3. **中等。** `validate` 只检查 schema 的顶层。把它扩展到嵌套对象和对象数组，然后写一个带有嵌套 `filter` 对象的 MCP 风格 schema 的测试。
4. **困难。** 为 `model_error` 增加指数退避重试，但只对值得重试的错误（429、5xx、超时），绝不对 400 或 401 重试。把它放在该在的地方。那是循环、`llm.py`，还是一个包装用的 LLM？

## 关键术语

| 术语 | 常见说法 | 实际含义 |
|------|-----------------|------------------------|
| 工具注册表 | 「工具列表」 | 名称 → 工具，带有给模型看的 schema 和一种安全的调用方式 |
| 钩子 | 「中间件」 | 循环在固定点调用的函数，能改写、阻止、记录或停止 |
| 路径牢笼 | 「路径沙箱」 | 解析每条路径并拒绝工作区根目录之外的任何东西 |
| 停止原因 | 「它为什么结束」 | 运行结束的已记录原因，来自一个固定集合 |
| 预算 | 「token 上限」 | 一个共享计数器，耗尽即结束运行，子智能体也算在内 |

## 延伸阅读

- [JSON Schema 参考](https://json-schema.org/understanding-json-schema/reference)
- [OpenAI，函数调用指南](https://platform.openai.com/docs/guides/function-calling)
- [Anthropic，工具使用概览](https://docs.anthropic.com/en/docs/build-with-claude/tool-use/overview)
- [Claude Code 钩子](https://docs.anthropic.com/en/docs/claude-code/hooks)
