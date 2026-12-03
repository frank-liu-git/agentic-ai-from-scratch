# AutoGen 对话（Conversations）

> AutoGen 把多智能体工作建模为一场对话。每个智能体读取同一份共享记录，一个团队决定谁下一个发言，终止条件决定对话何时结束。这是三小块代码，而第三块是大多数失控账单的来源。

**Type:** 构建（Build）
**Languages:** Python 3.10+（仅标准库；可选的 `with_autogen.py` 需要 `autogen-agentchat` 和 `autogen-ext`）
**Prerequisites:** 阶段 9 · 同样的循环，十个框架；阶段 8 · 辩论与评判；阶段 8 · 共享黑板
**Time:** 约 45 分钟

## 学习目标

- 实现一个共享记录的智能体，并解释每个智能体如何「看到」其他智能体。
- 构建轮询和模型选择的发言顺序，包括对无效选择的重试。
- 用 `|` 和 `&` 组合终止条件，并解释为什么每个团队都需要一个终止条件。
- 知道 AutoGen 的工具默认值：除非开启 `reflect_on_tool_use`，否则智能体把工具结果作为自己的消息返回。

## 问题

你把一个作家和一个评论家放进聊天，告诉评论家在代码正确时说 APPROVE。演示中效果很好。生产中评论家每轮又发现一个小毛病，对话永不结束，一个周末的来回出现在账单上。

对话式多智能体系统没有自然的终点。模型永远不会以代码能看到的方式「完成」，除非你写下完成意味着什么。AutoGen 用终止条件把这一点显式化，而选择器群聊增加了第二个风险：由一个模型选择谁下一个发言。

## 概念

| 部件 | 做什么 | 本课中 |
|-------|--------------|----------------|
| 智能体 | 读取记录，添加一条消息 | `AssistantAgent.respond` |
| 记录（Transcript） | 每个智能体看到的唯一共享历史 | `list[Message]` |
| 团队 | 选择下一个发言者，循环直到停止 | `RoundRobinGroupChat`、`SelectorGroupChat` |
| 终止 | 每条消息后检查；返回停止原因 | `TextMention`、`MaxMessages`、`|`、`&` |

**智能体如何看到聊天。** 记录是共享的，但每个智能体从自己的角度把它转成聊天消息：自己的消息变成 `assistant`，其他人的变成带发言者名字前缀的 `user` 消息。

| 记录 | 作家看到 | 评论家看到 |
|------------|-------------|-------------|
| user: Write is_even(n). | user: "user: Write is_even(n)." | user: "user: Write is_even(n)." |
| writer: def is_even… | assistant: "def is_even…" | user: "writer: def is_even…" |
| critic: Bug… | user: "critic: Bug…" | assistant: "Bug…" |

**发言者选择。**

| 团队 | 下一个发言者 | 每轮成本 | 失败模式 |
|------|--------------|---------------|--------------|
| 轮询 | 固定轮换 | 1 次模型调用 | 智能体在无话可说时发言 |
| 选择器 | 一个模型读取历史并说出角色 | 2 次以上模型调用 | 选错角色，或给出不是角色的答案 |

## 动手构建

```bash
cd code
python3 main.py
```

### 第 1 步：可组合的终止条件

```python
class Termination:
    def __call__(self, transcript): ...          # stop reason or None
    def __or__(self, other): return _Or(self, other)
    def __and__(self, other): return _And(self, other)

TextMention("APPROVE") | MaxMessages(10)
```

`|` 在任一个触发时停止：批准，或在 10 条消息后放弃。永远把「成功」条件与预算配对。`&` 记住哪些条件已触发，并在全部触发后停止，适用于「说了 DONE *并且*至少发生了 4 条消息」。

### 第 2 步：智能体的视角

```python
def view(self, transcript):
    msgs = [{"role": "system", "content": self.system_message}]
    for m in transcript:
        if m.source == self.name:
            msgs.append({"role": "assistant", "content": m.content})
        else:
            msgs.append({"role": "user", "content": f"{m.source}: {m.content}"})
```

### 第 3 步：工具，AutoGen 风格

当模型调用工具时，我们的 `AssistantAgent` 运行它们，并且默认把工具结果作为自己的消息返回，不再调用模型。这是 AutoGen 的默认值（`reflect_on_tool_use` 关闭，`max_tool_iterations=1`）。这更便宜，但其他智能体看到的「消息」是原始工具输出。当人类可读的摘要很重要时，打开反思（reflection）。

### 第 4 步：团队

轮询就是 `participants[turn % n]`。选择器根据每个智能体的描述加上历史构建提示，向模型请求一个角色，只有当答案恰好命名一个符合条件的智能体时才接受。我们使用 AutoGen 自己的默认选择器提示，这样你能读到选择器读到的内容：

