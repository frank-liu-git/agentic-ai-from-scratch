# 情景记忆

> 没有情景的智能体每天早上都会犯同样的错误。存储发生了什么和你学到了什么，然后先按相关性回忆，再按新旧和重要性排序。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 4 · 第 5 课；阶段 3 · 第 1 课
**Time:** 约 50 分钟

## 学习目标

- 解释情景记忆（发生了什么）与第 7 课的语义记忆和程序性记忆的区别。
- 实现一个情景存储，在每次运行后记录任务、动作、结果和一行教训。
- 实现按相关性、新旧和重要性打分的检索，并解释为什么相关性还必须是一个下限。
- 用一个测试表明，有情景记忆的智能体能避免它早前运行犯过的错误。

## 问题所在

你的运维智能体每天导出销售报告。导出 API 的 `v1` 上个月下线了。每天早上，智能体调用 `v1`，得到 `410 Gone`，读错误，调用 `v2`，然后成功。每次运行都浪费一步，而一个更慢或不那么仔细的模型可能直接放弃。

在单次运行中，智能体学到了。跨运行，它什么也没学到，因为每次运行都以空上下文开始（第 1 课）。「别用 v1」这条教训在某次对话里存在了几秒钟，然后就被扔掉了。

人会记住经历：「上次我试那个，失败了」。认知科学家称之为**情景记忆**，与一般事实（语义）和技能（程序性）相对。智能体需要同样的东西，从 Generative Agents 到 Reflexion 的研究系统已经展示了如何构建它。

## 核心概念

### 三种长期记忆

| 种类 | 保存 | 示例 | 课程 |
|------|-------|---------|--------|
| **情景（Episodic）** | 具体的过去事件，带时间和结果 | 「周一 v1 导出报 410 失败；v2 成功」 | 6 |
| **语义（Semantic）** | 事实，无论何时学到都成立 | 「Priya 对镍过敏」 | 7 |
| **程序性（Procedural）** | 怎么做事情 | 「导出报告，用 v2 API」 | 7 |

情景是原材料。随着时间推移，有用的情景被提炼成事实和程序。

### 一个情景

| 字段 | 示例 |
|-------|---------|
| `task` | 「Export the Q3 sales report to CSV.」 |
| `actions` | `export_report(v1) -> error: 410 Gone...`、`export_report(v2) -> ok` |
| `outcome` | success |
| `lesson` | 「Avoid export_report(v1): it failed with 410 Gone. What worked: export_report(v2).」 |
| `at` | hour 100 |
| `importance` | 6（在一个错误上浪费了一步） |

**教训（lesson）**是最有用的字段。写它被称为**反思（reflection）**：运行结束后，把原始日志变成给下次的指令（Shinn 等人，Reflexion）。原始日志很长，模型得自己弄明白它们的意思；而教训是一行它可以直接遵循的话。

### 检索：三个分数

Park 等人（Generative Agents）把每条记忆的分数算成三部分之和：

| 部分 | 计算方式 | 偏好 |
|------|-------------|---------|
| 相关性 | 任务与情景之间的余弦 | 关于这类任务的情景 |
| 新旧 | `decay ** hours since the episode` | 较新的情景；世界会变 |
| 重要性 | 存储情景时指定（这里 1–10，缩放到 0–1） | 失败和高代价的运行胜过例行成功 |

权重由你调。但一个简单的加权和有个陷阱，演示会展示它。

## 动手构建

```bash
cd code
python3 main.py
```

```text
run 1 (Monday, hour 100): candidates scored as relevance + recency + importance
  2.01 = 0.31 + 0.90 + 0.80  'Rotate the database password' at hour 90
  1.29 = 0.62 + 0.37 + 0.30  'Export the Q2 sales report' at hour 0  recalled
  1.01 = 0.31 + 0.40 + 0.30  'Restart the billing worker' at hour 10
  -> 2 tool call(s), success
     export_report(v1) -> error: 410 Gone. The v1 export API was retired on 2026-01-31.
     export_report(v2) -> ok
     stored lesson (importance 6): Avoid export_report(v1): it failed with error: 410 Gone. The v1 export API was retired on 2026-01-31. What worked: export_report(v2).

run 2 (Tuesday, hour 124): candidates scored as relevance + recency + importance
  2.17 = 0.78 + 0.79 + 0.60  'Export the Q3 sales report to CSV.' at hour 100  recalled
  1.82 = 0.31 + 0.71 + 0.80  'Rotate the database password' at hour 90
  1.21 = 0.62 + 0.29 + 0.30  'Export the Q2 sales report' at hour 0  recalled
  0.93 = 0.31 + 0.32 + 0.30  'Restart the billing worker' at hour 10
  -> 1 tool call(s), success
     export_report(v2) -> ok
     stored lesson (importance 3): The straightforward approach worked; no special handling needed.
```

模型是 `scripted()`：它默认用 `v1`（就像在较老例子上训练的模型可能做的），读错误，并遵循系统提示词里的教训。注意三件事：

