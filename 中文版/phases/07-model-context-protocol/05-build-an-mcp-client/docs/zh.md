# 构建 MCP 客户端

> 客户端是协议与智能体循环相遇的地方。它必须弄清服务端说的是哪个版本，保持请求与响应对应，放弃挂起的调用，并把每一种结果（成功、工具错误、协议错误、超时）变成模型可以阅读的东西。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 阶段 7 · 第 2、3 课；阶段 3 · 第 1 课
**Time:** 约 55 分钟

## 学习目标

- 构建一个 stdio 客户端，具备请求 id、读取线程、每请求超时和取消能力。
- 连接当前版本和较旧版本的服务端：用 `server/discover` 探测，选择共同版本，并回退到旧版 `initialize` 握手。
- 跨页列举工具，并把它们转换为模型的工具格式。
- 在 MCP 上运行智能体循环，其中工具错误、协议错误和超时都作为观察结果返回给模型。

## 问题所在

第 3 课构建的服务端只说一个修订版。连接到它的宿主没得选：用户的配置文件可以把上周写的服务端和两年前写的服务端并排列出。客户端不能问用户每个服务端说的是哪种协议。它必须自己查出来。

然后，一旦连接上，工具调用中一切可能出错的事情都必须落到合理的地方。工具返回 `isError`。服务端拒绝工具名。某次调用耗时四十秒。如果其中任何一个让智能体循环崩溃，一个不稳定的服务端就会拖垮整个对话。

## 核心概念

**弄清服务端说的是哪个版本。**

```
 send server/discover (_meta: our newest version)
   │
   ├─ result with supportedVersions ───────► modern; pick newest version both support
   │                                          (none in common -> refuse, say why)
   ├─ error -32022 with data.supported ────► modern; pick from data.supported
   ├─ any other error ─────────────────────► legacy server
   └─ no answer within the probe timeout ──► legacy server
                                                │
                                send initialize {protocolVersion, capabilities, clientInfo}
                                                │
                                result {protocolVersion, capabilities, serverInfo}
                                                │
                                send notifications/initialized, then use the server
```

| | 当前修订版（2026-07-28） | 旧版（2025-11-25 及更早） |
|---|---|---|
| 第一条消息 | 任意请求；用 `server/discover` 了解版本 | `initialize`，然后 `notifications/initialized` |
| 版本与能力 | 在每个请求的 `params._meta` 中 | 在握手中协商一次 |
| 状态 | 协议中无状态 | 一个连接（在 HTTP 上是一个 session id） |

**超时与取消。** 每个请求都有截止时间。超时后，客户端为该 id 发送 `notifications/cancelled`，停止等待，如果迟到的响应到达则忽略它。连接仍然可用。

**给模型的错误。** 客户端把三种失败都转成带错误标志的文本，这样智能体循环就会像对待任何其他失败的工具一样对待它们（阶段 2 · 第 5 课）：

| 发生了什么 | 模型看到什么 |
|------------|--------------|
| 带 `isError: true` 的结果 | 工具自己的消息 |
| JSON-RPC 错误（未知工具、参数错误） | `Tool call failed: -32602 Unknown tool: teleport` |
| 超时 | `Tool call failed: tools/call timed out after 0.3s` |

## 动手构建

```bash
cd code
python3 main.py
```

`main.py --serve MODE` 运行四个测试服务端之一：`modern`（当前修订版，工具分成两页）、`legacy`（2025-11-25 握手）、`future`（一个虚构的修订版 `2099-01-01`，用于展示版本不匹配），以及 `silent`（从不答复）。

### 第 1 步：传输

读取线程把每条收到的消息路由到其 id 对应的队列；`raw_request` 在该队列上等待：

```python
try:
    msg = box.get(timeout=timeout or self.timeout)
except queue.Empty:
    self._send({"jsonrpc": "2.0", "method": "notifications/cancelled",
                "params": {"requestId": mid, "reason": "timeout"}})
    raise TimeoutError(f"{method} timed out after {timeout or self.timeout}s") from None
finally:
    self.pending.pop(mid, None)
```

在 `finally` 中弹出 id，正是迟到响应变得无害的原因：读取线程找不到它对应的队列，就直接丢弃。

### 第 2 步：连接

```python
d = self.raw_request("server/discover", {"_meta": self._meta(CLIENT_VERSIONS[0])}, probe_timeout)
common = [v for v in CLIENT_VERSIONS if v in d["supportedVersions"]]
```

除 -32022 之外的任何错误，或超时，都会让客户端走旧版路径。此后，`request()` 只为现代服务端添加 `_meta`。

```text
Client supports ['2026-07-28', '2025-11-25']

[modern] connected: era=modern version=2026-07-28 server=units-modern
    server/discover answered: modern server
    tools/list: 3 tools in 2 page(s): ['convert', 'list_units', 'slow_lookup']
[legacy] connected: era=legacy version=2025-11-25 server=units-legacy
    server/discover -> -32600: treating as a legacy server
    initialize -> 2025-11-25, sent notifications/initialized
    tools/list: 2 tools in 1 page(s): ['convert', 'list_units']
[future] refused: no common protocol version: client ['2026-07-28', '2025-11-25'], server ['2099-01-01']
    server/discover answered: modern server
[silent] refused: server answered neither server/discover nor initialize
    server/discover timed out after 0.5s: trying legacy initialize
```

旧版服务端用「Not initialized」（-32600）拒绝 `server/discover`；其他服务端回复 -32601。无论哪种，都不是现代答复，因此客户端回退。每次拒绝都准确说明原因，这正是调试配置文件的人需要的。

