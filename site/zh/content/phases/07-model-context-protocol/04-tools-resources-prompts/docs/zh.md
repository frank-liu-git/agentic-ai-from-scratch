# 工具、资源与提示词

> 服务端提供三类东西，区别在于由谁决定何时使用它们。模型调用工具。应用程序附加资源。用户选择提示词。把一种能力放错类别，要么模型够不到它，要么它够到了不该碰的东西。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 阶段 7 · 第 3 课；阶段 4 · 第 1 课
**Time:** 约 50 分钟

## 学习目标

- 实现资源（`resources/list`、`resources/read`、`resources/templates/list`），支持文本和二进制内容以及 URI 模板。
- 通过资源模板从文件夹提供文件，且不存在路径穿越问题，包括编码后的 `..` 和符号链接。
- 实现提示词（`prompts/list`、`prompts/get`），支持必填和可选参数，并在消息中嵌入资源。
- 用 `resource_link` 结果把工具与资源链接起来，并按 `ttlMs` 缓存列举和读取结果。

## 问题所在

第 3 课的服务端只有工具。模型想从它那里拿到任何东西，都必须通过工具调用来请求。这对两类内容来说是错的：

- **应用程序已经知道需要的上下文。** IDE 知道打开的是哪个文件；客服应用知道智能体正在处理哪张工单。让模型先调用 `read_file` 会花掉一轮，而且可能根本不会发生。应用程序应该直接把它附上。
- **用户有意发起的工作流。** 「为新员工总结这份政策」或「核对这笔报销」是有人按名称、带参数、以相同方式运行的任务。把它们藏在工具里，意味着模型必须猜什么时候该用它们。

还有安全的一面。任何作为工具暴露的东西，都是模型可以在它自行决定的任何时候调用的，包括读了提示词注入之后（阶段 12 · 第 2 课）。模型永远不需要自己去取的数据，就不应该成为工具。

## 核心概念

| | 工具 | 资源 | 提示词 |
|---|---|---|---|
| 控制者 | 模型 | 应用程序 | 用户 |
| 典型界面 | 不可见，或批准对话框 | 文件选择器、「附加」、自动上下文 | 斜杠命令、菜单 |
| 发现 | `tools/list` | `resources/list`、`resources/templates/list` | `prompts/list` |
| 使用 | `tools/call` {name, arguments} | `resources/read` {uri} | `prompts/get` {name, arguments} |
| 返回 | 内容块、`isError`、可能的 `structuredContent` | `contents`：文本或 base64 `blob`，每个都带 `uri` 和 `mimeType` | 可直接加入对话的 `messages` |
| 副作用 | 允许 | 无（读取） | 无（构建消息） |

**资源**由 URI 标识：`handbook://policies/expenses`、`file:///forms/leave.txt`。scheme 由服务端自行选择。服务端列举具体资源，也可以发布 **URI 模板**（RFC 6570），如 `handbook://policies/{name}`，用于那些太大或太动态、无法逐条列举的资源族。资源不存在时是错误 -32602，并在 `data` 中带上 URI。

**提示词**接受命名的字符串参数，其中一些是必填的。`prompts/get` 返回消息，消息中可以包含文本或**嵌入资源**（资源内容置于消息内部），因此提示词可以自带上下文。

**它们之间的联系。** 工具结果可以包含指向资源的 `resource_link` 块。模型得到一个简短答案加上指针，宿主（或模型通过另一次调用）只读取需要的部分（阶段 2 · 第 9 课）。

**缓存。** 列举和读取结果带有 `ttlMs`（客户端可以复用多久）和 `cacheScope`（`public`：对每个用户都相同；`private`：该用户的数据，不能跨用户共享）。

## 动手构建

```bash
cd code
python3 main.py
```

手册服务端在进程内运行（`server.handle(method, params)`）；传输用的是第 2 课的那套，这里没有新增内容。

### 第 1 步：列举与读取资源

```text
Resources (the application decides what to attach)
  handbook://it/vpn                text/markdown
  handbook://policies/expenses     text/markdown
  handbook://policies/travel       text/markdown
  handbook://assets/logo.png       image/png
  template handbook://policies/{name}  Policy by name
  template file:///{+path}             File in the shared handbook folder
  read handbook://policies/travel -> Book economy for flights under 6 hours.
  read logo.png -> blob, 33 bytes, starts b'\x89PNG'
  template handbook://policies/{name} matches handbook://policies/travel: {'name': 'travel'}
```

文本放在 `text` 里；二进制以 base64 编码放在 `blob` 里。模板用一个小正则匹配：`{name}` 匹配一个路径段，`{+path}` 跨斜杠匹配（RFC 6570 的保留扩展）。

### 第 2 步：安全地提供文件夹

`file:///{+path}` 从共享文件夹提供文件。该文件夹旁边是 `payroll.csv`，文件夹内部有一个符号链接 `forms/summary.txt` 指向它。

```python
full = os.path.realpath(os.path.join(self.files_root, path))
if os.path.commonpath([full, self.files_root]) != self.files_root:
    raise RPCError(-32602, "Resource not found", {"uri": uri})
```

```text
Sandboxed files behind file:///{+path}
  file:///forms/leave.txt                      -> Leave request form: name, dates, manager.
  file:///../payroll.csv                       -> -32602 Resource not found
  file:///forms/%2e%2e/%2e%2e/payroll.csv      -> -32602 Resource not found
  file:///forms/summary.txt                    -> -32602 Resource not found
  file:///forms/missing.txt                    -> -32602 Resource not found
```

