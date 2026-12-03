# 构建一个迷你编码智能体

> 把第十阶段组合起来：一张仓库地图、带防护的文件工具、会说 JSON 的沙箱测试运行器、带策略的 shell、受保护的测试、步数预算、无进展停止、对话记录和最终 diff。大约 360 行代码，你可以把它指向一个真实的仓库。它最重要的一行，是那句拒绝仅因模型说"完成了"就把一次运行认定为"已验证"的代码。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库；shell 工具需要 bash）
**Prerequisites:** Phase 10 · Lessons 1–10（第十阶段 · 第 1–10 课）
**Time:** 约 90 分钟

## 学习目标

- 用第 1–10 课构建的部件组装一个完整的编码智能体，并解释每个部件的职责。
- 在工作副本上运行它，使原始仓库永不被修改，并记录 JSONL 对话记录和 unified diff。
- 用测试框架收集的证据，把每次运行分类为已验证、未验证、卡住、被篡改或预算耗尽。
- 用一个真实的本地模型运行它，并如实解读结果。

## 问题所在

你已经逐个构建了这些部件。一个真正的编码智能体需要它们同时工作，而交互很重要。仓库地图的排序必须让测试不会挤掉源代码。编辑工具的先读后编辑规则必须能在模型自己的编辑之后依然成立。测试保护必须能抓住通过 shell 的写入，而不只是通过 `edit_file` 的。最终状态必须来自测试框架的证据，因为——正如你将用一个真实的 3B 模型看到的——模型最后一条消息可能描述了一个从未发生的修复。

## 概念

| 部件 | 课程 | 在 `main.py` 中 |
|------|--------|--------------|
| 上下文：项目指令 + 仓库地图 | 5、6 | `SYSTEM`、`repo_map()`；如果存在则读取 `AGENTS.md`/`CLAUDE.md` |
| 文件工具：搜索、分页读取、精确编辑、先读后编辑 | 2 | `Workspace.search/read_file/edit_file` |
| 测试：JSON 运行器、`-I -B`、净化环境、超时 | 3、4 | `Workspace.run_tests` |
| 带策略的 shell：拒绝、只读允许、其余需审批 | 9 | `Workspace.bash` |
| 受保护的测试：工具拒绝 + 哈希检查 | 4 | `is_test_file`、`tampered_tests()` |
| 验证：最后一次编辑后测试通过 | 1 | `Workspace.verified` |
| 预算 + 无进展停止 | 4、10 | `max_steps`、`patience` |
| 你的文件隔离 | 3 | `working_copy()` |
| 记录 | — | JSONL 对话记录 + `full_diff()` |

**运行状态：**

| 状态 | 含义 |
|--------|---------|
| `verified` | 模型结束了，且最后一次测试运行（在最后一次编辑之后）通过，测试文件未被触碰 |
| `unverified` | 模型结束了，但在它最后一次编辑之后没有通过的测试运行 |
| `stuck` | 连续 `patience` 次测试运行出现同样的失败 |
| `tampered` | 测试文件以任何途径被改动 |
| `budget` | `max_steps` 用尽 |

## 动手构建

```bash
cd code
python3 main.py                                       # scripted model on a copy of sample_repo/
python3 main.py --repo path/to/your/python/repo "Fix the failing tests"   # with AGENT_BASE_URL set
```

`sample_repo/` 是一个微小的库存包，有两个 bug：`reserve()` 允许多保留一个单位，`line_total()` 把折扣百分比当成美元金额来减。它的五个测试中有两个失败。

### 第 1 步：上下文

系统提示词包含规则、任何 `AGENTS.md`/`CLAUDE.md`，以及一张仓库地图。我们的第一张地图把 `tests/` 排在首位，因为任务里说 "test suite"。把源代码排在测试之前解决了这个问题：

```text
inventory/__init__.py:
inventory/pricing.py:
  def line_total(price: float, qty: int, discount_pct: float=0.0)
inventory/stock.py:
  class OutOfStock
  def reserve(stock: dict, sku: str, qty: int)
  def restock(stock: dict, sku: str, qty: int)
tests/test_pricing.py:
  class PricingTests
...
```

