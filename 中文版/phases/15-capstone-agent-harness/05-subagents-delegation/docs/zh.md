# 子智能体与委派

> 子智能体是一次带有自己上下文窗口的函数调用。父智能体为一份摘要付费，而不是为孩子必须读过的所有东西付费。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 15.02 · 核心循环与工具注册表；阶段 8 · 编排者—工作者
**Time:** 约 60 分钟

## 学习目标

- 构建一个 `task` 工具，让一个全新的智能体运行子问题并只返回它的最终答案。
- 定义子智能体 profile：父智能体读到的描述、系统提示词、工具集（默认只读）、步数上限，以及可选的不同模型。
- 强制执行限制：深度上限、与父智能体共享的 token 预算、同样的权限钩子，以及 `task` 自身诚实的 `read_only` 标志。
- 衡量委派改变了什么：父智能体每次调用的上下文，以及总 token。

## 问题所在

「`inventory/` 里哪些函数会修改自己的参数？」要回答，智能体列出文件夹并读四个文件。每一次读取都留在主智能体的上下文里，并在之后每次调用中重新发送，远在它变得无用之后。等智能体回到真正的工作（修东西）时，它的上下文有三分之一已经是用完的文件了。

阶段 8 展示了针对这种情况的编排者—工作者模式。框架需要一个更窄的版本，可以安全地交给模型：一个工具、固定的工作者类型集合、模型无法协商的限制，以及只是一个答案的结果。

## 核心概念

### 孩子得到什么，回来什么

| | 父智能体 | 子智能体（child） |
|-|--------|------------------|
| 上下文 | 它的整个历史 | 系统提示词 + `prompt` 参数。没有别的 |
| 工具 | 全部 | profile 的工具集；绝不包含 `task` 本身 |
| 模型 | 配置的那一个 | profile 的（例如更便宜的），或父智能体的 |
| 步数 | `max_steps` | profile 自己的、更小的上限 |
| 预算 | 共享 | 共享：孩子花的是同一份预算 |
| 钩子 | 全部 | `child_hooks(profile)` 返回的任何东西；15.08 传入追踪器、上下文管理器和同样的权限 |
| 结果 | — | `[explorer subagent: final_answer after 6 step(s), ~3,546 tokens]` + 答案 |

因为孩子只看到 prompt，所以它必须是一份完整的任务说明。`task` 工具的描述会这么说，而孩子的系统提示词会说明父智能体只会看到它的最终答案。

### Profile（智能体类型）

```python
Profile("explorer", "Searches and reads the workspace to answer a focused question. Read-only. ...",
        "You are an explorer subagent. ... Report concrete facts with file:line references, in under 120 words.")
```

描述是 `task` 工具描述的一部分，因此父模型在决定是否委派时会读到它。`tools=None` 表示所有只读工具。只有当*每个* profile 的工具集都是只读的，`task` 工具才被标记为只读。计划模式（15.06）信任这个标志，所以它必须诚实。

### 限制

| 限制 | 如何做到 |
|-------|-----|
| 不递归 | 从每个孩子的工具集中移除 `task`，并且 `Delegator` 钩子在深度 ≥ `max_depth` 时阻止 `task` |
| 不能逃出预算 | 父智能体和孩子共享一个 `Budget` 对象 |
| 不能逃出权限 | 在 `child_hooks` 中传入父智能体的 `Permissions` 实例（15.08 的 `app.build` 就是这么做的） |
| 失败的孩子 | 作为带停止原因和部分答案的错误结果返回，而不是崩溃 |

## 动手构建

```bash
cd code
python3 main.py
```

### 第 1 步：工具与钩子

`Delegator` 两者都是：`tool()` 返回 `task` 工具，作为钩子时它的 `before_tool` 记录是哪个运行在调用。这样孩子知道自己的深度和父运行的 id，追踪器在 15.07 中用它来嵌套运行。

```python
def run(self, args):
    profile = self.profiles[args["agent"]]
    parent = self.caller
    child = Agent(profile.llm or self.llm, self.toolset(profile), system=profile.system + CHILD_RULES,
                  hooks=self.child_hooks(profile), max_steps=profile.max_steps, budget=self.budget,
                  name=profile.name)
    r = child.run(args["prompt"], depth=parent.depth + 1, parent_id=parent.run_id)
    head = f"[{profile.name} subagent: {r.stop_reason} after {r.steps} step(s), ~{r.usage.tokens:,} tokens]"
    return ToolResult(f"{head}\n{r.answer}", error=not r.ok)
```

孩子的 token 计入 `parent.meta["subagent_tokens"]`，因此报告可以展示完整成本。

