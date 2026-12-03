# 技能与 SKILL.md

> 技能（skill）是一个包含 `SKILL.md` 的文件夹：一个名称、一段说明何时使用的描述，以及指令。智能体始终能看到每个技能的描述，只有当任务匹配时才加载某个技能的指令，并且只有当指令指向时才读取该技能的附加文件。这就是渐进式披露（progressive disclosure），它让智能体以五十个句子的成本携带五十个技能。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** Phase 10 · Repository maps & context（仓库地图与上下文）；Phase 4 · Context is the program（上下文即程序）；Phase 7 · Tools, resources & prompts（工具、资源与提示词）
**Time:** 约 45 分钟

## 学习目标

- 解析并校验 `SKILL.md` 的 frontmatter：名称格式、与文件夹的匹配、描述长度，以及"何时使用"。
- 实现三级加载：系统提示词中的目录、按需加载正文、按需加载捆绑文件。
- 测量渐进式加载与全部加载之间的 token 差异。
- 写出能让正确技能被选中的描述。

## 问题所在

你团队的智能体需要知道如何写发布说明、如何分诊生产告警、你们的 PDF 报告是什么样式，以及如何调试卡住的智能体。你把所有这些都粘贴进系统提示词。它有 20,000 个 token，每个请求都要为它付费，而且模型把发布说明规则与告警处理手册混为一谈。

你需要这些知识*可用*，但不*在场*。而且维护每一项专业知识的负责人应该能修改它，而不必编辑一个巨大的提示词。

## 概念

| 级别 | 模型看到什么 | 何时 | 成本 |
|-------|---------------------|------|------|
| 1. 目录（Catalog） | 每个技能的 `- name: description` | 始终，在系统提示词中 | 每个技能约一句话 |
| 2. 指令（Instructions） | `SKILL.md` 正文 | 智能体调用 `load_skill(name)` 之后 | 仅针对匹配的任务 |
| 3. 资源（Resources） | 捆绑文件：模板、样式指南、脚本、参考资料 | 指令说要读某个文件时 | 仅所需文件 |

一个技能文件夹：

| 文件 | 用途 |
|------|---------|
| `SKILL.md` | Frontmatter（`name`、`description`）+ 指令 |
| `STYLE.md`、`reference/*.md` | 附加知识，仅在需要时读取 |
| `scripts/*.py` | 智能体可以运行的代码，而不必重新推导 |

**描述就是触发器。** 在第 1 级，它是模型做决定时拥有的全部信息。描述必须说明技能*做什么*以及*何时*使用。"Helps with documents." 匹配一切，也等于什么都没匹配。

## 动手构建

```bash
cd code
python3 main.py
```

这个演示会发现本课程自己的 `skills/` 文件夹，也就是你用 `npx skills add` 安装的那些技能。

### 第 1 步：解析 frontmatter

```python
meta, body = parse_frontmatter(text)
# description: >        <- folded: lines joined with spaces
#   Diagnose a misbehaving AI agent ...
```

`SKILL.md` 的 frontmatter 是 YAML。我们只解析技能会用到的子集（`key: value`、折叠 `>` 和字面 `|` 块），而不是引入一个 YAML 库。

### 第 2 步：校验

```python
if not NAME_RE.match(name) or len(name) > 64: ...      # lowercase letters, digits, hyphens
elif name != folder.name: ...                          # the folder is the skill's identity
if len(desc) > 1024: ...
elif not re.search(r"\b(use when|use it when|trigger|when (?:the|a|someone|you))", desc, re.I):
    problems.append("description doesn't say WHEN to use the skill ...")
```

硬性错误（名称缺失或格式错误、描述缺失）会拒绝该技能。没有"何时"的描述仍会加载，但带一条警告。

### 第 3 步：三个级别

```python
def catalog(self):                        # level 1
    return "\n".join(f"- {s.name}: {s.description}" for s in self.skills.values())

def load_skill(self, name):               # level 2
    return s.body + "Bundled files you can read with read_skill_file: ..."

def read_skill_file(self, name, path):    # level 3, jailed to the skill's folder
```

### 第 4 步：运行它

