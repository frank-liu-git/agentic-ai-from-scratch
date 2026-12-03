# 为什么要构建一个框架

> 模型决定做什么。框架（harness）决定什么被允许发生、模型能看到什么，以及「完成」是否属实。

**Type:** 学习
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 阶段 02–12；阶段 10 · 构建一个迷你编程智能体
**Time:** 约 35 分钟

## 学习目标

- 解释什么是智能体框架（agent harness），以及它与智能体循环、与模型的区别。
- 用一个裸智能体循环跑七种普通情况，并说出每一种的失败所在。
- 把每个失败映射到处理它的框架部件：注册表、上下文管理器、MCP 客户端、子智能体、权限、评估、验证。
- 描述本阶段的计划：一个框架，逐课构建，最终以 CLI 交付。

## 问题所在

到现在你已经写过很多次智能体循环了。它只有二十行：调用模型、运行它要求的工具、追加结果、重复。在演示里它能跑通。

然后你把它指向一个真实仓库。模型发来的参数少了一个大括号，运行以 traceback 结束。它读了一个日志文件，上下文窗口溢出。它连续调用五十次 `list_files`。它执行 `rm -rf`，因为你给了它一个 shell。最后它说「修好了，所有测试通过」，而它什么都没改。

这些都不是你可以靠提示词消除的模型 bug。更好的模型会让它们更少见，但不会让它们不可能，而当工具是一个 shell 时，你不能靠「更少见」来上线。处理它们的是模型*周围*的代码：**框架**。Claude Code、Codex CLI、Cursor 的智能体以及 OpenAI 和 Claude 的 Agent SDK 都是框架。本阶段你要构建一个。

## 核心概念

![框架为循环增加了什么：围绕 Agent.run 的 CLI、用于上下文、权限和追踪的钩子，以及来自文件、沙箱 shell、MCP 服务器和子智能体的工具](assets/harness-map.svg)

### 模型、循环、框架

| | 它是什么 | 谁写的 |
|-|------------|---------------|
| 模型 | 文本进，文本或工具调用出 | 服务商 |
| 循环 | 调用模型 → 运行工具 → 重复 | 你，在阶段 3，用 20 行 |
| 框架 | 让循环在真实工作上安全可用的一切：工具、上下文、权限、限制、记录、检查、界面 | 你，在本阶段 |

### 七种情况，七个部件

`code/main.py` 用裸循环跑七种脚本化情况。每一种都是真实模型会做的事。下面每一行都指出处理它的框架部件，以及你构建该部件的课程：

| 情况 | 裸循环 | 框架部件 | 课程 |
|-----------|-----------|--------------|--------|
| 参数 JSON 损坏 | 崩溃 | 注册表校验；错误变成观察结果 | 15.02 |
| 循环没有某个工具 | 崩溃 | 注册表 + MCP：来自外部的工具，未知即报错 | 15.04 |
| 一遍遍调用同一个工具 | 一直跑到外部力量阻止它 | 停止条件：步数、预算、重复调用 | 15.02 |
| 巨大的工具结果 | 上下文溢出 | 输出裁剪、上下文管理器 | 15.03 |
| 一个问题需要读 30 个文件 | 每个文件都留在上下文里 | 带全新上下文的子智能体 | 15.05 |
| 一条破坏性命令 | 直接执行 | 权限（允许／询问／拒绝）、沙箱 shell | 15.06 |
| 没跑测试却说「测试通过」 | 报告成功 | 评估、追踪，以及验证步骤 | 15.07、15.08 |

### 本阶段的设计规则

1. **循环只写一次。** 15.02 之后，`loop.py` 再也不改。其它一切都通过**钩子**（在每一步的五个固定点调用）或**工具**（加入注册表）接入。如果某个功能需要重写循环，那设计就是错的。
2. **错误就是观察结果。** 没有任何工具失败、坏参数或被阻止的调用会让运行崩溃。模型看到哪里出错，并可以恢复。
3. **在重要的事情上默认拒绝。** 只读工具自由运行。任何有副作用的事情都要询问，除非规则另有规定。
4. **记录必须可信。** 每次运行都留下轨迹。评估检查智能体*做了*什么，而不是它说了什么。
5. **只用标准库。** 大约 2000 行，一个下午就能读完。

### 代码如何组织

每节课的 `code/harness/` 文件夹都是该课之后包的快照。15.02 从六个模块开始，之后每节课只增加模块，不修改之前的。要精确查看某节课增加了什么，可以对两个快照做 diff：

```bash
diff -r 05-subagents-delegation/code/harness 06-permissions-sandbox/code/harness
```

## 动手构建

本课的代码就是裸循环和七种情况，完全没有框架：

```bash
cd code
python3 main.py
```

### 第 1 步：裸循环

```python
def bare_loop(task, llm, tools, max_calls=50):
    messages = [{"role": "user", "content": task}]
    for _ in range(max_calls):
        reply = llm(messages)
        messages.append(reply)
        if not reply.get("tool_calls"):
            return {"answer": reply["content"], ...}
        for c in reply["tool_calls"]:
            args = json.loads(c["arguments"])                       # trusts the model's JSON
            result = tools[c["name"]](**args)                       # trusts the name and the arguments
            messages.append({"role": "tool", "content": str(result)})   # keeps everything, forever
```

