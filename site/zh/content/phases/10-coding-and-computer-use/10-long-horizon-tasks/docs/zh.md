# 长周期任务

> 有些任务装不进一个上下文窗口，有些进程活不到任务完成。把任务的记忆放到磁盘上：待办清单、进度笔记和检查点。每个会话都从这份状态全新开始。只有检查通过后才能把一项标记为完成。在上下文填满之前强制交接。当某个会话在一项任务中途死掉时，下一个会话在信任它之前先重新检查那一项。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** Phase 10 · Test-driven agent loops（测试驱动的智能体循环）；Phase 4 · Files as long-term memory（文件作为长期记忆）；Phase 4 · Context compaction（上下文压缩）；Phase 3 · Interrupts and resumption（中断与恢复）
**Time:** 约 50 分钟

## 学习目标

- 把长任务的状态保存在磁盘上（待办清单、笔记、检查点），让任何会话、任何进程都能继续它。
- 用测试框架强制的交接限制每个会话的上下文，并与一个无限制的会话对比。
- 让"完成"意味着"已验证"：只有自上次编辑后检查通过，才能把一项标记为完成。
- 通过先重新检查 `in_progress` 项来从中途崩溃中恢复，并用原子写保证状态文件永不损坏。

## 问题所在

"把全部 200 个模块从 `print` 迁移到 `logging`。"智能体开局良好。到第 40 个模块时，它的上下文里塞满了旧的 diff 和测试输出；质量下降，它忘了自己定下的模式，开始重新编辑已经做过的文件。到第 73 个模块时，笔记本休眠了，进程死掉，重启后没有记录说明哪些模块已完成、哪些做了一半，或者为什么模块 51 被跳过。

长任务因两个独立的原因而失败：**上下文**（一个窗口装不下全部历史）和**生命周期**（不能指望一个进程存活下来）。两者的解决办法相同：智能体对任务的记忆放在文件里，而不是它的上下文中。

## 概念

| 状态 | 文件 | 何时写入 | 何时读取 |
|-------|------|--------------|-----------|
| 剩下什么、完成什么、什么做了一半 | `todo.json` | 任务项开始、任务项验证通过 | 每个会话开始时 |
| 决策、模式、坑 | `PROGRESS.md` | 交接、有新发现时 | 每个会话开始时 |
| 如何撤销某一项 | `.checkpoints/<item>/` | 任务项开始时 | 回滚 |

**任务项生命周期：**

| 状态 | 含义 | 下一个会话做什么 |
|--------|---------|-------------------|
| `pending` | 未开始 | 开始它 |
| `in_progress` | 已开始；可能改了一半，也可能已完成但未验证 | **先运行检查**，然后修复或标记完成 |
| `done` + `verified` | 最后一次编辑后检查通过 | 跳过 |

**会话循环：** 全新上下文 = 指令 + `PROGRESS.md` + 剩余的待办项。逐项工作。当对话记录超过预算时，测试框架说"写一条笔记然后停下"。下一个会话从文件开始，而不是从对话记录开始。

## 动手构建

```bash
cd code
python3 main.py
```

这个演示用 6,000 字符的上下文预算迁移 8 个模块，并在第 2 个会话中编辑完 `mod_04` 后立即杀死进程。

### 第 1 步：能在崩溃中幸存的状态

```python
def save_todo(self, items):
    tmp = self.todo_path.with_suffix(".tmp")
    tmp.write_text(json.dumps(items, indent=1))
    tmp.replace(self.todo_path)                     # atomic: a crash never leaves half a todo file
```

先写临时文件，再重命名。POSIX 文件系统上的重命名是原子操作，所以待办文件要么总是旧版本，要么总是新版本。

### 第 2 步：完成意味着已验证

```python
def mark_done(self, id):
    if not self.last_check.get(rel):
        return f"error: run_check({id!r}) must pass after the last edit before it can be marked done"
```

与第 1 课相同的规则，逐项应用：编辑会清除该项的检查结果。

### 第 3 步：测试框架强制交接

```python
if size > budget_chars and not warned:
    messages.append({"role": "user", "content": "Context nearly full: write a note for your next session, then stop."})
```

模型决定写*什么*；测试框架决定*何时*写。等模型自己注意到上下文满了是行不通的：它看不到自己的上下文大小。

### 第 4 步：一个只知道自己上下文的脚本化模型

这个离线的"模型"是一个确定性策略。它在第一条消息中根据待办列表做计划，对工具结果做出反应，并首先重新检查 `in_progress` 项。它从不直接读磁盘，所以处境与启动全新会话的真实模型相同。在编写它时我们遇到一个值得知道的 bug：完成最后一项后，它的计划列表为空，于是它从第一条消息中重新读取*原始*待办列表，不断重新检查和重新标记 `mod_08`，直到预算把它拦住。测试框架的预算把一个无限循环变成了一个被浪费的会话。修复方法是区分"还没计划"和"没有剩余"。

