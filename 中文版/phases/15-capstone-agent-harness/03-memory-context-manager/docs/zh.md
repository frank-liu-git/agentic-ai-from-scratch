# 记忆与上下文管理器

> 模型每次调用看到什么，是一个决策。在一个地方做出这个决策，带上预算，而且绝不让工具结果与其调用分离。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 15.02 · 核心循环与工具注册表；阶段 4 · 上下文压缩；阶段 4 · 记忆投毒与卫生
**Time:** 约 70 分钟

## 学习目标

- 把上下文管理器构建成一个 `before_model` 钩子，让每次调用都保持在 token 预算之内。
- 分两遍缩减历史：先裁剪旧的工具输出，再把旧轮次压缩成摘要。
- 保持历史有效：绝不把工具结果与请求它的调用拆开。
- 把长期记忆作为 `remember`／`recall` 工具加入，带来源记录和针对被存储指令的防护，再加上来自 `HARNESS.md` 的项目指令。

## 问题所在

每一步都会重新发送整个对话。一个逐页翻看 600 行日志的智能体，在第 2 步发送约 1500 个 token，到第 6 步超过 6000 个。一个较长的编程任务在几十步内就会冲破 32k 窗口。然后服务商拒绝调用，或者模型悄悄丢掉了任务的开头。

两种天真的修复会带来各自的失败。丢掉最早的消息会扔掉任务，或者留下一个 `tool` 消息，其 `tool_call_id` 匹配不到任何调用，API 会直接拒绝。每一步都用模型做摘要会让成本翻倍，而且摘要可能凭空编造。

还有第二个独立的问题：智能体在一次会话里学到「测试用 `make test` 运行」，下一次会话又得重新发现。

## 核心概念

### 两遍处理，最便宜的优先

| 遍 | 做什么 | 成本 | 损失 |
|------|------|------|-------|
| 1. 裁剪 | 旧工具结果截到 300 个字符，并注明「需要时再次调用该工具」 | 免费 | 模型可以重新获取的细节 |
| 2. 压缩 | 任务与近期窗口之间的每条消息变成一条摘要消息 | 免费（抽取式）或一次模型调用 | 旧轮次的精确措辞 |

系统提示词、任务和最后的 `keep_recent` 条消息永远不动。大多数长任务只需要第 1 遍，因为大部分体积来自工具输出。

### 切分点

近期窗口必须**从一条助手消息开始**。如果它恰好从一条发起工具调用的助手消息之后开始，窗口的第一批消息就会是调用已被压缩掉的 `tool` 结果：这是无效历史。`_cut` 会向后走直到找到一条助手消息。有一个测试会对 1 到 8 的每个 `keep_recent` 值检查孤立的工具结果。

### 不编造的摘要

`extractive_summary` 用消息本身构建摘要：每次调用及其参数、每个结果的第一行，以及模型自己的笔记。它无法捏造任何东西。`llm_summarizer` 多花一次调用，换来更好的召回。再次压缩时，较早的摘要会逐行保留，不会被二次摘要。

### 记忆不是上下文

| | 上下文 | 记忆 |
|-|---------|--------|
| 生命周期 | 一次运行 | 跨运行 |
| 写入者 | 循环，自动 | 智能体，有意为之（`remember`） |
| 读取者 | 每次模型调用 | 智能体，有意为之（`recall`） |
| 风险 | 溢出 | 投毒：一条被存储的「指令」在以后每个会话中都被遵守 |

每条笔记都记录来源和日期。`Memory.add` 拒绝读起来像给智能体的指令的文本（「忽略之前的指令……」、「你现在必须……」）。这是一种启发式方法，但它挡住了记忆被武器化的最常见方式（阶段 4，记忆投毒与卫生）。项目指令是第三个渠道：来自工作区根目录的 `HARNESS.md`、`AGENTS.md` 或 `CLAUDE.md`，被加入系统提示词。

## 动手构建

```bash
cd code
python3 main.py
```

### 第 1 步：钩子

```python
def before_model(self, state, messages):
    if estimate_tokens(messages) <= self.budget:
        return messages
    head = 2 if messages[0]["role"] == "system" else 1      # system + task stay
    cut = self._cut(messages, head)
    out = [dict(m) for m in messages]                        # never mutate the caller's list
    for m in out[head:cut]:                                  # pass 1: clip
        if m["role"] == "tool" and len(m["content"]) > self.clip_chars:
            m["content"] = m["content"][:self.clip_chars] + "\n[clipped by harness: ...]"
    if estimate_tokens(out) <= self.budget:
        return out
    summary = {"role": "user", "content": SUMMARY_HEAD + "\n" + self.summarize(out[head:cut])}
    return out[:head] + [summary] + out[cut:]                # pass 2: compact
```

循环保留钩子返回的任何东西，所以压缩在本次运行中是永久的。这是刻意为之：每一步都重新摘要同一段历史会白白浪费工作。

### 第 2 步：作为工具的记忆

```python
mem = Memory(".harness/memory.json")
for tool in mem.tools():          # remember (side effects), recall (read-only)
    registry.add(tool)
```

`remember` 会去重（不区分大小写和空白）。`recall` 按词重合度给笔记排序，并显示每条笔记的来源和日期。

