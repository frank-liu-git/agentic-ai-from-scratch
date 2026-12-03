# 仓库地图与上下文

> 编码智能体读不完整个仓库，也无法搜索它不知道存在的东西。仓库地图同时解决这两个问题：用几百个 token 给出对当前任务最重要的文件的签名（而不是函数体）。构建方法是：解析代码，把"使用"链接到"定义"，用偏向任务词汇的 PageRank 排序，并在 token 预算处停下。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** Phase 10 · File read, edit & search tools（文件读取、编辑与搜索工具）；Phase 4 · Context is the program（上下文即程序）；Phase 5 · Graph-based retrieval（基于图的检索）
**Time:** 约 50 分钟

## 学习目标

- 用 `ast` 从 Python 文件中提取定义（带签名）和引用。
- 构建"使用 → 定义"图，并用个性化 PageRank 给文件排序。
- 渲染一份适配 token 预算的地图，最相关的文件排在前面。
- 解释词汇重叠个性化在哪里失效，以及真实工具改用什么办法。

## 问题所在

"修复折扣在税费之后才被应用的问题。"智能体搜索 `discount`，在 `pricing.py` 中找到 `apply_discount`，编辑它，bug 依然存在。bug 出在 `checkout.py` 中的*调用顺序*，而这个文件从未以智能体搜索的方式提到 "discount" 这个词。又或者智能体逐个读了 40 个文件来找方向，在写出一行代码之前就用掉了三分之一的上下文。

智能体缺少的是一份目录：什么定义在哪里，谁调用谁，以及其中哪些对当前任务重要。人类花几周时间在脑海里建立这个认知。仓库地图在几毫秒内就能建好。

## 概念

| 步骤 | 做什么 | 为什么 |
|------|---------|------|
| 解析（Parse） | 每个文件用 `ast`：顶层函数、类、方法 → 签名；每个 `Name`/`Attribute` → 引用 | 签名说明什么是可调用的，而无需付出函数体的成本 |
| 链接（Link） | 文件 A 引用了文件 B 定义的名字 → 边 A → B | 捕捉"什么依赖什么" |
| 个性化（Personalise） | 路径或定义与任务共享词汇的文件获得更高的初始权重 | 同一个仓库针对不同任务需要不同的地图 |
| 排序（Rank） | PageRank：分数沿着边流向被大量使用的定义 | 中心代码（模型、工具）和任务相关代码浮上来 |
| 渲染（Render） | 排名最高文件的签名，直到预算用完 | 可预测、有界的上下文成本 |

**一句话讲清 PageRank：** 每一轮，每个文件把自己 85% 的分数传给它所使用的文件（按使用频率分配），另有 15% 来自任务偏置。大约 40 轮后，分数稳定下来。

## 动手构建

```bash
cd code
python3 main.py
python3 main.py --repo path/to/python/project --task "fix login timeout" --budget 800
```

### 第 1 步：签名，而不是函数体

```python
def signature(node, prefix=""):
    if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
        args = ast.unparse(node.args)
        ret = f" -> {ast.unparse(node.returns)}" if node.returns else ""
        return f"{prefix}def {node.name}({args}){ret}"
```

`ast.unparse` 把解析后的参数转回源文本，包括默认值和注解。无法解析的文件会被跳过，而不是让地图生成崩溃。

### 第 2 步：从标识符和文字中提取词

```python
words("apply_discount CartTotal to") == {"apply", "discount", "cart", "total"}
```

拆分 snake_case 和 CamelCase，让任务中的 "discount" 能匹配到代码中的 `apply_discount`。

### 第 3 步：个性化 PageRank

```python
bias[f] = 1.0 + 10.0 * hits          # hits = task words found in f's path or definitions
...
nxt[target] += damping * score[f] * w / weight
```

没有定义被别处使用、也没有匹配任务中任何内容的文件，最终排在末尾附近。

### 第 4 步：运行它

```text
task: The discount code is applied after tax in checkout totals. Fix it.

ranking:
  0.227  shop/pricing.py
  0.204  shop/models.py
  0.179  shop/checkout.py
  0.176  shop/tax.py
  0.126  shop/api.py
  0.065  shop/auth.py   (left out: budget)
  0.011  shop/admin/reports.py   (left out: budget)
  0.011  shop/emails.py   (left out: budget)

repo map (103 tokens of 120 budget; whole repo is ~314 tokens):

shop/pricing.py:
  def subtotal(cart: Cart) -> float
  def apply_discount(amount: float, code: str) -> float
shop/models.py:
  class Item
  class Cart
      def add(self, item: Item) -> None
      def items(self) -> list[Item]
shop/checkout.py:
  def checkout_total(cart, code: str='') -> float
shop/tax.py:
  def add_tax(amount: float, rate: float=0.08) -> float
shop/api.py:
  def post_checkout(request) -> dict
```

