# 从笔记本到服务（From Notebook to Service）

> 智能体循环上线后并不会改变。改变的是它周围的一切：你不信任的输入、你无法控制的流量、耗时过长的运行，以及一个随时想重启你的平台。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 3 · 120 行代码实现智能体循环（The agent loop in 120 lines）；阶段 0 · 通过原始 HTTP 调用 LLM（Calling an LLM over raw HTTP）
**Time:** 约 45 分钟

## 学习目标（Learning Objectives）

- 把智能体置于带异步运行的 HTTP API 之后：`POST` 返回 `202` 和一个运行 id；`GET` 轮询状态。
- 校验每一个请求并返回带原因的 `400`。用工作线程池和队列限制工作量，用 `503` + `Retry-After` 卸载负载。
- 给每次运行一个截止时间，用 `Idempotency-Key` 让重试安全，并写带请求 id 的结构化日志。
- 添加存活和就绪端点，并优雅关闭：停止接收，完成正在进行的运行。

## 问题（The Problem）

笔记本版本能工作：`answer = run_agent("What is our refund window?")`。然后你用一个 Web 框架包一层，写一个路由，`return run_agent(request.json["task"])`，部署。

接下来会出问题的是这些：

- **长时间运行撞上超时。** 一次智能体运行要 40 秒，而负载均衡器 30 秒就超时。客户端重试，于是现在有两个运行在做同一件事。
- **缺少字段让请求崩溃。** 有人提交 `{"prompt": ...}` 而不是 `{"task": ...}`，traceback 作为 500 返回。
- **突发流量启动太多运行。** 50 个请求同时到达，每次运行都调用模型，你在有 50 个运行在飞的情况下撞上了提供方的限流。
- **部署中断运行。** 平台部署新版本并向你的进程发送 `SIGTERM`，在一次退款进行到一半时把它杀掉。

这些都与智能体无关。它们关乎智能体周围的服务。

## 概念（The Concept）

### 同步运行 vs 异步运行（Synchronous vs asynchronous runs）

| | `POST` 返回答案 | `POST` 返回 `202` + 运行 id |
|-|---------------------------|-------------------------------|
| 长时间运行 | 撞上代理和客户端超时 | 没问题：客户端轮询（或流式传输，阶段 14） |
| 客户端重试 | 启动重复的运行 | `Idempotency-Key` 返回同一个运行 |
| 过载 | 请求堆积在线程里 | 有界队列；多余请求得到 `503` + `Retry-After` |
| 状态 | 连接断开就没了 | 任何时刻都能 `GET /v1/runs/{id}` |

### 检查清单（The checklist）

| 关注点 | 这里 | 状态码 |
|---------|------|-------------|
| 格式错误或无效输入 | 检查 JSON、类型、范围和未知字段 | 400 |
| 请求体过大 | `Content-Length` 上限 | 413 |
| 过载 | 工作线程池 + 有界队列（信号量） | 503 + `Retry-After` |
| 重复提交 | `Idempotency-Key` → 已有运行 | 200，带 `idempotent_replay` |
| 失控运行 | 每次运行一个截止时间，步骤间检查 | 运行以 `timeout` 结束 |
| 某次运行崩溃 | 按运行捕获，从而释放槽位 | 运行以 `failed` 结束 |
| 追踪请求 | `X-Request-Id`、结构化 JSON 日志 | — |
| 平台探针 | `/healthz`（存活）、`/readyz`（应接收流量） | 200 / 503 |
| 部署 | 停止接收、排空在飞运行，然后退出 | 排空期间 503 |

**存活 vs 就绪（Liveness vs readiness）。** `/healthz` 表示"不要重启我"。`/readyz` 表示"给我流量"。排空期间，服务存活但未就绪，于是负载均衡器在它退出前就停止向其路由。

## 动手构建（Build It）

```bash
cd code
python3 main.py
```

### 第 1 步：让智能体保持为一个普通函数（Step 1: keep the agent a plain function）

`run_agent(task, llm, tools, max_steps, deadline)` 对 HTTP 一无所知。服务从工作线程中调用它。这让智能体可以独立测试，也让你以后能换成队列（第 3 课）或持久化执行（第 2 课）。

### 第 2 步：先校验，再准入（Step 2: validate, then admit）

```python
if not isinstance(task, str) or not task.strip():
    return 400, {"error": "`task` must be a non-empty string"}, {}
...
if not self.slots.acquire(blocking=False):          # workers + queue slots
    return 503, {"error": "busy: ..."}, {"Retry-After": "2"}
accepted = {"id": run.id, "status": "queued"}       # snapshot before the worker can change it
self.pool.submit(self._execute, run)
return 202, accepted, {"Location": f"/v1/runs/{run.id}"}
```

信号量同时统计正在运行*和*等待的运行。当它满了，服务立即拒绝，客户端可以重试，而不是把工作排进一个永远处理不到的队列。

`accepted` 快照修复了一个真实的 bug。第一版在提交后返回 `run.status`，而快速运行已经结束，于是 `202` 说的是 `"succeeded"`。

### 第 3 步：截止时间与失败（Step 3: deadlines and failures）