```text
discovered 5 skills in skills/
  level 1 (names + descriptions, always in context): ~517 tokens
  all bodies loaded up front instead:                ~4352 tokens

task: My agent keeps calling the same tool forever and never answers. Help?
loaded skills: ['debug-my-agent'] (+~762 tokens)
answer: Following the debug-my-agent skill: paste your agent's trace and I'll start with the stop condition, since a loop that never ends usually lacks one.

validating sample skills:
  loaded: ['pdf-report', 'vague']
  Bad_Name: name 'Bad_Name' must be lowercase letters, digits and hyphens, at most 64 characters; description doesn't say WHEN to use the skill (add 'Use when …' or trigger phrases)
  vague: description doesn't say WHEN to use the skill (add 'Use when …' or trigger phrases)
  level 3: pdf-report bundles ['STYLE.md']; read on demand -> 'Fonts: Inter 11pt. Colours: #1f2937 text, #2563eb accents.'
```

这个任务花费了约 517 + 762 个 token 的技能上下文，而不是约 4,352 个。有 50 个技能时差距会大得多。课程的五个技能都通过了校验：它们的描述都以触发短语结尾。

### 运行测试

```bash
python3 -m unittest -v
```

## 实际应用

| 在哪里 | 技能如何被发现与加载 |
|-------|---------------------------------|
| Claude Code | 个人技能在 `~/.claude/skills/`，项目技能在 `.claude/skills/`，还有来自插件的技能；描述展示给模型，使用时加载正文 |
| Claude 应用与 API | 上传技能；任务匹配时模型加载它们 |
| Claude Agent SDK | 从与 Claude Code 相同的文件系统位置加载技能 |
| 其他智能体 | 该格式作为开放标准（Agent Skills）发布，`npx skills add` 这类工具可给多个智能体安装技能 |
| 本课程 | `npx skills add Ramakm/agentic-ai-from-scratch` 安装五个辅导技能；每节课的 `outputs/skill-*.md` 都遵循同样的 frontmatter |

技能与 MCP 互补：MCP 服务器给智能体新的*能力*（可调用的工具），而技能给它*专业知识*（如何完成一项任务，可能会用到那些工具）。

## 交付成果

`outputs/skill-skill-author.md` 是一份用于编写技能的技能：选一个与文件夹匹配的名称，写一段包含"做什么 + 何时用"的描述，正文只保留步骤，把长参考资料移到正文指向的捆绑文件中。

## 练习

1. **简单。** 把三节课的 `outputs/skill-*.md` 文件放进一个临时的 `skills/` 文件夹（每个一个子文件夹，重命名为 `SKILL.md`）。它们能通过校验吗？
2. **中等。** 两个描述的技能重叠："Write release notes" 和 "Write a changelog"。给真实模型 10 个任务，统计选错次数。重写描述直到它选对。
3. **中等。** 添加 `scripts/` 资源：一个包含 `count_words.py` 的技能，以及一个在第 3 课沙箱中运行它的 `run_skill_script` 工具。
4. **困难。** 添加预算：如果目录超过 N 个 token，只包含与任务嵌入相似度最高的前 k 个技能（第四阶段），并说明隐藏了多少个。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 技能（Skill） | "智能体插件" | 一个包含指令和资源的文件夹，智能体在相关时加载它 |
| SKILL.md | "技能文件" | 技能的入口：YAML frontmatter 加 Markdown 指令 |
| 渐进式披露（Progressive disclosure） | "懒加载" | 始终展示描述，按需加载指令，仅在需要时加载资源 |
| 描述（Description） | "触发器" | 模型用它决定是否加载技能的一两句话 |
| 捆绑资源（Bundled resource） | "技能文件" | 技能文件夹中的附加文件，仅在指令需要时读取 |

## 延伸阅读

- [Anthropic，用 Agent Skills 让智能体适应真实世界（2025）](https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills)
- [Claude 文档：Agent Skills 概览](https://docs.claude.com/en/docs/agents-and-tools/agent-skills/overview)
- [Claude Code：技能](https://docs.claude.com/en/docs/claude-code/skills)
- [Agent Skills 开放规范](https://agentskills.io/)
- [Anthropic 技能仓库](https://github.com/anthropics/skills)
