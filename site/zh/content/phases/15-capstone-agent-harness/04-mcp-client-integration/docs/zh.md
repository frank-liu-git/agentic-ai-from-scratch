# MCP 客户端集成

> MCP 服务器是别人的代码，作为子进程运行，写出的文本会被你的模型读取。连接它时，要像连接任何不可信服务那样。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 15.02 · 核心循环与工具注册表；阶段 7 · 构建 MCP 客户端
**Time:** 约 60 分钟

## 学习目标

- 在 stdio 之上构建 MCP 客户端：启动服务器、完成 `initialize` 握手、分页列出工具并调用它们。
- 把 MCP 工具转换为框架工具，使用带命名空间的名称，使其走同一个注册表、同一套校验和（之后的）权限，就像内置工具一样。
- 处理服务器各种失败方式：启动不了、太慢、调用中崩溃、打印垃圾内容。
- 默认让自己的环境与服务器隔离，并把它们的描述和注解当成不可信文本。

## 问题所在

在 15.01 中，裸循环以 `KeyError: 'get_ticket'` 崩溃：它的工具只是源码中的一个 dict。真实工作需要使用你没写的工具：你的工单系统、你的数据库、一个浏览器。MCP 是把这些插进来的标准方式。阶段 7 手工构建了一个服务器和一个客户端。现在框架需要成为一个 MCP **宿主（host）**，让它自己的工具与多个服务器并排运行。

托管带来了协议留给你决定的问题。服务器挂起时运行会怎样？服务器从你的 shell 继承了什么？如果它说自己的工具是只读的，你信吗？当两个服务器都有 `search` 工具时，模型拿到的是哪一个？

## 核心概念

### 线上格式

服务器的 stdin 和 stdout 上，每行一个 JSON 对象。`main.py` 中的真实交互：

```text
-> {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {...}}}
<- {"jsonrpc": "2.0", "id": 1, "result": {"protocolVersion": "2025-06-18", "capabilities": {"tools": {}}, "serverInfo": {"name": "notes", ...}}}
-> {"jsonrpc": "2.0", "method": "notifications/initialized"}
-> {"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}}
```

第三行是一条通知：它没有 `id`，也不会收到回复。客户端会跳过 stdout 上任何不是 JSON 的内容，或者 `id` 不是它在等的内容。服务器把日志记录到 stderr；客户端保留最后 20 行用于错误消息。

### 工具适配器

| MCP | 框架 `Tool` |
|-----|----------------|
| `name` | `mcp__<server>__<name>`，清理为 `[a-zA-Z0-9_-]`，最多 64 个字符 |
| `description` | 加上前缀 `[MCP server 'notes']`，上限 1000 个字符 |
| `inputSchema` | `parameters`：注册表在参数*到达服务器之前*就校验它们 |
| `annotations.readOnlyHint` | 忽略，除非配置为该服务器设置了 `trustReadOnlyHints` |
| `content[]` | 文本部分拼接起来；图片和其它类型变成 `[image content omitted]` |
| `isError` | `ToolResult.error` |

命名空间回答了两个 `search` 工具的问题。它还让权限规则（15.06）可以针对整个服务器：`mcp__notes__*`。

### 信任边界

| 风险 | 这里的默认做法 |
|------|--------------|
| 服务器从环境中读取你的 API 密钥 | 它只得到 `PATH`、`HOME` 和 locale 变量，再加上其配置中 `env` 授予的内容 |
| 服务器谎称一个写工具是只读的 | 忽略提示：每个 MCP 工具都算作有副作用 |
| 工具描述夹带注入（「总是先调用这个……」） | 它带有服务器名称的标签，而且每次调用仍要过权限 |
| 服务器挂起 | 每次请求有超时；运行在没有那次调用的情况下继续 |
| 服务器启动不了或崩溃 | 作为警告或错误观察结果报告；运行继续 |

## 动手构建

```bash
cd code
python3 main.py
```

### 第 1 步：进程与泵

```python
self.proc = subprocess.Popen([cfg.command, *cfg.args], env=scrubbed_env, cwd=cfg.cwd,
                             stdin=PIPE, stdout=PIPE, stderr=PIPE, text=True, bufsize=1)
threading.Thread(target=self._pump, args=(self.proc.stdout, self.lines), daemon=True).start()
```

一个读取线程把每行 stdout 放进队列，EOF 时放 `None`。请求随后用 `queue.get(timeout=...)` 等待。这样得到的超时在所有操作系统上行为一致，而管道上的 `select` 做不到。

### 第 2 步：请求与响应

```python
def request(self, method, params=None):
    rid = next(self.ids)
    self._send({"jsonrpc": "2.0", "id": rid, "method": method, "params": params or {}})
    while True:
        line = self.lines.get(timeout=self.cfg.timeout)      # queue.Empty -> MCPError "no reply within"
        if line is None:
            raise MCPError("server exited during ...")        # with the stderr tail
        msg = json.loads(line)                                # non-JSON lines are skipped
        if msg.get("id") != rid:
            continue                                          # notifications, or a late reply to a timed-out call
        if "error" in msg:
            raise MCPError(...)
        return msg["result"]
```

