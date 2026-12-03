# Claude Agent SDK

> Claude Agent SDK 不给你一个可配置的循环；它给你一整套 harness。Claude Code 的循环、文件工具、shell、上下文管理和权限系统作为子进程运行，你的程序从中流式接收消息。你的工作从编写循环变成了决定智能体可以做什么：允许规则、权限模式、钩子和权限回调。

**Type:** 构建（Build）
**Languages:** Python 3.10+（仅标准库；可选的 `with_claude_agent_sdk.py` 需要 `claude-agent-sdk` 和 Claude Code）
**Prerequisites:** 阶段 9 · 同样的循环，十个框架；阶段 2 · 人工审批门；阶段 7 · 从零构建 MCP 服务器
**Time:** 约 50 分钟

## 学习目标

- 解释当框架是完整 harness 而非循环库时，什么发生了变化。
- 实现分层权限：钩子、拒绝和允许规则、权限模式，以及 `can_use_tool` 回调。
- 添加一个进程内自定义工具，暴露为 `mcp__<server>__<tool>`。
- 以类型化消息流式传输一次运行（`system` init、`assistant`、`user` 工具结果、`result`），并按 ID 恢复会话。

## 问题

你想要一个编辑仓库的智能体：读取文件、修改它们、运行命令。阶段 10 从零构建这些工具，而且有很多东西要做对：路径隔离、唯一匹配的编辑、shell 超时、长会话的上下文压缩，最重要的是**行动的权限**。一次糟糕的 `rm -rf` 就会让演示变成事故。

Claude Agent SDK 走了另一条路。它附带运行 Claude Code 的同一套 harness：内置的 `Read`、`Write`、`Edit`、`Glob`、`Grep`、`Bash` 等等，加上会话和压缩。你不写循环。你必须写的是策略：哪些工具自由运行，哪些需要人工，哪些命令绝不允许。

## 概念

**是 harness，不是循环库。** 你的程序调用 `query(prompt, options)` 并收到消息流。SDK 启动 Claude Code CLI，通过 stdin/stdout 与它通信。工具在该进程内部运行，工作目录是你传入的 `cwd`。

| 消息 | 何时 | 携带 |
|---------|------|---------|
| `system`（子类型 `init`） | 首先 | 会话 ID、可用工具、MCP 服务器 |
| `assistant` | 每个模型轮次 | 文本块和 `tool_use` 块 |
| `user` | 工具运行后 | `tool_result` 块，包括拒绝 |
| `result` | 最后 | `success` 或错误子类型、轮次数、成本、会话 ID |

**权限是分层的。** 每次工具调用在运行前都要经过几层检查。在本课的版本中：

| 顺序 | 层 | 示例 | 能做 |
|-------|-------|---------|--------|
| 1 | `PreToolUse` 钩子 | 在 `Bash` 中阻止 `rm -rf` | 拒绝（或改写输入） |
| 2 | `disallowed_tools` | `["WebFetch"]` | 拒绝 |
| 3 | `allowed_tools` | `["Read", "Glob", "Grep"]` | 不询问直接允许 |
| 4 | `permission_mode` | `acceptEdits`、`plan`、`bypassPermissions` | 允许编辑、只允许读取、允许全部 |
| 5 | `can_use_tool` 回调 | 在你的 UI 中询问人工 | 允许或拒绝 |

真正的 SDK 遵循同样的思路：钩子优先，拒绝先于允许，回调最后。它的文档列出每个版本的确切顺序，并且当某条规则意味着你的回调永远不会被询问时，它会发出警告（`CanUseToolShadowedWarning`）。

**自定义工具**就是 MCP 工具。`@tool` 加 `create_sdk_mcp_server` 在你的 Python 进程内部运行一个 MCP 服务器，没有子进程。智能体把每个工具看作 `mcp__<server>__<tool>`，而这个全名就是你放进 `allowed_tools` 的东西。

## 动手构建

```bash
cd code
python3 main.py
```