```text
You are in a role play game. The following roles are available:
{roles}.
Read the following conversation. Then select the next role from {participants} to play. Only return the role.

{history}

Read the above conversation. Then select the next role from {participants} to play. Only return the role.
```

上一位发言者被排除，除非 `allow_repeated_speaker=True`，并且在 3 次失败尝试后，团队回退到第一个符合条件的智能体。

### 第 5 步：运行它

```text
round-robin: writer <-> critic
      user: Write is_even(n).
    writer: def is_even(n): return n % 2 == 1
    critic: Bug: returns True for odd numbers. Use == 0.
    writer: def is_even(n): return n % 2 == 0
    critic: Correct now. APPROVE
  stop: Text 'APPROVE' mentioned

selector: planner, fares, fx
      user: How much is a flight from Bengaluru to Paris in EUR?
   planner: 1. look up the fare 2. convert to EUR
     fares: Bengaluru to Paris: 640 USD
        fx: 640 USD is about 590 EUR. DONE
  stop: Text 'DONE' mentioned
  note: selector attempt 1: 'maybe planner or fx' is not exactly one of ['planner', 'fx']
```

选择器的第三个答案命名了两个角色。它被拒绝并重新询问，这多花了一次调用。

### 第 6 步：真正的库

`with_autogen.py` 用 `autogen-agentchat` 0.7.5 运行两个团队，配 `ReplayChatCompletionClient`，即 AutoGen 自带的预设回复模型客户端。输出是相同的记录和停止原因。真正的选择器也消耗了那个含糊的回答并重新询问，然后才选择 `fx`。

### 运行测试

```bash
python3 -m unittest -v
```

## 使用它

| 需求 | AutoGen AgentChat |
|------|-------------------|
| 两个智能体迭代直到批准 | `RoundRobinGroupChat` + `TextMentionTermination | MaxMessageTermination` |
| 模型选择的下一个发言者 | `SelectorGroupChat`，或用 `selector_func` 在代码中决定 |
| 显式交接的智能体 | 带 `HandoffMessage` 的 `Swarm` |
| 摘要化的工具结果 | `reflect_on_tool_use=True` |
| 按成本或时间停止 | token 用量和超时终止条件 |
| 没有模型时测试 | `ReplayChatCompletionClient` |

关于生态的一点说明：2025 年末，微软宣布 Microsoft Agent Framework 作为后继者，把 AutoGen 和 Semantic Kernel 合并。本课的对话模型会延续下去；在它上面启动新项目前，请查看 AutoGen 仓库的当前状态。

## 交付它

`outputs/skill-autogen-team-design.md` 是一项设计 AutoGen 团队的技能：把每个智能体的描述写成选择器会读到的样子，选择轮询、选择器或 `selector_func`，并始终定义成功条件 `|` 预算条件。

## 练习

1. **简单。** 移除 `MaxMessages(10)`，给评论家一段永不说 APPROVE 的脚本。现在什么能保护你？（答案：什么都没有。把预算加回来。）
2. **中等。** 用代码中的 `selector_func` 替换选择器模型：`planner` 之后是 `fares`，`fares` 之后是 `fx`。统计节省的模型调用。
3. **中等。** 增加一个 `TokenBudget` 终止条件，当记录超过 N 个字符时停止。
4. **困难。** 实现 `Swarm`：智能体以向命名智能体的交接结束自己的回合，团队跟随交接而不是轮换。与第 3 课的交接对比。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 群聊 | 「智能体在说话（agents talking）」 | 智能体轮流追加到一份共享记录的循环 |
| 发言者选择 | 「编排（orchestration）」 | 选择谁下一个发言的规则或模型 |
| 终止条件 | 「停止标准（stop criterion）」 | 每条消息后返回停止原因的检查 |
| 工具使用反思 | 「总结结果（summarise results）」 | 第二次模型调用，把工具结果变成散文 |
| 回放客户端 | 「模拟模型（mock model）」 | 按顺序返回预设回复的模型客户端 |

## 延伸阅读

- [AutoGen AgentChat 用户指南](https://microsoft.github.io/autogen/stable/user-guide/agentchat-user-guide/index.html)
- [AgentChat：团队](https://microsoft.github.io/autogen/stable/user-guide/agentchat-user-guide/tutorial/teams.html)
- [AgentChat：终止](https://microsoft.github.io/autogen/stable/user-guide/agentchat-user-guide/tutorial/termination.html)
- [AgentChat：选择器群聊](https://microsoft.github.io/autogen/stable/user-guide/agentchat-user-guide/selector-group-chat.html)
- [Wu 等，AutoGen：通过多智能体对话实现下一代 LLM 应用（2023）](https://arxiv.org/abs/2308.08155)
- [Microsoft Agent Framework](https://github.com/microsoft/agent-framework)
