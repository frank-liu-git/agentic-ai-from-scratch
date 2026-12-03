# 测试 MCP 服务端

> 单元测试检查你的工具是否算出正确答案。它们不检查服务端是否说协议、能否扛住模型实际发送的东西，或发布后是否仍符合客户端预期。黑盒一致性框架、带种子的模糊测试和快照差异分别覆盖这三点。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 阶段 7 · 第 2、3 课；阶段 2 · 第 11 课
**Time:** 约 40 分钟

## 学习目标

- 构建一个黑盒一致性测试框架，用协议规则测试任何 stdio MCP 服务端命令。
- 生成带种子的、schema 引导的模糊参数，模仿一个困惑的模型，并检查服务端绝不崩溃、挂起或返回畸形结果。
- 对比不同发布版本之间的工具列表快照，标记破坏性变更。
- 从测试框架输出识别最常见的服务端 bug。

## 问题所在

阶段 2 · 第 11 课把工具当作函数来测试。一个服务端可以通过所有这些测试，却在宿主中失败：

- 它向 stdout 打印启动横幅，严格的客户端会丢弃它（第 2 课）。
- 它把请求 id `4242` 作为字符串 `"4242"` 返回，客户端永远匹配不上响应。
- 它在 `{"a": "1"}` 上崩溃，因为没人校验类型，而模型确实会为整数发送字符串。
- 它有一个非守护线程，因此宿主关闭它时它永不退出，僵尸进程不断堆积。
- 一次发布把可选参数变成必填，于是昨天还能用的每个智能体提示词现在都报错。

这些都与工具计算什么无关。它们关乎服务端作为协议参与者、以及作为与客户端的契约。抓住它们的唯一办法，是像宿主那样驱动真实进程。

## 核心概念

```
 conformance harness (black box)                 any stdio server command
 ┌──────────────────────────────────┐   stdin   ┌────────────────────┐
 │ protocol checks: discover, ids,  │ ────────► │                    │
 │   error codes, _meta, versions   │           │   server under     │
 │ listing checks: order, cache     │ ◄──────── │   test             │
 │   fields, names, schemas         │   stdout  │                    │
 │ seeded fuzzing from inputSchema  │           └────────────────────┘
 │ hygiene: stdout, latency, exit   │
 └──────────────────────────────────┘
 snapshot diff: tools/list (release N) vs tools/list (release N+1) -> BREAKING / ok / review
```

| 层 | 能抓住什么 | 速度 |
|----|------------|------|
| 对处理程序的单元测试 | 错误答案、糟糕的边界情况 | 毫秒 |
| 一致性测试框架 | 违反协议、崩溃、卫生问题 | 秒 |
| 带种子的模糊测试 | 没人想到的输入；错误类型导致的崩溃 | 秒，可复现 |
| 快照差异 | 对工具契约的破坏性变更 | 毫秒 |
| 用真实模型做评估 | 模型是否用得好工具（阶段 11） | 分钟，花钱 |

**针对 MCP 的模糊测试**不是随机字节。它大多是根据每个工具的 `inputSchema` 构造的、基本合法的参数，再加上一部分模型真正容易搞错的东西：把字符串当数字、缺失或多余字段、极长或空字符串、枚举之外的值、null。种子让每次失败都可复现。

**破坏性变更**是指让昨天有效的调用变得无效或不同的变化：移除工具或参数、把参数变成必填、收窄类型或枚举。增加可选参数或新工具是安全的。改描述对协议安全，但可能改变模型行为，所以值得复查。

## 动手构建

```bash
cd code
python3 main.py
```

两个自带服务端：`good` 和 `buggy`。有 bug 的那个有十一个常见 bug，每个在代码中都标了 `# bug:`。要测试你自己的服务端：`python3 main.py -- python3 path/to/server.py`。

### 第 1 步：像宿主那样驱动进程

`Proc` 启动命令，在一个线程上读取 stdout，并把每一行归类为解析出的消息或垃圾。当 stdout 关闭时，它发布一个流结束标记，这样崩溃的服务端会被立刻发现，而不是等到超时之后。

### 第 2 步：协议检查

```python
r = p.request("server/discover", mid=4242)
check("response id echoes request id (type too)", isinstance(r, dict) and r.get("id") == 4242 and type(r["id"]) is int, ...)
check("unknown method -> -32601", err_code(p.request("bogus/method")) == -32601)
check("missing _meta -> -32602", err_code(p.request("tools/list", meta=False)) == -32602)
```

每项检查就是一行、一条规则。失败会打印规则和实际发生的事。

### 第 3 步：schema 引导的模糊测试

```python
def fuzz_value(spec, rng):
    roll = rng.random()
    if roll < 0.15:
        return rng.choice([None, "7", 7, 3.5, True, [], {}, "x" * 500])
    ...
    if t == "string":
        return rng.choice(["", "Ana", "名前", "a\nb", "'; DROP TABLE x;--", "x" * rng.randint(1, 60)])
```

测试框架发送 40 次调用，并要求每次回复都是格式良好的结果（`content` 列表、布尔 `isError`）。如果服务端死了，就计数并重启，这样其余检查仍有意义。

### 第 4 步：报告