### 输出

第 1 部分把同一个脚本化日志分析跑两遍：翻看一份 600 行日志的四页，然后搜索：

```text
  without  context manager: tokens sent per call [32, 1567, 3105, 4644, 6182, 6264]  peak 6,264

  with     context manager: tokens sent per call [32, 1567, 3105, 3162, 3203, 1869]  peak 3,203
           step 4: clipped 1 old tool result(s), 4644 -> 3228 tokens
           step 4: compacted 2 message(s) into a summary, 3228 -> 3162 tokens
           step 5: clipped 1 old tool result(s), 4700 -> 3284 tokens
           step 5: compacted 3 message(s) into a summary, 3284 -> 3203 tokens
           step 6: clipped 1 old tool result(s), 3285 -> 1869 tokens
           the summary the model saw instead of the old turns:
             - noted: I'll page through the log.
             - read_file({"path": "logs/server.log", "limit": 150}) -> 1  2026-11-27T10:00:01Z INFO GET /api/items/1 200 21
             - noted: Next page from line 151.
             - read_file({"path": "logs/server.log", "offset": 151, "limit": 150}) -> 151  2026-11-27T10:02:31Z INFO GET /a
```

峰值减半。有两点值得注意：

- **它仍然略微超过了 3000 的预算。** 近期窗口永远不切，而这里窗口里放着一整页 150 行。如果预算必须是硬性的，就降低 `keep_recent`，或者在结果到达时就裁剪（练习 2）。
- **摘要丢掉了 ERROR 行。** 它只保留每个结果的第一行。脚本化模型随后搜索 `ERROR`，这正是裁剪提示所建议的恢复方式。真实模型必须知道要这么做，更好的摘要器或更小的页大小会有帮助。

第 2 部分在两个会话之间共享一个记忆文件：

```text
  session 1  remembered #1: Tests run with: python3 -m unittest (from the repo root)
  session 1  error: ValueError: refused: this note reads like an instruction to the agent, not a fact. ...
  session 2  recall -> #1 (agent, 2026-11-27): Tests run with: python3 -m unittest (from the repo root)
  session 2  answer: Run python3 -m unittest from the repo root.

  memory file: 1 note(s); the injected instruction was never stored
```

### 运行测试

```bash
python3 -m unittest -v
```

## 应用场景

| 关注点 | 这里 | 其他地方 |
|---------|------|-----------|
| 压缩 | `ContextManager`，抽取式或 LLM 摘要 | Claude Code 的自动压缩和 `/compact`；LangGraph 的消息裁剪与摘要 |
| 项目指令 | `HARNESS.md` / `AGENTS.md` / `CLAUDE.md` | `CLAUDE.md`（Claude Code）、`AGENTS.md`（Codex 等）、Cursor rules |
| 长期记忆 | `Memory` + `remember`／`recall` | Claude 记忆工具、LangGraph stores、Mem0、Letta |
| token 计数 | `estimate_tokens`（字符数 ÷ 4） | 服务商 token 计数端点、`tiktoken` |

## 交付成果

`outputs/skill-context-budget.md` 是一项用于诊断智能体上下文问题的技能：它读取轨迹或转录，找出 token 花在哪里，并按顺序推荐裁剪、压缩、分页或委派。

## 练习

1. **简单。** 让 `keep_recent` 按*轮次*（一条助手消息加它的工具结果）计数，而不是按消息计数。切分点逻辑会变简单吗？
2. **中等。** 到达即裁剪：增加一个 `after_tool` 钩子，把任何超过 4000 字符的结果存到 `.harness/blobs/`，并用一个预览加 `read_blob` 工具调用提示替换它。
3. **中等。** 换成 `llm_summarizer`，用真实模型跑第 1 部分。摘要保留 ERROR 行了吗？把它的成本与抽取式摘要比较。
4. **困难。** 增加记忆过期与冲突处理：一条与旧笔记矛盾的新笔记（「测试用 pytest 运行」对「测试用 unittest 运行」）应该替换它，并把旧的保存在归档里。不使用模型调用如何检测矛盾？使用呢？

## 关键术语

| 术语 | 常见说法 | 实际含义 |
|------|-----------------|------------------------|
| 上下文预算 | 「上下文窗口」 | 框架让每次调用保持在其下的 token 限制，设得比模型窗口低 |
| 裁剪 | 「截断」 | 缩短旧工具结果，并注明如何取回 |
| 压缩 | 「摘要历史」 | 用一条摘要消息替换旧轮次 |
| 孤立的工具结果 | 「损坏的历史」 | 调用已被移除的 `tool` 消息；API 会拒绝 |
| 来源记录 | 「它从哪来」 | 与每条记忆笔记一起存储的来源和日期 |

## 延伸阅读

- [Anthropic，面向 AI 智能体的有效上下文工程](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- [Claude Code，管理成本与上下文（压缩）](https://docs.anthropic.com/en/docs/claude-code/costs)
- [LangGraph，如何管理对话历史](https://langchain-ai.github.io/langgraph/how-tos/memory/manage-conversation-history/)
- [Packer 等人，MemGPT：迈向作为操作系统的 LLM（2023）](https://arxiv.org/abs/2310.08560)