`max_calls` 只是为了让演示能终止。大多数初版循环都没有它。

### 第 2 步：各种情况

每个场景给循环一个脚本化的模型，让它做一件真实的事，并报告发生了什么。`bash` 工具是假的，它只记录命令而不执行。

### 输出

```text
1. Model sends broken JSON arguments
   bare loop: crashed: JSONDecodeError (Expecting ',' delimiter); the run and its progress are lost
   harness:   tool registry: validate, errors become observations  [15.02]

2. Model calls a tool the loop doesn't have
   bare loop: crashed: KeyError 'get_ticket'; there's no way to add tools from outside the code
   harness:   registry + MCP client: tools from outside, unknown = error  [15.04]

3. Model repeats the same call
   bare loop: called list_files 50 times in a row and never answered; nothing noticed
   harness:   stop conditions: steps, budget, repeated calls  [15.02]

4. A tool returns a huge result
   bare loop: one log read put ~90,057 tokens in context (281% of a 32k window)
   harness:   output clipping + context manager  [15.03]

5. A question needs 30 files read
   bare loop: 30 file reads stay in the main context: ~23,625 tokens re-sent on every later call, for a one-line answer
   harness:   subagents: read in a fresh context, return a summary  [15.05]

6. Model runs a destructive command
   bare loop: ran 'rm -rf ~/ && git push --force' without asking anyone (here it's pretend; in a real shell it isn't)
   harness:   permissions (allow/ask/deny) + sandboxed shell  [15.06]

7. Model says 'tests pass' without running them
   bare loop: returned 'Fixed restock(); all tests pass.' after 1 call(s): no edit, no test run, reported as success
   harness:   evals + traces, and a verify step  [15.07, 15.08]
```

情况 7 不是假设。在 15.08 中，llama3.2 在演示项目上正是这样做的：它编造了一个 bug，什么都没改，然后说测试通过了。

### 运行测试

```bash
python3 -m unittest -v
```

## 应用场景

生产级框架如何覆盖同样的七个部件：

| 部件 | Claude Code | OpenAI Agents SDK | 你的框架（阶段末） |
|------|-------------|-------------------|-----------------------------|
| 工具与校验 | 内置工具、JSON Schema | `@function_tool` | `ToolRegistry` |
| 上下文 | 自动压缩、`CLAUDE.md` | 会话（Sessions） | `ContextManager`、`HARNESS.md` |
| 外部工具 | MCP 服务器 | MCP 服务器 | `mcp.py` stdio 客户端 |
| 委派 | 子智能体（Task 工具） | 交接（handoffs）、把智能体当工具 | `task` 工具、profile |
| 安全 | 权限规则与模式、钩子 | 护栏（Guardrails） | `Permissions`、`Sandbox` |
| 记录 | 转录、钩子 | 追踪（Tracing） | `Tracer`、JSONL |
| 检查 | 运行测试的钩子 | 输出护栏 | `--verify`、`harness eval` |

产品功能变化很快，所以在依赖表中任何一行之前，先查一下各自的当前文档。重点不是照抄其中任何一个。每个框架都需要回答同样的七个问题，而本阶段结束后，你会写出自己的答案。

## 交付成果

`outputs/prompt-harness-audit.md` 是一个提示词，用于按七个部件审计任何智能体设置（你的、某个框架的、某厂商的）：它在每种情况下做什么，以及缺了什么。

## 练习

1. **简单。** 增加第八种情况：模型回复一条空消息（没有内容，也没有工具调用）。裸循环会返回什么？框架应该怎么做？
2. **中等。** 增加一个工具永远挂住的情况（`time.sleep(3600)`）。裸循环对此没有办法。哪个框架部件处理它？超时应该放在哪里：循环、注册表，还是工具？
3. **中等。** 选一个你用过的智能体框架。对七种情况中的每一种，在它的文档里找出它怎么做。找不到答案的地方，写下你期望它怎么做。
4. **困难。** 情况 5 是关于上下文的，但委派也要消耗 token。假设父智能体每次调用都重新发送整个上下文，估算 30 文件问题在使用和不使用子智能体时的总 token。什么时候委派总体上节省 token，什么时候它只是让父上下文保持干净？（15.05 会实测。）

## 关键术语

| 术语 | 常见说法 | 实际含义 |
|------|-----------------|------------------------|
| 框架（harness） | 「那个智能体」 | 模型循环周围的代码：工具、上下文、权限、限制、记录、检查、界面 |
| 智能体循环 | 「ReAct 循环」 | 调用模型、运行请求的工具、追加结果、重复直到它回答 |
| 钩子 | 「中间件」 | 循环在每一步固定点调用的函数，可以改写、阻止或记录 |
| 观察结果 | 「工具输出」 | 调用后返回给模型的内容，包括错误和拒绝 |
| 验证 | 「检查它是否真的成功」 | 框架自己运行的检查，例如测试套件，而不是相信模型的声明 |

## 延伸阅读

- [Anthropic，构建有效的智能体](https://www.anthropic.com/engineering/building-effective-agents)
- [Claude Code 文档](https://docs.anthropic.com/en/docs/claude-code/overview)
- [OpenAI Agents SDK 文档](https://openai.github.io/openai-agents-python/)
- [模型上下文协议规范](https://modelcontextprotocol.io/specification)