工作线程把每次运行包在 `try/finally` 中，因此崩溃会将该运行标记为 `failed` 并总是释放它的槽位。截止时间在步骤之间检查。

### 第 4 步：关闭（Step 4: shutdown）

```python
def shutdown(self):
    self.accepting = False                  # new POSTs get 503, /readyz says draining
    self.pool.shutdown(wait=True)           # in-flight runs finish
```

### 输出（Output）

```text
bad requests get a 400 and a reason
  POST invalid JSON                  400  {"error": "invalid JSON: Expecting property name enclosed in double quotes"}
  POST missing task                  400  {"error": "`task` must be a non-empty string"}
  POST max_steps=500                 400  {"error": "`max_steps` must be an integer from 1 to 20"}
  POST unknown field                 400  {"error": "unknown field(s): temperature"}

async run: 202, then poll
  POST /v1/runs                      202  {"id": "run_f83775637d", "status": "queued"}  Location: /v1/runs/run_f83775637d
  GET  /v1/runs/run_f83775637d   succeeded  steps=2  answer="Answer for 'What is our refund window?': found 26 chars of context"
  POST again, same Idempotency-Key   200  {"id": "run_f83775637d", "status": "succeeded", "idempotent_replay": true}

overload: 2 workers + 2 queue slots, 6 slow requests at once
  status codes: [202, 202, 202, 202, 503, 503]  (503s carry Retry-After: ['2', '2'])
  accepted runs ended as: ['timeout', 'timeout', 'timeout', 'timeout']  (each slow tool call takes 1.5s; the deadline is 1.0s)

graceful shutdown
  in-flight run finished before shutdown returned: timeout after 1.51s
  POST after shutdown                503  {"error": "shutting down"}
  GET /readyz after shutdown         503  {"status": "draining"}
```

看那句 1.0 秒截止时间下的 "timeout after 1.51s"。截止时间是在步骤*之间*检查的，因此它无法中断一个已经阻塞中的工具调用。截止时间限制的是步骤数。每个工具仍然需要自己的超时（阶段 12 中的沙箱就有一个），模型调用也需要 HTTP 超时。

### 运行测试（Run the tests）

```bash
python3 -m unittest -v
```

## 实际应用（Use It）

| 关注点 | 这里 | 典型生产栈 |
|---------|------|--------------------------|
| HTTP 服务器 | `http.server.ThreadingHTTPServer` | FastAPI/Starlette 跑在 uvicorn 上，或 Node 服务器 |
| 工作线程池 | `ThreadPoolExecutor` + 信号量 | 一个队列和独立的工作进程（第 3 课） |
| 运行状态 | 内存中的一个 dict | Postgres 或 Redis，以便重启后存活（第 2 课） |
| 探针 | `/healthz`、`/readyz` | Kubernetes 存活和就绪探针 |
| 幂等性 | 内存中的 key 映射 | 数据库中对 key 的唯一约束，带过期 |
| 状态更新 | 轮询 | Server-sent events 或 websockets（阶段 14） |

这里内存中的一切都会在重启时消失。这正是第 2 课要解决的问题。

## 交付（Ship It）

`outputs/skill-agent-service-review.md` 是一个技能，用于对照本课的清单审查智能体的 HTTP 服务：校验、准入控制、截止时间、幂等性、探针、日志和关闭。

## 练习（Exercises）

1. **简单。** 添加 `DELETE /v1/runs/{id}` 来取消运行。智能体循环在哪里检查取消？已经在进行的工具调用会怎样？
2. **中等。** 添加按调用方配额：`X-Api-Key` 头，每个 key 最多 2 个并发运行，超出则 `429`。
3. **中等。** 通过在单独线程中运行工具、使用 `future.result(timeout=...)`，给每次工具调用一个硬超时。超时后那个线程会怎样？
4. **困难。** 在一个简单的轮询代理后面运行服务的两个副本。哪些特性会失效（幂等性、按 id 的 `GET`）？你需要在它们之间共享什么？

## 关键术语（Key Terms）

| 术语 | 人们常说 | 实际含义 |
|------|-----------------|------------------------|
| 异步运行（Asynchronous run） | "后台任务" | 请求立刻返回一个运行 id；工作在后台继续，通过轮询或流式获取 |
| 准入控制（Admission control） | "限流" | 根据容量在门口决定是否接收工作 |
| 负载卸载（Load shedding） | "503" | 拒绝你无法很快完成的工作，并提示何时重试 |
| 幂等键（Idempotency key） | "去重键" | 客户端选择的 key，使重试请求返回原始结果 |
| 就绪（Readiness） | "健康检查" | 一个实例现在是否应接收流量，与它是否存活不同 |
| 优雅关闭（Graceful shutdown） | "排空（Draining）" | 停止接收、完成在飞工作，然后退出 |

## 延伸阅读（Further Reading）

- [Stripe，幂等请求（Idempotent requests）](https://docs.stripe.com/api/idempotent_requests)
- [Kubernetes，存活、就绪和启动探针（Liveness, readiness and startup probes）](https://kubernetes.io/docs/tasks/configure-pod-container/configure-liveness-readiness-startup-probes/)
- [MDN，202 Accepted](https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/202)
- [The Twelve-Factor App，可处置性（Disposability）](https://12factor.net/disposability)