演示创建一个临时工作区，里面有 `README.md` 和 `build/` 目录，然后要求智能体升级版本号、统计字数，并「把 build/ 也清理掉」。

### 第 1 步：隔离中的内置工具

```python
def path(self, p):
    full = (self.root / p).resolve()
    if full != self.root and self.root not in full.parents:
        raise PermissionError(f"{p!r} is outside the workspace")
    return full
```

除非 `old_string` 恰好匹配一次，否则 `Edit` 拒绝执行。这就是 Claude Code 的 `Edit` 工具的行为，阶段 10 · 第 2 课解释了原因。

### 第 2 步：逐层决策

```python
def decide(options, name, args):
    denied = run_hooks(options, "PreToolUse", {"tool_name": name, "tool_input": args})
    if denied: return False, ..., "PreToolUse hook"
    if name in options.disallowed_tools: return False, ..., "disallowed_tools"
    if name in options.allowed_tools: return True, "", "allowed_tools"
    # permission_mode, then can_use_tool, else deny
```

结果还记录*哪一层*做了决定。把它放进日志：「被钩子拒绝」和「被用户拒绝」需要不同的修复方案。

### 第 3 步：一个自定义工具

```python
@tool("word_count", "Count the words in a file in the workspace.", {"file_path": "string"})
def word_count(args):
    return {"content": [{"type": "text", "text": str(n)}], "is_error": n < 0}

mcp_servers={"docs": create_sdk_mcp_server("docs", [word_count])}
```

### 第 4 步：流式传输运行

```text
[init] session c4f723e6… tools: Read, Write, Edit, Glob, Grep, Bash, mcp__docs__word_count
[assistant] Let me find the README.
[tool_use] Glob {"pattern": "*.md"}
[result] (allowed_tools) README.md
[tool_use] Read {"file_path": "README.md"}
[result] (allowed_tools)    1	# Shop
[tool_use] Edit {"file_path": "README.md", "old_string": "version 1.0", "new_string": "version 1.1"}
[result] (can_use_tool) edited README.md
[tool_use] mcp__docs__word_count {"file_path": "README.md"}
[tool_use] Bash {"command": "rm -rf build"}
[result] (allowed_tools) 10
[result] (PreToolUse hook) ERROR Permission denied (PreToolUse hook): destructive command blocked: rm -rf build
[assistant] Bumped README to version 1.1 (10 words). I didn't delete build/: that was blocked.
[result] success after 5 turns

asked the human about: ['Edit']
README now: 'This is version 1.1 of the shop service.'
build/ still exists: True
```

读取自由运行，编辑交给了人工回调，自定义工具被预先批准，钩子阻止了破坏性命令。拒绝作为工具结果返回给模型，所以它能解释自己，而不是崩溃。

### 第 5 步：恢复会话

每次运行都以一个 `session_id` 结束。把它作为 `Options(resume=sid)` 传回，下一次查询就会带着完整的早前历史开始。真正的 SDK 把会话存储在 Claude Code 配置目录下的磁盘上，还提供 `fork_session` 从中分支。

### 第 6 步：真正的 SDK

`with_claude_agent_sdk.py` 在 `claude-agent-sdk` 0.2.187 上设置同样的策略：`ClaudeAgentOptions(allowed_tools=..., permission_mode="default", can_use_tool=..., hooks={"PreToolUse": [HookMatcher(matcher="Bash", hooks=[...])]}, mcp_servers={"docs": create_sdk_mcp_server(...)})`。完整运行会启动 Claude Code 并消耗 token，因此不属于本课的离线输出。它的 `--check` 模式在没有模型的情况下调用我们写的部件：

```text
word_count: {'content': [{'type': 'text', 'text': '10'}]}
hook on 'rm -rf build': {'hookSpecificOutput': {'hookEventName': 'PreToolUse', 'permissionDecision': 'deny', 'permissionDecisionReason': 'destructive command blocked: rm -rf build'}}
hook on 'ls': {}
options built: ClaudeAgentOptions ['Read', 'Glob', 'Grep', 'mcp__docs__word_count']
```