探测超时很重要：太长，每个忽略未知请求的旧版服务端都会拖慢启动；太短，一个慢的现代服务端会被误判。半秒到几秒是典型值。

### 第 3 步：跨页列举工具

```python
while True:
    r = self.request("tools/list", {"cursor": cursor} if cursor else {})
    tools += r["tools"]
    cursor = r.get("nextCursor")
    if not cursor:
        return tools
```

只读取第一页的客户端会悄悄丢掉工具；这里的现代服务端把三个工具分成两页，正是为了抓住这一点。

### 第 4 步：超时不会破坏连接

```text
Timeouts and cancellation
  slow_lookup with a 0.3s timeout -> is_error=True: Tool call failed: tools/call timed out after 0.3s (0.3s)
  the connection still works: 5 km = 3.11 mi
  unknown tool -> is_error=True: Tool call failed: -32602 Unknown tool: teleport
```

### 第 5 步：智能体循环

```python
tools = to_openai_tools(client.list_tools())
...
for call in reply["tool_calls"]:
    text, is_error = client.call_tool(call["function"]["name"], args)
    messages.append({"role": "tool", "tool_call_id": call["id"], "content": text})
```

这就是阶段 3 的循环，以 `client.call_tool` 作为分发器。脚本化模型一次请求两次转换，其中一次使用了不支持的单位，然后恢复：

```text
Agent loop over the modern server (scripted model)
  task: How far is a marathon (26.2 miles) in km, and what is 70 kg in stone?
  tool: convert({'value': 26.2, 'from_unit': 'mi', 'to_unit': 'km'}) -> 26.2 mi = 42.16 km
  tool: convert({'value': 70, 'from_unit': 'kg', 'to_unit': 'stone'}) -> ERROR unsupported: kg -> stone
  tool: convert({'value': 70, 'from_unit': 'kg', 'to_unit': 'lb'}) -> 70 kg = 154.32 lb
  answer: A marathon is 42.16 km; stone isn't supported, but 70 kg is 154.32 lb.
```

旧版运行打印相同的行：一旦连接上，智能体不知道也不关心服务端来自哪个时代。

### 第 6 步：真实模型

```bash
export AGENT_BASE_URL=http://localhost:11434/v1   # any OpenAI-compatible server
export AGENT_MODEL=llama3.2                       # a model with tool calling
export AGENT_API_KEY=...                          # if your endpoint needs one
python3 main.py --live
```

`--live` 把 `scripted_model` 换成 `live_model`；客户端和服务端都不变。小型本地模型常常跳过恢复步骤或凭空编造单位，观察这一点很有用。

### 运行测试

```bash
python3 -m unittest -v
```

## 应用场景

| SDK／宿主 | 对应 |
|-----------|------|
| Python SDK | 基于 stdio 传输的 `ClientSession`：`list_tools()`、`call_tool()` |
| TypeScript SDK | 带 `StdioClientTransport` 的 `Client` |
| 智能体 SDK（OpenAI Agents、Google ADK 等） | 传给智能体的 MCP 服务端对象；它替你列举工具并路由调用 |
| 桌面与 IDE 宿主 | 带 `command` 和 `args` 的配置项；宿主的客户端完成上述一切 |

## 交付成果

`outputs/skill-mcp-client-checklist.md` 是一项用于构建或审查 MCP 客户端的技能：用 `server/discover` 做时代检测并回退到旧版握手、版本选择、请求 id 与超时、取消、分页、错误到观察结果的映射，以及关闭。

## 练习

1. **简单。** 把探测超时设为 0.01 秒并运行现代服务端。会发生什么？这对选择该值有什么启示？
2. **中等。** 按服务端命令缓存 `server/discover` 的结果，缓存时长为其 `ttlMs`，这样重启宿主就不必重新探测。什么应该让缓存失效？
3. **中等。** 为每个智能体轮次增加总预算：如果并行工具调用合计超过 5 秒，就取消其余调用并报告哪些没有完成。
4. **困难。** 在单条 stdio 连接上并发执行一个模型轮次中的工具调用（阶段 2 · 第 4 课）。这个客户端中哪些部分已经对此安全，哪些需要加锁？

## 关键术语

| 术语 | 常见说法 | 实际含义 |
|------|----------|----------|
| `server/discover` | 「能力检查」 | 当前修订版客户端为了解服务端的版本与能力而发送的请求 |
| 旧版握手 | 「initialize」 | `initialize` 后接 `notifications/initialized`，2025-11-25 及更早的服务端要求在做其他事之前完成 |
| 版本协商 | 「选版本」 | 选择双方都支持的最新修订版，或拒绝并说明原因 |
| 探测超时 | 「发现超时」 | 在判定为旧版服务端前等待 `server/discover` 多久 |
| 迟到响应 | 「僵尸回复」 | 在请求超时之后才到达的响应；因为其 id 不再挂起而被丢弃 |

## 延伸阅读

- [MCP 规范 2026-07-28：版本控制与协议版本协商](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning)
- [MCP 规范 2026-07-28：server/discover](https://modelcontextprotocol.io/specification/2026-07-28/server/discover)
- [MCP 规范 2025-11-25：生命周期（initialize 握手）](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle)
- [构建 MCP 客户端（官方指南）](https://modelcontextprotocol.io/docs/develop/build-client)
- [OpenAI Agents SDK，MCP](https://openai.github.io/openai-agents-python/mcp/)
