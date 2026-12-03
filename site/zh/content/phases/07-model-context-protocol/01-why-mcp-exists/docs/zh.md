# MCP 为何存在

> 每个智能体宿主都想要同样的工具，而每个工具都希望出现在每个宿主里。没有共享协议，那就是宿主数 × 服务数的胶水代码。MCP 在中间放入一个协议，让它变成宿主数 + 服务数。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 阶段 2 · 第 2、3、10 课
**Time:** 约 35 分钟

## 学习目标

- 解释 N × M 集成问题，以及为什么它的增长速度比任意一方都快。
- 说出 MCP 的三个角色（宿主、客户端、服务端）和三种服务端原语（工具、资源、提示词），以及各自由谁控制。
- 构建一个进程内的 MCP 形态服务端与客户端，把三个具有不同工具调用格式的宿主连接到同一批服务端。
- 区分 MCP 标准化的内容（发现、调用、错误）与它留给宿主的内容（模型、提示词、批准界面）。

## 问题所在

在阶段 2 中，你编写了工具 schema 和分发器（阶段 2 · 第 2、3 课），然后看到每个提供商都要求把 schema 放进自己的信封里（阶段 2 · 第 10 课）。那还只是一个宿主和你自己写的少数几个工具。

现在把它放大。你的公司有一个聊天应用、一个 IDE 插件和一个 CLI 智能体。人们希望它们每一个都能访问天气服务、日历和工单系统。每个服务都有自己的 API 风格：一个接受位置参数并返回元组，一个接受请求 dict 并返回状态码，一个只接受关键字参数并抛异常。每个宿主都有自己的工具调用格式。

每一对都需要胶水：解析这个宿主的工具调用，调用那个服务的 API，再把结果格式化回去。三个宿主和三个服务就是九个适配器。三十个宿主（每个编辑器、每个聊天产品、每个智能体框架）和四百个服务就是一万二千个，而每一个都是由只熟悉一侧、几乎不了解另一侧的人写的。当工单系统新增一个工具时，每个宿主的适配器都得改，之后任何人才用得上它。

## 核心概念

![Without a protocol three hosts need nine adapters to three services; with MCP each host has one client and each service one server, six pieces in all](assets/n-times-m.svg)

这个想法并不新鲜。语言服务器协议（Language Server Protocol）为编辑器和编程语言做了同样的事：在 LSP 之前，每个编辑器都需要为每种语言写自己的插件。MCP 直接借鉴了 LSP 的形态，包括它的线路格式 JSON-RPC 2.0。

**角色。**

| 角色 | 是什么 | 示例 |
|------|--------|------|
| 宿主（Host） | 用户运行的应用程序；拥有模型、对话和批准界面 | 聊天应用、IDE、CLI 智能体 |
| 客户端（Client） | 宿主内部的连接器；一个客户端与一个服务端通信 | 宿主的 MCP 客户端代码 |
| 服务端（Server） | 通过 MCP 暴露能力的程序 | 天气、文件或工单服务端 |

**服务端原语**，以及由谁决定何时使用：

| 原语 | 控制者 | 用途 |
|------|--------|------|
| 工具（Tools） | 模型 | 模型选择调用的动作与查询（`get_forecast`、`close_ticket`） |
| 资源（Resources） | 应用程序 | 宿主作为上下文附带的数据（文件、记录、schema） |
| 提示词（Prompts） | 用户 | 用户选择的模板，常以斜杠命令形式出现 |

**MCP 标准化的是：** 宿主如何发现服务端提供什么（`tools/list`）、如何调用某项能力（`tools/call`）、结果与错误的形态、版本控制和传输方式。**它不标准化的是：** 宿主用哪个模型、工具如何呈现给模型、某次调用是否需要用户批准，或者智能体循环长什么样。这些都留在宿主侧。MCP 既不是智能体框架，也不是模型 API。

