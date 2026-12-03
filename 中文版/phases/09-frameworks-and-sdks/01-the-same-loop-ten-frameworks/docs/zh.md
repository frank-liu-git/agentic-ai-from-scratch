# 同样的循环，十个框架

> 每个智能体框架都包裹着你在阶段 3 写下的循环：调用模型、运行它要求的工具、追加结果、重复。框架的不同之处在于：谁拥有这个循环、工具如何声明、状态放在哪里、智能体如何把工作交给彼此。掌握了这四个问题，任何框架你一个下午就能读懂。

**Type:** 学习（Learn）
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 3 · 120 行实现智能体循环；阶段 3 · 把循环看作图；阶段 8 · 编排器—工作器
**Time:** 约 40 分钟

## 学习目标

- 把同一个智能体写成原始循环、图和声明式智能体对象三种形式，并展示三者产生完全相同的追踪记录。
- 解释用于定位任何框架的四个问题：谁拥有循环、工具如何声明、状态放在哪里、智能体如何协作。
- 把十个流行框架映射到这四个问题上。
- 阅读一个框架的快速入门，找到循环、工具分发器和停止条件。

## 问题

你打开一个框架的文档，遇到十几个新名词：图、运行器、团队（crews）、小组（teams）、工作流、会话、交接。每个框架命名方式不同，所以每个都像一门新学科。团队从一篇博客文章里选了一个，然后花几周学习它的词汇，才能开始调试任何东西。

但它们的每个部件你都已经构建过。在阶段 3 你写了循环和工具分发器。在阶段 4 你管理了上下文和记忆。在阶段 8 你构建了交接和编排器。框架就是这些相同部件加上某种特定的包装。一旦你能看穿包装，你就能读懂任何框架、公平地比较它们，并决定自己到底需不需要一个框架。

## 概念

把任何智能体框架剥到底，你会发现同一个循环：

| 步骤 | 原始循环（阶段 3） | 框架怎么称呼它 |
|------|--------------------|-------------------------|
| 发送消息 + 工具 schema | `llm(messages, schemas)` | 模型客户端、LLM、提供商 |
| 模型要求调用工具 | `reply["tool_calls"]` | 工具调用、函数调用、动作 |
| 运行工具、捕获错误 | `run_tool(name, args)` | 工具执行器、ToolNode、分发器 |
| 追加结果 | `messages.append(...)` | 历史、状态、记忆、上下文 |
| 停止 | 没有工具调用，或轮次预算耗尽 | 最终输出、END、终止条件、`max_turns` |

然后框架做出四个包装选择：

| 问题 | 你会看到的选项 |
|----------|--------------------|
| **谁拥有循环？** | 你（你画的图）、Runner 对象、团队或 crew，或者像 Claude Code 这样的整套 harness |
| **工具如何声明？** | 带装饰器的函数、工具类、从类型提示生成的 schema、MCP 服务器 |
| **状态放在哪里？** | 消息列表、带检查点的类型化状态、会话、工作流上下文 |
| **智能体如何协作？** | 交接、智能体作为工具、子图、群聊、团队（crews）、子智能体 |

本课中的三种风格几乎覆盖所有框架：

| 风格 | 你写 | 框架运行 | 示例 |
|-------|-----------|--------------------|----------|
| 原始循环 | while 循环 | 什么都不运行 | 阶段 3，或完全不用框架 |
| 图 | 节点和路由函数 | 图执行器 | LangGraph、LlamaIndex Workflows |
| 声明式智能体 | 一个 `Agent(name, instructions, tools)` | 内部带循环的 `Runner` | OpenAI Agents SDK、Pydantic AI、CrewAI、Google ADK |

![同样的五个循环步骤在三种风格中：原始循环中你编写全部步骤，图中你编写模型节点、工具节点和路由，声明式智能体中框架运行全部步骤](assets/who-owns-the-loop.svg)

## 动手构建

```bash
cd code
python3 main.py
```

### 第 1 步：一套工具，一个分发器

```python
def run_tool(name: str, raw_args: str) -> str:
    if name not in TOOLS:
        return f"error: unknown tool {name!r}"
    try:
        return TOOLS[name](**json.loads(raw_args or "{}"))
    except Exception as exc:
        return f"error: {type(exc).__name__}: {exc}"
```

这在每个框架中都一样：查找工具、解析参数、调用它、把失败变成模型能读的文本（阶段 2 · 把工具错误当作观察）。

### 第 2 步：原始循环

```python
def loop_style(task, llm, max_turns=6):
    messages = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": task}]
    for _ in range(max_turns):
        reply = llm(messages, SCHEMAS)
        messages.append(reply)
        if not reply.get("tool_calls"):
            break
        messages += tool_messages(reply)
    return messages
```

### 第 3 步：同一个循环写成图

```python
g.nodes["model"] = lambda s: {"messages": s["messages"] + [llm(s["messages"], SCHEMAS)], "turns": s["turns"] + 1}
g.nodes["tools"] = lambda s: {"messages": s["messages"] + tool_messages(s["messages"][-1])}
g.routes["model"] = lambda s: "tools" if s["messages"][-1].get("tool_calls") and s["turns"] < max_turns else "END"
g.routes["tools"] = lambda s: "model"
```

第 2 步中的 `if not reply.get("tool_calls"): break` 变成了一个路由函数。这就是 LangGraph 的 `tools_condition`（第 2 课）背后的全部思想。

