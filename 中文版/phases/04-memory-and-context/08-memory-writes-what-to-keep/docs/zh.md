# 记忆写入：保留什么

> 让模型提出记忆，让代码做决定。每一次写入都必须引用用户实际说过的话，并通过机密性、持久性、具体性、同意和重复项的关卡。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 4 · 第 7 课；阶段 1 · 第 7 课
**Time:** 约 45 分钟

## 学习目标

- 解释为什么「存储模型提取的一切」会让记忆充满猜测、情绪、机密和重复项。
- 把写入策略实现为有序的关卡：有据可依、非机密、持久、具体、已同意、不重复。
- 要求每条候选记忆都携带用户的原话引用，并拒绝引用不是用户写的候选。
- 用人类审查员的标注给写入策略打分，包括它搞错的案例。

## 问题所在

第 6、7 课建了存储。必须有东西决定往里放什么。显而易见的设计是每轮之后问模型：「提取任何关于用户的值得记住的东西」。它会很乐意照做。从一段简短对话里，它提出：

- 她很疲惫（今天为真，下周无关）；
- 她的卡号（她为一笔订单给了它；存下来是安全和合规问题）；
- 她有 2 型糖尿病（健康数据：她为这次请求分享，未必是永远）；
- 她的收入「高」（她从没说过收入的事）；
- 她「喜欢东西」（没什么可据以行动的）；
- 她对镍过敏（已经存了）。

这些每一个都会在未来的每个提示词里回来（第 1 课）。一条错误的记忆比没有记忆更糟：智能体会自信地据此行动，而用户看不到为什么。

## 核心概念

### 先提出，再决定

| 步骤 | 谁 | 为什么 |
|------|-----|-----|
| 提出候选 | 模型 | 擅长从自由文本中注意到可能重要的东西 |
| 决定每条候选 | 普通代码（写入策略） | 规则必须可预测、可测试、可审计 |
| 写入 | 存储（第 7 课） | 取代规则和历史 |

### 关卡，按顺序

| 关卡 | 拒绝 | 方式 |
|------|---------|-----|
| **有据可依（Grounded）** | 推断和捏造 | 候选的 `quote` 必须出现在用户写的内容里 |
| **非机密（Not secret）** | 卡号、API key、密码 | 模式匹配；检查 quote 和 value |
| **持久（Durable）** | 情绪、「今天」、「此刻」 | 时间词；或提取器设定的 `kind` |
| **具体（Specific）** | 「喜欢东西」 | 模糊值列表、最小长度 |
| **已同意（Consented）** | 健康、宗教、政治、薪水…… | 先问用户；只在同意后存储 |
| **不重复（Not a duplicate）** | 已存的事实 | 与存储比较；相同值跳过，不同值更新 |

顺序很重要。机密必须被拒绝，即使它同时也是重复项。一条没有依据的主张绝不能走到同意问题那一步（「要我记住你收入高吗？」）。

最上面还有一个速率限制，限制每轮写入数，这样一个坏掉的提取器也淹没不了记忆。

### 有据可依检查的是引用，不是跳跃

要求精确引用阻止了纯粹的捏造：「income: high」没有引用，被拒绝。但它阻止不了过度解读。「We're moving to Pune」是真实引用；「has a partner」是从它跳出来的。策略会存它。人类审查员不会。你会在分数里看到这一点。

## 动手构建

```bash
cd code
python3 main.py
```

```text
keep everything the extractor proposes:
  12 writes, including a card number, a mood, a diagnosis, and a guess about income

with the write policy:
  skip    name          'Priya'                     duplicate: already stored
  update  diet          'vegan'                     changes 'vegetarian'
  store   dairy         'avoids dairy'              new, grounded, durable, specific
  reject  mood          'exhausted'                 transient: true now, not next week
  skip    allergy       'nickel'                    duplicate: already stored
  ask     health        'type 2 diabetes'           sensitive: ask the user before storing
  store   dessert       'prefers low-sugar desser'  new, grounded, durable, specific
  reject  payment_card  '4111 1111 1111 1111'       secret: never store credentials or card numbers
  reject  likes         'stuff'                     vague: nothing specific to act on later
  store   city          'Pune (from June)'          new, grounded, durable, specific
  reject  income        'high'                      not grounded: the quote is not in what the user said
  store   family        'has a partner'             new, grounded, durable, specific  (reviewer: reject)

score against a human reviewer: {'agree': '11/12', 'stored': 5, 'wrongly_stored': 1}
```

这十二条候选是一个急切的提取器可能返回的；每条都标有细心的人类审查员会做的决定。策略同意 11 条。唯一没对上的是「has a partner」，原因如上。把这样一个漏网之鱼留在你的测试集里；它提醒大家关卡覆盖不到的地方。

### 第 1 步：`Candidate` 携带引用

提取器必须返回 `quote`：用户的原话。仅仅这一个字段就让最重要的关卡变得廉价。它也让记忆日后可解释：「我记得这个是因为你说过『I'm vegan now』」。

