# 展示工作过程：步骤视图

> 人们会信任一个可以被检查的智能体。像同事描述工作那样展示它的工作过程：它看了什么、改了什么、哪里出了问题，而原始细节只需点一下就能看到。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 14.01 · 为智能体构建流式 UI；阶段 11 · 轨迹评估；15.07 · 评估与追踪
**Time:** 约 40 分钟

## 学习目标

- 把工具调用的原始轨迹转换成步骤视图：通俗语言的条目、耗时和结果。
- 把重复的只读调用分组，把重试折叠进最终成功的那一行并附说明。
- 绝不隐藏重要内容：副作用有单独标注的行，失败保持可见。
- 同时在终端和 HTML 中渲染，并对所有不可信的轨迹文本做转义。

## 问题所在

原始轨迹准确但难以阅读：十三个 JSON 对象，带着转义过的正则表达式、以毫秒计的耗时和三次一模一样的 `bash` 调用。另一个极端是一句「完成 ✓」，它隐藏了用户唯一需要知道的事：智能体向团队频道发了一条消息。

人们使用步骤视图是为了回答两个问题：
- **它改了什么？** 在信任结果之前。
- **哪里出错了？** 当结果不对时。

一个好的视图能在几秒内回答这两个问题，并让人们想深入了解时能够进一步查看。

## 核心概念

### 压缩规则

| 规则 | 原因 |
|------|------|
| 每个工具一行通俗语言描述（「编辑了 inventory/stock.py」） | 用户读的是句子，不是 JSON |
| 把同一类连续成功的只读调用分组（「读取了 3 个文件」） | 读取很少是有趣的部分 |
| 把相同的重试折叠成一行并附说明（「失败 2 次，然后成功」） | 结果最重要，但不稳定的步骤仍要可见 |
| **绝不合并副作用**（编辑、命令、消息、支付） | 每一项都可能是用户需要检查或撤销的事 |
| **绝不把失败与成功合并** | 一组调用中间的失败读取，正是调试者需要的信息 |
| 子智能体作为带摘要的一行；其步骤嵌套在下面 | 顶层保持简短，细节依然存在 |
| 原始参数和输出放在「详情」后面 | 专家可以核验；其他人不会被信息淹没 |

### 不可信文本

轨迹中的工具输出、文件内容和消息都来自外部世界。未经转义就渲染成 HTML，一个包含 `<img src=x onerror=...>` 的文件就会在你的 UI 中执行脚本。每一次都要转义所有内容。

## 动手构建

```bash
cd code
python3 main.py
```

### 第 1 步：标签

```python
LABELS = {
    "search":   lambda a, o: (f"Searched for “{a['pattern']}”", o.splitlines()[0][:70]),
    "edit_file": lambda a, o: (f"Edited {a['path']}", f"− {a['old'].strip()}   + {a['new'].strip()}"),
    "bash":     lambda a, o: (f"Ran `{a['command']}`", o.strip().splitlines()[-1][:70]),
    ...
}
```

未知工具回退为「Called <tool>」。没有标签的 MCP 工具仍然能渲染。

### 第 2 步：折叠、分组、嵌套

`build_view` 只遍历轨迹一次：
1. 连续相同的调用合并为一行，并附重试说明。
2. 同一工具连续成功的只读调用合并为一个分组行。
3. 其余每个都单独成行，子智能体调用则递归到其子步骤。

### 第 3 步：渲染

文本渲染器用「● changed something」标记副作用。HTML 渲染器使用 `<details>`，因此每一行都能展开到其原始调用，并且每个字符串都经过 `html.escape`。

### 输出