三种攻击，一次检查。URI 先做百分号解码，于是 `%2e%2e` 变成 `..`。`realpath` 解析 `..` 并跟随符号链接，因此检查看到的是文件的真实位置。`commonpath` 比较完整路径分量（用字符串 `startswith` 检查会让 `/srv/shared-evil` 对 `/srv/shared` 蒙混过关）。每次拒绝看起来都与「不存在」一样，因此调用者无法探测文件夹外有什么。

### 第 3 步：带参数的提示词

```text
Prompts (the user picks one, like a slash command)
  /summarize_policy(policy, audience?)  Summarize one handbook policy for an audience.
  /check_expense(amount_eur, category)  Check an expense against the expense policy.
  /summarize_policy policy=expenses ->
    user: [embedded handbook://policies/expenses, 96 chars]
    user: Summarize the policy above for new joiners in three bullet points.
  /check_expense {'amount_eur': '55'} -> -32602 Missing required arguments {'missing': ['category']}
  /summarize_policy {'policy': 'parking'} -> -32602 Unknown policy: parking
```

宿主在命令菜单中显示 `/summarize_policy`，向用户询问 `policy`，调用 `prompts/get`，并把返回的消息追加到对话中。提示词把政策文本本身嵌入进来，因此模型无需工具调用就拥有上下文。缺少必填参数是 -32602，并列出缺了哪些。

### 第 4 步：指向资源的工具

```text
Tools (the model decides when to call)
  search_handbook: Search the handbook. Returns links to matching pages; read them for details.
  search_handbook('receipts hotel') -> ['1 page(s) match.', 'link handbook://policies/expenses']
  search_handbook('parking') -> ['No pages match.']
```

```python
links = [{"type": "resource_link", "uri": u, "name": ..., "title": t, "mimeType": "text/markdown"} ...]
return {"content": [{"type": "text", "text": f"{len(links)} page(s) match."}, *links], "isError": False}
```

搜索保持轻量。读取链接指向的页面是另一次 `resources/read`，宿主可以直接做，也可以展示给用户。

### 第 5 步：按 `ttlMs` 缓存

```text
Caching by ttlMs (page ttlMs=60000, list ttlMs=300000)
  t=  0s resources/read  miss (sent to server)
  t= 30s resources/read  hit
  t= 61s resources/read  miss (sent to server)
  t= 61s resources/list  miss (sent to server)
  t=200s resources/list  hit
  t=362s resources/list  miss (sent to server)
```

客户端存储每个结果，过期时间为 `now + ttlMs`。页面读取是 `cacheScope: "private"`，所以服务多个用户的宿主要按用户作为键；列举是 `public`。

### 运行测试

```bash
python3 -m unittest -v
```

## 应用场景

| 宿主行为 | 原语 |
|----------|------|
| 「@提及」或把一个文件、议题、文档附加到对话 | 由应用程序读取资源 |
| 由已连接服务端填充的斜杠命令菜单 | 提示词 |
| 动作执行前的批准对话框 | 工具调用 |
| 模型请求它在搜索结果中找到的页面 | `resource_link` 后接一次读取 |

宿主的支持程度各不相同：工具是通用的，资源和提示词则不然。如果服务端的主要价值是一个资源，就同时提供一个返回它的只读工具，这样只支持工具的宿主仍然能够访问它。

## 交付成果

`outputs/skill-mcp-primitive-design.md` 是一项技能，用于决定服务端的哪些能力成为工具、资源或提示词，设计 URI 与模板，对文件支持的资源做沙箱隔离，编写提示词参数，并设置 `ttlMs`／`cacheScope`。

## 练习

1. **简单。** 添加一条 `handbook://policies/{name}` 读取路径，让任何政策都能通过模板读取，而不只是已列举的页面。对 `handbook://policies/../it/vpn` 应该发生什么？
2. **中等。** 添加一个 `holidays` 提示词，带有可选的 `year` 参数，仅在年份已知时嵌入资源。对未声明的参数，`prompts/get` 应该怎么做？
3. **中等。** 让缓存尊重 `cacheScope`：私有结果按用户 id 作为键，并展示两个用户绝不会共享同一份。
4. **困难。** 用游标为一个有 10,000 个文件的文件夹分页 `resources/list`，游标编码最后返回的路径而不是偏移量。为什么当页面之间新增文件时，这样更稳健？

## 关键术语

| 术语 | 常见说法 | 实际含义 |
|------|----------|----------|
| 资源 | 「上下文」 | 由 URI 标识、由应用程序附加的只读数据 |
| URI 模板 | 「动态资源」 | 如 `handbook://policies/{name}` 的 RFC 6570 模式，描述一个资源族 |
| 提示词 | 「斜杠命令」 | 用户选择的、带参数的模板，返回现成的消息 |
| 嵌入资源 | 「内联上下文」 | 置于提示词消息内部的资源内容 |
| `resource_link` | 「结果中的链接」 | 指向资源 URI 而非包含其内容工具结果块 |
| 路径穿越 | 「../ 攻击」 | 用 `..`、编码的 `..`、绝对路径或符号链接逃出提供服务的文件夹 |

## 延伸阅读

- [MCP 规范 2026-07-28：资源](https://modelcontextprotocol.io/specification/2026-07-28/server/resources)
- [MCP 规范 2026-07-28：提示词](https://modelcontextprotocol.io/specification/2026-07-28/server/prompts)
- [RFC 6570：URI 模板](https://datatracker.ietf.org/doc/html/rfc6570)
- [OWASP，路径穿越](https://owasp.org/www-community/attacks/Path_Traversal)
- [Python 文档，os.path.realpath 与 commonpath](https://docs.python.org/3/library/os.path.html)
