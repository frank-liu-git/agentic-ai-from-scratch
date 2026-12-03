# 在白板上写出 agent 循环

> "不用框架。用类似 Python 的伪代码写出一个使用工具的 agent 的核心循环：一个模型函数、一个工具字典、一个任务。然后告诉我，在把它投入生产之前你还会加什么。"

**Level:** 1
**Type:** Code
**Time:** ~12 minutes
**Taught in:** 03-the-agent-loop/01-the-agent-loop-in-120-lines, 03-the-agent-loop/03-stop-conditions-max-steps

## 简答

agent 就是一个处在 while 循环里、带着工具箱的模型：发送消息，如果回复里没有工具调用，那就是答案。否则运行每一个被请求的工具，把每个结果作为带调用 id 的工具消息追加进去，然后循环。用步骤上限给它设界。投入生产之前：把错误作为观察结果返回、参数校验、token 或成本预算、重复检测、超时、对每一步的追踪，以及对有副作用工具做权限检查。

## 完整回答

### 这个循环

```python
def run_agent(task, llm, tools, max_steps=10):
    messages = [{"role": "system", "content": SYSTEM},
                {"role": "user", "content": task}]
    for step in range(max_steps):
        reply = llm(messages, schemas(tools))
        messages.append(reply)
        calls = reply.get("tool_calls") or []
        if not calls:
            return reply["content"]              # final answer
        for call in calls:
            name = call["function"]["name"]
            try:
                args = json.loads(call["function"]["arguments"] or "{}")
                result = str(tools[name](**args))
            except Exception as e:               # unknown tool, bad JSON, tool error
                result = f"error: {type(e).__name__}: {e}"
            messages.append({"role": "tool", "tool_call_id": call["id"], "content": result})
    return "stopped: step limit reached"
```

### 面试官在看什么

- 每一次工具调用都得到带有匹配 id 的结果。
- 错误变成观察结果，而不是让循环崩溃。
- 除了"模型做完了"之外还有停止条件。
- 模型是一个参数，这样测试可以传入一个脚本化的假模型。

### 投入生产之前

| 要加的东西 | 为什么 |
|-----|-----|
| 按 schema 校验参数 | 模型输出是不可信输入 |
| token 与成本预算、挂钟超时 | 光靠步骤数约束不了成本 |
| 重复检测 | 同样的调用用同样的参数出现 3 次，就是卡住了 |
| 结果大小上限 | 一条工具结果就能撑爆上下文 |
| 权限检查与审批 | 副作用需要策略，而不是提示词 |
| 每一步的追踪 | 没记录的东西你没法调试 |
| 持久化状态 | 崩溃或人工审批后能恢复 |

## 追问

- **L2.** 你会在哪里加流式输出？*预期：*流式输出模型 token，并向 UI 发出步骤事件（工具开始、工具结束）；循环结构保持不变。
- **L2.** 你怎么测试这个循环？*预期：*用一个返回固定回复的脚本化模型；在不联网的情况下断言工具调用、错误处理和步骤上限停止。
- **L3.** 有副作用的并行工具调用会有什么变化？*预期：*读操作并发，写操作顺序执行或每轮一个，而且每个调用 id 都要回应。

## 错误答案

- "while True：一直调用模型，直到它说 DONE。"没有步骤上限，而且当 API 返回的是结构化工具调用时，从文本里解析 "DONE" 很脆弱。
- "工具失败就抛异常。"一次坏调用就结束整个任务；应该把错误返回给模型。
- "让框架处理。"这个问题考的就是你是否理解框架做了什么。
