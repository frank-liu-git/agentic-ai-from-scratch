# 协议：基于 stdio 的 JSON-RPC

> 一次 MCP 连接就是一个子进程和两条管道。stdout 上的每一行都是一条 JSON-RPC 消息，stdout 上的任何其他内容都会破坏数据流。学会四种消息类型、错误码和帧格式，每个 SDK 就都变得可读了。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 阶段 7 · 第 1 课
**Time:** 约 50 分钟

## 学习目标

- 把 JSON-RPC 2.0 消息按换行分隔的 JSON 进行帧封装，并分类为请求、通知、响应或错误。
- 将服务端作为子进程启动，通过其 stdin 和 stdout 交换消息，日志写到 stderr。
- 返回正确的错误码：解析错误、无效请求、方法未找到、参数无效、协议版本不支持。
- 当响应乱序到达时按 id 将响应与请求匹配，跟踪进度通知，并取消请求。

## 问题所在

第 1 课把服务端当作 Python 对象来调用。真实的 MCP 服务端是独立的程序，常常使用另一种语言，由宿主启动。宿主需要一种方式向它们发送请求并拿回答案，无需网络配置、无需端口，除了一个命令行之外无需任何配置。

两个进程之间最简单的通道，就是每个程序都已经拥有的那一条：标准输入和标准输出。但管道是字节流，不是消息。一条消息在哪里结束？如何区分回复和进度更新？当某个请求耗时十秒而用户按下停止时会发生什么？如果有人往服务端里加了一句 `print("debug")`，又会发生什么？

## 核心概念

![The host process runs the MCP client, which writes requests to the server child process on stdin and reads responses on stdout; stderr carries logs. Below, one example line of each message kind](assets/stdio.svg)

**帧格式。** 每条消息是一行 JSON，后跟 `\n`。JSON 会把字符串中的换行转义（`"a\nb"`），因此一条消息永远不会包含原始换行符。stdout 只承载 MCP 消息；stderr 承载其他一切。

**四种消息类型**（JSON-RPC 2.0）：

| 类型 | 有 `id` | 有 `method` | 有 `result` / `error` | 需要回复 |
|------|---------|-------------|------------------------|----------|
| 请求（Request） | 有（字符串或整数，绝不能为 null） | 有 | 无 | 是 |
| 通知（Notification） | 无 | 有 | 无 | 从不 |
| 响应（Response） | 有（与请求相同） | 无 | `result` | — |
| 错误（Error） | 有（仅当无法读取请求的 id 时为 null） | 无 | `error`，含 `code`、`message`、可选 `data` | — |

你会最常用到的**错误码**：

| 码 | 名称 | 何时 |
|----|------|------|
| -32700 | 解析错误 | 该行不是有效 JSON |
| -32600 | 无效请求 | 是有效 JSON，但不是有效的 JSON-RPC 消息 |
| -32601 | 方法未找到 | 服务端没有实现该方法 |
| -32602 | 参数无效 | 缺失或错误的参数，包括缺失 `_meta` 字段或未知工具 |
| -32603 | 内部错误 | 服务端处理时崩溃 |
| -32022 | 协议版本不支持 | MCP 特有；`data` 列出 `supported` 和 `requested` 版本 |

MCP 把 -32020 到 -32099 保留给自己的错误。

**JSON-RPC 之上的 MCP（2026-07-28）。** 每个请求的 `params._meta` 都必须携带 `io.modelcontextprotocol/protocolVersion` 和 `io.modelcontextprotocol/clientCapabilities`。每个结果都携带 `resultType`（普通答案为 `"complete"`）。因为每个请求都是自描述的，所以没有握手：第一条消息就可以是任意请求。`server/discover` 是客户端用来询问服务端支持哪些版本和能力的方法。

**并发。** 客户端可以在第一个请求尚未得到答复前发送第二个请求。响应可能以任意顺序返回；id 是把它们关联起来的东西。对于耗时较长的工作，请求可以包含 `_meta.progressToken`，服务端则发送带该令牌的 `notifications/progress` 消息。要停止某个请求，客户端发送带其 `requestId` 的 `notifications/cancelled`；服务端停止并不再为该请求发送响应。

**关闭。** 客户端关闭服务端的 stdin。服务端看到输入结束便退出。如果没有退出，客户端先发送 SIGTERM，再发送 SIGKILL。