### 第 5 步：运行它

```text
session 1: handoff                                                 items done: 3  peak context:  6,665 chars
session 2: crash (process killed after editing src/mod_04.py)      items done: 0  peak context:      0 chars
session 3: handoff                                                 items done: 4  peak context:  6,656 chars
session 4: finished                                                items done: 1  peak context:  2,368 chars

result: 8/8 done, all verified: True, all files pass the check: True

PROGRESS.md:
# Progress

Goal: replace print() with logging in every module under src/.

- Session handoff: next up ['mod_04', 'mod_05', 'mod_06']. Pattern per file: add the logging header above the first def, then replace print( with log.info(.
- Session handoff: next up ['mod_08']. Pattern per file: add the logging header above the first def, then replace print( with log.info(.

same task in one unbounded session: peak context 12,671 chars
```

第 2 个会话在 `mod_04` 已编辑但未标记完成时死亡。第 3 个会话发现它是 `in_progress`，先运行检查（通过了，因为编辑已完成），标记完成，然后继续。第 3 个会话在 `mod_08` 中途交接，第 4 个会话再次先检查，发现它没完成，做完并验证。每个会话约 6,600 字符的峰值是预算加上跨过预算的那一步。无论有多少模块，它都保持平稳，而单个会话的上下文随每个模块增长：8 个模块时是 12,671 字符，而且会继续增长。

### 运行测试

```bash
python3 -m unittest -v
```

## 实际应用

| 实践 | 在哪里能看到 |
|----------|---------------------|
| 进度文件与待办清单 | 编码智能体的 todo 工具；长时间智能体运行中的 `PROGRESS.md`/`NOTES.md` 约定 |
| 从文件开启新会话 | 在循环中运行智能体，每次迭代读取计划和仓库，而不是上一次的对话记录 |
| 检查点 | 每一项一个 git commit；Claude Code 的检查点和 `/rewind` |
| 压缩（Compaction） | 就地总结对话记录（第四阶段 · 上下文压缩），完整交接的替代方案 |
| 持久化执行 | 工作流引擎（Temporal、LangGraph checkpointers），用于必须能挺过重启的智能体 |

压缩和交接用不同方式解决同一个问题。压缩通过总结让一个会话继续下去。交接则结束会话，从文件干净地重新开始。交接对崩溃和漂移更稳健，因为真相来源是文件，而不是对话记录的摘要。

## 交付成果

`outputs/skill-long-horizon-harness.md` 是一份用于搭建长时间运行智能体任务的技能：待办和进度文件、任务项状态、逐项验证、带强制交接的每会话上下文预算、原子写、检查点，以及"先重新检查 in_progress"规则。

## 练习

1. **简单。** 设置 `budget_chars=2500`。现在这个任务需要多少个会话？非常小的会话代价是什么？
2. **中等。** 用 `git` 做检查点：每个验证通过的项提交一次，提交信息带上任务项 id，并用 `git checkout` 实现回滚。
3. **中等。** 添加 `blocked` 状态：如果某一项检查失败 3 次，把它连同备注标记为 blocked 并继续，而不是停止整个任务。
4. **困难。** 在不同的任务项上并行运行 3 个会话（第八阶段 · 并行扇出）。`todo.json` 的处理要改什么，才能让两个 worker 永远不会拿到同一项？

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 长周期任务（Long-horizon task） | "大任务" | 需要的步骤数超过一个上下文窗口或一个进程所能容纳的工作 |
| 交接（Handoff） | "开启新会话" | 用一条笔记结束会话，在新的上下文中从文件继续 |
| 进度文件（Progress file） | "给自己的笔记" | 每个会话都读的人类可读的决策和下一步记录 |
| 原子写（Atomic write） | "安全保存" | 写临时文件然后重命名，读者永远不会看到半个文件 |
| 进行中恢复（In-progress recovery） | "恢复" | 把被中断的项当作未验证并先检查它们 |
| 检查点（Checkpoint） | "还原点" | 某一项执行前保存的状态副本，用于回滚 |

## 延伸阅读

- [Anthropic，面向长时间运行智能体的有效框架（2025）](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents)
- [Anthropic，面向 AI 智能体的有效上下文工程（2025）](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- [METR，测量 AI 完成长任务的能力（2025）](https://metr.org/blog/2025-03-19-measuring-ai-ability-to-complete-long-tasks/)
- [Python 文档：os.replace（原子重命名）](https://docs.python.org/3/library/os.html#os.replace)
- [Temporal：持久化执行](https://docs.temporal.io/)
