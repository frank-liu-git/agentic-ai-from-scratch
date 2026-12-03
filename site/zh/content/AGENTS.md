# AGENTS.md

在本仓库中工作的 AI 编码智能体的操作指南。

## 本仓库是什么

一门免费课程 **从零构建 Agentic AI**：16 个阶段、163 节课，通过在使用框架之前手工构建每一种模式来教授智能体知识。`site/` 中的网站由同一份内容生成。

## 目录结构

| 路径 | 内容 |
|------|------|
| `curriculum.json` | 唯一数据源：阶段、课程 id、标题、时长、维护者信息 |
| `phases/<phase>/<lesson>/` | 一节课程：`docs/en.md`、`code/`、`quiz.json`、`outputs/` |
| `interviews/<card>/<NN-slug>.md` | 面试题，由构建脚本渲染到 `/interviews/`。格式见 `interviews/README.md` |
| `skills/<name>/SKILL.md` | 通过 `npx skills add Ramakm/agentic-ai-from-scratch` 安装的导师技能 |
| `scripts/build.mjs` | 生成网站数据、README 目录、路线图、阶段 README、llms.txt |
| `scripts/test_lessons.py` | 独立运行每节课的测试 |
| `site/` | 静态网站（HTML/CSS/JS，无框架） |

## 规则

- 当且仅当 `docs/en.md` 存在时，课程才算**已上线**。绝不要创建占位的 `docs/en.md`。
- 严格遵循 [LESSON_TEMPLATE.md](LESSON_TEMPLATE.md)。网站会解析头部行。
- 课程代码必须能用脚本模型离线运行，并在无网络的情况下通过测试。
- 不要手动编辑生成文件。请运行 `node scripts/build.mjs`。
- 完成前：`python3 scripts/test_lessons.py` 和 `node scripts/build.mjs --check` 必须通过。
- 绝不要提交密钥、`.env` 文件或 API 密钥。课程代码只从环境变量读取密钥。
- 不要声称你没有实际运行过的结果。如果课程展示模型输出，那必须是真实输出。

## 命令

```bash
python3 scripts/test_lessons.py           # all lesson tests
node scripts/build.mjs                    # regenerate derived files
node scripts/build.mjs --check            # CI check: stale files + structure + quiz validation
python3 -m http.server -d site 8000       # preview the site
```