有了 103 个 token，智能体就能看到 `checkout_total` 组合了 `subtotal`、`apply_discount` 和 `add_tax`——这正是调用顺序所在之处。Auth、emails 和 reports 被排除在外。

### 第 5 步：换一个任务，以及方法的局限

```text
same repo, different task: 'Users get logged out when they log in with a long password.'
  top 3: shop/models.py, shop/pricing.py, shop/auth.py
files skipped because they don't parse: ['shop/legacy/broken.py']
```

`auth.py` 从第六跳到第三，但 `models.py` 和 `pricing.py` 仍排在它前面。有两个原因，都值得了解：

1. **在小仓库中结构占主导。** 所有东西都用 `models.py`，所以无论什么任务，PageRank 都让它保持高位。这通常是对的：核心类型是智能体需要的上下文。
2. **词汇重叠很粗糙。** 任务说 "log in"，代码写的是 `login`。只有 `password`（`login` 的一个参数）匹配上了。词干提取、同义词或嵌入（embedding，第五阶段）会做得更好，提高偏置权重也一样（练习 2）。

### 运行测试

```bash
python3 -m unittest -v
```

## 实际应用

| 工具 | 如何构建上下文 |
|------|-----------------------|
| Aider | 用 tree-sitter 跨多种语言解析生成仓库地图，用图算法排序并适配 token 预算，随每次请求发送 |
| Claude Code | 没有预计算的地图：智能体用 `Glob`/`Grep`/`Read` 探索，由项目指令文件（CLAUDE.md）引导 |
| Cursor 及其他 IDE 智能体 | 基于嵌入的代码库索引，加上打开的文件和符号 |
| SWE-agent | 搜索命令和文件查看器；智能体自己建立认知图景 |
| 基于 LSP 的工具 | 来自语言服务器的"跳转到定义"和"查找引用"，精确而非启发式 |

预计算的地图在每一轮都要花费固定数量的 token，对最初几步帮助最大。探索则前期不花钱，但后续轮次更多。许多智能体把简短的地图或指令文件与搜索工具结合使用。

## 交付成果

`outputs/skill-repo-context.md` 是一份技能，用于为编码智能体准备某个仓库的上下文：写一份简短的项目指令文件（如何运行测试、布局、约定），针对任务生成有预算约束的仓库地图，并决定哪些内容留给智能体自己搜索。

## 练习

1. **简单。** 在你自己的一个真实 Python 项目上运行 `main.py --repo`，设置 `--budget 500`。排在第一的文件是你第一个会打开的文件吗？
2. **中等。** 把偏置从 `1 + 10 * hits` 改成 `1 + 50 * hits`。对于登录任务，`auth.py` 排到第几？什么被破坏了？
3. **中等。** 给 `words()` 添加词干提取（去掉 -ed、-ing、-s；把 "log in" 合并为 "login"）。重跑登录任务。
4. **困难。** 用第四阶段 · 从零构建嵌入（Embeddings from scratch）中的嵌入替换词汇重叠：为每个文件的签名生成嵌入，为任务生成嵌入，用余弦相似度作为偏置。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 仓库地图（Repository map） | "Repo map" | 一份有预算约束的文件及签名列表，针对任务排序 |
| 签名（Signature） | "函数头" | 名称、参数、默认值和返回类型，不含函数体 |
| 个性化 PageRank（Personalised PageRank） | "带偏置的排序" | 重启概率偏向任务相关节点的 PageRank |
| Token 预算（Token budget） | "上下文预算" | 地图在提示词中可占据的最大规模 |
| 探索（Exploration） | "智能体搜索" | 智能体用搜索和读取工具自己找到上下文 |

## 延伸阅读

- [Aider：仓库地图](https://aider.chat/docs/repomap.html)
- [Aider：用 tree-sitter 构建更好的仓库地图（2023）](https://aider.chat/2023/10/22/repomap.html)
- [Page、Brin 等人，PageRank 引用排序（1999）](http://ilpubs.stanford.edu:8090/422/)
- [Python 文档：ast — 抽象语法树](https://docs.python.org/3/library/ast.html)
- [Anthropic，面向 AI 智能体的有效上下文工程（2025）](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