### 第 2 步：工具集

```python
def toolset(self, profile):
    if profile.tools is None:
        keep = lambda t: t.read_only and t.name != "task"
    else:
        keep = lambda t: t.name in profile.tools and t.name != "task"
    return self.registry.subset(keep)
```

### 输出

同一个问题，单独回答和通过委派回答，两种情况下读的文件相同：

```text
  alone       main agent's context per call: [36, 82, 262, 615, 920, 1226, 1285]
              last call 1,285 tokens · total spent ~4,554 tokens (incl. subagents) · final_answer
  delegating  main agent's context per call: [36, 161, 219]
              last call 219 tokens · total spent ~4,081 tokens (incl. subagents) · final_answer

  the task result the main agent got back:
    [explorer subagent: final_answer after 6 step(s), ~3,546 tokens]
    inventory/orders.py:6 add_line() appends to order['lines'] and returns the same dict, so it modifies its argument. ...
```

主智能体最后一次调用从 1,285 token 缩到 219。这里总 token 也下降了，但只是略微，而且这并不保证。孩子会重新发送*它自己*不断增长的上下文，而一个几乎不干活的子智能体比直接内联做更贵。委派能可靠地换来干净的父上下文。是否省钱取决于父智能体之后做多少事（练习 4）。

限制的表现：

```text
  explorer's tools: list_files, read_file, search
  it tried edit_file and task -> final_answer; tools it called: ['edit_file', 'task']
    [explorer subagent: final_answer after 2 step(s), ~208 tokens]
    I couldn't edit or delegate.

  shared budget of 1,500 tokens: [explorer subagent: budget after 4 step(s), ~1,805 tokens]
```

探索者请求了 `edit_file` 和 `task`。两者都不在它的注册表里，所以都作为「unknown tool」观察结果返回。预算运行超过了 1500，因为预算是在模型调用*之间*检查的，而不是在一次调用内部。它在超限后的第一次检查时停下。

### 运行测试

```bash
python3 -m unittest -v
```

## 应用场景

| 关注点 | 这里 | 其他地方 |
|---------|------|-----------|
| 委派工具 | `task(agent, prompt)` | Claude Code 的 Task 工具和自定义子智能体；OpenAI Agents SDK 的 agents-as-tools |
| Profiles | `Profile(name, description, system, tools, max_steps, llm)` | Claude Code 子智能体文件（name、description、tools、model） |
| 交接 vs. 委派 | 委派：父智能体保留控制权 | Agents SDK 的 handoff 则转移控制权 |
| 并行工作者 | 一次一个 | 阶段 8 · 并行扇出、扇入 |

## 交付成果

`outputs/skill-subagent-design.md` 是一项关于设计子智能体 profile 的技能：什么时候该委派、每个 profile 的描述和工具该是什么、如何写任务说明，以及如何约束成本。

## 练习

1. **简单。** 增加一个能运行 `bash` 但不能做别的 `tester` profile。这对 `task.read_only` 有什么影响，进而对计划模式有什么影响？
2. **中等。** 把同一回复中的多个 `task` 调用放到并行线程里跑，同时最多三个。共享预算和追踪事件的顺序会怎样？
3. **中等。** 通过 `Profile.llm` 给探索者一个更便宜的模型。用关于这个仓库的五个问题衡量答案质量与成本的对比。
4. **困难。** 写出收支平衡点：父智能体在委派后又多做了 P 次调用，孩子在 S 步中读了 F 个 token 的文件，什么时候委派能减少总 token？用上面的数字验证公式。

## 关键术语

| 术语 | 常见说法 | 实际含义 |
|------|-----------------|------------------------|
| 子智能体 | 「孩子智能体」 | 由一次工具调用启动的智能体运行，有自己的上下文，只返回它的答案 |
| Profile | 「智能体类型」 | 子智能体的描述、提示词、工具、限制和模型 |
| 任务说明 | 「那个 prompt」 | 子智能体得到的完整指令；它看不到别的 |
| 上下文隔离 | 「全新的上下文」 | 孩子的读取永不进入父智能体的历史 |
| 深度限制 | 「不递归」 | 可以存在多少层子智能体；这里是 1 |

## 延伸阅读

- [Anthropic，我们如何构建多智能体研究系统](https://www.anthropic.com/engineering/built-multi-agent-research-system)
- [Claude Code，子智能体](https://docs.anthropic.com/en/docs/claude-code/sub-agents)
- [OpenAI Agents SDK，把智能体当工具和交接](https://openai.github.io/openai-agents-python/multi_agent/)
- [Cognition，不要构建多智能体](https://cognition.ai/blog/dont-build-multi-agents)