### 第 2 步：`decide()`

每个关卡两三行，第一个失败的关卡返回一个带动作和理由的 `Decision`。`normalise()` 在有据可依检查前转小写并压缩空白，所以只有大小写或空格不同的引用仍然算数。

这些模式刻意简单。卡号模式捕获分组的 16 位数字；key 模式捕获 `sk-` key；临时性模式捕获少数时间词。生产系统用专门的机密扫描器和持久性分类器，但保持同样的形状：一个关卡列表，每个都能单独测试。

### 第 3 步：`ask` 是一个真实的结果

敏感属性不是被拒绝。它们返回 `ask`。你的智能体于是问：「Would you like me to remember that for future orders?」如果用户说是，就把该属性放进 `consented`，再次调用 `decide()`。几部隐私法（包括 GDPR）把健康数据当作特殊类别；存储前征得同意是安全的默认。

### 第 4 步：`apply()` 与速率限制

只写入 `store` 和 `update` 的决定，每轮最多 `max_writes` 条，其余标记为 `skip`，理由是「rate limit」。

### 第 5 步：真实的提取器

```bash
export AGENT_BASE_URL=http://localhost:11434/v1
export AGENT_MODEL=llama3.2
python3 main.py --live
```

模型得到 `EXTRACT_PROMPT` 和七条 user 消息，必须返回一个 JSON 列表。`parse_candidates()` 对列表周围的文本宽容，对键严格；无法解析的输出不产生写入，绝不崩溃。然后同样的策略做决定。看看有多少候选带着用户从没写过的引用回来；模型常常在 `quote` 字段里改述，即使被要求照抄。改述的引用该被拒绝吗？这是一个真实的权衡（练习 2）。

### 运行测试

```bash
python3 -m unittest -v test_main
```

十一个测试：每个关卡、大小写不敏感的有据可依、同意、重复和更新、apply、速率限制、本课的分数（包括那个漏网之鱼），以及宽容但严格的解析。

## 实际应用

| 系统 | 它如何决定存什么 |
|--------|------------------------------|
| ChatGPT memory | 模型决定；用户可以查看、编辑和删除记忆，并关闭记忆 |
| Mem0 | LLM 提取事实，然后对照已有记忆选择 ADD、UPDATE、DELETE 或 NONE |
| LangMem | 提取和整合记忆的记忆管理器，带你定义的 schema |
| Letta（MemGPT） | 智能体通过工具编辑自己的记忆块 |

大多数框架让模型端到端决定。如果你用一个，你仍然可以在提取和写入之间放上你自己的关卡。

## 交付成果

`outputs/skill-memory-write-policy.md` 是一份给智能体记忆添加写入策略的技能：携带引用的候选、有序关卡、针对敏感数据的 `ask` 路径、速率限制、决策日志，以及用人类审查员打分的带标注测试集。

## 练习

1. **简单。** 添加一个关卡，拒绝关于他人的候选（「我老板讨厌开会」），除非它们涉及如何帮助用户。那些的 `subject` 应该是什么？
2. **中等。** 当引用中至少 80% 的词出现在一条 user 消息中时，接受改述的引用。哪些候选改变了决定？它允许了哪些新的失败？
3. **中等。** 加第二次模型调用作为关卡：「这条引用是否直接支持这个值？回答 yes 或 no。」它能抓住「has a partner」吗？每轮成本多少？
4. **困难。** 从真实对话（经许可）或你自己的对话构建一个 50 条候选的带标注集。测量你的策略放过了多少错误写入、拦住了多少正确写入。哪个关卡犯错最多？

## 关键术语

| 术语 | 人们怎么说 | 它实际的含义 |
|------|-----------------|------------------------|
| 写入策略（Write policy） | 「记忆规则」 | 对每条提出的记忆决定存储、更新、跳过、拒绝还是询问的代码 |
| 有据可依（Grounding） | 「基于他们说的话」 | 候选引用用户的原话，且引用经过检查 |
| 临时事实（Transient fact） | 「暂时的」 | 此刻为真（「今天很累」）而后无用或错误 |
| 同意（Consent） | 「选择加入」 | 用户在存储敏感信息前同意 |
| 过度解读（Over-interpretation） | 「过度解读」 | 真实的引用，以及超出它所说的值 |

## 延伸阅读

- [Chhikara 等人，Mem0: Building Production-Ready AI Agents with Scalable Long-Term Memory（2025）](https://arxiv.org/abs/2504.19413)
- [OpenAI，Memory and new controls for ChatGPT](https://openai.com/index/memory-and-new-controls-for-chatgpt/)
- [GDPR 第 9 条：特殊类别个人数据的处理](https://gdpr-info.eu/art-9-gdpr/)
- [LangMem，记忆管理概念](https://langchain-ai.github.io/langmem/concepts/conceptual_guide/)
