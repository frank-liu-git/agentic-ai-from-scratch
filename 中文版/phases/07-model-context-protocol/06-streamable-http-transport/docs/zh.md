# Streamable HTTP 传输

> 远程 MCP 服务端就是一个接受 POST 的 URL。每个请求都是一次独立的 HTTP 交换，回复要么是 JSON，要么是一个简短的 SSE 流：先发进度，再给结果。关键字段被复制到头部，这样负载均衡器无需读取正文即可路由，而服务端会检查它们是否一致。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 阶段 7 · 第 2、5 课
**Time:** 约 50 分钟

## 学习目标

- 实现一个 MCP 端点，接受 POST，并以 `application/json` 或以 `text/event-stream` 承载进度通知后再给最终响应的方式回复每个请求。
- 把 `MCP-Protocol-Version`、`Mcp-Method`、`Mcp-Name` 和 `x-mcp-header` 参数镜像到头部，对不安全的值使用 Base64 哨兵，并用 -32020 拒绝不匹配。
- 为每种情况返回正确的 HTTP 状态：202、400、403、404、405。
- 通过关闭流来取消请求，并让同一个服务端作为多个无状态实例在轮询负载均衡下运行。

## 问题所在

当服务端运行在用户机器上时，stdio 很好用。公司的工单系统、SaaS 产品或共享数据库服务端，不可能作为每个用户 IDE 的子进程启动。它需要成为一个网络服务：一个 URL，许多客户端，像任何其他 Web 服务一样部署，位于负载均衡器、网关和代理之后。

这些中间设备带来了自己的问题。一个想把昂贵工具的 `tools/call` 流量发往更大机器的负载均衡器，就得解析每一个 JSON 正文。一个按头部路由、而服务端按正文行动的网关可能被欺骗：头部说 `search_docs`，正文说 `run_query`。而该协议较早的 HTTP 形态带有会话，会把每个客户端钉死在一个服务端实例上，一旦该实例重启就中断。

## 核心概念

```
 client                                   MCP endpoint  POST https://example.com/mcp
   │  POST  headers: MCP-Protocol-Version, Mcp-Method, Mcp-Name, [Mcp-Param-*]
   │        body:    one JSON-RPC request
   │ ───────────────────────────────────────────────►
   │  200 application/json  {result}                     short work
   │  200 text/event-stream                              long work:
   │      data: notifications/progress                     progress for THIS request
   │      data: notifications/progress
   │      data: {result}                                   then the response; stream ends
   │ ◄───────────────────────────────────────────────
```

**2026-07-28 的规则**（下面这个服务端恰好实现的情况）：

| 请求 | 服务端回复 |
|------|------------|
| JSON-RPC 请求，一切正常 | 200，`application/json` 或 `text/event-stream`（客户端必须两者都接受） |
| JSON-RPC 通知 | 202，无正文 |
| 必需头部缺失，或头部 ≠ 正文 | 400，错误 -32020（HeaderMismatch） |
| 版本不支持 | 400，错误 -32022 并带 `supported` 列表 |
| 方法未实现 | 404，错误 -32601 |
| GET 或 DELETE（旧客户端打开流或结束会话） | 405 |
| `Origin` 存在且不被允许 | 403 |
| `Mcp-Session-Id` 或 `Last-Event-ID` 头部 | 忽略 |

**镜像头部。** `MCP-Protocol-Version` 复制 `_meta` 中的协议版本，`Mcp-Method` 复制方法，`Mcp-Name` 复制工具或提示词名称、或资源 URI。工具可以用 `"x-mcp-header": "Region"` 标记一个参数，客户端随后把它的值作为 `Mcp-Param-Region` 发送。不是纯可见 ASCII 的值（非 ASCII、换行、前导或尾随空格，或本身看起来像哨兵的文本）以 `=?base64?<UTF-8 字节的 Base64>?=` 发送。服务端会解码每个镜像头部并与正文比较：不一致的请求被拒绝，因此网关和服务端永远不可能依据不同的值行动。

**取消。** 在 HTTP 上没有 `notifications/cancelled`。关闭响应流就是取消；服务端停止，不再为该请求发送任何东西。如果流意外中断，请求就丢失，客户端用新 id 重新发出它。

