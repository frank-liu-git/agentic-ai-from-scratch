# 上下文压缩

> 当长运行塞不下时，缩小它而不丢掉它仍需要的事实。清除是免费的，但会遗忘；交接笔记要花一次调用，但只留下有人写下来的东西。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 4 · 第 2、3 课；阶段 3 · 第 4、11 课
**Time:** 约 45 分钟

## 学习目标

- 为智能体运行实现两种压缩策略：清除旧工具结果，以及用交接笔记替换历史中间部分。
- 保持压缩后的历史有效：没有无调用的工具结果，任务被固定，近期步骤逐字保留。
- 测量每种策略的大小、有效性以及所需事实的回忆率，并解释为什么「塞得下」不等于成功。
- 决定何时自动压缩，以及按什么顺序。

## 问题所在

第 2、3 课处理的是聊天：短的 user 轮次和短回复。智能体运行不同。一个调试智能体读一个配置文件（40 行），跑一个作业（60 行日志），读十个源文件（每个 45 行），在五个包里 grep。20 步之后，历史大约有 14,600 个 token，其中大部分是智能体只看过一次的文件内容。

运行还没结束。它的下一次模型调用需要早期的三个事实：数据库监听端口 **5433**，崩溃在 **dates.py:88**，代码用 **'%d/%m/%Y'** 解析日期而数据是 ISO 格式。那 14,600 个 token 里其他一切现在都是噪音。

Claude Code、Codex 和其他编码智能体不断遇到这个，它们都会压缩。做得不好，压缩给你一个塞得进窗口、却忘了自己在干什么的智能体。

## 核心概念

### 两个工具

| 策略 | 做什么 | 模型调用 | 保留 |
|----------|--------------|-------------|-------|
| **清除旧工具结果** | 把旧工具结果的内容换成存根：`[cleared: read_file({"path": "config.yaml"}) returned 2652 characters. Call the tool again if you need it.]` | 0 | 每次调用（做了什么）、最新的结果 |
| **交接笔记** | 把任务与最后几步之间的一切换成一条笔记：目标、动作、笔记、待办项 | 1 | 笔记作者选择写下的任何东西 |

清除保留了运行的*形状*：模型看到它读过 `config.yaml`，可以再读一次。Anthropic 的 API 把这项作为服务端上下文编辑提供。交接笔记保留了运行的*含义*，前提是作者写得好。这正是 Claude Code 的 `/compact` 所做的。

### 任何压缩都必须幸存的

| 保留 | 为什么 |
|------|-----|
| 系统提示词和任务 | 固定的：智能体是谁、在做什么 |
| 仅完整单位 | 没有调用的工具结果是无效请求（第 2 课） |
| 最后几步逐字 | 模型正做到一半 |
| 具体值 | 端口、文件:行号、格式、id，完全按发现的那样；改述过的值就是错的值 |

### 顺序很重要

交接笔记只能包含其作者能看到的东西。先清除再写笔记，作者看到的就是存根而不是结果。唯一能幸存的事实是智能体一路自己写下来的那些（第 3 阶段 · 第 4 课的 `note` 工具）。

## 动手构建

```bash
cd code
python3 main.py
```

```text
recorded run: 42 messages; window 8000 tokens; needed later: ['db port', 'failing line', 'bad format']

no compaction             42 msgs  ~14591 tokens  OVER WINDOW valid=True  recall=['db port', 'failing line', 'bad format']
clear old tool results    42 msgs  ~ 3294 tokens  fits        valid=True  recall=[]
handoff note               9 msgs  ~ 2174 tokens  fits        valid=True  recall=['failing line', 'bad format']
clear, then note           9 msgs  ~ 2245 tokens  fits        valid=True  recall=['failing line', 'bad format']

automatic at 70% of the window, clear_first=True: cleared old tool results -> ~3294 tokens; recall=[]

automatic at 70% of the window, clear_first=False: compacted with a handoff note -> ~2174 tokens; recall=['failing line', 'bad format']
```

![四种策略在 8,000 token 窗口下的上下文 token，以及三个所需事实各自幸存了哪些：不压缩溢出，清除一个都没留，交接笔记留了两个](assets/compaction.svg)

每种策略都塞得下，每个结果都是有效请求。区分它们的是回忆率：

- **清除**削减了 77% 的 token，也削减了全部三个所需事实。运行只能重读文件，或者猜。
- **交接笔记**保住了崩溃行和错误格式，因为智能体在第 3 步用 `note()` 写下来了。它丢了端口。端口在 `config.yaml` 里，没人记它，而离线笔记作者只复制每条结果的第一行（`db:`）。
- **自动，先便宜的：** 在窗口 70% 处，循环清除旧结果，历史塞得下了，于是就此打住。循规蹈矩、高效，而且它忘掉了一切重要的东西。这是本课最现实的失败。

### 第 1 步：`recorded_run()`

一个固定的 20 步运行，大小真实，这样每种策略都在同样的输入上比较。`NEEDED` 列出三个事实，`recall()` 检查每个是否仍在上下文某处。

