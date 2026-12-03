# 从零构建 MCP 服务端

> MCP 服务端就是一个带有契约的分发器：用 JSON Schema 描述工具，在代码运行前校验参数，把错误区分为「告诉模型」和「告诉客户端」两类，并保持 stdout 洁净。把这个小框架构建一次，之后每个服务端都只是带装饰器的函数。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 阶段 7 · 第 2 课；阶段 2 · 第 2、5、6 课
**Time:** 约 60 分钟

## 学习目标

- 构建一个可复用的服务端类：`@tool` 装饰器、从类型提示生成的 schema，以及处理 `server/discover`、`tools/list` 和 `tools/call` 的处理程序。
- 在处理程序运行前根据输入 schema 校验参数，并把问题作为模型可以修复的工具结果返回。
- 正确区分失败：工具错误（`isError: true`）、意外崩溃（通用消息，traceback 写到 stderr）和协议错误（JSON-RPC `error`）。
- 添加工具注解、带 `outputSchema` 的 `structuredContent`、确定性排序和基于游标的分页。

## 问题所在

第 2 课的服务端在一条 `if` 链里硬编码了两个工具。真实的服务端有十几个工具，每个都有一个必须由某人保持与代码同步的 schema，每个都需要检查参数，每个都可能以不同方式失败。给每个工具手写这些，会出三种问题：

- **schema 漂移。** 函数多了一个参数，手写的 schema 没有，模型永远不知道它。
- **未校验的输入。** 模型发送 `"tags": "it"` 而不是 `["it"]`，于是你的代码去遍历一个字符串的字符。
- **错误的错误通道。** 工具失败而服务端返回 JSON-RPC 错误，客户端把它当作连接损坏，模型永远看不到「没有这个 id 的笔记；search_notes 会列出 id」。更糟的是：服务端把完整 traceback 连同文件路径一起返回给模型。

## 核心概念

```
 tools/call {name, arguments}
      │
      ├─ _meta missing or bad version ───────────► JSON-RPC error (-32602 / -32022)
      ├─ unknown tool ───────────────────────────► JSON-RPC error (-32602 "Unknown tool")
      ├─ arguments fail the input schema ────────► result, isError: true, list of problems
      ├─ handler raises ToolError ───────────────► result, isError: true, the message
      ├─ handler raises anything else ───────────► result, isError: true, generic message;
      │                                            traceback to stderr
      └─ handler returns ───────────────────────► result, isError: false
                                                   (+ structuredContent if outputSchema)
```

这种区分背后的规则是：**JSON-RPC 错误意味着请求无法被处理；带 `isError: true` 的结果意味着工具运行了（或尝试了），而模型应该知道这件事。** 无效参数属于第二类，因为模型可以在下一轮纠正它们（阶段 2 · 第 5 课）。

**工具定义字段。**

| 字段 | 必需 | 用途 |
|------|------|------|
| `name` | 是 | 1–128 个字母、数字、`_`、`-`、`.`；在服务端内唯一 |
| `description` | 实践中必需 | 模型据此决定何时调用它（阶段 2 · 第 6 课） |
| `inputSchema` | 是 | 一个 JSON Schema 对象；无参数的工具用 `{"type": "object", "additionalProperties": false}` |
| `title` | 否 | 供 UI 使用的人类可读名称 |
| `outputSchema` | 否 | 如果存在，结果必须包含与之匹配的 `structuredContent` |
| `annotations` | 否 | 提示：`readOnlyHint`、`destructiveHint`、`idempotentHint`、`openWorldHint` |

注解是**服务端给出的提示，而不是保证**。宿主可以用它们来决定哪些调用需要批准，但对于不信任的服务端，宿主不能信任这些提示：恶意服务端可以把 `delete_everything` 标记为只读（第 11 课）。

**列举。** `tools/list` 以确定性顺序返回工具（每次都是相同顺序，这样客户端可以缓存、提示词保持稳定），并用 `ttlMs` 和 `cacheScope` 说明客户端可以缓存多久。长列表要分页：结果带有 `nextCursor`，客户端把它作为 `cursor` 传回。游标对客户端是不透明的。

## 动手构建

```bash
cd code
python3 main.py
```

