# 文件作为长期记忆

> 能跨会话工作的最简单记忆，就是一个智能体可以读和编辑的 Markdown 文件夹。让工具安全，在每个提示词里保留索引，下一个会话就能从上一个停下的地方继续。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 4 · 第 1、9 课；阶段 2 · 第 5、6 课
**Time:** 约 40 分钟

## 学习目标

- 实现限定在单一目录内的记忆文件工具（view、create、str_replace、insert、delete）。
- 加固它们：拒绝逃出目录的路径（包括通过符号链接），限制文件类型，限制文件和目录大小，并要求编辑必须精确匹配一次。
- 把一份简短的索引文件加载进每个系统提示词，让新会话知道有哪些记忆。
- 展示两个没有共享上下文的会话通过文件继续同一个任务。

## 问题所在

第 5 到 8 课用数据库构建记忆：向量、事实、情景。它们能用，但它们是看不见的。你不能在编辑器里打开它们，不能在 pull request 里审查它们，也不能不写代码就手工修正一个错误事实。

与此同时，实践中应用最广泛的智能体记忆是文件。Claude Code 在每次会话开始时读取 `CLAUDE.md`。Codex 和许多其他工具读取 `AGENTS.md`（本仓库就有一个）。长时间运行的智能体维护一个 `progress.md` 或 TODO 列表，并在压缩后重读它（第 9 课）。Anthropic 的记忆工具给 Claude 一个 `/memories` 目录和文件命令。文件可读、可 diff，人和模型都能编辑，而且每个模型本来就知道怎么跟它们打交道。

给模型文件工具，也是给了它覆盖 `~/.ssh/authorized_keys` 的途径。工具必须为此而设计。

## 核心概念

### 布局

| 文件 | 保存 | 加载时机 |
|------|-------|--------|
| `MEMORY.md` | 简短索引：每个文件一行，说明它存什么 | 进每个系统提示词，截断 |
| `progress.md` | 当前任务：已完成、进行中、下一步 | 智能体查看它时 |
| `decisions.md` | 决定及原因 | 需要时 |
| 主题文件 | 其他值得保留的东西 | 需要时 |

索引又是渐进披露（第 7 课）：模型始终看到有什么存在，只在任务需要时读取细节。

### 工具

| 工具 | 参数 | 规则 |
|------|-----------|------|
| `view` | path | 目录列出文件及大小；文件显示带编号的行 |
| `create` | path, text | 创建或覆盖；先检查大小 |
| `str_replace` | path, old, new | `old` 必须**恰好出现一次** |
| `insert` | path, line, text | 在第 `line` 行之后（0 = 顶部） |
| `delete` | path | 绝不删除根目录 |

"恰好一次"的 `str_replace` 与 Claude Code 和 Anthropic 文本编辑器工具的设计相同。它迫使模型引用足够的上下文，并且让改错地方的编辑大声失败，而不是悄然发生。

### 防御

| 威胁 | 防御 |
|--------|---------|
| `../../etc/passwd`、`/etc/passwd` | 解析路径，要求它在根目录内 |
| 根目录内指向外部的符号链接 | 跟随链接*之后*再解析，然后检查 |
| 写脚本或二进制 | 只允许 `.md`、`.txt`、`.json` |
| 记忆无限增长 | 单文件和总量上限，附说明该怎么做的错误 |
| 异常杀死循环 | 每个工具返回字符串；错误是观察（第 2 阶段 · 第 5 课） |

## 动手构建

```bash
cd code
python3 main.py
```

```text
session 1:
  view(/memories) -> (empty)
  create(/memories/progress.md) -> ok: wrote progress.md (238 chars)
  create(/memories/decisions.md) -> ok: wrote decisions.md (95 chars)
  create(/memories/MEMORY.md) -> ok: wrote MEMORY.md (105 chars)
  final: Stopping for today. Progress is in /memories/progress.md.

files left behind:
  MEMORY.md  (105 chars)
  decisions.md  (95 chars)
  progress.md  (238 chars)

session 2 starts with a fresh context; its system prompt contains:

   (loaded automatically)
  # Memory index
  - progress.md: current task, what is done, what is next
  - decisions.md: decisions and why

session 2:
  view(/memories/progress.md) ->    1  # Date-parsing bug (import job)
  str_replace(/memories/progress.md) -> ok: edited progress.md
  str_replace(/memories/progress.md) -> error: the text to replace must appear exactly once; found 4 times. In
  view(../../etc/passwd) -> error: path escapes the memory directory: '../../etc/passwd'
  final: Resumed from memory: fixing dates.py:88 with date.fromisoformat next, then running the tests. progress.md is updated.
```

两个会话都是脚本化的，但会话 2 的第二步不是固定的：`resume()` 读取工具返回的 `progress.md`，并据此作用于它的 "Next" 部分。从会话 1 的文件里删掉那一行，会话 2 就会改问该做什么。会话 2 里的两次失败是故意的：一次含糊的编辑（`" - "` 出现四次）和一个目录外的路径。两者都作为错误字符串回来，循环继续。