### 第 4 步：同一个循环藏在 Agent 对象后面

```python
shopper = Agent("shopper", SYSTEM, tools=[price, multiply_add])
Runner.run(shopper, task, llm, max_turns)
```

循环移到了 `Runner.run` 内部。现在你描述智能体*是什么*；运行器决定它*如何*循环。这是 OpenAI Agents SDK（第 3 课）、Pydantic AI（第 8 课）和 CrewAI（第 5 课）的形态。

### 第 5 步：比较追踪记录

```text
task: What do 3 notebooks and 2 pens cost in total?

  call price({"item": "notebook"})
  call price({"item": "pen"})
    -> 4.50
    -> 1.25
  call multiply_add({"a": 3, "b": 4.5, "c": 2, "d": 1.25})
    -> 16.00
  answer: 3 notebooks and 2 pens cost $16.00.

same trace from raw loop, graph, declarative agent: True
```

相同的模型回复、相同的工具调用、相同的答案。风格改变的是代码放在哪里，而不是智能体做什么。

### 第 6 步：概念图

```text
framework            owns the loop                        tools                            state                        multi-agent
LangGraph            your graph (nodes + edges)           @tool / ToolNode                 typed state + checkpointer   subgraphs
OpenAI Agents SDK    Runner.run                           @function_tool                   sessions                     handoffs, agents as tools
Claude Agent SDK     the Claude Code harness              built-in tools + MCP             sessions on disk             subagents
CrewAI               Crew.kickoff (process)               @tool / BaseTool                 task outputs, memory         crews of roles
AutoGen AgentChat    team / group chat                    FunctionTool or plain functions  message history              group chats
LlamaIndex           AgentWorkflow / FunctionAgent        FunctionTool, QueryEngineTool    workflow Context             multi-agent workflows
Pydantic AI          agent.run                            @agent.tool + RunContext         deps + message history       delegation via tools
Google ADK           Runner + LlmAgent                    Python functions                 session service              sub_agents
smolagents           CodeAgent / ToolCallingAgent         @tool                            memory steps                 managed agents
Vercel AI SDK (TS)   generateText with a stop condition   tool() + zod schema              messages array               you compose it
```

把这张表当作地图，而不是排名。接下来七课会打开其中六个框架，用标准库重建它们的核心，这样你能准确看到每一个增加了什么。

### 运行测试

```bash
python3 -m unittest -v
```

测试检查三种风格产生相同的追踪记录、三者都遵守轮次预算，以及声明式智能体只暴露自己的工具。

## 使用它

当你遇到一个新框架时，在写任何代码之前，先在它的快速入门中找到这五样东西：

| 找什么 | 典型名称 | 为什么重要 |
|------|--------------|----------------|
| 循环 | `Runner.run`、`graph.invoke`、`crew.kickoff`、`team.run` | 重试、预算和停止条件都在这里 |
| 停止条件 | `max_turns`、`recursion_limit`、终止条件 | 每一张失控的智能体账单都始于此 |
| 工具执行器 | `ToolNode`、工具装饰器 | 它把错误变成观察，还是直接抛出？ |
| 状态 | 消息、状态 schema、会话、上下文 | 崩溃后什么能存活，什么会填满上下文 |
| 追踪记录 | 追踪钩子、回调、事件流 | 第一次出问题时你会需要它（阶段 11） |

## 交付它

`outputs/skill-framework-concept-map.md` 是一项技能，读取陌生框架的文档或代码，填写上面五行的映射：循环所有者、停止条件、工具执行器、状态和追踪钩子，并为每一项附上文件或文档链接。

## 练习

1. **简单。** 增加第四种风格：一个完全没有循环的递归函数。让它通过「相同追踪记录」测试。
2. **中等。** 给三种风格都加一个 `before_tool` 钩子，当任何参数为负时阻止 `multiply_add`。每种风格中钩子必须放在哪里？
3. **中等。** 从表中挑一个你没用过的框架。在其源代码中找到它的循环、停止条件和工具执行器，记下各自的文件和行号。
4. **困难。** 让三种风格都发出事件流（`model_start`、`tool_call`、`tool_result`、`final`），展示它们发出相同的事件序列。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| Runner | 「智能体运行时（agent runtime）」 | 为声明式智能体拥有模型—工具循环的对象 |
| 图 | 「智能体工作流（agent workflow）」 | 更新共享状态的节点，加上选择下一个节点的函数 |
| 声明式智能体 | 「一个智能体（an agent）」 | 一个配置对象（名称、指令、工具），自身没有循环 |
| 停止条件 | 「终止（termination）」 | 结束循环的规则：没有工具调用、预算耗尽或特殊输出 |
| Harness | 「智能体框架（agent framework）」 | 模型周围的一切：循环、工具、上下文、权限、追踪 |

## 延伸阅读

- [Anthropic，构建有效的智能体（2024）](https://www.anthropic.com/engineering/building-effective-agents)
- [LangGraph 文档](https://langchain-ai.github.io/langgraph/)
- [OpenAI Agents SDK 文档](https://openai.github.io/openai-agents-python/)
- [Claude Agent SDK 概览](https://docs.claude.com/en/api/agent-sdk/overview)
- [Pydantic AI 文档](https://ai.pydantic.dev/)
- [Google Agent Development Kit](https://google.github.io/adk-docs/)
- [Hugging Face smolagents](https://huggingface.co/docs/smolagents/index)
