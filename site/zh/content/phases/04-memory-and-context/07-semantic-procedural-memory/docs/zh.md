# 语义记忆与程序性记忆

> 事实需要一个键、一个来源和一条变更规则。程序需要一个始终可见的一行描述，以及一个只在需要时才加载的正文。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 4 · 第 1、6 课
**Time:** 约 50 分钟

## 学习目标

- 实现一个以 (subject, attribute) 为键的事实存储，每条事实带来源和时间，并有明确的新值替换旧值的规则。
- 解释为什么事实存储按键查找事实，而情景记忆按相似度搜索。
- 实现带渐进披露的程序性记忆：始终在提示词中的一行描述索引，只在手头任务需要时才加载完整正文。
- 测量加载所有程序与按需披露的 token 成本。

## 问题所在

第 6 课存储情景并按相似度搜索。这适用于「以前发生过类似的事吗？」。它对智能体需要的另两种记忆效果很差。

**事实。** 「Priya 吃什么？」只有一个当前答案。如果你在一月把「Priya is vegetarian」和三月把「Priya is now vegan」作为两条记忆存进向量存储，对「Priya diet」的相似度搜索会返回两条，分数几乎一样。模型该信哪条？如果一个后台任务从送货地址*猜*出她的城市，那个猜测应该覆盖她亲口告诉你的话吗？

**程序。** 你的智能体知道怎么导出报告、退款订单、轮换密码、分流事故，还有二十件其他事。把每个程序都放进每个提示词，你每次调用都要为所有程序付钱，而且模型得在所有其他程序中找到正确的那个（第 1 课）。不把它们放进去，它就临场发挥。

## 核心概念

### 语义记忆：一张表，不是一堆

| 字段 | 示例 | 为什么 |
|-------|---------|-----|
| `subject` | priya | 事实关于谁或什么 |
| `attribute` | diet | 哪个属性；与 subject 一起构成键 |
| `value` | vegan | 当前值 |
| `source` | user_stated | 我们怎么知道的：决定什么能覆盖它 |
| `at` | t=5 | 我们何时知道的 |
| `history` | vegetarian (t=1) | 之前的值，留作审计和「你以前……」 |

这个键让更新成为可能：(priya, diet) 的新值**替换**旧值，而不是与它并排。这与第 3 课的结构化摘要是同一个思路，只是永久化了。

### 变更规则

每次写入返回四种结果之一，规则是明确的：

| 结果 | 何时 |
|--------|------|
| `added` | 还没有这个键的事实 |
| `same` | 值相同；刷新时间，保留更强的来源 |
| `rejected` | 新来源比已存来源弱（推断不能覆盖用户说的） |
| `superseded` | 其他情况：新值胜出，旧值移入历史 |

这里的来源强度是 `user_stated > tool_verified > inferred`。你的领域可能需要不同顺序；重要的是有一个顺序，并且写下来、经过测试。

### 程序性记忆：渐进披露

| 部分 | 始终在提示词里？ | 大小 |
|------|----------------------|------|
| 索引：每个程序的名称 + 一行描述 | 是 | 每个一行 |
| 正文：某个程序的完整步骤 | 仅当任务触发它时 | 要多长有多长 |

Claude 的 Agent Skills 就是这样工作的：模型始终看到每个技能的名称和描述，只在任务需要时读取完整的 `SKILL.md`。本课程每一课的 `outputs/` 产出物都是这样构建的技能。这里，选择是靠触发词。它同样可以是嵌入搜索（第 5 课），或者模型调用一个工具按名称加载程序。

### 程序从哪来

程序常常从情景中提炼。当同一条教训（「用 v2，v1 返回 410」）出现在多个情景里，它就从「发生过的事」变成「我们这么做」。第 6 课的教训现在是 `export_report` 的第 1 步。

## 动手构建

```bash
cd code
python3 main.py
```

```text
semantic memory, write log:
  added      priya.diet = 'vegetarian' (user_stated, t=1)
  added      priya.city = 'Mumbai' (user_stated, t=2)
  rejected   priya.city = 'Pune' (inferred, t=3)
  added      priya.allergy = 'nickel' (user_stated, t=3)
  superseded priya.diet = 'vegan' (user_stated, t=5)
  same       priya.diet = 'vegan' (inferred, t=6)
  added      priya.phone = '+91 98200 00000' (tool_verified, t=6)

current facts about priya:
  allergy  nickel           user_stated   t=3
  city     Mumbai           user_stated   t=2
  diet     vegan            user_stated   t=6; was vegetarian (user_stated, t=1)
  phone    +91 98200 00000  tool_verified t=6

procedural memory for task: 'Can you suggest a dinner recipe for me?'
  selected: ['recommend_recipe']
  all bodies, always:          ~ 267 tokens
  index + selected body only:  ~ 131 tokens
```

演示随后打印模型将收到的完整系统提示词：四个当前事实、六行程序索引，以及 `recommend_recipe` 的正文。

