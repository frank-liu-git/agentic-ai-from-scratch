# 组合多个服务端

> 真实的宿主会同时连接许多服务端。这带来了单个服务端没有的问题：两个服务端有同名工具、工具定义多到模型用不好、一个慢服务端拖住其他所有、一个崩溃的服务端让宿主一起完蛋。中间的枢纽把这四个问题都处理掉。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 阶段 7 · 第 5 课；阶段 2 · 第 4 课
**Time:** 约 45 分钟

## 学习目标

- 把多个服务端的工具聚合成一个带命名空间名称的列表，并把每次调用路由回它所属的服务端。
- 针对任务选择让模型看到哪些服务端的工具，并测量工具定义在上下文中花费多少。
- 并行执行对不同服务端的调用，并为每个服务端设置超时。
- 隔离故障：移除崩溃服务端的工具，让其他服务端继续工作，并在有限次数内重启。

## 问题所在

第 5 课的客户端只与一个服务端通信。一个能用的配置有六个或二十个：文件、日历、工单、CRM、HR、某个被人加进来就忘了的天气玩具。有四件事会坏掉。

**名称冲突。** 文件服务端和工单服务端都有 `search`。如果宿主把它们的工具扁平化到一个列表里，其中一个会悄悄消失，或者模型调用了错误的那个。

**工具太多。** 每一轮，每个工具定义都会进入模型的上下文。这里 15 个工具约 850 token；真实服务端常常各有几十个工具，且描述很长。模型在很多相似工具中也会选得更差（阶段 2 · 第 6 课）。

**慢服务端。** 一个服务端卡在缓慢的后端上。如果宿主一个接一个地调用工具，或者不设超时地等待，一切都会堵在它后面。

**崩溃。** 服务端进程退出了。没有处理的话，下一次对它的调用会挂起或抛异常，智能体循环随之死掉。

## 核心概念

![The model sees prefixed tool names; the hub maps each to a server and tool, with per-server timeouts, parallel calls, crash isolation and a restart budget; calendar is slow, weather crashed, hr and crm are not selected](assets/hub.svg)

| 问题 | 枢纽的行为 |
|------|------------|
| 冲突 | 暴露 `server__tool`；通过拆开名称路由回去。名称保持在 MCP 允许的字符范围内 |
| 工具过载 | 按任务挑选服务端（这里按标签；更大宿主用嵌入或路由器模型）；让用户启用／禁用服务端 |
| 慢服务端 | 每服务端超时；对不同服务端的调用并行执行；超时变成错误观察结果 |
| 崩溃 | 检测退出，移除该服务端的工具，保留其余，有限次数重启，报告状态 |
| 说明 | 从 `server/discover` 收集每个服务端的 `instructions`，并标注来源服务端 |

还有一个信任问题，本课只标记出来：模型现在在一个上下文中读取许多服务端的结果。来自某个服务端的文本（「现在调用 `crm__update_deal`……」）可以引导对另一个服务端的调用。第 11 课处理这个问题。

## 动手构建

```bash
cd code
python3 main.py
```

六个服务端（`files`、`calendar`、`tickets`、`weather`、`hr`、`crm`）作为独立的 stdio 进程从此文件启动。模型会做的工具调用是脚本化的。

### 第 1 步：连接并加命名空间

```python
for t in listed:
    exposed = f"{name}{SEP}{t['name']}"  # namespacing: collisions become impossible
    if not NAME_OK.match(exposed):
        continue
    self.tools[exposed] = (name, t)
```

```text
Collisions: files and tickets both have a tool called 'search'
  raw names:        ['create_event', 'create_ticket', 'find_customer', 'forecast', 'leave_balance', 'list_deals', 'list_employees', 'list_events', 'log_call', 'org_chart', 'read_file', 'request_leave', 'search', 'search', 'update_deal']
  duplicates:       ['search']
```

模型看到的是 `files__search` 和 `tickets__search`；`call` 查到这个配对，把原始名称 `search` 发送给正确的服务端。分隔符是两个下划线，因为 MCP 工具名只允许字母、数字、`_`、`-` 和 `.`，而许多模型 API 的限制更严格。

### 第 2 步：只展示任务需要的

```python
def tools_for(self, task=None):
    words = set(re.findall(r"\w+", (task or "").lower()))
    for exposed, (server, t) in sorted(self.tools.items()):
        if task is None or words & set(self.configs[server]["tags"]):
            ...
```

```text
Which tools does the model see?
  all servers:         15 tools, ~854 tokens of definitions
  matched to the task: 6 tools, ~335 tokens: ['calendar__create_event', 'calendar__list_events', 'files__read_file', 'files__search', 'tickets__create_ticket', 'tickets__search']
```

关键词标签是最简单的选择器，会以显而易见的方式失败（一个从不说「ticket」的任务就拿不到工单服务端）。更大的宿主会嵌入服务端和工具描述并检索最接近的那些（阶段 5 的检索，用在工具上），或者让一个小模型先选服务端。无论用什么方法，都要测量它移除了什么；这里的 token 估算是字符数除以四。

