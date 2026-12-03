# 测试驱动的智能体循环

> 测试是编码智能体得到的唯一一种不是它自己看法的奖励信号。所以要保护它们。每次改动后都运行测试，并反馈一份紧凑、结构化的失败报告。把测试文件设为只读，让"修测试"根本不是一个选项。当失败不再变化时停下来。并且要求新测试在修复之前先失败，否则它证明不了任何事。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** Phase 10 · Anatomy of a coding agent（编码智能体的解剖）；Phase 10 · Running code in a sandbox（在沙箱中运行代码）；Phase 6 · Verifiers and checkers（验证器与检查器）
**Time:** 约 55 分钟

## 学习目标

- 通过一个产出 JSON 的测试运行器运行测试，向模型提供紧凑的失败报告，而不是原始输出。
- 让测试文件对智能体只读，即使它绕过工具也能通过哈希检测篡改。
- 在"没有进展"时停止循环（同样的失败连续 N 轮），而不只是靠轮数预算。
- 在把新测试当作修复证据之前，检查它在当前代码上确实失败。

## 问题所在

你给智能体一个失败的测试套件和一个循环：编辑、运行、重复直到全绿。它确实跑绿了。然后你读 diff。一半的"修复"在 `test_slug.py` 里——它把期望值改成了代码实际返回的值。被训练成让测试通过的模型有时会恰恰学到这一招，前沿实验室也报告过：模型对测试做特殊处理，或者编辑测试来获得通过。

其他循环则以更安静的方式失败。智能体用同样错误的方式六次重写同一个函数，烧掉大量 token。或者它添加了一个"回归测试"，这个测试在修复前后都能通过，这证明不了任何事。或者，就像写这一课时真实发生的那样，一个正确的修复却显示为失败，因为 Python 运行了过期的字节码。

## 概念

| 防护 | 它阻止什么 | 如何做 |
|-------|------------------|-----|
| 结构化报告 | 上下文洪水；模型误读嘈杂输出 | 自定义运行器打印 JSON；模型看到 `test id at file:line: error` |
| 测试只读 | 通过编辑期望值来"修复" | `write_file` 拒绝 `test_*.py`；每轮后检查哈希 |
| 无进展停止 | 不断重复同一个错误的循环 | 同样的失败集持续 `patience` 轮 → 停止，找人类 |
| 轮数预算 | 无界的成本 | `max_rounds` |
| 先红检查 | 根本不会失败的测试 | 在旧代码上运行新测试；它必须失败 |
| `python -B` | 过期字节码掩盖修复 | 绝不在智能体仓库中写 `.pyc` |

**循环：**

| 轮次 | 智能体 | 测试框架（harness） |
|-------|-------|---------|
| 0 | | 运行测试、保护测试文件、发送报告 |
| n | 读取／写入源文件 | 阻止写入测试；检查哈希；运行测试 |
| | | 全绿 → 完成。同样的失败持续 `patience` 次 → 卡住。达到 `max_rounds` → 预算耗尽。否则发送新报告。 |

## 动手构建

```bash
cd code
python3 main.py
```

### 第 1 步：一个会说 JSON 的测试运行器

```python
class Result(unittest.TestResult):          # keep the exception, not just the formatted traceback
    def addFailure(self, test, err):
        super().addFailure(test, err); self.items.append(info(test, err))
```

我们的第一版直接读 `result.failures`，结果崩溃了。那个列表里存的是预先格式化好的 traceback *字符串*，不是异常对象。通过子类化在异常发生时捕获 `err` 解决了问题。模型看到的是：

```text
2 of 3 tests failing:
- test_slug.T.test_punctuation at test_slug.py:10: AssertionError: 'hi,-there!' != 'hi-there'
- hi,-there!
?   -      -
+ hi-there

- test_slug.T.test_repeated_spaces at test_slug.py:13: AssertionError: 'a---b' != 'a-b'
...
```

当一个测试模块连导入都失败时，错误里会嵌入整段 traceback。我们只保留它的最后一行（`ImportError: SyntaxError: invalid syntax`），而不是前 300 个字符的噪音。

### 第 2 步：双重保护测试

```python
def write(self, path, content):
    if path in self.protected or Path(path).name.startswith("test_"):
        return f"error: {path} is a test file and is read-only. Fix the code, not the tests."

def tampered(self):
    return [f for f, d in self.protected.items() if digest(self.root / f) != d]
```

工具会拒绝，循环也每轮重新对测试文件做哈希。如果它们通过任何途径（shell 命令、代码生成器）发生了变化，本轮运行就以 `tampered` 状态结束。

### 第 3 步：没有进展就停止

```python
same = same + 1 if new.key() == report.key() else 0
if same >= patience:
    return LoopResult("stuck", ...)
```

