# 课程模板

每节新课程都复制这个结构。`docs/en.md` 一旦存在，课程就会在网站上**上线**，所以不要合并写了一半的课程。

## 目录

```text
phases/<NN-phase-id>/<NN-lesson-id>/
├── docs/en.md          the lesson (format below)
├── code/main.py        runnable implementation, stdlib-first, offline by default
├── code/test_main.py   unittest suite: 5+ tests, no network, no API keys
├── quiz.json           6 questions: 1–2 pre, 3 check, 1–2 post
└── outputs/            at least one artifact: skill-*.md or prompt-*.md
```

目录 id 必须与 `curriculum.json` 完全一致。

## 代码规则

- **默认离线。** 使用脚本模型（一个重放固定助手消息的函数），使 `python3 code/main.py` 无需密钥、无需联网即可运行。
- **用两个环境变量接入真实模型。** `AGENT_BASE_URL` + `AGENT_MODEL`（可选 `AGENT_API_KEY`）对接任何兼容 OpenAI 的 `/chat/completions` 端点。
- **注入模型。** 将 `llm` 作为参数，这样测试可以传入假模型。
- **标准库优先。** 如果需要某个包，添加 `code/requirements.txt` 并在课程头部说明。
- **错误即观察。** 工具失败返回字符串；绝不让循环崩溃。
- **绝不对模型输出使用 `eval`。** 将工具参数视为不可信输入。
- Python 3.10+。

## docs/en.md 格式

```markdown
# <Lesson Title>

> <One-line motto, the idea that sticks.>

**Type:** Build | Learn
**Languages:** Python 3.10+ (stdlib only)
**Prerequisites:** <Phase N · Lesson title>, or None
**Time:** ~<minutes> minutes

## Learning Objectives

- 3–4 bullets that start with a verb: Implement…, Explain…, Measure…

## The Problem

2–3 paragraphs. A concrete failure the learner has hit or will hit. No theory yet.

## The Concept

Tables and short sections. Build the mental model before any code.
Use tables or SVG for diagrams (no ASCII art).
SVG files go in `docs/assets/` and are linked as `![what it shows](assets/name.svg)`;
the build copies them to the site and `--check` fails on a missing one.

## Build It

Run-it-first command, then `### Step 1: …`, `### Step 2: …` walking through `code/main.py`.
Show real output. If you ran it against a real model, show what actually happened,
including failures. Those are the best teaching moments.
End with how to run the tests.

## Use It

How production frameworks do the same thing (a table works well).

## Ship It

What's in `outputs/` and how to use it.

## Exercises

1. **Easy.** …
2. **Medium.** …
3. **Medium.** …
4. **Hard.** …

## Key Terms

| Term | What people say | What it actually means |
|------|-----------------|------------------------|

## Further Reading

- Primary sources first: papers, official docs.
```

网站会解析 `# 标题`、`>` 格言以及四行 `**Key:**` 作为课程头部信息，因此请严格保持这种格式。

## quiz.json 格式

```json
{
  "lesson": "<lesson-id>",
  "title": "<Lesson Title>",
  "questions": [
    {
      "stage": "pre",
      "question": "…",
      "options": ["…", "…", "…", "…"],
      "correct": 1,
      "explanation": "Why the right answer is right, in one or two sentences."
    }
  ]
}
```

`stage` 取值为 `pre`（阅读前提问）、`check`（阅读中）或 `post`（读完后应用）。
`correct` 是 `options` 中从 0 开始的索引。

## 提交 PR 之前

```bash
python3 scripts/test_lessons.py <your-lesson-id>   # your tests pass
node scripts/build.mjs                              # regenerates README, ROADMAP, phase pages, site data
node scripts/build.mjs --check                      # structure + quiz validation (same as CI)
```

把重新生成的文件与你的课程一起提交。
