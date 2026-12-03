# 角色设计与专业化（Role Design and Specialization）

> 角色是一份契约：这个智能体收到什么、必须交回什么、可以使用哪些工具，以及何时算完成。把角色写成规格（spec）而非人格（persona），你就能在运行团队之前检查缺口和重叠、生成提示词，并在交接时抓住违反契约的角色。

**Type:** 构建（Build）
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 8 · 第 2 和 3 课；阶段 1 · 第 5 和 7 课
**Time:** 约 40 分钟

## 学习目标

- 把每个角色写成规格：目标、输入、带必填字段的输出、工具、副作用权限、完成条件、修订次数上限。
- 对团队做静态检查（lint）：所有权重叠、孤儿输出、缺失输入、含糊目标、缺少完成条件、权限过高和无界循环。
- 从角色的规格及其在团队中的邻居生成每个角色的系统提示。
- 根据每个角色声明的契约检查其输出，一旦违反就停止流水线。

## 问题

多智能体框架让声明一个团队变得容易：「你是一位世界级的研究员」「你是一位一丝不苟的编辑」。这样的人格描述的是一种情绪，而不是一份工作。它们没说研究员必须交出什么、谁使用它，或编辑何时该停止编辑。于是团队开始漂移。编辑自己重写了草稿，现在两个智能体拥有同一份文档。研究员产出没人看的 SEO 关键词。写作者可以发布，因为它被「以防万一」地给了发布工具。写作者和编辑永远来回传草稿。

所有这些都是设计缺陷，在任何模型运行之前在纸面上就可见。如果角色以代码能检查的形式写下来，它们很容易被发现。

## 概念

```
 brief ─► researcher ──research_notes──► writer ──draft──► editor ──edit_notes──┐
                │                          ▲                                      │
                └──────research_notes──────┼──────────────► fact_checker ◄────────┘
                                           └──edit_notes (≤ 2 rounds)   │
                                                                approval ▼
                                                                   publisher ──► published
```

| 规格字段 | 回答 | 检查什么 |
|------------|---------|------------|
| `goal` | 成功是什么样子？ | 含糊词汇、短到无法具体 |
| `inputs` | 它需要什么，来自谁？ | 没人产出的输入 |
| `outputs`（带字段） | 它必须交出什么？ | 一个产物有两个所有者；没人使用的输出 |
| `tools` | 它能碰什么？ | 它不需要的副作用工具 |
| `done_when` | 它何时停止？ | 缺失 |
| `max_revisions` | 循环多少轮？ | 无上限的循环 |

**每个产物一个所有者。** 如果两个角色都能产出草稿，没人知道哪个版本是最新的，而且每个都会撤销另一个的工作。编辑的工作是返回 `edit_notes`；草稿归写作者所有。

**按信息和权限专业化，而不是按形容词。** 一个好的专家拥有更窄的上下文（只包含它需要的输入）、更小的工具集和可检查的输出。这才是它胜过通才的原因（第 1 课），而不是被告诉它是专家。

## 动手构建

```bash
cd code
python3 main.py
```

不需要模型：规格、检查器和提示生成器都是普通代码。流水线运行使用脚本化输出，其中两个故意违反契约。

### 第 1 步：角色即数据

```python
Role("editor", "Check the draft against the brief and style guide; list required changes or approve.",
     ["draft", "brief"], {"edit_notes": ["changes", "approved"]}, [],
     "Either approved=true or a list of specific changes.", max_revisions=2)
```

### 第 2 步：检查团队的初稿

```text
Lint: first draft of the team
  - overlap: 'draft' is produced by ['writer', 'editor']; one owner per artifact
  - orphan output: 'seo_keywords' from researcher is used by nobody
  - missing input: ['publisher'] need 'approval' but no role produces it
  - writer: vague goal 'Write the launch post.'
  - writer: has side-effect tool 'publish_post' it doesn't need for its outputs
  - editor: no done condition (when does it stop?)
  - editor: vague goal 'Make it good.'
  - loop: editor <-> writer with no revision limit
```

每一行都是真实的失败模式。缺失的 `approval` 意味着发布者要么永远等待，要么有人绕过它，而后者通常意味着未经检查就发布。修复方案是增加一个拥有 `approval` 的新角色（`fact_checker`），而不是给发布者更多指令。

```text
Lint: revised team
  no problems
```

### 第 3 步：从规格生成提示

```python
def system_prompt(role, team):
    lines = [f"You are the {role.name}. Goal: {role.goal}",
             "You receive: " + ", ".join(f"{i} (from {who_makes.get(i, 'the user')})" for i in role.inputs) + ".",
             "You must return JSON with: " + ...,
```