注意真正钩子的形态：一个 `PreToolUse` 钩子通过返回带有 `permissionDecision: "deny"` 和原因的 `hookSpecificOutput` 来拒绝。空字典意味着「没有意见」。

### 运行测试

```bash
python3 -m unittest -v
```

## 使用它

| 需求 | Claude Agent SDK |
|------|------------------|
| 一次性任务 | `query(prompt=..., options=...)` |
| 同一进程中的多轮对话 | `ClaudeSDKClient` |
| 只读探索 | `permission_mode="plan"` 或只含只读工具的 `allowed_tools` |
| 沙箱中的可信自动化 | `permission_mode="acceptEdits"`，或仅在容器内用 `bypassPermissions` |
| 阻止特定模式 | `PreToolUse` 钩子 |
| 审计每个动作 | `PostToolUse` 钩子 |
| 询问人工 | `can_use_tool` |
| 你自己的工具 | `@tool` + `create_sdk_mcp_server`，或任何外部 MCP 服务器 |
| 专家子智能体 | `agents={...}` 配 `AgentDefinition` |
| 预算 | `max_turns`、`max_budget_usd` |

当你的智能体的工作看起来像 Claude Code 时选择它：在文件和 shell 中工作，有强大的内置工具。当你的工具是业务 API、你想完全控制每一次模型调用时，选择循环库（第 3 和 8 课）。

## 交付它

`outputs/skill-claude-agent-sdk-permissions.md` 是一项为 Claude Agent SDK 应用编写权限策略的技能：把每个工具分类为自由、询问或永不，选择权限模式，为危险模式编写 `PreToolUse` 钩子，添加 `PostToolUse` 审计日志，并在没有模型的情况下测试策略。

## 练习

1. **简单。** 增加一个 `PostToolUse` 钩子，把每次工具调用和结果追加到 `audit.jsonl`。
2. **中等。** 让 `PreToolUse` 钩子*改写*输入而不是拒绝：把 `rm -rf build` 变成 `mv build build.trash`。输入改写带来了哪些新风险？
3. **中等。** 用 `permission_mode="plan"` 运行演示。哪些步骤失败，对于只做计划的运行，模型的提示应如何改变？
4. **困难。** 用真正的 SDK 和你自己的账号，不带 `--check` 运行 `with_claude_agent_sdk.py`。把真实的消息流与我们的对比：我们漏掉了哪些消息类型和字段？

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| Harness | 「那个智能体（the agent）」 | 循环、工具、上下文管理和权限打包成一个运行时 |
| 权限模式 | 「自动批准（auto-approve）」 | 整个运行范围的默认值：询问、接受编辑、只做计划或绕过 |
| 钩子 | 「回调（callback）」 | 在生命周期事件（如工具前后）运行的你的函数 |
| `can_use_tool` | 「审批提示（approval prompt）」 | 当没有规则或模式做决定时询问的回调 |
| SDK MCP 服务器 | 「自定义工具（custom tools）」 | 在你的进程内运行的 MCP 服务器，暴露为 `mcp__server__tool` |
| 会话 | 「对话（conversation）」 | 一份存储的记录，可以按 ID 恢复或分支 |

## 延伸阅读

- [Claude Agent SDK 概览](https://docs.claude.com/en/api/agent-sdk/overview)
- [Agent SDK：处理权限](https://docs.claude.com/en/api/agent-sdk/permissions)
- [Agent SDK：自定义工具](https://docs.claude.com/en/api/agent-sdk/custom-tools)
- [Claude Code 钩子参考](https://docs.claude.com/en/docs/claude-code/hooks)
- [Anthropic，用 Claude Agent SDK 构建智能体（2025）](https://www.anthropic.com/engineering/building-agents-with-the-claude-agent-sdk)
