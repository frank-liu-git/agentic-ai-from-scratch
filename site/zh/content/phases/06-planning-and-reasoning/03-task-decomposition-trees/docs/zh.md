# 任务分解树

> 把目标不断拆分成子目标，直到每个叶子都是一次工具调用。标出哪些拆分需要全部完成（AND），哪些只要任意一个选项成功即可（OR），为树设置边界，并让失败局部回退，而不是拖垮整个计划。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 阶段 6 · 第 2 课
**Time:** 约 50 分钟

## 学习目标

- 递归构建分解树：每个节点调用一次分解器，使用 AND/OR 节点类型，并将原语叶子绑定到真实工具。
- 用深度上限、扇出上限和节点预算为树设界，并拒绝不是工具的叶子。
- 深度优先执行树：AND 节点在第一个失败的子节点处停止，OR 节点在第一个成功处停止。
- 解释树是如何局部化失败的，而扁平计划若不重新规划就无法处理这些失败。

## 问题所在

第 2 课中的计划是一份扁平列表。当每一步都事先已知且没有任何步骤存在备选方案时，扁平列表很好用。但「组织团队外出活动」不是这样：

- 「确定场地」有备选方案：湖畔酒店（Lakeside Hotel），如果订满了就选老磨坊（Old Mill）。
- 「把所有人送到那里」是对每个人重复同一个动作。
- 有些子目标就是一次工具调用，另一些则需要更多思考才能变成工具调用。

扁平计划要么选定湖畔酒店、订满时就失败，要么就得再次询问模型（第 8 课）。而树把备选方案直接写进了计划。

「让模型来分解」的另一个问题在于，它不知道何时该停。没有限制的话，分解会愉快地产生 60 个子任务、三层「规划这个规划」，以及像「确保一切顺利」这种没有工具能完成的叶子。

## 核心概念

### 三种节点

| 节点 | 含义 | 何时成功 | 如何运行子节点 |
|------|------|----------|----------------|
| **AND** | 这些全都需要 | 每个子节点都成功 | 按顺序，在第一个失败处停止 |
| **OR** | 任意一个即可 | 有一个子节点成功 | 按顺序，在第一个成功处停止 |
| **原语（Primitive）** | 一次工具调用 | 工具成功 | — |

这正是经典规划中层次任务网络（HTN）的形态，也是游戏与机器人领域行为树的形态（其中 AND 是「序列」，OR 是「回退」）。这里由模型来填充它。

### 每个节点只问一个问题

对每个目标，分解器回答一个问题：这是不是一次单独的工具调用？如果不是，它是 AND 还是 OR，子目标有哪些？每个节点都是一个小而可校验的 JSON 回复，而不是一份庞大的计划。

### 边界

| 限制 | 默认值 | 阻止什么 |
|------|--------|----------|
| `max_depth` | 3 | 无休止的细化；到达上限时，节点必须是工具 |
| `max_fanout` | 4 | 一个节点拆成 20 个模糊的子目标 |
| `max_nodes` | 20 | 总成本：每个节点都是一次分解器调用 |
| 叶子检查 | 始终 | 「确保成功」这类没有工具能执行的叶子 |

### AND 内部的顺序很重要

AND 按顺序运行子节点，并在第一个失败处停止。把最可能失败的步骤、或所有其他步骤都依赖的那一步放在最前面。如果没有场地可订，你不会希望三张火车票已经买好了。

## 动手构建

```bash
cd code
python3 main.py
```

```text
tree: 13 nodes, 8 leaves, depth 3, 13 decomposer calls

Organise the team offsite  [AND]
  Secure a venue  [OR]
    Book the Lakeside Hotel  [AND]
      Check Lakeside Hotel  [check_venue(Lakeside Hotel)]
      Reserve Lakeside Hotel  [book_venue(Lakeside Hotel)]
    Book the Old Mill  [AND]
      Check Old Mill  [check_venue(Old Mill)]
      Reserve Old Mill  [book_venue(Old Mill)]
  Get everyone there  [AND]
    Train for Ana  [book_train(Ana)]
    Train for Ben  [book_train(Ben)]
    Train for Chen  [book_train(Chen)]
  Send the agenda  [send_agenda(team@acme.example)]

execution (succeeded):
AND Organise the team offsite
  OR  Secure a venue
    AND Book the Lakeside Hotel
      FAIL check_venue(Lakeside Hotel) -> Lakeside Hotel is full
    AND Book the Old Mill
      ok   check_venue(Old Mill) -> Old Mill has space
      ok   book_venue(Old Mill) -> ok: booked Old Mill
  AND Get everyone there
    ok   book_train(Ana) -> ok: train booked for Ana
    ok   book_train(Ben) -> ok: train booked for Ben
    ok   book_train(Chen) -> ok: train booked for Chen
  ok   send_agenda(team@acme.example) -> ok: agenda sent to team@acme.example

booked: ['venue:Old Mill', 'train:Ana', 'train:Ben', 'train:Chen', 'agenda:team@acme.example']
```