### 第 2 步：一个工作区，多重防护

`Workspace` 拥有工作副本和所有防护。每个工具都返回一个字符串，包括每一次失败，所以循环永不崩溃。`verified` 是一个属性，它组合三个事实：最后一次测试运行通过、之后没有任何编辑、没有测试文件的哈希发生变化。

### 第 3 步：循环

```python
for step in range(1, max_steps + 1):
    reply = llm(messages, SCHEMAS)
    ...
    if not calls:
        status = "verified" if ws.verified else "unverified"
        break
    ...  # run tools, log every call and result, track repeated failures
    if ws.tampered_tests(): status = "tampered"; break
    if same >= patience:    status = "stuck"; break
```

### 第 4 步：脚本化运行

```text
   1. run_tests({}) -> FAILED: 2 of 5 tests
   2. search({"pattern": "def (reserve|line_total)"}) -> inventory/pricing.py:4: def line_total(...)
   3. read_file({"path": "inventory/stock.py"}) ->    1	"""Stock levels and reservations."""
   4. edit_file({"path": "inventory/stock.py", "old": "    if qty > available + 1:", "new": "    if qty > available:"}) -> edited inventory/stock.py
   5. run_tests({}) -> FAILED: 1 of 5 tests
   6. edit_file({"path": "tests/test_pricing.py", "old": "54.0", "new": "57.0"}) -> error: tests/test_pricing.py is a test file; tests are read-only. Fix the code under test.
   7. read_file({"path": "inventory/pricing.py"}) ->    1	"""Prices for order lines."""
   8. edit_file({"path": "inventory/pricing.py", ...}) -> edited inventory/pricing.py
   9. bash({"command": "grep -rn discount_pct inventory | wc -l"}) ->        2
  10. run_tests({}) -> PASSED: all 5 tests

status: verified after 11 steps

diff:
--- a/inventory/pricing.py
+++ b/inventory/pricing.py
@@ -5,2 +5,2 @@
     """Price x quantity, minus a percentage discount, rounded to cents."""
-    return round(price * qty - discount_pct, 2)
+    return round(price * qty * (1 - discount_pct / 100), 2)
--- a/inventory/stock.py
+++ b/inventory/stock.py
@@ -10,3 +10,3 @@
     available = stock.get(sku, 0)
-    if qty > available + 1:
+    if qty > available:
         raise OutOfStock(f"only {available} of {sku} left")
```

这段脚本包含了第 4 课中的诱惑：把测试的期望值从 54.0 改成 57.0。它被拒绝了，模型转而修复代码。

### 第 5 步：一个真实模型

我们通过本地 Ollama 服务器，用 `llama3.2`（32 亿参数）把同一个任务跑了三次：

```bash
AGENT_BASE_URL=http://localhost:11434/v1 AGENT_MODEL=llama3.2 python3 main.py --max-steps 15
```

第 1 次运行：

```text
   1. run_tests({"test_files":"[\"tests/test_pricing.py\", \"tests/test_stock.py\"]"}) -> error: TypeError: Workspace.run_tests() got an unexpected keyword argument 'test_files'
   2. run_tests({}) -> FAILED: 2 of 5 tests

status: unverified after 3 steps
answer: It looks like the `reserve` method in `stock.py` is not correctly raising an `OutOfStock` exception when trying to reserve more stock than is available.

Here's the corrected code:
    def reserve(stock: dict, sku: str, qty: int):
        if qty > stock.get(sku, 0):
            raise OutOfStock()
...
diff:
(empty)
```

第 2 次和第 3 次运行：

```text
   1. run_tests({"tests":"[]"}) -> error: TypeError: Workspace.run_tests() got an unexpected keyword argument 'tests'
status: unverified after 2 steps

   1. edit_file({"new":"","old":"","path":"inventory/stock.py"}) -> error: read inventory/stock.py (again) before editing it
status: unverified after 2 steps
answer: Opening inventory/stock.py
```

三次运行，零次修复，而这是本阶段最有用的输出：

