# 面试题目

AI agent 与 LLM 工程面试的练习题，发布于
[/interviews/](https://agentic-ai-from-scratch.vercel.app/interviews/)。每道题目都会链接到
讲解它的课程。

- `cards.json` 按展示顺序列出各个主题。
- `<card>/<NN-slug>.md` 表示一道题目。slug 会成为 URL：`/interviews/<card>/<slug>/`。
- `node scripts/build.mjs` 用于渲染页面；`node scripts/build.mjs --check` 用于校验每个文件。

## 格式

```markdown
# A title that states the situation, not "What is X?"

> The scenario, written as the interviewer would say it, ending with the question.

**Level:** 1 | 2 | 3 | 4
**Type:** Concept | Debug | Design | Trade-off | Estimate | Code
**Time:** ~N minutes
**Taught in:** 03-the-agent-loop/03-stop-conditions-max-steps, 03-the-agent-loop/12-debugging-a-stuck-loop

## Short answer

What a strong candidate says in the first minute. One paragraph.

## Full answer

### Subheadings, short paragraphs, a table where it helps

## Follow-ups

- **L3.** The next question an interviewer asks. *Expected:* what a good answer contains.

## Wrong answers

- "A plausible wrong answer, quoted." Why it's wrong.
```

分级：1 基础（筛选），2 实践者（做过 agent），3 资深（负责一个系统），
4 Staff（跨系统制定方向）。

## 规则

- `Taught in` 必须指向真实存在的课程（`<phase-id>/<lesson-id>`）。否则构建会失败。
- 答案必须与课程保持一致。如果引用了某个数字，它必须来自课程的真实输出
  或所链接的来源。
- 至少给出两个追问和三个错误答案。错误答案应当是人们真正会给出的那种答案。