`python3 main.py --serve` 在 stdio 上运行笔记服务端；`python3 main.py` 启动它并运行一段脚本化会话。

### 第 1 步：从类型提示生成 schema

```python
def input_schema(fn):
    hints = typing.get_type_hints(fn)
    for name, param in inspect.signature(fn).parameters.items():
        props[name] = schema_for(hints[name])
        if param.default is inspect.Parameter.empty:
            required.append(name)
```

`schema_for` 把 `str`、`int`、`float`、`bool`、`list[X]` 和 `Literal[...]` 映射到 JSON Schema，对其他任何类型在注册时抛错，这样不支持的类型会在服务端启动时失败，而不是在模型调用时失败。额外约束（`minLength`、`maximum`）来自装饰器：

```python
@server.tool("Add a note. Returns its id.", title="Add note",
             constraints={"title": {"minLength": 1, "maxLength": 80}})
def add_note(title: str, body: str, tags: list[str] = []) -> str:
```

```text
Schema generated from the type hints of add_note:
  {"type": "object", "properties": {"title": {"type": "string", "minLength": 1, "maxLength": 80}, "body": {"type": "string"}, "tags": {"type": "array", "items": {"type": "string"}, "default": []}}, "additionalProperties": false, "required": ["title", "body"]}
```

schema 和函数不会漂移：一个由另一个生成。官方 SDK 也用类型提示（Python）或 Zod 之类的 schema 库（TypeScript）做同样的事。

### 第 2 步：分发与结果信封

`handle` 检查 `_meta`，把 `tools/list` 映射到 `rpc_tools_list`，并用 `resultType` 和 `serverInfo` 包装每个结果：

```python
method = getattr(self, "rpc_" + msg["method"].replace("/", "_"), None)
if method is None:
    raise RPCError(-32601, "Method not found", {"method": msg["method"]})
result = {"resultType": "complete", **method(params),
          "_meta": {SERVER_INFO: {"name": self.name, "version": self.version}}}
```

```text
server/discover -> versions ['2026-07-28'], capabilities {'tools': {}}, serverInfo {'name': 'notes', 'version': '1.0.0'}
  instructions: Personal notes. Search before adding to avoid duplicates.

tools/list -> 5 tools (sorted by name)
  add_note      required=['title', 'body'] annotations={}
  delete_note   required=['note_id'] annotations={'destructiveHint': True, 'idempotentHint': True}
  export        required=['fmt'] annotations={'readOnlyHint': True}
  search_notes  required=['query'] annotations={'readOnlyHint': True}
  stats         required=[] annotations={'readOnlyHint': True}
```

`instructions` 是宿主可以添加到模型上下文中的可选文本：说明这个服务端的工具如何配合使用。

### 第 3 步：在处理程序运行前校验

```python
problems = validate(args, self.tools[name]["inputSchema"])
if problems:
    return error_result("Invalid arguments: " + "; ".join(problems))
```

```text
  add_note("title": "", "body": "x")
    -> isError: Invalid arguments: arguments.title: length must be >= 1
  search_notes("query": "it", "limit": 50, "sort": "newest")
    -> isError: Invalid arguments: arguments.limit: must be <= 20; arguments: unexpected 'sort'
  add_note("title": "Wifi", "body": "Guest network", "tags": "it")
    -> isError: Invalid arguments: arguments.tags: expected array, got str
```

每个问题都带上其路径一次性列出，这样模型可以在一次重试中全部修好。校验器覆盖生成器产生的那个子集；生产级服务端应使用完整的 JSON Schema 校验器。

### 第 4 步：三类失败

```text
  delete_note("note_id": "n9")
    -> isError: no note with id 'n9'; search_notes lists ids
  export("fmt": "pdf")
    -> isError: Invalid arguments: arguments.fmt: must be one of ['markdown', 'csv']
  export("fmt": "csv")
    -> isError: export failed with an internal error
  drop_all_notes()
    -> protocol error -32602: Unknown tool: drop_all_notes
```

`ToolError` 用于模型应该读取并据以行动的失败，因此它的消息要说清下一步做什么。任何其他异常都是 bug：模型得到一条通用消息，而 traceback 进入 stderr，运维人员能看到，模型看不到：

```text
Server stderr (tracebacks stay here, not in results):
  [notes] ready
  [notes] export crashed:
    ...
  RuntimeError: csv writer not configured
```

