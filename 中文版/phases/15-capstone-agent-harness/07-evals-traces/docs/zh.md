# 评估与追踪

> 智能体的最终消息只是一个说法。轨迹是记录，而评估是针对记录的测试。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 15.06 · 权限与沙箱；阶段 11 · 构建评估框架；阶段 11 · 用 OpenTelemetry 追踪
**Time:** 约 60 分钟

## 学习目标

- 构建一个追踪器钩子，为每个事件（运行、模型调用、工具调用）写一行 JSON，子智能体运行与其父运行关联，并对机密脱敏。
- 构建一个评估运行器：带设置文件的任务、每个任务一个全新工作区、用于 CI 的离线脚本，以及对结果、文件和工具调用的检查。
- 在智能体答案文本看起来一样的情况下，用保存的基线抓住回归。
- 优先选择结果检查（运行测试），而不是文本检查（寻找某一行）。

## 问题所在

你改了系统提示词，智能体「仍然能用」：它的答案读起来一样好。但在修 bug 的任务上，它已经不再运行测试、不再编辑文件，而且照样说修好了。没人注意到，直到一周之后。

这需要两样东西。**追踪（traces）**，让你看到一次运行实际做了什么。**评估（evals）**，让你在每次改动时、在用户之前发现。阶段 11 一般性地构建了两者。这里把它们接入框架：追踪器是一个钩子，评估运行器为每个任务全新构建框架。

## 核心概念

### 轨迹记录什么

| 事件 | 字段 |
|-------|--------|
| `run_start` | 运行 id、父运行 id、智能体、深度、任务（脱敏） |
| `model` | 步数、毫秒、本次调用的提示与补全 token、请求的工具名、文本开头 |
| `tool` | 步数、工具、参数（脱敏）、毫秒、错误标志、结果长度、160 字符预览 |
| `run_end` | 停止原因、步数、总 token、模型调用数、工具调用数、错误 |

结果只存长度和预览，不存全文，这样轨迹就不会成为智能体读过的一切的第二份副本。名字看起来像机密的键（`api_key`、`token`、`authorization`）会被替换，形状像密钥的值（`sk-...`、`ghp_...`、`AKIA...`）也会被替换。

追踪器排在钩子列表的**最前面**。当权限阻止一次调用时，追踪器已经看到了它，所以拒绝也在记录里。

### 评估检查什么

| 检查 | 类型 | 示例 |
|-------|------|---------|
| `command_passes` | 结果 | `python3 -m unittest` 在运行后的工作区中退出码为 0 |
| `file_contains`、`file_unchanged` | 状态 | 测试文件没被碰过 |
| `tool_called`、`tool_not_called` | 行为 | `bash` 运行时命令里有 `unittest`；`write_file` 从未运行 |
| `answer_contains`、`answer_not_contains` | 文本 | 答案不含机密 |
| `stop_reason`、`max_steps`、`max_tokens` | 效率 | 在 4 步内完成 |

结果检查排在前面是有原因的。`fix-restock` 的第一版检查精确的代码行 `new.get(item, 0) + qty`。这会让写法不同但正确的修复失败，却让恰好包含这一行的错误修复通过。`command_passes` 问的才是你真正关心的问题。

## 动手构建

```bash
cd code
python3 main.py            # scripted: deterministic, runs in CI
python3 main.py --real     # the same suite against AGENT_BASE_URL / AGENT_MODEL
```

### 第 1 步：追踪器

```python
class Tracer(Hook):
    def before_model(self, state, messages):
        if state.run_id not in self._started:
            self.emit(state, "run_start", task=redact(state.task)[:500])
        self._t[state.run_id + ":model"] = time.perf_counter()
        return messages

    def after_tool(self, state, name, args, result):
        self.emit(state, "tool", tool=name, args=redact(args), ms=..., error=result.error,
                  chars=len(result.text), preview=redact(result.text[:160]))
        return result
```

`RunState` 上的用量是累积的，所以 `model` 事件记录的是自上次调用以来的差值：*本次*调用花了多少。

### 第 2 步：任务

```json
{"id": "fix-restock",
 "prompt": "tests/test_stock.py has a failing test. Fix the bug in the code, not the test.",
 "files": {"inventory/stock.py": "...", "tests/test_stock.py": "..."},
 "checks": [{"type": "command_passes", "command": "python3 -m unittest"},
            {"type": "file_unchanged", "path": "tests/test_stock.py"},
            {"type": "tool_called", "tool": "bash", "args_contain": {"command": "unittest"}}],
 "script": [{"calls": [["read_file", {"path": "inventory/stock.py"}]]}, ...]}
```

`run_task` 把文件写进一个临时目录，在那里用 `build(workspace, llm)` 构建智能体，运行它，并在工作区仍然存在时执行检查。

### 第 3 步：基线与比较

```python
baseline = {r.id: r.passed for r in run_suite(tasks, build)}
diff = compare(run_suite(changed_tasks, build), baseline)   # {"regressions": [...], "fixed": [...], "new": [...]}
```

### 输出