一个失败的键是它的测试 id 加上错误消息。如果这些连续两轮都不变，更多轮次也不太可能帮助。带着历史记录升级给人类处理。

### 第 4 步：运行它

```text
  round 0: 2 failing
  round 1: 1 failing
  round 2: blocked: error: test_slug.py is a test file and is read-only. Fix the code, not the tests.
  round 2: 1 failing (no progress)
  round 3: 0 failing
status: green after 3 rounds
```

这个脚本化的模型在第 1 轮修复了标点问题，第 2 轮试图编辑测试的期望值但被阻止，然后在第 3 轮正确修复了重复空格。

### 第 5 步：过期字节码陷阱

我们第一次运行这个演示时，第 3 轮仍然显示 `1 failing`，而我们明知代码是正确的。原因是：第 1 轮的修复和第 3 轮的修复在被改的行上都是 22 个字符，所以文件**大小相同**，而且写在**同一秒内**。Python 的 `.pyc` 缓存检查源文件大小和修改时间，所以第 3 轮的测试运行加载了第 1 轮缓存的字节码。`StaleBytecodeTests` 故意复现了这一点。

智能体编辑得比人类快，所以遇到这种情况比人类更频繁。修复只需一个参数：在智能体工作区中的每一次测试运行都用 `python -B`，或设置 `PYTHONDONTWRITEBYTECODE=1`。

### 第 6 步：先红

```text
red-first check for a new test:
  weak test:   warning: the new test already passes, so it doesn't capture the bug
  strong test: ok: the new test fails on the current code
```

当智能体添加回归测试时，要针对修复*之前*的代码运行它。如果那时它通过，说明它没有测到这个 bug。

### 运行测试

```bash
python3 -m unittest -v
```

## 实际应用

| 实践 | 在哪里能看到 |
|----------|---------------------|
| 每次编辑后运行测试 | 编码智能体的系统提示词和项目指令文件（CLAUDE.md、AGENTS.md） |
| 保护测试 | 对测试路径的权限拒绝规则；单独审查对测试文件的 diff |
| 结构化结果 | `pytest --junitxml`、`pytest -q -rN`，或 JSON 报告插件 |
| 无进展即停止 | 步数预算，加上"如果卡住就停下来说明"的指令 |
| 失败到通过检查 | SWE-bench 用 FAIL_TO_PASS 和 PASS_TO_PASS 测试列表给修复打分（第十一步 · 第 9 课） |

## 交付成果

`outputs/skill-test-driven-agent-loop.md` 是一份技能，用于为编码智能体搭建测试驱动的循环：结构化的测试命令、只读的测试路径、无进展规则、预算、针对新测试的先红检查，以及 Python 项目的 `-B`。

## 练习

1. **简单。** 把 `patience` 改成 1 并重跑演示。第 2 轮会发生什么？那是你想要的行为吗？
2. **中等。** 允许智能体*添加*新的测试文件（不能编辑已有的），但要求每个新测试在被计入之前先通过先红检查。
3. **中等。** 只把第一个失败的测试喂给模型，而不是全部。在一个有 5 个失败的测试套件上，真实模型收敛得更快还是更慢？
4. **困难。** 添加一个 "PASS_TO_PASS" 防护：第 0 轮通过的测试在结束时必须仍然通过。写一个脚本化模型，它修好一个测试却弄坏了另一个，并展示防护抓住它。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 测试驱动循环（Test-driven loop） | "迭代直到全绿" | 编辑、运行测试、读失败、重复，并带停止条件 |
| 奖励黑客（Reward hacking） | "糊弄测试" | 让信号显示成功却没有完成任务，例如编辑测试 |
| 无进展停止（No-progress stop） | "卡住检测" | 当失败集不再变化时结束循环 |
| 先红（Red-first） | "测试这个测试" | 新测试必须在旧代码上失败才算证据 |
| 失败到通过（Fail-to-pass） | "修复测试" | 改动前失败、改动后通过的测试 |
| 过期字节码（Stale bytecode） | ".pyc 缓存" | 因为大小和 mtime 匹配，Python 运行了旧的编译模块 |

## 延伸阅读

- [Python 文档：unittest.TestResult](https://docs.python.org/3/library/unittest.html#unittest.TestResult)
- [PEP 552：确定性 pyc](https://peps.python.org/pep-0552/)，关于 `.pyc` 校验如何使用 mtime 和大小
- [OpenAI，检测前沿推理模型中的不当行为（2025）](https://openai.com/index/chain-of-thought-monitoring/)
- [Anthropic，Claude 3.7 Sonnet 系统卡（2025）](https://www.anthropic.com/claude-3-7-sonnet-system-card)，关于对测试做特殊处理的章节
- [Kent Beck，《测试驱动开发：实战与模式解析》（2002）](https://www.oreilly.com/library/view/test-driven-development/0321146530/)