```text
raw trace: 13 tool calls  ->  step view: 6 rows (3 that changed something)

 1. ✓ Searched for “def restock”  (12ms)
       inventory/stock.py:4: def restock(levels, item, qty)
 2. ✓ Asked the explorer subagent: Find the tests for restock and what they expect  (2.4s)
       tests/test_stock.py:8 expects restock({'apples': 3}, 'apples', 2) == {'apples': 5}
        1. ✓ Listed files matching test_*.py  (4ms)
              1 found
        2. ✓ Read tests/test_stock.py  (3ms)
        3. ✓ Searched for “restock\(”  (9ms)
              3 matches
 3. ✓ Read 3 files  (7ms)
       inventory/stock.py, inventory/__init__.py, HARNESS.md
 4. ✓ Edited inventory/stock.py  (5ms)  ● changed something
       − new[item] = qty   + new[item] = new.get(item, 0) + qty
 5. ✓ Ran `python3 -m unittest`  (60.6s)  ● changed something
       OK
       ⚠ failed 2×, then succeeded (error: timed out after 30s and was killed)
 6. ✓ Posted to #inventory-team  (180ms)  ● changed something
       Fixed restock(): it replaced stock instead of adding. <b>Tests pass.</
```

第 4 到 6 行是审阅者要检查的内容：diff、测试运行，以及一条发给其他人的消息。第 5 行还解释了时间花在哪里：两次测试运行超时后才有一次通过。在原始轨迹里，那只是三个看起来一模一样的 JSON 对象。

第 6 行里的 `<b>` 是消息本身的文本。在 HTML 视图中它作为文本显示，而不是被渲染成粗体，测试会检查消息中的 `<script>` 标签是否以转义形式输出。

### 运行测试

```bash
python3 -m unittest -v
```

## 应用场景

| 关注点 | 这里 | 其他地方 |
|--------|------|----------|
| 步骤列表 | `build_view` | 编程智能体展示可展开为 diff 和命令的工具步骤；聊天 UI 展示「思考了 N 秒」并在其下放步骤 |
| 实时更新 | 静态 | 把 14.01 的事件在到达时喂进同一个行模型 |
| 分组 | 规则 | 有些产品还用模型总结较长的阶段；保留原始行可用 |
| 转义 | `html.escape` | 你的 UI 框架默认转义。绝不要把轨迹文本传给 `innerHTML` |

## 交付成果

`outputs/skill-step-view-design.md` 是一项关于设计智能体步骤视图的技能：每个工具的标签、分组与折叠规则、绝不隐藏的内容、放在「详情」后面的内容，以及转义要求。

## 练习

1. **简单。** 为 `remember`、`recall` 和 MCP 工具添加标签（`mcp__server__tool` → 「Used <tool> from <server>」）。
2. **中等。** 让视图变成实时：消费 14.01 的事件流，在 `tool.started` 和 `tool.finished` 到达时更新行，包括「运行中…」状态。
3. **中等。** 在顶部加一个「改了什么」摘要：把所有副作用行放进一个列表，并链接到各自的详情。
4. **困难。** 请五个人根据原始轨迹回答「智能体改了什么？」和「为什么花了一分钟？」，然后再根据步骤视图回答。给他们计时，并记下他们仍然答错的地方。

## 关键术语

| 术语 | 常见说法 | 实际含义 |
|------|----------|----------|
| 步骤视图 | 「活动日志」 | 根据智能体轨迹构建的可读列表，展示它做了什么 |
| 副作用 | 「一个动作」 | 改变智能体外部世界的步骤：文件、消息、金钱 |
| 折叠 | 「合并重试」 | 把重复的相同调用显示为一行并附说明 |
| 渐进式披露 | 「点击看详情」 | 先给出简短摘要；原始数据藏在后面 |
| 不可信文本 | 「用户内容」 | 来自工具、文件或网络的任何内容；显示时一律转义 |

## 延伸阅读

- [Nielsen Norman Group，渐进式披露](https://www.nngroup.com/articles/progressive-disclosure/)
- [Google PAIR，People + AI 指南：可解释性与信任](https://pair.withgoogle.com/chapter/explainability-trust/)
- [OWASP，跨站脚本防护速查表](https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html)
- [微软，人机交互指南](https://www.microsoft.com/en-us/research/project/guidelines-for-human-ai-interaction/)