本课程教学的是当前修订版 **2026-07-28**。它是无状态的：没有连接握手，每个请求都在 `params._meta` 中携带协议版本和客户端能力。较早的修订版（2025-11-25 及之前）以一次 `initialize` 握手开始每个连接；你会在第 5 课再次遇到它，因为客户端仍然需要与旧服务端通信。

## 动手构建

```bash
cd code
python3 main.py
```

```text
Integration glue: hosts x services vs hosts + services
 hosts  services  without  with MCP
     3         3        9         6
     3        10       30        13
    10        50      500        60
    30       400    12000       430
```

一切都在进程内运行：服务端是普通对象，它们的 `handle` 方法接受一个 JSON-RPC 消息 dict 并返回一个，而每个宿主的「模型」是一段按该宿主格式写死的脚本化工具调用。第 2 课会把同样的消息放到真实的线路上。

### 第 1 步：三个服务，三种原生 API

`WeatherAPI.forecast` 接受位置参数并返回元组。`CalendarAPI.handle` 接受请求 dict 并返回状态码。`TicketsAPI.search` 只接受关键字参数。每一种都是你在真实服务背后会遇到的现实形态。没有协议的话，每个宿主都必须学会所有三种。

### 第 2 步：把每个服务包装一次成为服务端

服务端暴露工具定义（名称、描述、输入的 JSON Schema），并处理两个方法：

```python
def handle(self, msg):
    method, params = msg["method"], msg.get("params", {})
    if method == "tools/list":
        result = {"resultType": "complete", "tools": [d for d, _ in self.tools.values()],
                  "ttlMs": 300000, "cacheScope": "public"}
    elif method == "tools/call":
        ...
        result = handler(**params.get("arguments", {}))
```

服务专属代码（把元组转成文本、解开状态码）放在这里，由了解该服务的人写一次。每个结果都有相同的形状：`content`（文本或其他块的列表）、`isError` 和 `resultType`。`ttlMs` 与 `cacheScope` 告诉客户端它们可以缓存这个列表多久。

### 第 3 步：每个宿主一个客户端

客户端向每个服务端询问其工具，记住哪个工具属于哪个服务端，并路由调用。每个请求都携带协议元数据：

```python
params = {**params, "_meta": {"io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
                              "io.modelcontextprotocol/clientCapabilities": {}}}
```

唯一与宿主相关的部分，是把 MCP 工具定义转换成宿主的模型格式，以及把模型的工具调用解析回来。每个宿主只需几行，而不是每个服务几行：

```python
def to_openai(tool):
    return {"type": "function", "function": {"name": tool["name"], "description": tool["description"],
                                             "parameters": tool["inputSchema"]}}

def to_anthropic(tool):
    return {"name": tool["name"], "description": tool["description"], "input_schema": tool["inputSchema"]}
```

### 第 4 步：三个宿主，相同的服务端

```text
[chat-app] discovered 4 tools: get_forecast, list_events, search_tickets, close_ticket
  first tool in this host's format: {"type": "function", "function": {"name": "get_forecast", "description": "Today's foreca...
  scripted model asks for get_forecast({"city": "Lisbon"})
  result: Lisbon: 21°C, sunny
  wire: -> weather: tools/call {"name": "get_forecast", "arguments": {"city": "Lisbon"}}

[ide] discovered 4 tools: get_forecast, list_events, search_tickets, close_ticket
  first tool in this host's format: {"name": "get_forecast", "description": "Today's forecast for a city.", "input_schema": ...
  scripted model asks for search_tickets({"text": "vpn"})
  result: T-2: VPN drops
  wire: -> tickets: tools/call {"name": "search_tickets", "arguments": {"text": "vpn"}}
```

模型调用以三种不同形态到达，但当它到达线路时，始终是带有 `name` 和 `arguments` 的 `tools/call`。

### 第 5 步：一个服务新增工具

```text
A service adds a tool (tickets gets 'reopen_ticket')
  tools each host sees after re-listing: [5, 5, 5]
  host code edits without a protocol: 3  with MCP: 0
```

