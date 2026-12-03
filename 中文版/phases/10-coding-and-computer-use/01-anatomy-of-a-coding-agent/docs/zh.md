# 编码智能体的解剖

> 编码智能体就是第三阶段（Phase 3）的循环加上一套特定的工具箱：四处查看、读取、编辑、运行。让它值得信赖的是最后一步。"完成"意味着在最后一次编辑之后测试运行通过，并且由你的代码来核验，而不是由模型声称。你会遇到的每一个编码智能体，从 Claude Code 到 SWE-agent，都由这六个部分组成。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** Phase 3 · The agent loop in 120 lines（120 行代码实现智能体循环）；Phase 2 · Human approval gates（人工审批关卡）；Phase 9 · Claude Agent SDK
**Time:** 约 45 分钟

## 学习目标

- 说出编码智能体的六个组成部分，并能在大约 150 行代码中指出每一部分。
- 构建一个最小智能体：复现失败的测试、读取代码、经审批后编辑，然后重新运行测试。
- 用代码验证完成状态：在最后一次编辑*之后*测试运行通过，而不是模型说"完成了"。
- 将每个部分映射到真实编码智能体的实现方式。

## 问题所在

你让一个智能体修复失败的测试。它读取文件、做了一处编辑，然后说"修好了！现在所有测试都应该通过了。"你合并了代码。测试并没有通过。智能体根本没运行测试，或者它在最后一次编辑之前就运行了。

"应该通过"（Should pass）是编码智能体中最昂贵的短语。模型非常擅长流利地描述成功。把编码智能体与一个带代码腔的聊天机器人区分开的唯一因素，是它会**检查**，并且由测试框架（harness）而非模型来决定这次检查是否算数。

## 概念

![模型位于循环之中，周围是工具、上下文、权限与验证；三次运行展示了验证规则：只有最后一次编辑之后的测试才算数](assets/coding-agent.svg)

| # | 部分 | 职责 | 在 `main.py` 中 | 后续课程 |
|---|------|-----|--------------|--------------|
| 1 | 模型（Model） | 决定下一步动作 | `llm(messages, SCHEMAS)` | — |
| 2 | 工具（Tools） | 探索、读取、编辑、运行 | `list_files`, `read_file`, `edit_file`, `run_tests` | 2、3、9 |
| 3 | 循环（Loop） | 行动、观察、重复，带步数预算 | `run(..., max_steps=12)` | 4、10 |
| 4 | 上下文（Context） | 模型对仓库和规则的了解 | `SYSTEM` 带文件列表 | 5、6 |
| 5 | 权限（Permissions） | 哪些动作需要人类参与 | `approve("edit", ...)` | 3、9 |
| 6 | 验证（Verification） | 任务完成的证据 | 最后一次编辑后最近的测试运行通过 | 4 |

**验证规则：** 每一次编辑都会使之前的测试结果失效。只有当最近一次 `run_tests` 发生在最近一次成功编辑*之后*并报告 PASSED（通过）时，这次运行才算得到验证。

## 动手构建

```bash
cd code
python3 main.py
```

`make_repo()` 会把一个三文件的仓库写入临时目录。`stats.py` 里有一个 bug：`mean()` 用 `len(xs) - 1` 作除数。

### 第 1 步：带牢笼的工具

```python
def _path(self, rel):
    p = (self.root / rel).resolve()
    if self.root.resolve() not in (p, *p.parents):
        raise PermissionError(f"{rel} is outside the repo")
    return p
```

`read_file` 会添加行号，这样模型就能提到"第 3 行"。`edit_file` 只替换 `old` 恰好出现的一次，否则拒绝执行（第 2 课会解释原因）。`run_tests` 返回 PASSED 或 FAILED，外加输出的最后几行。

### 第 2 步：权限放在工具里，而不是提示词里

```python
if not self.approve("edit", f"{path}: {old!r} -> {new!r}"):
    return "error: the user declined this edit"
```

提示词只是请求模型守规矩。审批检查才*迫使*它守规矩。被拒绝的编辑会变成一条观察结果，这样模型可以尝试别的做法或进行解释。

### 第 3 步：循环跟踪验证状态