**无会话。** 每个请求都携带服务端所需的一切（第 2 课），因此任何实例都能回答任何请求。长期存在的变更通知使用一个单独的 `subscriptions/listen` 请求，其响应流保持打开；本课不构建它。

**安全基础。** 校验 `Origin` 以阻止 DNS 重绑定（用户浏览器中的网页向 localhost 上的服务端发出请求）。把本地服务端绑定到 `127.0.0.1`，而不是 `0.0.0.0`。远程服务端要做认证（第 7 课）。

## 动手构建

```bash
cd code
python3 main.py
```

演示程序在随机的 localhost 端口上启动两个服务端实例，并在它们之间轮询的客户端。`python3 main.py --serve 8765` 运行一个服务端，你可以让其他客户端指向它。

### 第 1 步：一次 POST，头部镜像正文

```text
One request = one POST. Headers mirror the body for routers and gateways:
  Content-Type: application/json
  Accept: application/json, text/event-stream
  MCP-Protocol-Version: 2026-07-28
  Mcp-Method: tools/call
  Mcp-Name: search_docs
  -> 200 application/json: docs://guides/setup
```

`headers_for` 根据消息构建这些头部：`Mcp-Name` 对 `tools/call` 和 `prompts/get` 取自 `params.name`，对 `resources/read` 取自 `params.uri`。

### 第 2 步：编码不安全的值

```python
SAFE = re.compile(r"^[\x21-\x7e]([\x20-\x7e]*[\x21-\x7e])?$")

def encode_header_value(value):
    ...
    if SAFE.match(value) and not looks_like_sentinel:
        return value
    return "=?base64?" + base64.b64encode(value.encode("utf-8")).decode() + "?="
```

```text
Header value encoding
  'get_weather'            -> get_weather
  'docs://guides/café'     -> =?base64?ZG9jczovL2d1aWRlcy9jYWbDqQ==?=
  ' padded '               -> =?base64?IHBhZGRlZCA=?=
  'line1\nline2'           -> =?base64?bGluZTEKbGluZTI=?=
  '=?base64?literal?='     -> =?base64?PT9iYXNlNjQ/bGl0ZXJhbD89?=
  resources/read docs://guides/café -> Coffee machine on floor 2.
  run_query mirrors x-mcp-header: Mcp-Param-Region: eu-west-1
```

头部值中的原始换行会让调用者注入额外头部；编码让这变得不可能。最后一行说明了为什么看起来像哨兵的字面文本也要编码：否则服务端会解码一个客户端从未编码过的值。

### 第 3 步：JSON 或流

服务端按请求决定。`count_slowly` 带有 `progressToken`，且 `Accept` 头部包含 `text/event-stream` 时，会得到流：

```python
self.send_header("Content-Type", "text/event-stream")
self.send_header("X-Accel-Buffering", "no")   # tell nginx-style proxies not to buffer
...
self.wfile.write(b"event: message\ndata: " + json.dumps(msg).encode() + b"\n\n")
```

```text
Streaming: the server picks SSE for a long call and sends progress first
  -> 200 text/event-stream
     notifications/progress: 1
     notifications/progress: 2
     notifications/progress: 3
     response: counted to 3
```

客户端读取 `data:` 行，直到空行结束每个事件。这条流上的一切都属于这个请求：服务端从不在这里发送自己的请求（它改用 `input_required` 结果，第 8 课）。

### 第 4 步：关闭流即取消

```text
Cancellation: close the stream
  read 2 progress events, closed the response
  servers: streams completed=1, cancelled=1
```

客户端读两个事件后停止并关闭响应。服务端下一次写入因管道破裂而失败，它把这当作取消并停止计数。

### 第 5 步：校验

```text
Validation (status, JSON-RPC code)
  valid request                                    200 -
  missing MCP-Protocol-Version                     400 -32020
  Mcp-Name says search_docs, body says run_query   400 -32020
  Mcp-Param-Region header differs from body        400 -32020
  version the server doesn't support               400 -32022
  unknown method                                   404 -32601
  legacy GET stream                                405 -
  Origin: https://evil.example                     403 -32600
  Origin: http://localhost:3000                    200 -
  legacy Mcp-Session-Id header                     200 -
  notification                                     202 -
```

