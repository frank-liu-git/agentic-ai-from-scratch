# 文件读取、编辑与搜索工具

> 模型看不到你的编辑器。它拥有的只是你的工具打印出来的内容。好的文件工具会给长文件加上行号分页，限制搜索结果数量并说明隐藏了多少条，通过精确且唯一的匹配进行编辑，拒绝编辑模型没读过（或之后发生过变化）的文件，并把每一次失败都变成一条告诉模型下一步该怎么做的消息。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** Phase 10 · Anatomy of a coding agent（编码智能体的解剖）；Phase 2 · Designing tools models can use（设计模型可用的工具）；Phase 2 · Tool results that fit the context（适配上下文的工具结果）
**Time:** 约 55 分钟

## 学习目标

- 实现带行号、分页、长行截断和二进制检测的 `read_file`。
- 实现能跳过 vendored 目录、限制结果数量并报告隐藏了多少条的 `search`。
- 实现精确匹配的 `edit_file`，包含唯一性检查、先读后编辑的保护、diff 和撤销。
- 写出能告诉模型下一步动作的失败消息，并认识短 `old` 这个陷阱。

## 问题所在

给模型一个 `open(path).read()` 和 `path.write_text(content)`，看看会发生什么。它把一个 4000 行的文件读进上下文，然后忘了开头部分。它为了改一行而重写整个文件，还丢掉了一个它从没见过的函数。它在另一个进程改动了 `config.py` 之后编辑该文件，悄无声息地把那个改动回滚了。它搜索 `get(`，结果被 `node_modules` 里的 3000 个匹配淹没。

这些都不是模型的失败，而是工具设计的失败。模型能有多谨慎，完全取决于工具允许多谨慎。

## 概念

| 工具 | 设计选择 | 原因 |
|------|---------|------|
| `read_file` | 行号、`offset` + `limit`（最多 400 行）、"还有 N 行，用 offset=… 继续调用" | 模型可以引用行号并分页，而不是淹没自己的上下文 |
| | 超过 300 字符的行被截断；拒绝二进制文件 | 压缩过的 JS 和图片会浪费数千 token |
| `search` | 正则、glob 过滤、跳过 `.git`、`node_modules`、`__pycache__`… | vendored 代码是噪音 |
| | 最多 30 条命中，然后显示"… 还有 N 个匹配。请缩小模式" | 模型会知道自己的搜索范围太宽 |
| `edit_file` | 替换必须唯一的精确字符串（或 `replace_all`） | 编辑小而可审查；不做整文件重写 |
| | 除非文件被读过且之后未变，否则拒绝编辑 | 防止基于过期或臆想的内容做编辑 |
| | 返回 unified diff | 模型和人类都能准确看到改了什么 |
| `create_file` | 除非明确要求，否则拒绝覆盖 | 防止意外覆盖 |
| `undo_edit` | 按文件保留历史版本 | 编辑出错时低成本恢复 |

**失败消息就是指令。** 对比一下：

| 差 | 好 |
|-----|------|
| `not found` | ``error: `old` was not found in shop/pricing.py. Line 1 matches if you ignore indentation: 'def calc_total(items):'. Copy whitespace exactly.`` |
| `ambiguous` | ``error: `old` appears 2 times in shop/cart.py (lines 1, 5). Include more surrounding lines to make it unique, or pass replace_all=true.`` |
| `no such file` | `error: shop/carts.py does not exist. Did you mean: shop/cart.py?` |

## 动手构建

```bash
cd code
python3 main.py
```

这个演示重放一段脚本化会话，在一个小包里把 `calc_total` 改名为 `order_total`，过程中会触发每一道防护。

### 第 1 步：分页读取

```python
chunk = lines[offset - 1: offset - 1 + limit]
out = [f"{i:>5}\t{line[:MAX_LINE]}{' …[line truncated]' if len(line) > MAX_LINE else ''}" for i, line in ...]
if end < len(lines):
    out.append(f"… {len(lines) - end} more lines. Call read_file with offset={end + 1} to continue.")
```

读取还会记录文件的哈希，`edit_file` 会检查它。

### 第 2 步：先读后编辑的防护

```python
if path not in self.seen:
    return f"error: read {path} before editing it."
if self.seen[path] != _digest(text):
    return f"error: {path} changed since you last read it. Read it again before editing."
```

Claude Code 的 `Edit` 工具强制执行同样的两条规则。它们阻止模型凭记忆或基于过期视图做编辑。

### 第 3 步：唯一匹配，并给出提示

当 `old` 找不到时，`_hint` 会检查忽略缩进后是否匹配，然后用 `difflib` 寻找最接近的行。当匹配多于一次时，错误会列出行号。

### 第 4 步：运行它