### 第 2 步：`clear_tool_results()`

找到除最新 `keep_last` 之外的每条工具结果，把长的换成点名调用和大小的存根。调用保留着，所以历史仍然有效，模型知道它可以重复该调用。它返回新的消息 dict，绝不改动原运行（有测试检查）：你的轨迹应该保留原件。

### 第 3 步：`compact()`

把历史切分成单位，保留头两个（系统和任务），把中间的传给摘要器，把笔记作为一条 user 消息插入，并逐字保留最后 `keep_units` 个单位。因为它按单位工作，结果总是有效的。

### 第 4 步：笔记作者

`offline_note()` 是确定性的：目标、每个动作一行带其结果的第一行，以及每个 `note()`。它只读取给它的消息里的内容，就像模型那样。`llm_note()` 请求真实模型，并指示它精确复制每个具体值：

```bash
export AGENT_BASE_URL=http://localhost:11434/v1
export AGENT_MODEL=llama3.2
python3 main.py --live
```

实时笔记作者在「handoff note」和「clear_first=False」中看到完整结果，所以它能在配置文件里找到端口。它找到了吗？也看看「clear, then note」那一行：任何作者都无法恢复被清除掉的东西。然后读笔记本身，找抄错的值（`5432` 而不是 `5433` 是很容易犯的错，因为 5432 是 PostgreSQL 默认值，配置文件里两个都提到了）。

### 第 5 步：`auto_compact()`

循环在每次模型调用前运行的东西。低于阈值时什么都不发生。超过时，`clear_first=True` 会先清除，只在仍然太大时才写笔记；`clear_first=False` 直接写笔记。生产智能体常常按正确顺序两者都做：从完整历史写笔记，*然后*清除笔记已覆盖的结果。

### 运行测试

```bash
python3 -m unittest -v test_main
```

十二个测试：记录的运行、有效性、清除（保留什么、不改原对象、短结果不动、所需事实全丢）、压缩（形状、有效性、笔记保留和丢失什么、没什么可压缩的）、实时笔记提示词，以及两种顺序的自动压缩。

## 实际应用

| 工具 | 压缩 |
|------|------------|
| Claude Code | 接近上下文限制时自动压缩；`/compact [instructions]` 手动压缩并说明保留什么 |
| Anthropic API | 上下文编辑：超过阈值时在服务端清除旧工具结果 |
| OpenAI Codex CLI | `/compact` 总结对话以腾出上下文 |
| LangGraph | `SummarizationNode` / 自定义节点，裁剪或摘要消息状态 |
| OpenHands | 对旧事件做摘要或丢弃的 condenser |

最好的结果来自那些边走边记的智能体：笔记、进度文件、TODO 列表（第 10 课）。这样压缩需要抢救的东西就更少。

## 交付成果

`outputs/skill-context-compaction.md` 是一份给智能体循环添加压缩的技能：一个阈值、一个精确复制值的交接笔记提示词、只在写完笔记后清除、按单位安全切分，以及带植入事实的回忆测试。

## 练习

1. **简单。** 在 `recorded_run()` 的第 1 步为端口加一个 `note()` 调用。现在哪些策略能回忆起全部三个事实？
2. **中等。** 让 `offline_note()` 保留任何包含数字加冒号或 `=` 的结果行。它找到端口了吗？笔记现在有多长？
3. **中等。** 实现生产顺序：`auto_compact` 从完整历史写笔记，然后清除所有比笔记更旧的工具结果。测量 token 和回忆率。
4. **困难。** 运行 `--live` 五次。每次运行时，对照记录的运行检查笔记里的每个值。统计精确复制的值、被改变的值（5433 变 5432）和捏造的值。这告诉你不检查就相信笔记会怎样？

## 关键术语

| 术语 | 人们怎么说 | 它实际的含义 |
|------|-----------------|------------------------|
| 压缩（Compaction） | 「总结上下文」 | 缩小一次运行的历史，同时保持有效并保留运行仍需要的东西 |
| 工具结果清除（Tool-result clearing） | 「上下文编辑」 | 用短存根替换旧工具输出，保留调用 |
| 交接笔记（Handoff note） | 「摘要」 | 写给接手的智能体的笔记：目标、动作、精确值、待办项 |
| 阈值（Threshold） | 「自动压缩」 | 窗口的一个比例，达到时循环在下次调用前压缩 |
| 所需事实的回忆（Recall of needed facts） | 「它记得吗」 | 运行仍依赖的具体值是否在压缩后的上下文里 |

## 延伸阅读

- [Anthropic，Effective context engineering for AI agents](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- [Anthropic，Context editing（文档）](https://docs.anthropic.com/en/docs/build-with-claude/context-editing)
- [Claude Code，管理成本与上下文：压缩](https://docs.anthropic.com/en/docs/claude-code/costs)
- [Packer 等人，MemGPT: Towards LLMs as Operating Systems（2023）](https://arxiv.org/abs/2310.08560)