```text
good server: 18/18 checks pass
  PASS  server/discover lists the current version
  PASS  results carry resultType
  PASS  response id echoes request id (type too)
  PASS  unknown method -> -32601
  PASS  missing _meta -> -32602
  PASS  unsupported version -> -32022 with supported list
  PASS  malformed JSON -> -32700, server keeps going
  PASS  notifications get no reply
  PASS  tools/list order is stable
  PASS  tools/list has ttlMs and cacheScope
  PASS  tool names valid, inputSchema is an object
  PASS  unknown tool -> -32602
  PASS  fuzz: 40 schema-guided calls, no crash or hang
  PASS  fuzz: every reply well-formed
  PASS  wrong argument type -> isError result
  PASS  tools/list under 100 ms
  PASS  stdout carries only JSON-RPC
  PASS  exits within 2s when stdin closes
```

```text
buggy server: 6/18 checks pass
  PASS  server/discover lists the current version
  FAIL  results carry resultType
  FAIL  response id echoes request id (type too)  (sent 4242, got '4242')
  PASS  unknown method -> -32601
  FAIL  missing _meta -> -32602
  FAIL  unsupported version -> -32022 with supported list
  FAIL  malformed JSON -> -32700, server keeps going  (no reply within 1s)
  PASS  notifications get no reply
  FAIL  tools/list order is stable
  FAIL  tools/list has ttlMs and cacheScope
  PASS  tool names valid, inputSchema is an object
  FAIL  unknown tool -> -32602
  FAIL  fuzz: 40 schema-guided calls, no crash or hang  (9 crashed the server, 0 hung)
  PASS  fuzz: every reply well-formed
  FAIL  wrong argument type -> isError result  (no reply)
  PASS  tools/list under 100 ms
  FAIL  stdout carries only JSON-RPC  (junk: 'buggy-server v0.1 starting')
  FAIL  exits within 2s when stdin closes
```

把失败当作待办清单来读。横幅和关闭挂起都是一行修复。畸形 JSON 的「No reply within 1s」意味着客户端会在每个坏行上等到超时。40 次模糊调用中有 9 次杀死了进程：在宿主中，每一次都会让该服务端的工具消失，直到它重启（第 9 课）。

### 第 5 步：快照差异

把上一个发布版本的 `tools/list` 存入仓库，并在 CI 中做差异对比：

```text
Snapshot diff between releases
  BREAKING tool removed: tag
  ok       tool added: farewell
  ok       add: optional parameter 'c' added
  BREAKING greet: 'lang' is now required
  BREAKING greet: 'lang' no longer accepts ['hi']
  review   greet: description changed (models may behave differently)
```

除非某个版本就是要做破坏性变更，否则每一行 BREAKING 都应该让构建失败；那种情况下需要新的工具名或弃用期。「review」行提醒你，描述就是提示词：「Always use French unless told otherwise」会改变模型的行为，即使 schema 没有任何变化。

### 运行测试

```bash
python3 -m unittest -v
```

## 应用场景

| 工具 | 角色 |
|------|------|
| MCP Inspector | 交互式：连接、列举、调用，并观察 JSON-RPC 流量 |
| SDK 的内存传输 | 不启动进程即可快速测试服务端 |
| 本测试框架（或一致性套件）放进 CI | 每个服务端、每次提交，黑盒测试 |
| 基于属性的测试库（Hypothesis 等） | 从 schema 生成更丰富的模糊测试 |
| 模型评估（阶段 11） | 真实模型是否正确选择并使用工具 |

## 交付成果

`outputs/skill-mcp-server-testing.md` 是一项技能，用于在发布前测试 MCP 服务端：一致性清单、带种子的 schema 引导模糊测试、卫生检查（stdout、关闭、延迟）、带破坏性变更规则的工具列表快照，以及每一层在 CI 中的运行位置。

## 练习

1. **简单。** 修复有 bug 服务端中的三个 bug 并重新运行。哪些检查翻转为 PASS？
2. **中等。** 增加一项检查：当 `structuredContent` 存在时，它与工具的 `outputSchema` 匹配（第 3 课）。
3. **中等。** 当模糊调用导致服务端崩溃时，缩减参数（逐个删除键、缩短字符串）到仍能使其崩溃的最小输入，并打印出来。
4. **困难。** 把测试框架移植到 Streamable HTTP（第 6 课）：加入头部检查（不匹配时 -32020）、状态码和 Origin 检查。哪些 stdio 检查不再适用？

## 关键术语

| 术语 | 常见说法 | 实际含义 |
|------|----------|----------|
| 一致性测试 | 「协议测试」 | 检查服务端是否遵守协议规则的黑盒测试 |
| schema 引导的模糊测试 | 「对工具做 fuzz」 | 从 `inputSchema` 生成基本合法外加故意错误的参数，并带种子 |
| 快照测试 | 「黄金文件」 | 保存 `tools/list` 输出并与下一个发布版本对比 |
| 破坏性变更 | 「弄坏了 API」 | 让之前有效的调用失败或行为不同的变化 |
| 卫生检查 | 「运维检查」 | stdout 干净、stdin 关闭时退出、延迟合理 |

## 延伸阅读

- [MCP Inspector](https://github.com/modelcontextprotocol/inspector)
- [MCP 规范 2026-07-28：基础协议](https://modelcontextprotocol.io/specification/2026-07-28/basic)
- [Hypothesis：Python 的基于属性的测试](https://hypothesis.readthedocs.io/)
- [语义化版本](https://semver.org/)
- [Google，OSS-Fuzz 文档](https://google.github.io/oss-fuzz/)