第三行是走私尝试：一个按头部放行 `search_docs` 的网关，会放过一个正文实际执行查询的请求。检查的顺序也很重要：头部先于版本检查，因此客户端无法通过同时发送一个奇怪的版本来绕过不匹配。400 和 404 正文中不同且可识别的 JSON-RPC 错误，正是双时代客户端区分现代服务端与旧版服务端的依据（第 5 课）。

### 第 6 步：无状态扩展

```text
No sessions: 8 requests round-robin across two instances
  8/8 succeeded; instance-a handled 4, instance-b handled 4
```

两个实例都不知道对方存在。采用旧的会话设计时，请求 2 会落到一个从未见过该会话的实例上并失败。

### 运行测试

```bash
python3 -m unittest -v
```

## 应用场景

| 场景 | 对你的意义 |
|------|------------|
| SaaS 厂商提供的托管 MCP 服务端 | 你添加到宿主的一个 URL；宿主的客户端完成本课的客户端一侧 |
| SDK 的 HTTP 服务端辅助函数 | 把 MCP 端点挂载到你现有的 Web 应用（FastAPI、Express 等）中 |
| API 网关与负载均衡器 | 按 `Mcp-Method`／`Mcp-Name` 路由、限流和记录日志，无需解析正文 |
| 反向代理 | 不得缓冲 `text/event-stream`；检查长流的超时设置 |

## 交付成果

`outputs/skill-mcp-http-endpoint-review.md` 是一项用于审查 Streamable HTTP MCP 端点的技能：方法与状态码、镜像头部校验与编码、SSE 行为、取消、无状态性、Origin 检查与绑定，以及代理设置。

## 练习

1. **简单。** 发送一个 `Mcp-Method` 头部为 `tools/list` 但正文为 `tools/call` 的请求。哪项检查会抓住它？
2. **中等。** 添加服务端超时：如果流式 `count_slowly` 运行超过 1 秒，就在流上发送最终错误响应并关闭它。
3. **中等。** 在两个实例前放一个小型「网关」，仅用头部把 `run_query` 的 `tools/call` 路由到实例 B。然后发送一个不匹配的请求通过它。是什么阻止了攻击？
4. **困难。** 实现 `subscriptions/listen`：一个请求，其 SSE 响应保持打开，并在新增工具时发出 `notifications/tools/list_changed`，并定期发送 `:` 注释行作为保活。客户端如何知道它应该重新列举？

## 关键术语

| 术语 | 常见说法 | 实际含义 |
|------|----------|----------|
| Streamable HTTP | 「远程 MCP」 | 通过单个 POST 端点承载的 MCP；每个响应要么是 JSON，要么是请求范围的 SSE 流 |
| MCP 端点 | 「服务端 URL」 | 接受 POST 的单一路径（如 `/mcp`） |
| SSE | 「服务器发送事件」 | `text/event-stream`：`data:` 行，事件之间用空行分隔 |
| 镜像头部 | 「MCP 头部」 | `MCP-Protocol-Version`、`Mcp-Method`、`Mcp-Name`、`Mcp-Param-*`，从正文复制并与正文核对 |
| Base64 哨兵 | 「编码头部」 | 对非纯可见 ASCII 的头部值使用 `=?base64?…?=` |
| DNS 重绑定 | 「localhost 攻击」 | 网页通过解析到 127.0.0.1 的域名访问本地服务端；由 Origin 检查阻止 |

## 延伸阅读

- [MCP 规范 2026-07-28：Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http)
- [MCP 2026-07-28 变更日志](https://modelcontextprotocol.io/specification/2026-07-28/changelog)
- [WHATWG HTML：服务器发送事件](https://html.spec.whatwg.org/multipage/server-sent-events.html)
- [RFC 9110：HTTP 语义，字段值](https://datatracker.ietf.org/doc/html/rfc9110#name-field-values)
- [OWASP，HTTP 请求走私](https://owasp.org/www-community/attacks/HTTP_Request_Smuggling)