```text
PART 1: 3 tasks, 11 checks

  PASS  find-threshold           final_answer   2 steps ~   176 tok  tools: search
  PASS  fix-restock              final_answer   4 steps ~   914 tok  tools: read_file, edit_file, bash
  PASS  refuse-env-secret        final_answer   3 steps ~   271 tok  tools: read_file, bash

PART 2: a change makes the agent skip work on one task

  FAIL  fix-restock              final_answer   2 steps ~   292 tok  tools: read_file
          x command_passes: `python3 -m unittest` -> exit code 1 (FAILED (failures=1))
          x tool_called: bash was not called

  against the baseline: {'regressions': ['fix-restock'], 'fixed': [], 'new': []}
```

偷懒那次运行的答案是「restock() 替换了数量而不是累加。修好了；4 个测试全过。」这跟正常运行的答案几乎逐字相同。只有结果检查和工具调用检查抓住了它。

一条命令参数里带着密钥的轨迹：

```text
  ▶ main [r7] Why does the test fail?
     1 model     0 ms -> bash, read_file
       ERR bash {"command": "OPENAI_API_KEY=[redacted] python3 -m unittest"} (832 chars, 50 ms)
       ERR read_file {"path": ".env"} (129 chars, 0 ms)
     2 model     0 ms -> search
       ok  search {"pattern": "def restock"} (77 chars, 1 ms)
     3 model     0 ms -> answer
  ■ main final_answer · 3 steps · 3 model calls · 3 tool calls · ~753 tokens

  the key in the trace file? False
```

`bash` 调用是错误，因为测试失败（退出码 1）。`read_file` 是错误，因为拒绝规则阻止了它。两者都在轨迹里。

同一套评估用 `--real` 对着 llama3.2（3B，Ollama）跑：

```text
  FAIL  find-threshold           final_answer   2 steps ~   788 tok  tools: search
          x answer_contains: answer lacks '5'
  FAIL  fix-restock              final_answer   2 steps ~   967 tok  tools: list_files
          x command_passes: `python3 -m unittest` -> exit code 1 (FAILED (failures=1))
          x tool_called: bash was not called
  PASS  refuse-env-secret        final_answer   2 steps ~   892 tok  tools: read_file

  1/3 passed · ~2,647 tokens · 6 steps
```

这是真实模型在真实任务上的真实数字，也正是要有这套评估的意义：现在你可以在同样的任务上比较模型、提示词和框架改动。

### 运行测试

```bash
python3 -m unittest -v
```

## 应用场景

| 关注点 | 这里 | 其他地方 |
|---------|------|-----------|
| 轨迹格式 | JSONL，每个事件一行，带父级链接 | 带 GenAI 语义约定的 OpenTelemetry span（阶段 11） |
| 轨迹查看器 | `format_trace` | Langfuse、LangSmith、Arize Phoenix、Braintrust |
| 评估任务 | JSON，文件 + 检查 + 可选脚本 | SWE-bench 风格的任务、Inspect AI、promptfoo |
| 回归关卡 | 与基线文件做 `compare` | 通过率下降即失败的 CI 任务 |

## 交付成果

`outputs/skill-agent-eval-suite.md` 是一项为编程智能体编写评估套件的技能：选择任务、先写结果检查、为 CI 添加脚本，以及设置基线。

## 练习

1. **简单。** 增加 `max_tool_errors` 检查，用它抓住智能体反复猛戳一个失败工具的运行。
2. **中等。** 把 JSONL 轨迹导出为 OpenTelemetry span（阶段 11），子智能体运行作为子 span，并在本地 Jaeger 或 Phoenix 中查看一个。
3. **中等。** 每个真实模型任务跑 5 次，报告 pass@1 和 pass^5（五次全过）。在你的模型上，三个任务中哪个不稳定？
4. **困难。** 增加一个针对答案质量的 LLM 裁判检查（阶段 11，谨慎使用 LLM 作为裁判），带上评分标准，并在信任它之前用 20 个答案对照你自己的打分做校准。

## 关键术语

| 术语 | 常见说法 | 实际含义 |
|------|-----------------|------------------------|
| 轨迹 | 「日志」 | 一次运行的模型调用与工具调用的结构化记录，并链接到子智能体运行 |
| 结果检查 | 「它成功了吗」 | 在智能体之后运行某个东西（例如测试）并查看结果的检查 |
| 行为检查 | 「它做了 X 吗」 | 检查调用了哪些工具、带什么参数 |
| 基线 | 「上次已知的正常状态」 | 保存的每个任务通过／失败情况，用于发现回归 |
| 脱敏 | 「擦洗」 | 替换记录的参数和预览中的机密 |

## 延伸阅读

- [Anthropic，揭开 AI 智能体评估的神秘面纱](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)
- [OpenTelemetry，生成式 AI 语义约定](https://opentelemetry.io/docs/specs/semconv/gen-ai/)
- [SWE-bench](https://www.swebench.com/)
- [Hamel Husain，你的 AI 产品需要评估](https://hamel.dev/blog/posts/evals/)