## 动手构建

```bash
cd code
python3 main.py
```

`main.py` 同时是两侧：带 `--serve` 运行时它是服务端，否则它会把自己作为服务端启动并驱动它。

### 第 1 步：消息分类

```python
def classify(msg):
    ...
    if "method" in msg:
        return "request" if has_id else "notification"
    if "result" in msg and "error" in msg:
        return "invalid: result and error are mutually exclusive"
```

```text
Message kinds
  request       -> request
  notification  -> notification
  response      -> response
  error         -> error
  null id       -> invalid: id must be a string or integer, not null
  old version   -> invalid: jsonrpc must be '2.0'
  both          -> invalid: result and error are mutually exclusive
```

两侧都让每一行经过这个分类。这是抵御混乱对端的第一道防线。

### 第 2 步：服务端循环

```python
def serve():
    server = WireServer(sys.stdout.buffer)
    for line in sys.stdin.buffer:
        if line.strip():
            server.on_line(line)
```

`on_line` 解析 JSON（失败则 -32700），分类（无效则 -32600），忽略除 `notifications/cancelled` 之外的通知，检查 `_meta`（缺失必需字段则 -32602，版本不支持则 -32022），然后分发。未知方法得到 -32601。日志通过 `print(..., file=sys.stderr)` 写到 stderr。

### 第 3 步：客户端

```python
self.proc = subprocess.Popen([sys.executable, __file__, "--serve"], stdin=subprocess.PIPE,
                             stdout=subprocess.PIPE, stderr=subprocess.PIPE)
```

一个读取线程从服务端的 stdout 取行，分类，并把每个响应放进等待该 id 的队列。通知进入另一个队列。`request()` 分配下一个 id，写入这一行，并在自己的队列上带超时等待。

```text
A session on the wire (-> client to server, <- server to client)
  -> {"jsonrpc":"2.0","id":1,"method":"server/discover","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":...
  <- {"jsonrpc":"2.0","id":1,"result":{"resultType":"complete","supportedVersions":["2026-07-28"],"capabilities":{"to...
  -> {"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"echo","arguments":{"text":"line one\nline two"},...
  <- {"jsonrpc":"2.0","id":2,"result":{"resultType":"complete","content":[{"type":"text","text":"line one\nline two"}...
  -> {"jsonrpc":"2.0","id":3,"method":"resources/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"...
  <- {"jsonrpc":"2.0","id":3,"error":{"code":-32601,"message":"Method not found","data":{"method":"resources/list"}}}
  -> {"jsonrpc":"2.0","id":4,"method":"tools/list","params":{}}
  <- {"jsonrpc":"2.0","id":4,"error":{"code":-32602,"message":"Missing required _meta field","data":{"missing":["io.m...
  -> {"jsonrpc":"2.0","id":5,"method":"tools/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2024...
  <- {"jsonrpc":"2.0","id":5,"error":{"code":-32022,"message":"Unsupported protocol version","data":{"supported":["20...
  -> {"jsonrpc": "2.0", "id": 9, "method": 
  <- {"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error"}}
  -> {"jsonrpc":"2.0","id":null,"method":"tools/list"}
  <- {"jsonrpc":"2.0","id":null,"error":{"code":-32600,"message":"Invalid Request","data":{"reason":"invalid: id must...
```

逐行读它：echo 的文本包含一个换行，却仍然塞在一行里，因为 JSON 把它转义了。一个没有实现 resources 的服务端用 -32601 说明这一点。忘记 `_meta` 得到 -32602。一个来自 2024 年的客户端得到 -32022，并附上该服务端确实支持的版本，这样它就能用其中之一重试（第 5 课）。被截断的 JSON 和 id 为 null 的请求都得到 id 为 null 的错误，因为服务端无法判断它们是哪个请求。

### 第 4 步：乱序、进度、取消

```text
Responses can arrive out of order
  sent ids 6 (slow) then 7 (fast); responses arrived as [7, 6]
  progress notifications for id 6: [1, 2, 3]; final: counted to 3

Cancellation
  progress seen before cancelling: [1, 2]; after cancel: no response, as expected
```

`slow_count` 在服务端的独立线程上运行，因此读取线程继续读取：这就是 echo 请求能超过它的原因，也是服务端在计数期间能看到取消请求的原因。如果服务端一次处理一行直到完成，取消请求就会一直未被读取地留在管道里，直到工作结束。

