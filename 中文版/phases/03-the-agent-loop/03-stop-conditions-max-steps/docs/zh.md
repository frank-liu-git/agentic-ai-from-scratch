# 停止条件与最大步数

> 每一次运行都因某个原因而结束。给每个原因命名，给每个原因各自的停止方式，永远不要在「预算耗尽」时什么都不问就结束，至少要索取一个最佳答案。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 3 · 第 1、2 课
**Time:** 约 35 分钟

## 学习目标

- 列出智能体运行可能结束的方式，并为每一种给出不同且可测试的停止原因。
- 实现一个停止策略，包含步数预算、时间预算、重复调用检测和连续错误上限。
- 对比两种收尾方式——「没有工具调用就算完成」与显式的 `finish` 工具——并知道各自会在哪里出错。
- 衡量一个答案是否*有据可依*（grounded），而不只是衡量它是否正确。

## 问题所在

第 1 课的循环只有两种结局：模型在没有工具调用的情况下回复（完成），或者 `max_steps` 耗尽（放弃，给出空答案）。真实运行的结束方式远不止这些：

- 模型连续三次调用 `lookup("everest")`，每次都得到相同的「没有条目」。
- 每一次计算器调用都失败，一步接一步，因为模型一直在写单词而不是算术表达式。
- 运行 60 秒后仍在进行，而用户还在等待。
- 模型写下「I think it's about 29,000 ft」，没有任何工具调用。这算最终答案，还是它忘了去执行的一个想法？

如果所有这些都以 `max_steps` 加空答案结束，你在日志里就无法区分它们，而且即使智能体已经收集到了大部分所需信息，用户也一无所获。

## 核心概念

### 停止原因

| 原因 | 触发条件 | 正常还是安全网？ |
|--------|------------|-----------------------|
| `final_answer` | 一次没有工具调用的回复 | 正常（隐式模式） |
| `finish` | 模型调用 `finish(answer)` | 正常（显式模式） |
| `max_steps` | 步数预算耗尽 | 安全网 |
| `timeout` | 实际耗时预算耗尽 | 安全网 |
| `repeated_call` | 相同的工具和参数连续出现 N 次 | 安全网 |
| `error_streak` | 连续 N 步中所有调用都失败 | 安全网 |

### 收尾（wrap-up）：最后一次不带工具的调用

当某个安全网触发时，智能体通常已经*有*一些东西：查到的高度、部分计算结果。所以在放弃之前，循环会再调用一次模型，**这次不提供任何工具**：

> 你的步数已经用完。不要调用任何工具。仅使用上面的观察结果，立刻给出你最好的最终答案，并说明你无法验证的部分。

结果会标记为 `partial=True`，这样调用方可以带着警告展示它，而不是当作一个自信的答案。

### 隐式停止与 finish 工具

| | 隐式（「没有工具调用 = 完成」） | 显式（`finish(answer)`） |
|--|-----------------------------------|----------------------------|
| 如何结束 | 任何纯文本回复 | 只有一次 `finish` 调用 |
| 失败模式 | 过早结束：一个想法，或写成文本的工具调用，变成了答案 | 永不结束：模型忘了调用 `finish` |
| 缓解措施 | 检测文本形式的工具调用（第 5 课） | 提醒：「如果完成了，请调用 finish(answer)」，最多 N 次 |
| 谁在用 | 大多数 chat-completion 智能体，OpenAI Agents SDK 默认如此 | 许多规划型智能体；结构化输出智能体 |

两者都不是免费的。哪种失败更少取决于模型，所以要测量它。

## 动手构建

```bash
cd code
python3 main.py
```

```text
final_answer (no tool calls)   -> stop_reason=final_answer  steps=3 partial=False answer='Mount Everest is 8,849 m, about 29,032 ft.'
finish tool                    -> stop_reason=finish        steps=3 partial=False answer='About 29,032 ft.'
repeated_call                  -> stop_reason=repeated_call steps=3 partial=True  answer="I couldn't find Everest's height; my lookups returned nothin"
error_streak                   -> stop_reason=error_streak  steps=3 partial=True  answer='I could not compute it: the calculator rejected every expres'
max_steps                      -> stop_reason=max_steps     steps=2 partial=True  answer='Everest is about 29,032 ft (8,849 m x 3.28084).'
```

每次脚本化运行都以自己的原因结束，而每一种安全网停止也都产生一个答案，并标记为 partial。

### 第 1 步：`StopPolicy`

一个 dataclass 保存所有限制：`max_steps`、`max_seconds`、`max_repeats`、`max_error_streak`、`finish_tool`、`max_nudges` 和 `wrap_up`。传入一个策略而不是十几个参数，让循环保持可读，也让每个测试都能准确说明它测试的是哪个限制。

### 第 2 步：按顺序检查

每次模型调用前：时间预算是否耗尽？每次回复后：没有工具调用就算完成（隐式模式）或提醒一次（finish 模式）。每次工具调用后：这次调用是否与上一次相同？每一步后：这一步里的所有调用是否都失败了？

`canonical()` 用排好序的键重新序列化参数，因此 `{"b": 1, "a": 2}` 和 `{"a":2,"b":1}` 算作同一次调用。中间夹着一次不同的调用会重置重复计数器。而一次失败的调用旁边如果有一次成功的，就不计入连续错误。

### 第 3 步：时钟是注入的