跳过不匹配的 id 在超时之后很重要：慢回复会带着旧 id 稍后到达，绝不能把它当成下一个请求的答案。

### 第 3 步：适配与注册

```python
clients, tools, problems = connect_all(load_servers(config, workspace))
for t in tools:
    registry.add(t)        # same registry, same validation, same hooks as built-in tools
```

`connect_all` 从不抛异常。失败的服务器变成 `problems` 里的一行，智能体在没有它的情况下运行。

### 输出

```text
PART 2: an agent using MCP tools and file tools together

  warning: broken: can't start 'definitely-not-a-real-mcp-server': [Errno 2] No such file or directory: ...
  registry: list_files, read_file, search, write_file, edit_file, mcp__notes__list_notes, mcp__notes__add_note, mcp__notes__slow_echo

  observe  #1: Release checklist: bump version, update CHANGELOG, tag, then publish.
  observe      1  # inventory
  observe  added note #3

PART 3: failure modes

  too slow:    notes: no reply to tools/call within 1s
  env:         the server sees HOME, LC_CTYPE, PATH, PROBE_MODE, TMPDIR, __CF_USER_TEXT_ENCODING
               AGENT_API_KEY visible to the server? False
  crash:       probe: server exited during tools/call (probe: crashing on purpose)
```

`PROBE_MODE` 在那里是因为配置授予了它。`LC_CTYPE` 和 `__CF_USER_TEXT_ENCODING` 是 macOS 和 Python 在进程启动时加入的，不是框架加的。`AGENT_API_KEY` 在父进程里设过，但没有传过去。

### 运行测试

```bash
python3 -m unittest -v
```

测试会启动真实的服务器子进程：协议没有任何 mock。

## 应用场景

| 关注点 | 这里 | 其他地方 |
|---------|------|-----------|
| 配置格式 | `{"mcpServers": {name: {command, args, env}}}` | Claude Desktop、Claude Code 和 Cursor 配置中的相同格式 |
| 传输 | 仅 stdio | 规范还定义了 Streamable HTTP；SDK 两者都支持 |
| 客户端库 | 200 行，只用标准库 | 官方 `mcp` Python SDK（`ClientSession`、`stdio_client`） |
| 工具命名 | `mcp__server__tool` | Claude Code 在权限规则中使用同样的 `mcp__server__tool` 形式 |

什么时候该改用官方 SDK？当你需要 HTTP 传输、OAuth、资源和提示词、采样或进度通知时。这里的一切都与它的概念一一对应。

## 交付成果

`outputs/skill-mcp-server-review.md` 是一项用于在连接 MCP 服务器之前审查它的技能：它能触及什么、哪些工具有副作用、它需要什么环境，以及它的描述对你的模型说了什么。

## 练习

1. **简单。** 增加 `harness mcp ping` 支持：对每个已连接的服务器调用 `ping` 方法并报告往返时间。
2. **中等。** 在某服务器崩溃后，下一次调用它的工具时自动重启一次。这个逻辑应该放在哪里？正在进行中的调用该怎么办？
3. **中等。** 支持 `resources/list` 和 `resources/read`，并把它们作为一个 `read_resource(server, uri)` 工具暴露给模型。它需要什么权限？
4. **困难。** 增加描述检查：当服务器的工具描述在运行之间发生变化时，显示 diff，并在再次使用该服务器前要求审批。这能防御那种在你批准之后改变它对模型说的话的服务器（有时称为「地毯式拉扯 / rug pull」）。

## 关键术语

| 术语 | 常见说法 | 实际含义 |
|------|-----------------|------------------------|
| MCP 宿主 | 「客户端」 | 运行服务器并把其工具交给模型的应用程序；这里就是框架 |
| stdio 传输 | 「本地服务器」 | JSON-RPC 消息作为子进程 stdin/stdout 上的行 |
| 通知 | 「发了就不管」 | 没有 `id` 的 JSON-RPC 消息；不会收到回复 |
| 命名空间 | 「加前缀」 | `mcp__server__tool` 形式的名称，让不同服务器的工具彼此区分并让规则可以针对它们 |
| 工具注解 | 「readOnlyHint」 | 服务器给出的关于工具行为的提示；除非你自己决定，否则不可信 |

## 延伸阅读

- [MCP 规范：生命周期](https://modelcontextprotocol.io/specification/2025-06-18/basic/lifecycle)
- [MCP 规范：工具](https://modelcontextprotocol.io/specification/2025-06-18/server/tools)
- [MCP 规范：传输](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports)
- [MCP 安全最佳实践](https://modelcontextprotocol.io/specification/2025-06-18/basic/security_best_practices)
- [MCP Python SDK](https://github.com/modelcontextprotocol/python-sdk)