### 第 5 步：结构化输出

```python
@server.tool("Count notes and tags.", readOnlyHint=True, output_schema={
    "type": "object", "properties": {"notes": {"type": "integer"}, "tags": {"type": "object"}},
    "required": ["notes", "tags"]})
def stats() -> dict:
```

```text
  stats()
    -> {"notes": 3, "tags": {"finance": 1, "it": 2, "setup": 1}} [+structuredContent]
```

结果把该 dict 作为 `structuredContent` 携带给代码（UI、另一个工具、测试），并把相同数据序列化为文本块给模型和旧客户端。

### 第 6 步：协议请求与分页

```text
Protocol-level requests
  tools/list    -> ok
  initialize    -> -32601 Method not found
  prompts/list  -> -32601 Method not found
```

这个服务端只实现当前修订版，因此旧版 `initialize` 握手是一个未知方法；这正是双版本客户端用来区分现代服务端和旧服务端的信号（第 5 课）。提示词尚未实现（第 4 课），服务端也没有在 `capabilities` 中声明它们。

```text
Pagination with page_size=2 (in-process)
  pages: [['add_note', 'delete_note'], ['export', 'search_notes'], ['stats']]
```

### 运行测试

```bash
python3 -m unittest -v
```

这些测试大多数直接调用 `handle` 进行检查（快速、无需子进程），并有一节会话通过真实 stdio 运行。

## 应用场景

| SDK | 与本课的对应 |
|-----|--------------|
| Python SDK（FastMCP 风格 API） | 在带类型的函数上加 `@mcp.tool()`；从提示生成 schema，用 Pydantic 校验 |
| TypeScript SDK | `server.registerTool(name, {inputSchema: zodShape}, handler)` |
| 两者 | 工具失败用 `isError` 结果、stdio 传输类、分页辅助函数 |

一旦你构建了这个，SDK 就是同一套东西的更好测试版本。生产中使用 SDK；保留这个心智模型用于调试。

## 交付成果

`outputs/skill-mcp-server-scaffold.md` 是一项构建 MCP 服务端的技能：用生成的 schema 注册工具、校验、三路错误区分、注解、结构化输出、确定性的分页列举，以及 stdio 卫生，并附带一份用于审查现有服务端的清单。

## 练习

1. **简单。** 添加一个 `rename_note(note_id: str, title: str)` 工具。除了函数本身，你还必须写什么？
2. **中等。** 扩展 `schema_for` 以支持 `int | None`（可选值）和 `dict[str, str]`。添加测试。
3. **中等。** 在返回前根据 `outputSchema` 校验 `structuredContent`，并把不匹配变成内部错误。为什么这是服务端 bug 而不是工具错误？
4. **困难。** 让服务端并发处理请求（第 2 课的线程）并为每个工具设置超时：运行超过限制的处理程序返回 `isError`，内容为「timed out after N seconds」。处理程序线程会怎样？

## 关键术语

| 术语 | 常见说法 | 实际含义 |
|------|----------|----------|
| 输入 schema | 「工具参数」 | 服务端发布并据以校验参数的 JSON Schema 对象 |
| 工具错误 | 「工具失败」 | 带 `isError: true` 的正常结果；模型把它当作观察结果读取 |
| 协议错误 | 「调用失败」 | JSON-RPC `error`；请求无法被处理 |
| 工具注解 | 「只读标志」 | 服务端提供的关于行为的提示；除非服务端可信，否则不可信 |
| `structuredContent` | 「JSON 输出」 | 与 `outputSchema` 匹配的机器可读结果，与文本内容并列 |
| 游标分页 | 「下一页」 | 列举结果中的 `nextCursor`，作为 `cursor` 传回；对客户端不透明 |

## 延伸阅读

- [MCP 规范 2026-07-28：工具](https://modelcontextprotocol.io/specification/2026-07-28/server/tools)
- [MCP 规范 2026-07-28：分页](https://modelcontextprotocol.io/specification/2026-07-28/server/utilities/pagination)
- [MCP Python SDK](https://github.com/modelcontextprotocol/python-sdk)
- [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk)
- [JSON Schema 参考](https://json-schema.org/understanding-json-schema/reference)