`run(..., clock=time.monotonic)` 通过一个函数来读取时间。测试传入一个假时钟，每次读取跳跃 25 秒，因此 `test_timeout_uses_injected_clock` 能在几微秒内检查超时，而不用等上一分钟。

### 第 4 步：在真实模型上测量两种设计

```bash
python3 main.py --trials 10     # llama3.2, temperature 0.8, wrap-up off
```

这个实验的第一个版本统计的是*正确*答案（约 29,032 ft）。它显示隐式停止轻松获胜。然后我们读了那些记录。每一次隐式停止的运行都是这样的：

```text
-> calculator({"expression":"Mount Everest height in feet"})
<- error: SyntaxError: invalid syntax (<unknown>, line 1)
answer: 'According to various sources, including the National Geographic and th…'
```

一次工具调用失败，然后给出一个**凭记忆**的答案。珠峰的高度很有名，所以记忆答对了。于是我们加了第二个指标，**有据可依（grounded）**：正确*并且*高度确实是从 `lookup` 返回的。在 Ollama 空闲时：

| 设计 | 正确 | 有据可依 | 停止原因 |
|--------|---------|----------|--------------|
| 隐式停止 | 10/10 | **0/10** | final_answer 10 |
| finish 工具 | 3/10 | 1/10 | final_answer 6, repeated_call 3, timeout 1 |

隐式停止的满分衡量的是模型的记忆，而不是智能体。它的答案没有一个来自工具。

finish 工具的运行则表现出相反的失败。模型一直在工作，但做得很差：它重复 `lookup("Mount Everest height in feet")` 直到 `repeated_call` 触发，把 `finish(answer="...")` 写成*文本*而不是调用工具，还有一次凭空捏造了一个 `convert_to_feet` 工具。那一行里的 6 次 `final_answer` 停止，是那些耗尽了提醒次数、被当作部分答案接受的 run。

教训不是「使用 finish 工具」。而是：**一个只检查最终答案的智能体评估，无法区分智能体和凭记忆作答的模型。** 要检查答案来自哪里。（这个实验早前的一次运行，因为其他任务共享同一个 Ollama 服务器，在 finish 工具那一行出现了 5 次超时。时间预算对负载很敏感；要根据真实环境中的测量来设定。）

### 运行测试

```bash
python3 -m unittest -v test_main
```

九个测试：每个演示的停止原因、收尾不提供工具、不收尾、finish 模式的提醒、提醒后放弃、重复检测（键顺序和重置）、假时钟下的超时、成功与失败混合不算连续错误，以及答案检查器。

## 实际应用

| 框架 | 停止条件 |
|-----------|-----------------|
| OpenAI Agents SDK | 在最终输出时结束（文本，或结构化的 `output_type`）；`max_turns` 抛出 `MaxTurnsExceeded`；`tool_use_behavior` 可以在第一次工具调用时停止 |
| LangGraph | 图到达 `END` 时结束；`recursion_limit` 抛出 `GraphRecursionError` |
| Claude Agent SDK | 模型停止请求工具时结束；`max_turns` 限制循环 |
| smolagents | 一个 `final_answer` 工具结束运行；`max_steps` 触发一次不带工具的最终答案调用 |

smolagents 正是做了本课的收尾：当步数耗尽时，它要求模型根据已有信息给出最终答案。

## 交付成果

`outputs/skill-stop-policy.md` 是一份审查智能体停止条件的技能：它列出运行可能结束的每一种方式，用命名原因补上缺失的安全网，加入收尾调用，并在评估中加入有据可依性检查。

## 练习

1. **简单。** 添加 `max_tool_calls`（整个运行中的总调用数）及其专属的停止原因。
2. **中等。** 把「重复」也统计到非连续的步中：同一次调用在运行中任意位置出现三次。哪个演示会变化？
3. **中等。** 为真实试验开启收尾。有多少安全网停止产生了正确的部分答案？有多少是有据可依的？
4. **困难。** 让有据可依性检查通用化：对于任何任务，如果答案中的每个数字都出现在某个工具结果中，或能从某个工具结果计算出来，那么这个答案就是有据可依的。（第 10 课的 `check` 节点是一个起点。）

## 关键术语

| 术语 | 人们怎么说 | 它实际的含义 |
|------|-----------------|------------------------|
| 停止原因（Stop reason） | 「它为什么结束」 | 为每一次运行结束给出的、有名字且记录在日志中的原因 |
| 安全网（Safety net） | 「护栏」 | 当正常完成失败时触发的停止：步数、时间、重复、错误 |
| 收尾（Wrap-up） | 「最终答案步骤」 | 最后一次不带工具的模型调用，要求根据已知信息给出最佳答案 |
| finish 工具（Finish tool） | 「显式完成」 | 唯一职责就是用答案结束运行的工具 |
| 有据可依（Grounded） | 「用了工具」 | 答案中的事实来自本次运行的工具结果，而非模型的记忆 |

## 延伸阅读

- [OpenAI Agents SDK，运行智能体：智能体循环与 max_turns](https://openai.github.io/openai-agents-python/running_agents/)
- [smolagents，智能体导览：max_steps 与最终答案](https://huggingface.co/docs/smolagents/guided_tour)
- [LangGraph，递归限制](https://langchain-ai.github.io/langgraph/how-tos/recursion-limit/)
- [Anthropic，*Building Effective Agents*：停止条件](https://www.anthropic.com/research/building-effective-agents)