服务端改变了；每个宿主通过再次列举就拿到了新工具。这是收益的另一半：不只是胶水更少，而且当服务增长时胶水不需要改。

### 第 6 步：统一形态的错误

```text
Errors come back in one shape, whichever host asked
  tool-level failure: ERROR: no open ticket T-9
  protocol error:     Unknown tool: delete_everything
```

MCP 区分两种失败。一个运行了但失败的工具返回正常结果并带 `isError: true`，那段文本作为模型可以响应的观察结果返回给模型（阶段 2 · 第 5 课）。服务端根本无法处理的请求（未知工具、未知方法）则是 JSON-RPC 错误，由客户端在代码中处理。第 3 课会妥善构建这两者。

### 运行测试

```bash
python3 -m unittest -v
```

## 应用场景

| 宿主 | MCP 支持 |
|------|----------|
| Claude 应用、Claude Code | 连接本地（stdio）和远程（HTTP）MCP 服务端 |
| VS Code、Cursor 及其他 IDE | 从配置文件加载 MCP 服务端的智能体模式 |
| OpenAI 与 Google 智能体 SDK | 除原生函数工具外，还支持 MCP 服务端连接器 |
| 官方 SDK | TypeScript、Python 及其他语言，用于编写服务端和客户端 |

生态系统发展很快：如今大多数「把 X 加到我的智能体里」的集成都是 MCP 服务端，许多 SaaS 产品也发布了自己的服务端。这就是为什么本阶段剩下的部分要从线路层开始构建两侧，这样当 SDK 正常工作时你知道它在做什么，出问题时也知道去哪里排查。

## 交付成果

`outputs/skill-mcp-integration-audit.md` 是一项技能，用于审计智能体产品的集成：统计定制的宿主 × 服务适配器，识别哪些应该成为 MCP 服务端、哪些宿主需要 MCP 客户端，并决定哪些内容留在 MCP 之外（模型选择、批准界面、循环设计）。

## 练习

1. **简单。** 添加第四种宿主格式（任何你熟悉的提供商），写一个 `to_x` 函数和一次脚本化调用。用了多少行？如果没有共享服务端，会需要多少行？
2. **中等。** 添加一个有两个工具的 `notes` 服务端。哪些代码改了：服务端、客户端，还是两者？
3. **中等。** 让两个服务端暴露同名工具（`search`）。`MiniClient.route` 会怎么做？写下宿主处理名称冲突的两种方式（第 9 课会回到这个问题）。
4. **困难。** 真正写出「没有协议」的版本：为每个（宿主，服务）对写一个适配器函数，各自解析宿主的调用并调用原生 API。在 3 × 3 时与 MCP 版本对比行数，并估算 10 × 50 时的行数。

## 关键术语

| 术语 | 常见说法 | 实际含义 |
|------|----------|----------|
| MCP | 「AI 工具的 USB-C」 | 一个基于 JSON-RPC 2.0 的开放协议，供宿主发现并使用服务端提供的工具、资源和提示词 |
| 宿主 | 「那个应用」 | 面向用户的应用程序，拥有模型、对话和批准界面 |
| 客户端 | 「连接器」 | 宿主内部与一个 MCP 服务端通信的代码 |
| 服务端 | 「一个 MCP」 | 通过 MCP 暴露工具、资源和／或提示词的程序 |
| N × M 问题 | 「集成地狱」 | 每个宿主都需要为每个服务写定制胶水；共享协议让它变成 N + M |
| 原语 | 「MCP 特性」 | 工具（模型控制）、资源（应用程序控制）、提示词（用户控制）之一 |

## 延伸阅读

- [Model Context Protocol 规范，2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28)
- [MCP 架构概览](https://modelcontextprotocol.io/docs/learn/architecture)
- [Anthropic，Introducing the Model Context Protocol（2024）](https://www.anthropic.com/news/model-context-protocol)
- [语言服务器协议](https://microsoft.github.io/language-server-protocol/)
- [JSON-RPC 2.0 规范](https://www.jsonrpc.org/specification)