这些分解是手写的替身（`STAND_INS`），每个目标一条，因此每次运行得到的树都相同。在模拟世界中，湖畔酒店已经订满。

- **13 个节点花费 13 次分解器调用。** 这就是每个节点问一个问题所付出的代价。它比一次扁平计划调用要多，但每次调用都很小，且可以单独检查。
- **OR 节点吸收了失败。** `check_venue(Lakeside Hotel)` 失败，于是湖畔酒店分支失败，OR 转向老磨坊分支。无需重新规划，执行期间也无需模型调用。
- 每个场地分支内部都是**先「检查」再「预订」**。先检查意味着失败的分支不会留下需要撤销的预订。

### 第 1 步：`build()`

为目标调用分解器，然后要么返回一个原语叶子（验证工具存在），要么递归进入子节点。在 `max_depth` 处强制生成叶子，因此不停拆分的分解器必须产出一次真实的工具调用，否则就明确报错。一个共享计数器在整个树范围内强制执行 `max_nodes`。

### 第 2 步：`run()`

深度优先，按缩进记录每个节点。`all()` 和 `any()` 天然为 AND 和 OR 提供了短路行为。每个节点记录 `done` 或 `failed`；未触碰的节点保持 `pending`，这能让你在失败后确切知道哪些事情从未尝试过。

### 第 3 步：失败的 AND

测试 `test_and_fails_early_and_books_nothing_after` 把两个场地都标记为订满。场地 OR 失败，根 AND 停止，没有预订任何火车。子节点的状态是 `failed, pending, pending`。把「把所有人送到那里」挪到最前面，同样的失败就会留下三张需要取消的车票（练习 1）。

### 第 4 步：一个真实的分解器

```bash
export AGENT_BASE_URL=http://localhost:11434/v1
export AGENT_MODEL=llama3.2
python3 main.py --live
```

每个节点都变成一次模型调用，返回上述 JSON 结构。观察边界都抓到了什么：叶子指向不存在的工具、一个节点有七个子节点、树触及节点预算。模型会自己想到为场地使用 OR 吗？它会把场地放在火车之前吗？

### 运行测试

```bash
python3 -m unittest -v test_main
```

九个测试：树的形状与调用次数、未知叶子、扇出、深度与节点上限、OR 回退、AND 提前失败且其后没有任何预订、免费的备选方案优先胜出，以及单个原语。

## 应用场景

| 工具 | 分解 |
|------|------|
| HTN 规划器（SHOP2、PANDA） | 手写方法分解任务；这是本课的经典版本 |
| 行为树 | 序列（AND）与回退（OR）节点；用于游戏和机器人 |
| LangGraph | 子任务对应的子图；递归规划模式 |
| Claude Code / Codex 任务列表 | 智能体拆解并逐项完成的 TODO 列表 |

## 交付成果

`outputs/skill-decomposition-tree.md` 是一项技能，它将一个大目标转换为有边界的 AND/OR 树：逐节点分解器提示词与 JSON schema、绑定到工具的叶子、深度／扇出／节点限制、失败优先的排序、带状态的深度优先执行，以及针对回退和提前失败的测试。

## 练习

1. **简单。** 把「把所有人送到那里」放在「确定场地」之前，并让两个场地都订满。运行失败时已经预订了什么？写出 AND 子节点排序的规则。
2. **中等。** 添加一种 `repeat` 节点类型：「对 TEAM 中的每个人执行 book_train」。它能让树更小吗？在校验上付出什么代价？
3. **中等。** 给每个原语增加一个 `cost`，并按成本排列 OR 备选项。什么时候不应该让成本决定顺序？
4. **困难。** 整棵树失败时，只针对失败的节点向分解器请求一棵新子树（局部重新规划），最多两次。对比重建整棵树的模型调用次数。

## 关键术语

| 术语 | 常见说法 | 实际含义 |
|------|----------|----------|
| 任务分解 | 「把它拆开」 | 递归地把目标拆成子目标，直到每一个都可以直接执行 |
| AND 节点 | 「这些全部」 | 只有每个子节点都成功才成功的子目标 |
| OR 节点 | 「回退」 | 任一子节点成功即成功的子目标，按顺序尝试 |
| 原语 | 「叶子任务」 | 恰好等于一次工具调用的子目标 |
| HTN | 「层次规划」 | 层次任务网络：用方法分解任务来进行规划 |

## 延伸阅读

- [Erol、Hendler 与 Nau，HTN Planning: Complexity and Expressivity（1994）](https://cdn.aaai.org/AAAI/1994/AAAI94-173.pdf)
- [Khot 等人，Decomposed Prompting: A Modular Approach for Solving Complex Tasks（2022）](https://arxiv.org/abs/2210.02406)
- [Zhou 等人，Least-to-Most Prompting Enables Complex Reasoning in Large Language Models（2022）](https://arxiv.org/abs/2205.10625)
- [Colledanchise 与 Ögren，Behavior Trees in Robotics and AI（2017）](https://arxiv.org/abs/1709.00084)