逐行读写入日志。推断出的城市「Pune」被**拒绝**了：Priya 自己说孟买。她的饮食在她说「vegan」时被**取代**，旧值进了历史。后来一次「她是 vegan」的推断是 `same`：它一致，所以只刷新时间。

有六个程序时，披露把程序的 token 减半。有六十个时，索引每条程序只增加一行，正文成本不变；加载所有正文会增长十倍。

### 第 1 步：`FactStore.write()`

把键转成小写，然后按顺序应用四条规则。它把每次写入连同结果记入日志。当有人问「智能体为什么认为我住在孟买？」时，那份日志就是你的审计轨迹。

### 第 2 步：`FactStore.render()`

在「Known facts」标题下，渲染本次对话中涉及的主体的事实，连同它们的来源。它接收的是主体，而不是查询：事实按键查找。注意它也为一个食谱问题渲染了电话号码。任务不需要它，任务不需要的个人数据本不该出现在提示词里。练习 1 修复这一点。

### 第 3 步：`ProcedureStore`

`select()` 把任务的词与每个程序的触发词匹配。`render(task)` 返回索引加选中的正文；`render(task, disclose=False)` 返回所有正文，用于对比。输出里的 token 数来自这两个调用。

### 第 4 步：问真实模型

```bash
export AGENT_BASE_URL=http://localhost:11434/v1
export AGENT_MODEL=llama3.2
python3 main.py --live
```

它发送组装好的提示词并打印答案。对照程序检查：食谱是否尊重「vegan」（而不是旧的「vegetarian」）？它是否说明了遵循了哪个约束（程序第 2 步）？它是否提到厨具，如果提到，是否避开镍？然后从提示词里删掉程序正文再对比。

### 运行测试

```bash
python3 -m unittest -v test_main
```

十个测试：added、same、superseded 并保留历史；较弱的来源被拒绝；较强或相等的来源胜出；同值写入升级来源；只渲染请求的主体；触发选择；索引始终存在而正文只在选中时出现；token 节省；按名称替换程序；以及完整提示词。

## 实际应用

| 系统 | 语义记忆 | 程序性记忆 |
|--------|-----------------|-------------------|
| LangGraph / LangMem | `Store` 中的档案文档和集合，由记忆管理器更新 | 从反馈重写指令的提示词优化 |
| Letta（MemGPT） | 可编辑的「核心记忆」块（如 `human`、`persona`） | 工具规则和系统提示词 |
| Mem0 | 提取的事实，带 add/update/delete 决策 | 非其重点 |
| Claude Agent Skills | （CLAUDE.md 存项目事实，第 10 课） | 技能：名称和描述始终加载，`SKILL.md` 正文按需 |
| ChatGPT memory | 保存的关于用户的事实，可在设置里编辑 | 自定义指令 |

## 交付成果

`outputs/skill-fact-and-procedure-memory.md` 是一份技能，它建立一个带来源等级、取代规则和审计日志的键控事实存储，以及一个带始终可见索引和按需加载正文的程序库。

## 练习

1. **简单。** 给 `render()` 一个 `attributes` 参数，让每个程序声明它需要哪些属性（`recommend_recipe` 需要 diet 和 allergy）。重建提示词。电话号码消失了吗？
2. **中等。** Priya 真的搬到了 Pune，一个月后她说了。追踪 `write()` 会做什么。现在一条推断说她住在 Delhi。应该发生什么？给推断的事实加一个过期时间。
3. **中等。** 把触发词换成对程序描述的嵌入搜索（第 5 课）。两种方法分别搞错哪些任务？
4. **困难。** 写 `distill(episodes)`：当同一条教训出现在某个任务的三个以上成功情景中时，把它作为一步加到该任务的程序里（或创建一个）。如何防止一条坏教训变成永久规则？

## 关键术语

| 术语 | 人们怎么说 | 它实际的含义 |
|------|-----------------|------------------------|
| 语义记忆（Semantic memory） | 「关于用户的事实」 | 存储的事实，与何时学到无关，按键查找 |
| 程序性记忆（Procedural memory） | 「技能」、「剧本」 | 关于怎么做事的存储知识：步骤、规则、工具用法 |
| 取代（Supersede） | 「更新」 | 替换事实的值，把旧值移到历史 |
| 来源等级（Source rank） | 「信任级别」 | 事实如何被获知的排序，用来决定什么能覆盖什么 |
| 渐进披露（Progressive disclosure） | 「按需加载」 | 始终展示简短索引；只在需要时加载完整内容 |

## 延伸阅读

- [Sumers 等人，Cognitive Architectures for Language Agents（CoALA, 2023）](https://arxiv.org/abs/2309.02427)
- [Anthropic，Equipping agents for the real world with Agent Skills](https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills)
- [LangMem，核心概念：语义、情景和程序性记忆](https://langchain-ai.github.io/langmem/concepts/conceptual_guide/)
- [Wang 等人，Voyager: An Open-Ended Embodied Agent with Large Language Models（2023）](https://arxiv.org/abs/2305.16291)，一个不断增长的作为代码的技能库
