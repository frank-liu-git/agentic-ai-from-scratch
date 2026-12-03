# CrewAI 角色与团队（Roles & Crews）

> CrewAI 把三个字符串变成一条系统提示：「你是 {role}。{backstory} 你的个人目标是：{goal}」。一个任务增加要做什么、好答案长什么样，以及上一个任务的输出。团队按顺序运行任务，或让经理分配任务。读取它实际发送的提示，你就准确知道自己付了什么钱。

**Type:** 构建（Build）
**Languages:** Python 3.10+（仅标准库；可选的 `with_crewai.py` 需要 `crewai`）
**Prerequisites:** 阶段 9 · 同样的循环，十个框架；阶段 8 · 角色设计与专业化；阶段 8 · 监督器层级
**Time:** 约 45 分钟

## 学习目标

- 重建 CrewAI 的智能体、任务和团队抽象，以及它们产生的确切提示。
- 解释顺序团队如何向前传递上下文，以及层级经理增加了什么。
- 用录制模型捕获并读取框架发送的提示。
- 知道 CrewAI 的默认值：`max_iter` 25、委派关闭、记忆关闭。

## 问题

一个基于角色的团队演示效果极好：一位「高级研究员」带着丰富的背景故事把发现交给一位「获奖作家」，然后产出一份报告。接着在生产中出了问题。作家忽略了一半的研究，或者研究员在某个工具上循环，而没人能说清为什么，因为框架组装了提示，而没人读过它们。

每个框架都把你的配置变成提示。如果你看不到提示，你就无法调试智能体。本课重建 CrewAI 的核心，更重要的是，把真实 CrewAI 运行中的真实提示放到页面上。

## 概念

| CrewAI 对象 | 重要字段 | 变成 |
|---------------|--------------------|---------|
| `Agent` | `role`、`goal`、`backstory`、`tools`、`max_iter` | 系统提示和工具列表 |
| `Task` | `description`、`expected_output`、`agent`、`context` | 用户提示 |
| `Crew` | `agents`、`tasks`、`process` | 任务运行顺序和谁来做 |
| `kickoff(inputs)` | `{"topic": ...}` | 填充目标和描述中的 `{topic}` 占位符 |

| 流程 | 谁选智能体 | 传递的上下文 | 成本 |
|---------|---------------------|----------------|------|
| `sequential` | 你，逐任务指定 | 上一个任务的输出，自动传递 | 每个任务一次智能体运行 |
| `hierarchical` | 一个经理模型 | 经理委派的内容 | 加上每个任务的经理调用 |

**提示长什么样。** 从一次真实的 `crewai` 1.15.44 运行中捕获（第 6 步），作家的系统和用户消息是：

```text
[system]
You are Writer. You write plainly for busy engineers.
Your personal goal is: Write a one-line recommendation
[user]

Current Task: Write a recommendation from the research.

This is the expected criteria for your final answer: One sentence
you MUST return the actual complete content as the final answer, not a summary.

This is the context you're working with:
- CrewAI: roles, goals, backstories
- CrewAI: tasks state their expected output
- LangGraph: explicit graphs with checkpoints

Provide your complete response:
```

角色、背景故事和目标合成了一个短段落。任务的 `expected_output` 是你对答案形态最强有力的杠杆。而「上下文」就是粘贴进来的上一个输出。

## 动手构建

```bash
cd code
python3 main.py
```

### 第 1 步：智能体变成系统提示

```python
def system_prompt(self, inputs):
    return f"You are {self.role}. {self.backstory}\nYour personal goal is: {self.goal.format(**inputs)}"
```

### 第 2 步：任务变成用户提示

```python
prompt = (f"\nCurrent Task: {self.description.format(**inputs)}\n\n"
          f"This is the expected criteria for your final answer: {self.expected_output}\n"
          "you MUST return the actual complete content as the final answer, not a summary.\n")
if self.context:
    prompt += "\nThis is the context you're working with:\n" + "\n\n".join(t.output for t in self.context) + "\n"
```

一个没有对应输入的占位符会导致 `KeyError: 'topic'`。我们的测试在编写时就恰好撞上了这个；CrewAI 也需要 `kickoff(inputs=...)` 填充每一个占位符。

### 第 3 步：每个任务是一个小工具循环

`execute()` 是受 `max_iter` 限制的阶段 3 循环，加上 `final_answer()`，后者只保留 `Final Answer:` 之后的文本，因为模型常以 ReAct 风格回答。

### 第 4 步：团队

```python
for i, task in enumerate(self.tasks):
    agent = self._assign(task, inputs)              # task.agent, or ask the manager
    if not task.context and self.process == "sequential" and i:
        task.context = [self.tasks[i - 1]]          # previous output flows forward
    task.output = execute(agent, task, llm, inputs, self.log)
```

