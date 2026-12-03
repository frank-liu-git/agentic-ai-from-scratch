# 贡献指南

感谢你帮助建设 **从零构建 Agentic AI**。全部 163 节课都已写完，因此最有价值的贡献是修正、真实模型结果和新的面试题。

## 贡献方式

| 贡献 | 方式 |
|--------------|-----|
| **补充真实模型结果** | 运行课程的 `--real` 模式并提交其真实输出，包括失败案例 |
| **提议新课程** | 提一个"课程提议"issue；遵循 [LESSON_TEMPLATE.md](LESSON_TEMPLATE.md) |
| **修正课程** | 错别字、错误论断、失效代码。小改动无需 issue，直接提 PR 也欢迎 |
| **报告 bug** | 使用"Bug 报告"issue 表单；附上课程 id 和你的 Python 版本 |
| **建议课程** | 提一个 issue，说明它解决的问题以及在课程中的位置 |
| **改进网站** | `site/` 是纯 HTML、CSS 和 JS，没有构建框架 |

## 课程基本准则

1. **先构建，后使用。** 先手写实现该模式（尽可能只用标准库），再展示框架。
2. **离线可运行。** `python3 code/main.py` 必须在没有 API 密钥的情况下，用脚本模型就能运行。
3. **有测试。** 至少 5 个不需要联网的单元测试。
4. **诚实。** 如果你用真实模型运行并出现了有趣的失败，就把它展示出来，不要粉饰掉失败。
5. **有交付物。** 每节课都要在 `outputs/` 留下一个工件。
6. **一手资料。** 在"延伸阅读"中链接论文和官方文档。

## 工作流程

```bash
git clone https://github.com/Ramakm/agentic-ai-from-scratch.git
cd agentic-ai-from-scratch
git checkout -b lesson/03-02-react

# write phases/03-the-agent-loop/02-react-reason-act-observe/...

python3 scripts/test_lessons.py 02-react      # run your lesson's tests
node scripts/build.mjs                        # regenerate README contents, ROADMAP, phase pages, site data
node scripts/build.mjs --check                # what CI runs
```

把重新生成的文件和你的课程一起提交，然后使用模板提交 PR。

### 在本地预览网站

```bash
node scripts/build.mjs          # also copies lesson content into site/content/
python3 -m http.server -d site 8000
# open http://localhost:8000
```

## 修改课程大纲

`curriculum.json` 是阶段、课程 id、标题和时长的唯一数据源。重命名或重新排序课程会改变 URL 和人们已保存的进度，所以请先提 issue。

生成文件（请勿手动编辑）：`README.md` 中 `CONTENTS` 标记之间的部分、`ROADMAP.md`、`phases/*/README.md`、`site/assets/data.js`、`site/llms.txt`。

## 写作风格

- 用朴素、直接的语言。短句。术语首次出现时加以解释。
- Python：使用类型注解、小函数，对读者可能调用的任何内容写 docstring。
- 课程正文中不要使用表情符号。

## 行为准则

友善待人，假定对方出于善意。参见 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。

有问题？发起讨论或联系维护者：

<a href="https://www.linkedin.com/in/ramakrushnamohapatra"><img src="assets/readme/icons/linkedin.svg" width="16" height="16" alt="LinkedIn"> ramakrushnamohapatra</a><br>
<a href="https://www.instagram.com/techwith.ram/"><img src="assets/readme/icons/instagram.svg" width="16" height="16" alt="Instagram"> techwith.ram</a><br>
<a href="https://x.com/techwith_ram"><img src="assets/readme/icons/x.svg" width="16" height="16" alt="X (Twitter)"> techwith_ram</a>