### 第 5 步：关闭与 stderr

```text
Shutdown: closed stdin, server exited with code 0
Server's stderr (logs never go on stdout):
  [server] ready
  [server] parse error
  [server] invalid: id must be a string or integer, not null
  [server] cancel requested for 8
  [server] stopped request 8 at 2/10; no response is sent
  [server] stdin closed, exiting
```

宿主通常会在日志面板中显示服务端的 stderr。那里是任何人类可能想读的东西的正确去处。

### 第 6 步：stdout 错误

`noisy` 服务端在每次回复前向 stdout 打印 `debug: got 171 bytes`，这是手写 stdio 服务端中最常见的单一错误。

```text
A server that prints debug output to stdout
  lenient client: got the result, skipped 1 junk line(s)
  strict client:  connection failed: stdout line is not JSON-RPC: 'debug: got 171 bytes'
```

客户端各不相同：有些会跳过垃圾行，许多则把损坏的流视为致命错误并丢弃该服务端。无论哪种情况，这都是服务端的 bug。在 Python 中，`print()` 默认输出到 stdout，某些库的进度条和警告也是如此，因此 stdio 服务端要显式地把所有日志发送到 stderr。

### 运行测试

```bash
python3 -m unittest -v
```

## 应用场景

| 场景 | 你会看到什么 |
|------|--------------|
| 宿主配置文件（`"command": "python3", "args": ["server.py"]`） | 宿主启动该命令，并在其管道上说这种协议 |
| MCP Inspector | 一个启动服务端并显示每条 JSON-RPC 消息的界面，就像上面的对话记录 |
| 官方 SDK | 一个 stdio 传输类，恰好做第 2、3 步的事，外加 id 跟踪和超时 |
| 语言服务器协议 | 同样是 JSON-RPC 2.0，但用 `Content-Length` 头而非换行来分帧 |

## 交付成果

`outputs/skill-stdio-wire-debugging.md` 是一项用于调试 MCP stdio 连接的技能：捕获原始对话记录、逐行分类、检查帧格式和 stdout 的洁净度、解码错误码，以及找出卡死（未答复的 id、阻塞的处理程序、缺失的 flush）。

## 练习

1. **简单。** 从服务端的 `send` 中移除 `flush()`。会话会发生什么，为什么？（提示：管道有缓冲。）
2. **中等。** 添加客户端超时：如果 `slow_count` 在 0.2 秒内没有答复，就发送原因为 `"timeout"` 的 `notifications/cancelled` 并抛异常。检查服务端的 stderr。
3. **中等。** JSON-RPC 允许批处理（消息的 JSON 数组），MCP 不允许。向服务端发送 `[{...}, {...}]`。它回复什么？那是正确的错误吗？
4. **困难。** 让服务端变成单线程（内联处理 `slow_count`）。写一个测试表明取消请求再也无法中断它，然后用工作队列而不是每个请求一个线程来修复。

## 关键术语

| 术语 | 常见说法 | 实际含义 |
|------|----------|----------|
| JSON-RPC 2.0 | 「RPC 格式」 | 一个极小的规范，把请求、通知、响应和错误表示为 JSON 对象 |
| stdio 传输 | 「本地服务端」 | 宿主启动服务端，通过其 stdin/stdout 交换换行分隔的 JSON |
| 通知 | 「发了就忘」 | 带方法但没有 id 的消息；永不回复 |
| 请求 id | 「关联 id」 | 发送方选择的字符串或整数；响应回显它，使乱序回复可以匹配 |
| `_meta` | 「元数据」 | 保留的 params/result 字段；在 MCP 中携带协议版本、客户端能力和进度令牌 |
| 取消 | 「停止」 | 带请求 id 的 `notifications/cancelled`；接收方停止且不发送响应 |

## 延伸阅读

- [JSON-RPC 2.0 规范](https://www.jsonrpc.org/specification)
- [MCP 规范 2026-07-28：基础协议](https://modelcontextprotocol.io/specification/2026-07-28/basic)
- [MCP 规范 2026-07-28：stdio 传输](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio)
- [MCP Inspector](https://github.com/modelcontextprotocol/inspector)
- [Python 文档，subprocess：Popen 与管道](https://docs.python.org/3/library/subprocess.html#popen-constructor)