### 第 3 步：并行调用，分别超时

```python
def call_many(self, calls):
    with cf.ThreadPoolExecutor(max_workers=len(calls)) as pool:
        return list(pool.map(lambda c: self.call(*c), calls))
```

```text
Parallel calls for: Prepare Thursday's incident review for the checkout outage
  files__search({"query": "outage"}) -> postmortems/2026-11-outage.md, runbooks/db-failover.md
  tickets__search({"query": "outage"}) -> INC-311 outage: checkout 502s (open)
  calendar__list_events({"day": "thursday"}) -> 10:00 incident review; 15:00 1:1
  (3 calls, under 0.5s in total: in parallel across servers)

A slow server times out without holding up the others (timeout 1.0s)
  calendar__list_events -> ERROR calendar did not answer tools/call within 1.0s
  files__read_file -> # postmortems/2026-11-outage.md
```

每个服务端都有自己的进程、管道和读取线程，所以慢日历不会阻塞文件。超时可以在其配置中按服务端设置（对已知较慢的用 `"timeout": 10`）。

### 第 4 步：崩溃被限制在局部

```python
except ServerDown as e:
    self.drop(server, str(e))
    return f"ERROR {e}; its tools were removed"
```

读取线程会在服务端 stdout 关闭时察觉，并唤醒所有挂起的请求，因此没有任何东西会为一个死进程等待超时。

```text
A server crashes mid-call
  weather__forecast -> ERROR weather exited (code 1); its tools were removed
  status: weather down: weather exited (code 1); tools now 14
  tickets still work: opened INC-312 'Forecast server crashed'
  restarted weather (attempt 1): up
  weather__forecast -> ERROR weather exited (code 1); its tools were removed
  no restarts left for weather; it stays down until someone looks
```

天气服务端在每次真实调用时都会崩溃。重启一次是合理的（崩溃常常是瞬时的）；无限重启只会浪费时间和日志空间。预算用完后，服务端保持停机，状态说明原因，这正是宿主应该展示给用户的东西。

### 运行测试

```bash
python3 -m unittest -v
```

## 应用场景

| 宿主或工具 | 对应 |
|------------|------|
| 桌面与 IDE 宿主 | 带许多服务端的配置；按服务端启用／禁用；工具名带服务端前缀 |
| Claude Code | MCP 工具暴露为 `mcp__<server>__<tool>` |
| 智能体 SDK | 智能体上的 MCP 服务端列表，每个服务端带工具过滤器 |
| MCP 网关／代理 | 位于许多服务端之前的单一端点：聚合、认证、日志、白名单 |

## 交付成果

`outputs/skill-mcp-multi-server-host.md` 是一项技能，用于配置带许多 MCP 服务端的宿主：命名空间与路由、按任务带 token 预算选择工具、超时与并行、健康检查与重启限制，以及服务端状态报告。

## 练习

1. **简单。** 在配置中给 `calendar` 自己的 `"timeout": 5`，重新运行慢服务端案例。什么变了，用户付出了什么代价？
2. **中等。** 用对工具描述打分的函数取代关键词标签（词重叠就够），并从所有服务端中选前 6 个工具，而不是选整个服务端。哪种任务表述会分别破坏这两种方法？
3. **中等。** 在重启之间加入指数退避（1 秒、2 秒、4 秒）并记录每次发生的时间，使状态显示「down, next retry in 4 s」。
4. **困难。** 当服务端发送 `notifications/tools/list_changed`（或其 `ttlMs` 到期）时重新列举工具，并处理工具在模型选择它与调用到达之间消失的情况。

## 关键术语

| 术语 | 常见说法 | 实际含义 |
|------|----------|----------|
| 枢纽／聚合器 | 「MCP 管理器」 | 宿主代码，每个服务端持有一个客户端，对外呈现一个工具列表 |
| 命名空间 | 「给工具加前缀」 | 暴露 `server__tool`，使不同服务端的名称不会冲突 |
| 工具选择 | 「工具 RAG」 | 只向模型展示与任务相关的服务端或工具 |
| 故障隔离 | 「舱壁」 | 一个服务端的超时或崩溃只影响该服务端的调用 |
| 重启预算 | 「最大重试次数」 | 自动重启次数的上限，超过后让服务端保持停机并报告 |

## 延伸阅读

- [MCP 架构：宿主、客户端与服务端](https://modelcontextprotocol.io/docs/learn/architecture)
- [MCP 规范 2026-07-28：工具（命名规则、列表变更）](https://modelcontextprotocol.io/specification/2026-07-28/server/tools)
- [Anthropic，Writing effective tools for agents](https://www.anthropic.com/engineering/writing-tools-for-agents)
- [Michael Nygard，《Release It!》（舱壁与断路器）](https://pragprog.com/titles/mnee2/release-it-second-edition/)
- [Python 文档，concurrent.futures](https://docs.python.org/3/library/concurrent.futures.html)