```text
> search(pattern='calc_total\\(')
  shop/cart.py:5: total = calc_total(cart)
  shop/pricing.py:1: def calc_total(items):
  shop/report.py:5: return [calc_total(o) for o in orders]

> edit_file(path='shop/cart.py', old='calc_total(cart)', new='order_total(cart)')
  error: read shop/cart.py before editing it.

> edit_file(path='shop/cart.py', old='calc_total', new='order_total')
  error: `old` appears 2 times in shop/cart.py (lines 1, 5). Include more surrounding lines to make it unique, or pass replace_all=true.

> edit_file(path='shop/cart.py', old='calc_total', new='order_total', replace_all=True)
  edited shop/cart.py (2 replacement(s))
  --- a/shop/cart.py
  +++ b/shop/cart.py
  @@ -1,2 +1,2 @@
  -from shop.pricing import calc_total
  +from shop.pricing import order_total
  ...

> edit_file(path='shop/pricing.py', old='def calc_total(items):\n  return', new='def order_total(items):\n    return')
  error: `old` was not found in shop/pricing.py. Line 1 matches if you ignore indentation: 'def calc_total(items):'. Copy whitespace exactly.

> search(pattern='calc_total')
  no matches for 'calc_total' in *
```

（输出经过删减；运行代码可查看完整会话。）最后一次搜索确认了改名成功，而同样包含 `calc_total` 的 `node_modules/lib/index.js` 被正确跳过、原封未动。

### 第 5 步：我们写测试时踩过的一个坑

我们的第一个测试用 `old="  return sum"`（两个空格），预期得到"not found"。结果编辑**成功**了：两个空格加上 `return sum` 是真实行中四个空格加上 `return sum` 的子串。结果是 `  return 0(i['price'] …`，缩进乱了，代码也坏了。精确匹配并不能防住太短的 `old`。好的习惯——对模型，也对你给它们的提示词——包括：

- 在 `old` 中包含整行，从该行的第一个字符开始。
- 当文本很常见时，把上或下一行上下文也包含进去。
- 阅读工具响应中的 diff。

### 运行测试

```bash
python3 -m unittest -v
```

## 实际应用

| 智能体 | 读取 | 搜索 | 编辑 |
|-------|------|--------|------|
| Claude Code | `Read` 带行号、offset/limit | `Grep`（ripgrep）、`Glob` | `Edit` 精确唯一替换、`replace_all`；必须先读 |
| SWE-agent | 带滚动命令的窗口化文件查看器 | `search_dir`、`search_file`、`find_file` | 编辑行区间，带 linter 检查 |
| Aider | 整个文件加入聊天 | 仓库地图（第 5 课） | 搜索/替换块或 unified diff |
| OpenAI Codex CLI | shell 命令 | shell（`rg`） | 用补丁格式的 `apply_patch` |

存在两种宽泛的编辑风格：**精确替换**（本课、Claude Code）和 **patch/diff 格式**（Aider 的 diff、Codex 的 `apply_patch`）。两者都需要同样的防护：目标文本必须精确且唯一地匹配，失败时必须说明原因。

## 交付成果

`outputs/skill-file-tool-design.md` 是一份清单，用于为智能体设计或审查文件工具：分页、带计数的上限、跳过列表、精确且唯一的编辑、先读后编辑、diff、撤销，以及点明下一步动作的失败消息。

## 练习

1. **简单。** 给 `search` 添加一个 `context` 参数，显示每个命中周围 N 行。
2. **中等。** 添加一种 `view_range` 编辑模式：用新文本替换第 10–14 行。它需要精确替换所不需要的什么防护？（提示：行号必须来自一次新鲜的读取。）
3. **中等。** 每次编辑 `.py` 文件后，运行 `python -m py_compile` 并把结果附加到工具输出中。做一次破坏语法的编辑，看看消息长什么样。
4. **困难。** 实现支持模糊上下文匹配的 unified diff `apply_patch`。在来自真实模型的 20 次编辑中，比较它与精确替换的失败率。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 分页（Paging） | "读取更多" | 返回文件的一个切片，以及获取下一个切片的方法 |
| 精确替换（Exact replace） | "str_replace" | 通过替换一个必须恰好出现一次的字面字符串来编辑 |
| 先读后编辑（Read-before-edit） | "过期编辑保护" | 拒绝编辑未读过的文件，或读过后发生变化的文件 |
| 结果上限（Result cap） | "截断" | 显示前 N 条结果，并说明隐藏了多少条 |
| 跳过列表（Skip list） | "忽略模式" | 搜索永不进入的目录：版本控制、依赖、构建产物 |
| 可执行的错误（Actionable error） | "有用的失败" | 告诉模型下一步该做什么的错误 |

## 延伸阅读

- [Anthropic，文本编辑器工具](https://docs.claude.com/en/docs/agents-and-tools/tool-use/text-editor-tool)
- [Yang 等人，SWE-agent：智能体—计算机接口（2024）](https://arxiv.org/abs/2405.15793)，关于文件查看器与编辑器设计的章节
- [Aider：编辑格式](https://aider.chat/docs/more/edit-formats.html)
- [ripgrep：它如何决定搜索什么](https://github.com/BurntSushi/ripgrep/blob/master/GUIDE.md)