在层级模式中，`_assign` 向经理模型请求 JSON `{"coworker": "<role>"}`，选择无效时回退到第一个智能体。

### 第 5 步：运行它

```text
  task 1 -> Researcher
    Researcher used search_notes -> CrewAI: agents have role, goal, backstory; tasks have expect
  task 2 -> Writer

research output:
- CrewAI: roles, goals, backstories
- CrewAI: tasks state their expected output
- LangGraph: explicit graphs with checkpoints

final answer:
Prototype role-based teams in CrewAI; move to LangGraph when you need explicit control flow and durable state.
```

然后 `main.py` 打印由我们代码构建的作家提示。它与上面真实提示的文本相同。

### 第 6 步：真正的库，带录制模型

`with_crewai.py` 用 `crewai` 1.15.44 运行同一个团队，配一个脚本化的 `BaseLLM` 子类，记录每一条提示。它产出了相同的研究、最终答案和作家提示，共 3 次模型调用。当智能体有工具而模型不支持原生函数调用时，CrewAI 切换到文本 ReAct 格式。以下是研究员真实系统提示的开头：

```text
You are Researcher. You check sources and never guess.
Your personal goal is: Find facts about agent frameworks
You ONLY have access to the following tools, and should NEVER make up tools that are not listed here:

Tool Name: search_notes
Tool Arguments: { ...JSON schema... }
Tool Description: Search the team's notes.

IMPORTANT: Use the following format in your response:

Thought: you should always think about what to do
Action: the action to take, only one name of [search_notes], just the name, exactly as it's written.
Action Input: the input to the action, just a simple JSON object, enclosed in curly braces, using " to wrap keys and values.
Observation: the result of the action
```

这就是为你生成的阶段 3 · ReAct。小型本地模型常打破这种格式，这是「CrewAI 不稳定」报告的常见来源。

### 运行测试

```bash
python3 -m unittest -v
```

## 使用它

| 杠杆 | CrewAI | 建议 |
|-------|--------|--------|
| 答案形态 | `Task.expected_output`、`output_pydantic` | 具体说明：格式、长度、字段 |
| 循环预算 | `Agent.max_iter`（默认 25） | 对带工具的智能体降低它；25 次迭代会消耗大量 token |
| 委派 | `Agent.allow_delegation`（默认 False） | 只在看到需求时打开 |
| 记忆 | `Crew(memory=...)`（默认 False） | 增加存储和额外提示文本 |
| 经理 | `Process.hierarchical` + `manager_llm` 或 `manager_agent` | 每次分配花一次调用；测量它（阶段 8 · 协调的成本） |
| 事件驱动流水线 | CrewAI Flows | 用于超出单个团队的控制流 |
| 调试 | `verbose=True`，或像我们这样的录制 LLM | 读提示 |

## 交付它

`outputs/skill-crewai-crew-design.md` 是一项设计团队的技能：一张智能体表（角色、目标、背景故事、工具、`max_iter`）、一张任务表（描述、预期输出、智能体、上下文）、流程选择及其成本，以及一个录制并检查提示的测试。

## 练习

1. **简单。** 让作家的 `expected_output` 要求「恰好一句话，少于 25 个词，不含糊其辞」。用户提示如何变化？
2. **中等。** 增加第三个智能体——编辑，使用 `context=[t1, t2]`。展示编辑的提示。其中多少是重复文本？
3. **中等。** 运行层级团队，与顺序团队对比模型调用次数。经理每个任务花多少？
4. **困难。** 用 `AGENT_BASE_URL` 把 `main.py` 指向一个小型本地模型。然后切换到 CrewAI 回退那样的文本 ReAct，统计 20 次运行中模型打破 `Action:` / `Action Input:` 格式的频率。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 角色／目标／背景故事 | 「智能体人格（agent persona）」 | 三个字符串拼成系统提示 |
| 预期输出 | 「任务规格（task spec）」 | 用户提示中描述好答案的一句话 |
| 上下文 | 「任务依赖（task dependencies）」 | 粘贴进提示的早前任务输出 |
| 顺序流程 | 「流水线（pipeline）」 | 任务按列表顺序运行；每个看到上一个输出 |
| 层级流程 | 「管理智能体（manager agent）」 | 经理模型选择哪个智能体处理每个任务 |
| 录制模型 | 「提示捕获（prompt capture）」 | 存储框架发送的每条提示的模型包装器 |

## 延伸阅读

- [CrewAI 文档](https://docs.crewai.com/)
- [CrewAI 概念：智能体](https://docs.crewai.com/concepts/agents)
- [CrewAI 概念：任务](https://docs.crewai.com/concepts/tasks)
- [CrewAI 概念：流程](https://docs.crewai.com/concepts/processes)
- [Yao 等，ReAct：在语言模型中协同推理与行动（2022）](https://arxiv.org/abs/2210.03629)