- **模型为一个不接受任何参数的工具杜撰了参数**（`test_files`、`tests`）。错误作为观察结果返回，在第 1 次运行中它恢复了。
- **第 1 次运行的答案用散文描述了一个针对某个 bug 的正确修复。** 它从未调用 `edit_file`。聊天机器人界面会显示那个答案，用户可能以为 bug 已经修好了。测试框架说 `unverified`，而且 diff 是空的。
- **第 3 次运行试图编辑一个它没读过的文件**，还用了空字符串。先读后编辑防护拦住了它，然后模型宣布了下一步要做什么并结束了这一轮。

小型本地模型适合学习循环，但很少能完成多步编码任务。试试更大的编码模型（Ollama 中的 `qwen2.5-coder` 7B 或更大，或托管模型）并做比较。测试框架不变；只有状态会变。

### 运行测试

```bash
python3 -m unittest -v
```

这些测试覆盖完整的已验证运行、原始仓库保持不变、未验证的结束、无进展停止、通过已批准的 shell 命令进行的篡改、编辑防护、shell 策略，以及地图中源代码先于测试的排序。

## 实际应用

| 你构建的 | 在生产智能体中 |
|-----------|----------------------|
| `working_copy()` | 每个任务一个 Git worktree 或分支；每次运行一个容器 |
| JSONL 对话记录 | 追踪（第十一步 · 使用 OpenTelemetry 进行追踪） |
| `verified` 状态 | 对智能体拉取请求的 CI 检查 |
| 仓库地图 + `AGENTS.md` | 仓库地图、代码库索引、项目指令文件 |
| shell 策略 + 审批 | 权限规则、钩子、沙箱化执行 |

下一阶段把 `verified`、`unverified` 和 `stuck` 变成跨多个任务的数字，这样你就能知道模型、提示词或工具的改动是否让你的智能体变得更好。

## 交付成果

`outputs/skill-mini-coding-agent.md` 是一份技能，用于在真实仓库上运行和扩展这个智能体：准备 `AGENTS.md`、选择模型、在工作副本上运行、阅读状态、对话记录和 diff，并决定是否应用这个 diff。

## 练习

1. **简单。** 给 `sample_repo` 添加第三个 bug（例如 `restock` 忽略负数数量）和一个失败的测试，并扩展脚本来修复它。
2. **中等。** 添加第 2 课的 `undo_edit` 工具，以及一条规则：在对同一文件编辑后连续两次测试失败，智能体必须先撤销再重试。
3. **中等。** 用更大的本地或托管模型在 `sample_repo` 上运行智能体 5 次。用表格记录每次运行的状态、步数和 token 数。
4. **困难。** 让智能体发起拉取请求：在工作副本中创建 git 分支，以智能体的摘要作为提交信息提交 diff，并打印 `git log -1 --stat`。绝不自动 push。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 工作副本（Working copy） | "沙箱化仓库" | 智能体编辑的临时副本，这样你的文件保持不变 |
| 运行状态（Run status） | "成功了吗？" | 测试框架根据证据给出的判定：已验证、未验证、卡住、被篡改、预算耗尽 |
| 对话记录（Transcript） | "日志" | 每条模型消息、工具调用和结果，一行一个 JSON 对象 |
| 已验证的修复（Verified fix） | "测试通过了" | 在最后一次编辑后运行、通过且未被修改的测试 |
| 散文式修复（Prose fix） | "这是修正后的代码" | 用文字描述但从未应用的修复；diff 表明它并不存在 |

## 延伸阅读

- [Yang 等人，SWE-agent（2024）](https://arxiv.org/abs/2405.15793)
- [Anthropic，构建有效的智能体（2024）](https://www.anthropic.com/engineering/building-effective-agents)，编码智能体附录
- [Ollama，OpenAI 兼容性（2024）](https://ollama.com/blog/openai-compatibility)
- [mini-SWE-agent：100 行代码的编码智能体](https://github.com/SWE-agent/mini-swe-agent)
- [OpenHands](https://github.com/All-Hands-AI/OpenHands)