1. **第 2 次运行用一步而不是两步。** 周一的教训被回忆起来并遵循了。
2. **总分最高的情景是错的。** 「Rotate the database password」既新又重要，周一得分 2.01，是所有里最高的。它与导出报告毫无关系。简单地按总分取 top-k 会把它的教训塞进提示词。这就是为什么 `recall()` 还要求 `relevance >= 0.4`：相关性是一道**门**，新旧和重要性只对通过门的**排序**。
3. **旧记忆可能误导。** 周一，唯一相关的情景是 hour 0 的 Q2 导出，那时 `v1` 还能用。它的教训说「直接的做法奏效了」。旧的成功可能是过时的建议；新旧性让更新的证据胜出。

### 第 1 步：`Episode` 与 `EpisodicMemory.add()`

一个情景由它的任务和教训一起嵌入，所以关于任务的查询能找到它，教训里的词也有帮助。时钟是传入的数字（`now`，以小时计），不是 `time.time()`，这样测试能精确控制新旧。

### 第 2 步：`scores()` 与 `recall()`

`scores()` 返回每个情景及其三个部分和加权总分，这样你就能像演示那样打印和调试检索。`recall()` 丢掉低于相关性下限的情景，然后按总分保留前 `k` 个。

### 第 3 步：运行循环

`run()` 回忆情景，把它们的教训渲染到系统提示词中「What you learned on earlier runs」标题下，运行一个普通的工具循环（第 3 阶段），并调用 `finish()`，它反思并存储一个新情景。每次运行既读记忆也写记忆。

### 第 4 步：`reflect()`

这里，反思是对动作日志应用一条规则：点名第一个失败的调用和奏效的做法，有错误时把重要性设高。这样演示是确定性的。生产中，你会让模型从日志写教训（练习 3）；那样教训的质量就取决于那个模型的判断，这也是让它简短并审查存储内容的一个理由（第 8、11 课）。

### 第 5 步：实时试试

```bash
export AGENT_BASE_URL=http://localhost:11434/v1
export AGENT_MODEL=llama3.2
python3 main.py --live
```

真实模型用真实工具 schema 运行两天。schema 把 `v1` 和 `v2` 都列为允许值，所以模型周一可能选任一个。观察：它到底选不选 `v1`？在 `410` 之后，它用 `v2` 重试还是放弃？周二，它遵循系统提示词里的教训吗？小模型常常忽略系统提示词里的笔记；如果你的模型这样，试着把教训移到 user 消息里（第 1 课的「位置很重要」）。

### 运行测试

```bash
python3 -m unittest -v test_main
```

十个测试：指数新旧、加权和、新的胜过旧的、重要性打破平局、相关性门、工具、反思、第二次运行使用教训、健忘的智能体重复错误，以及渲染。

## 实际应用

| 系统 | 情景记忆 |
|--------|-----------------|
| Generative Agents（Park 等人） | 按新旧、重要性和相关性打分的记忆流；周期性反思 |
| Reflexion（Shinn 等人） | 失败尝试后的语言自我反思，存储并喂给下一次尝试 |
| LangGraph | 带命名空间的长期 `Store`；情景作为你写入和搜索的条目 |
| Letta（MemGPT） | 回忆记忆（可搜索的过去消息）加归档记忆 |
| Mem0、Zep | 跨会话提取和检索用户记忆的记忆服务 |

## 交付成果

`outputs/skill-episodic-memory.md` 是一份给智能体添加情景记忆的技能：情景 schema、每次运行后的反思步骤、带相关性门和新旧与重要性排序的检索、提示词中渲染的教训，以及证明第二次运行有改进的双运行测试。

## 练习

1. **简单。** 设 `min_relevance=0` 并重新运行。哪条教训进了周一的提示词？`scripted()` 仍然表现正常吗？真实模型会吗？
2. **中等。** 连续 20 天每天运行这个任务。从周二起，每次运行都存「直接的做法奏效了」，重要性 3。原来的 v1 教训什么时候不再被回忆，之后会发生什么？修复它，例如不存例行成功，或合并有相同教训的情景。
3. **中等。** 把 `reflect()` 换成模型调用：给它任务和动作日志，要求一句话教训和 1 到 10 的重要性。多次运行后比较它的教训和基于规则的教训。
4. **困难。** 每次被回忆的教训带来成功运行时增加重要性，运行仍失败则惩罚。记忆会随时间变好，还是你会得到反馈循环？

## 关键术语

| 术语 | 人们怎么说 | 它实际的含义 |
|------|-----------------|------------------------|
| 情景记忆（Episodic memory） | 「它记得过去的运行」 | 对具体过去事件的存储记录：任务、动作、结果、时间 |
| 反思（Reflection） | 「自我批评」 | 把情景的原始日志变成给下次的简短教训 |
| 新旧（Recency） | 「新鲜度」 | 随情景过去时间衰减的分数 |
| 重要性（Importance） | 「显著性」 | 写入时指定的分数；失败和高代价运行得分更高 |
| 相关性门（Relevance gate） | 「相似度阈值」 | 记忆在新旧和重要性起作用前必须达到的最低相关性 |

## 延伸阅读

- [Park 等人，Generative Agents: Interactive Simulacra of Human Behavior（2023）](https://arxiv.org/abs/2304.03442)
- [Shinn 等人，Reflexion: Language Agents with Verbal Reinforcement Learning（2023）](https://arxiv.org/abs/2303.11366)
- [Sumers 等人，Cognitive Architectures for Language Agents（CoALA, 2023）](https://arxiv.org/abs/2309.02427)
- [LangGraph，记忆概念](https://langchain-ai.github.io/langgraph/concepts/memory/)