```python
if name == "edit_file" and out.startswith("edited"):
    last_tests = ""                              # an edit invalidates earlier test results
if name == "run_tests":
    last_tests = out
...
verified = last_tests.startswith("PASSED")
```

### 第 4 步：运行它

```text
  [approve edit] stats.py: '(len(xs) - 1)' -> 'len(xs)' -> yes

  6 verification               run_tests()
                               -> FAILED
  2 tools/read                 read_file(path='stats.py')
                               ->   1| def mean(xs):
  5 permission + 2 tools/edit  edit_file(path='stats.py', old='(len(xs) - 1)', new='len(xs)')
                               -> edited stats.py
  6 verification               run_tests()
                               -> PASSED

answer: Fixed mean(): it divided by len(xs) - 1. Tests pass.
verified by a passing test run after the last edit: True · steps: 5
```

这个脚本化的模型先运行测试，在触碰代码之前就复现了 bug。优秀的人类工程师也是这么做的。

### 运行测试

```bash
python3 -m unittest -v
```

其中一个测试让模型先编辑然后不运行测试就宣布胜利。答案写着"修好了！"，但 `verified` 是 `False`。另一个测试让模型在测试通过后再编辑 README，这同样使 `verified` 为 `False`。

## 实际应用

| 部分 | Claude Code / Agent SDK | Aider | SWE-agent / OpenHands |
|------|-------------------------|-------|-----------------------|
| 工具 | Read、Edit、Write、Glob、Grep、Bash | 应用到文件的编辑格式 | 定制的智能体—计算机接口：查看器、搜索、编辑命令 |
| 上下文 | CLAUDE.md、按需读取文件、压缩（compaction） | 关键符号的仓库地图 | 文件查看窗口、搜索结果 |
| 权限 | 权限模式、允许规则、钩子（hooks） | 应用或运行前询问 | 在沙箱内运行 |
| 验证 | 被要求时通过 Bash 运行测试；钩子可强制验证 | 编辑后可选的 lint/测试 | 针对特定任务的测试运行 |

这六个部分始终存在。区别在于每个工具把其中多少内置了进来，以及把多少留给了你的提示词。

## 交付成果

`outputs/skill-coding-agent-anatomy.md` 是一份用于审查编码智能体配置的技能：找出六个部分中的每一个，检查验证是否在代码中强制执行，并列出缺口，例如没有路径牢笼、没有步数预算，或者编辑未经审批。

## 练习

1. **简单。** 添加一个 `grep` 工具，并修改脚本，让它在读取文件前先查找 `mean`。
2. **中等。** 当模型在没有验证的情况下作答时，让 `run()` 拒绝结束（返回一条观察结果"Run the tests first"），最多两次。
3. **中等。** 把 `main.py` 指向一个本地编码模型。它在编辑前运行测试的频率如何？编辑后呢？
4. **困难。** 在另一个文件中添加第二个 bug。用真实模型测量 10 次运行中的步数、token 数和验证情况。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 编码智能体（Coding agent） | "会写代码的 AI" | 在仓库中对探索/读取/编辑/运行工具的工具循环 |
| 验证（Verification） | "测试通过了" | 由测试框架核验的、在最后一次编辑之后收集的、表明改动有效的证据 |
| 路径牢笼（Path jail） | "沙箱化的文件访问" | 拒绝任何解析到仓库根目录之外的路径 |
| 先复现（Reproduce first） | "运行失败的测试" | 在改代码前确认 bug，这样修复也能被确认 |
| 智能体—计算机接口（Agent-computer interface） | "给智能体的工具" | 为模型操作计算机而设计的命令与输出格式 |

## 延伸阅读

- [Yang 等人，SWE-agent：智能体—计算机接口实现自动化软件工程（2024）](https://arxiv.org/abs/2405.15793)
- [Anthropic，Claude Code 智能体编码最佳实践（2025）](https://www.anthropic.com/engineering/claude-code-best-practices)
- [Aider 文档](https://aider.chat/docs/)
- [OpenHands](https://github.com/All-Hands-AI/OpenHands)
- [Jimenez 等人，SWE-bench（2023）](https://arxiv.org/abs/2310.06770)