演示最后打印 `progress.md`：「Fix dates.py:88」这一项已从 "Next" 移到 "In progress (session 2)"。除了会话 1 写下的东西，会话 2 对这个 bug 一无所知。

### 第 1 步：`resolve()`

剥掉可选的 `/memories` 前缀，拒绝其他绝对路径，与根目录拼接，然后调用 `Path.resolve()`，它跟随符号链接并消除 `..`。然后检查结果*就是*根目录，或根目录在它的父目录中。只检查字符串里的 `..` 会漏掉符号链接和奇怪的编码；先解析，再比较。

### 第 2 步：工具

每个工具只有几行。`check_size()` 在每次写入前运行，计算文件的新大小和目录总量（减去该文件的旧版本，这样用更短的内容覆盖总能成功）。`call()` 按名称分发，把 `ValueError`、`TypeError`（缺参数）和 `OSError` 变成 `error: ...` 字符串。

### 第 3 步：提示词里的索引

`index_text()` 返回 `MEMORY.md` 的前 40 行，更多则有标记。系统提示词告诉智能体在开始时读取相关记忆、停止前记录进度、保持索引简短。正是这条指令让文件变得有用。没有它，很多模型永远不会去看。

### 第 4 步：在会话 2 里试真实模型

```bash
export AGENT_BASE_URL=http://localhost:11434/v1
export AGENT_MODEL=llama3.2
python3 main.py --live
```

会话 1 仍是脚本化的，所以文件相同。会话 2 是真实模型，带五个工具 schema 和提示词里的索引。观察它是否在行动前查看 `progress.md`，它的 `str_replace` 调用是否引用足够上下文以匹配一次，以及它是否在停止前更新文件。记忆目录最后会打印出来，你可以自己打开那些文件。

### 运行测试

```bash
python3 -m unittest -v test_main
```

十个测试：四条逃逸路径、一个指向外部的符号链接、文件类型、大小上限（含覆盖）、拒绝删除根目录、恰好一次替换、插入和行号、坏参数变成观察、索引截断，以及两个会话通过文件恢复。

## 实际应用

| 工具 | 文件记忆 |
|------|-------------|
| Claude Code | `CLAUDE.md`（项目、用户和本地），会话开始时加载；`#` 添加记忆 |
| Anthropic 记忆工具 | 客户端 `/memories` 目录，带 `view`、`create`、`str_replace`、`insert`、`delete`、`rename`；由你实现存储 |
| Codex、Cursor 等 | 会话开始时读取 `AGENTS.md` 和规则文件 |
| 长时间运行的智能体框架 | 进度文件和 git 历史作为上下文窗口之间的交接 |

## 交付成果

`outputs/skill-file-memory.md` 是一份给智能体提供安全记忆目录的技能：工具定义、路径和符号链接检查、类型和大小限制、恰好一次编辑、加载进每个提示词的索引，以及双会话恢复测试。

## 练习

1. **简单。** 添加 `rename(old_path, new_path)`。它需要对*两个*路径做哪些检查？
2. **中等。** 让每次写入都往 `/memories/.log` 追加一行（时间、工具、路径），并让该文件对模型只读。如何阻止 `create` 覆盖它？
3. **中等。** 会话 1 写了 30 个文件。让 `MEMORY.md` 自我更新：每次写入后，根据每个文件的第一个标题重新生成它。相比自己写索引，模型损失了什么？
4. **困难。** 让两个智能体同时在同一个记忆目录上工作。构造一个序列，其中一个智能体的 `str_replace` 悄悄丢弃另一个的写入。加一个版本检查（类似数据库里的 `if_version`）来防止它。

## 关键术语

| 术语 | 人们怎么说 | 它实际的含义 |
|------|-----------------|------------------------|
| 文件记忆（File memory） | 「CLAUDE.md」、「笔记」 | 智能体用工具读取和编辑的 Markdown 文件，跨会话持久 |
| 记忆索引（Memory index） | 「目录」 | 加载进每个提示词的简短文件，说明每个记忆文件存什么 |
| 路径穿越（Path traversal） | 「../ 攻击」 | 用 `..`、绝对路径或符号链接到达允许目录之外的文件 |
| 恰好一次编辑（Exactly-once edit） | 「str_replace」 | 除非要替换的文本恰好出现一次，否则失败的编辑 |
| 进度文件（Progress file） | 「交接文件」 | 记录已完成、进行中和下一步的文件，让全新上下文能继续 |

## 延伸阅读

- [Anthropic，记忆工具（文档）](https://docs.anthropic.com/en/docs/agents-and-tools/tool-use/memory-tool)
- [Anthropic，长时间运行智能体的有效框架](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents)
- [Claude Code，管理 Claude 的记忆](https://docs.anthropic.com/en/docs/claude-code/memory)
- [AGENTS.md](https://agents.md/)
- [OWASP，路径穿越](https://owasp.org/www-community/attacks/Path_Traversal)
