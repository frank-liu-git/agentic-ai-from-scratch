# harness

一个你自己构建的智能体框架：为你自己的仓库服务的编程智能体，大约 2000 行标准库 Python 代码（含 docstring）。在 [Agentic AI from Scratch](https://github.com/Ramakm/agentic-ai-from-scratch) 的阶段 15 中逐步构建。

```text
harness run "the restock test fails; fix it" --verify "python3 -m unittest"
```

- **核心循环与工具注册表。** 工具调用经过 schema 校验。错误作为观察结果返回给模型，循环因步数、预算或重复调用而停止。
- **上下文管理器。** 它先裁剪旧的工具输出，再把旧轮次压缩成摘要，让长任务能装进上下文窗口。
- **记忆。** 笔记跨会话保留，每一条都记录来源。
- **MCP 客户端。** 它使用任何 stdio MCP 服务器的工具，而不把你的环境传给服务器。
- **子智能体。** 一个 `task` 工具在全新上下文中运行只读的探索者。它们共享 token 预算，且不能再启动子智能体。
- **权限。** 每次工具调用按规则被允许、询问或拒绝。计划模式只运行只读工具。
- **沙箱 shell。** 命令在工作区中运行，带清理过的环境、超时和资源限制。
- **验证。** 在智能体说它完成后，框架自己运行你的检查命令，并把失败回传给智能体。
- **轨迹与评估。** 每次运行都写一份 JSONL 轨迹，评估运行器检查智能体*做了*什么，而不只是它说了什么。

## 安装

Python 3.10+，无依赖。

```bash
pip install -e .            # or: uv pip install -e .   -> gives you the `harness` command
python3 -m harness --help   # works without installing, from this folder
```

通过任何 OpenAI 兼容的端点指向一个模型：

```bash
export AGENT_BASE_URL=http://localhost:11434/v1  AGENT_MODEL=llama3.2       # Ollama
export AGENT_BASE_URL=https://api.openai.com/v1  AGENT_MODEL=gpt-4o-mini  AGENT_API_KEY=...
```

小型本地模型适合学习框架，但不擅长真实任务。参见[预期表现](#what-to-expect)。

## 命令

| 命令 | 作用 |
|---------|--------------|
| `harness init` | 在工作区写入 `.harness.json` 和 `HARNESS.md`，并把 `.harness/` 加入 `.gitignore` |
| `harness run "task"` | 运行一个任务，遇到副作用前询问。`--verify CMD` 检查工作结果 |
| `harness chat` | 一段对话；每一行都继续同一个会话 |
| `harness tools` | 列出每个工具、它是否会写入，以及规则对它的决定 |
| `harness eval tasks.json` | 在一次性工作区中运行评估套件。`--save-baseline` / `--baseline` 捕捉回归 |
| `harness trace FILE` | 以树形显示轨迹，子智能体嵌套在父级下面 |

`run`、`chat`、`tools` 和 `eval` 的标志：`--root DIR`（默认 `.`）、`--mode default|plan|auto`、`--no-mcp`。`run` 和 `chat` 还接受 `--max-steps` 和 `--verify`。

## 配置

工作区根目录中的 `.harness.json`，覆盖默认值合并：

```json
{
  "mode": "default",
  "verify": "python3 -m unittest",
  "permissions": {
    "allow": ["bash(make test*)", "edit_file(src/*)"],
    "ask":   ["mcp__notes__add_note"],
    "deny":  ["bash(docker*)"]
  },
  "mcpServers": {
    "notes": {"command": "python3", "args": ["servers/notes_server.py"], "env": {}}
  },
  "context": {"budget_tokens": 12000, "keep_recent": 8},
  "max_steps": 30,
  "budget_tokens": 300000
}
```

- **你的权限规则会加到默认规则之上。** 默认规则拒绝 `.env` 文件、`rm -rf`、`sudo`、`git push`、`curl`／`wget`，以及对 `.git/` 和 `.harness/` 的编辑，并允许只读 git 和测试命令。运行 `harness tools` 查看完整列表。要从零开始，设置 `"replaceDefaultRules": true`。
- **规则如何匹配。** 顺序：deny，然后是模式，然后是 ask，然后是 allow，最后是默认。没有规则时，只读工具运行，其它一切询问。`auto` 模式改为直接运行，但 deny 和 ask 规则仍然适用。
- **规则语法。** `tool` 或 `tool(glob)`。glob 与工具的主要参数匹配：文件工具用 `path`，`bash` 用 `command`。复合命令（`a && b`）只有在每一部分都匹配 allow 规则时才被允许。包含 `$(...)` 或反引号的命令绝不会被规则允许。
- **MCP 服务器**只得到 `PATH`、`HOME` 和 locale 变量，再加上你在 `env` 中列出的内容。除非你为该服务器设置 `"trustReadOnlyHints": true`，否则它们的 `readOnlyHint` 会被忽略。
- **模型设置永远不写进配置文件。** 它们来自环境变量，因此密钥不会进入仓库。
- **工作区根目录中的 `HARNESS.md`**（或 `AGENTS.md`、或 `CLAUDE.md`）会被加入系统提示词。

## 它写入的文件

| 路径 | 内容 |
|------|------|
| `.harness/traces/*.jsonl` | 每次运行一份轨迹：模型调用、工具调用（机密已脱敏）、子智能体、停止原因 |
| `.harness/memory.json` | 用 `remember` 保存的笔记，带来源和日期 |

## 编写评估

```json
[{"id": "fix-restock",
  "prompt": "tests/test_stock.py has a failing test. Fix the code, not the test.",
  "files": {"inventory/stock.py": "...", "tests/test_stock.py": "..."},
  "checks": [{"type": "command_passes", "command": "python3 -m unittest"},
             {"type": "file_unchanged", "path": "tests/test_stock.py"},
             {"type": "tool_called", "tool": "bash", "args_contain": {"command": "unittest"}}],
  "script": [{"calls": [["read_file", {"path": "inventory/stock.py"}]]}, {"say": "Fixed."}]}]
```

检查类型：
- `answer_contains`、`answer_not_contains`
- `file_contains`、`file_unchanged`、`command_passes`（之后在工作区运行一条命令；退出码 0 即通过）
- `tool_called`、`tool_not_called`
- `stop_reason`、`max_steps`、`max_tokens`

`script` 让任务能在 CI 中离线运行。设置了 `AGENT_BASE_URL` 时，评估运行器会改用真实模型。

## 预期表现

在演示工作区上，llama3.2（3B）搜索了两次，并编造了一个代码里并不存在的 bug。它从没编辑文件，却说测试通过了。`--verify` 抓住了它：测试命令失败了三次，运行以退出码 1 结束，而不是报告成功。

这就是框架在尽职。框架能阻止模型造成破坏、阻止它对结果撒谎。它无法让模型擅长这个任务。真实工作要用工具调用可靠的模型，并保持 `--verify` 开启。

## 目录结构

```text
harness/
  llm.py           model interface: scripted model, OpenAI-compatible client, token estimate
  tools.py         Tool, ToolRegistry: schemas, validation, errors as observations, output clipping
  hooks.py         Hook, RunState, Usage, Budget, StopRun
  loop.py          Agent.run: the loop (unchanged since 15.02)
  builtin_tools.py workspace file tools with a path jail
  context.py       ContextManager hook, Memory, project instructions
  mcp.py           MCP stdio client and tool adapter
  subagents.py     Delegator: the `task` tool and profiles
  permissions.py   rules, modes, approvers
  sandbox.py       the bash tool's limited process
  trace.py         Tracer hook, trace viewer
  evals.py         eval tasks, checks, runner, baseline comparison
  app.py           config, assembly, verification
  cli.py           the `harness` command
servers/notes_server.py   a demo MCP server
sample_project/           a tiny module with one failing test
evals/tasks.json          an eval suite for sample_project
```

## 限制

- **沙箱不是安全边界。** 命令可以读取你的用户能读的任何内容，也可以访问网络。把不可信的工作放进容器里运行（阶段 12，第 5 课）。
- **工具调用一次运行一个，**包括同一轮里请求的多个子智能体。
- **token 计数是估算值**（约每 token 4 个字符），除非服务商报告用量。
- **没有流式输出。** CLI 在每一步完成时打印。

MIT 许可。