```text
Generated system prompt for the editor (from its spec)
  | You are the editor. Goal: Check the draft against the brief and style guide; list required changes or approve.
  | You receive: draft (from writer), brief (from the user).
  | You must return JSON with: edit_notes {changes, approved} (used by writer, fact_checker).
  | Tools: none. Do not do other roles' work.
  | You are done when: Either approved=true or a list of specific changes.
  | At most 2 revision rounds; then return your best version and say what's unresolved.
```

提示告诉编辑它的工作成果是给谁的。这是人格永远不会携带的信息，而且它改变了行为：知道事实核查员会读 `edit_notes`，编辑就有理由写得具体。因为提示是生成的，改动团队会更新所有受影响的提示。

### 第 4 步：运行时的契约

```text
Pipeline run with contract checks (scripted outputs)
  researcher    ok
  writer        ok
  editor        CONTRACT BROKEN: produced artifacts it doesn't own: ['draft']
  fact_checker  CONTRACT BROKEN: 'approval' missing fields ['unsupported_claims']
  publisher     not run: its input 'approval' failed its contract
```

规格通过了静态检查，但模型仍可能无视它们。编辑还是重写了草稿；事实核查员没有列出它检查了什么就批准了。对照规格检查每个输出（阶段 1 · 第 7 课）会在交接时抓住这一点，流水线在副作用发生前停止。

### 第 5 步：权限跟随规格

```text
Permissions by role
  researcher    tools=['web_search']  side effects=-
  writer        tools=-  side effects=-
  editor        tools=-  side effects=-
  fact_checker  tools=-  side effects=-
  publisher     tools=['publish_post']  side effects=['publish_post']
```

只有一个角色能改变外部世界，而且它只在批准通过时才运行。

### 运行测试

```bash
python3 -m unittest -v
```

## 使用它

| 框架 | 规格放在哪里 |
|-----------|---------------------|
| CrewAI | 智能体上的 `role`、`goal`、`backstory`；任务上的 `expected_output` 和 `output_pydantic` |
| OpenAI Agents SDK | 每个智能体的 `instructions`、`tools`、`output_type`、`handoffs` |
| LangGraph | 带类型化输入和输出状态节点函数 |
| 你自己的 | 每个团队一个 YAML 或 JSON 文件，像其他配置一样在 CI 中检查 |

无论什么框架，都要把契约字段（输入、输出、工具、完成）放在数据里，而不只是放在提示散文中。

## 交付它

`outputs/skill-agent-role-spec.md` 是一项设计角色团队的技能：规格模板、静态检查规则、从规格生成提示、每次交接时的运行时契约检查，以及每个角色最小权限的工具。

## 练习

1. **简单。** 增加一个 `seo` 角色，消费 `research_notes` 并产出供写作者使用的 `seo_keywords`。现在静态检查会说什么？
2. **中等。** 增加一条规则：每个角色的输出字段必须在完成条件或目标中提到。哪些修订后的角色会不通过？这条规则有用吗？
3. **中等。** 让 `check_output` 也从规格验证字段类型（列表 vs 字符串 vs 布尔值）。这需要怎样的规格格式变化？
4. **困难。** 用生成的提示和 JSON 输出，让真实模型驱动修订后的团队（阶段 1 · 第 6 课）。在 10 份简报中统计每个角色的契约违反次数，然后收紧违反最多的提示。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 角色规格 | 「智能体定义（agent definition）」 | 一个智能体的目标、输入、输出、工具、权限和停止条件，以数据形式表达 |
| 人格 | 「你是一位专家……（You are an expert…）」 | 语气和框架；不是契约 |
| 产物所有权 | 「单一写入者（single writer）」 | 每种产物恰好由一个角色产出 |
| 孤儿输出 | 「无用功（dead work）」 | 某个角色产出但其他角色或最终输出都不使用的东西 |
| 契约检查 | 「输出校验（output validation）」 | 在下一个角色使用之前，按规格检查角色的输出 |

## 延伸阅读

- [CrewAI，智能体与任务](https://docs.crewai.com/concepts/agents)
- [OpenAI Agents SDK，智能体](https://openai.github.io/openai-agents-python/agents/)
- [Anthropic，构建有效的智能体](https://www.anthropic.com/engineering/building-effective-agents)
- [Cemri 等，为什么多智能体 LLM 系统会失败？（2025）](https://arxiv.org/abs/2503.13657)
