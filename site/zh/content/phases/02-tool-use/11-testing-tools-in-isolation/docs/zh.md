# 隔离测试工具

> 工具是一个带契约的函数。先在没有模型的情况下测试这个函数（示例、契约、模糊测试、假后端），然后让模型只做只有它能告诉你的一件事：它是否选对工具并正确填写参数？

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 阶段 2 · 课程 2–6；阶段 0 · 课程 8
**Time:** 约 40 分钟

## 学习目标

- 写五类工具测试：示例、契约检查、带种子的模糊测试（fuzzing）、假 HTTP 后端，以及模型在环的选择评测。
- 用模糊测试找出模型最终一定会触发的崩溃，并要求工具要么返回有效结果，要么抛出带类型的错误。
- 用一个真实的本地服务器测试网络失败模式（500、坏 JSON、不可能的值、超时），无需联网。
- 通过把模型的参数放进真实工具运行来判断它们，而不是通过文本匹配。

## 问题所在

工具被测试的方式和智能体其余部分一样：运行智能体，看看它能不能工作。这很慢、消耗 token、每次运行都有差异（阶段 1 · 课程 3），而且失败时你不知道是工具、描述还是模型出了问题。

大多数工具 bug 不需要模型就能发现。模型*终究会*发送 `"m300"` 或 `"-5 "` 或空字符串。汇率 API *终究会*返回 500 或 `{rate: oops}`。如果工具抛出一个 `ValueError` 而崩溃，循环能存活（阶段 3），但模型得到的是无用的观察结果（课程 5）。直接测试这些情况，只需几毫秒，而且每次提交都测。

## 概念

### 五类测试

| 测试 | 问题 | 需要模型吗？ |
|------|----------|----------------|
| 单元测试（示例） | `parse_duration("1h30m")` 返回 5400 吗？ | 否 |
| 契约 | 模型能用这个工具吗：类型提示、说明何时使用的 docstring、每个参数都有描述？ | 否 |
| 模糊测试 | 在数千个奇怪输入上，它会不会崩溃或返回胡说八道？ | 否 |
| 假后端 | 它是否把每一次上游失败都转换成带类型的错误？ | 否 |
| 选择评测 | 给定真实请求，模型是否选择这个工具，且参数正确？ | **是** |

前四类放进你的常规测试套件（阶段 0 · 课程 8）。第五类是评测：在描述、schema 或模型变化时运行它。

### 模糊测试规则

对任何输入，工具必须做两件事之一：返回有效结果，或抛出一个带类型的 `ToolError`，并附一条给模型的消息。任何其他异常都是 bug。

## 动手构建

```bash
cd code
python3 main.py
```

```text
parse_duration_naive contract problems: ["parameter 'text' is not described in the docstring"]
                     fuzz (500 inputs): ValueError x261 e.g. 'm300', bad result int x42 e.g. '-5 '
parse_duration       contract problems: none
                     fuzz (500 inputs): no crashes

fake rates service:
  EUR   -> 0.92
  XYZ   -> invalid_input: unknown currency 'XYZ'
  ERR   -> upstream_error: rates service returned HTTP 500
  BAD   -> upstream_error: rates service returned invalid JSON
  NEG   -> upstream_error: rates service returned an unusable rate: -1
  SLW   -> upstream_error: rates service unreachable: timed out
  euro  -> invalid_input: currency code must be 3 letters, got 'euro'
```

### 第 1 步：一个工具的两个版本

`parse_duration_naive` 处理正常路径（`1h30m`、`45m`、`90s`），其他一切都回退到 `int(text)`。`parse_duration` 读取更多单位（`45 min`、`2 hours`、`1.5h`），拒绝任何它无法完整读取的东西，把时长限制在 30 天以内，并且每次拒绝都抛出带提示的 `InvalidInput`。

### 第 2 步：契约检查

`contract_problems` 在不调用的情况下检查一个函数：docstring 第一行是否足够长，能让模型知道何时使用该工具，每个参数是否都有类型提示，以及每个参数是否都有描述。naive 工具在最后一项上失败。这些检查能抓住那些会变成含糊 schema 的问题（课程 2 和 6）。

### 第 3 步：带种子的模糊测试

`random_inputs` 把合理的片段（`1h`、`45 min`、`-5`、`ninety`、`12:30`、`999999999h`、一个阿拉伯-印度数字）与随机可打印字符混合，使用固定种子以便失败可复现。`fuzz` 应用上述规则。在 500 个输入中，naive 工具崩溃了 261 次（`int("m300")`），并返回了 42 个不可能的结果：负时长，因为 `int("-5 ")` 欣然解析。修复后的工具：在测试中的五个不同种子下，一个问题都没有。

### 第 4 步：假后端

`FakeRates` 是一个真实的 `ThreadingHTTPServer`，运行在一个随机的本地端口上。它按货币代码返回脚本化的响应：一个好汇率、一个 404、一个 500、格式错误的 JSON、一个负汇率，以及 2 秒延迟。`get_rate` 把每一种映射为 `InvalidInput`（调用方的错）或 `Upstream`（服务的错），这正是课程 5 和阶段 3 · 课程 6 中的可重试/不可重试划分。测试甚至把它指向一个关闭的端口。

### 第 5 步：选择评测，需要模型的部分

```bash
python3 main.py --live
```

十个请求，四个工具，llama3.2 温度设为 0：

```text
ARG   How many seconds is 1h30m?               -> parse_duration({"text": "{\"value\": \"1h30m\"}"})
ok    What's the euro exchange rate today?     -> get_rate({"code": "EUR"})
ARG   Convert 45 minutes to seconds.           -> parse_duration({"text": "{'type': 'string', 'description': 'the duration'}")
ARG   What is 2 hours in seconds?              -> parse_duration({"text": "2h30m"})
...
right tool 10/10, right tool and argument 7/10
```

模型每次都选对了工具。三次参数失败都出在 `parse_duration` 上：值被包进一个 JSON 对象、schema 自身的文本被照抄进来（课程 7 也看到了这个习惯），以及 "2 hours" 被改成了 `"2h30m"`。

**这个评测的第一版报告参数 10/10。** 它检查的是期望文本是否出现在参数里的某处：`"2"` 在 `"2h30m"` 里，`"1h30m"` 在 `{"value": "1h30m"}` 里。修复方法是让真实工具判断每个参数：`seconds_is(7200)` 对模型的值运行 `parse_duration` 并检查结果。一个只匹配文本的测试，会让工具根本无法使用的参数通过。

### 运行测试

```bash
python3 -m unittest -v test_main
```

十三个测试，全部不需要模型：示例和带类型的拒绝、两个工具的契约、序列化、可复现的模糊输入、模糊测试找出 naive 的 bug 并让修复后的工具在五个种子上通过、假后端的成功和每一种失败模式、一次超时、一个不可达的服务，以及拒绝实时 "2h30m" 的参数检查。

## 运用它

| 工具 | 用于 |
|------|-----|
| `pytest` / `unittest` | 单元、契约和假后端测试 |
| Hypothesis | 基于属性的测试：生成失败输入并*缩减*到最小案例 |
| `responses`、`respx`、VCR.py | 对调用 API 的工具伪造或录制 HTTP |
| MCP Inspector | 手动调用 MCP 服务器的工具，无需模型 |
| promptfoo、Inspect、Braintrust | 跨模型和提示词版本运行工具选择评测 |

## 交付它

`outputs/skill-tool-test-suite.md` 是一项技能，它为智能体的工具写一套完整的测试套件（示例、契约检查、遵循"有效结果或带类型错误"规则的带种子模糊测试、覆盖每一种上游失败的本地假后端），外加一个用真实工具判断参数的选择评测。

## 练习

1. **简单。** 给 `UNITS` 加上 `"1d"`（天）。如果你破坏了 30 天的上限，哪个现有测试会抓住它？
2. **中等。** 用 Hypothesis 重写模糊测试器（`@given(st.text())`）。它为 naive 工具找到的最小失败输入是什么？
3. **中等。** 添加一个假后端案例，返回 200 但内容是一个 HTML 错误页。`get_rate` 会抛出什么？
4. **困难。** 在温度 0.7 下运行选择评测，五次。哪些请求是稳定的，哪些在正确和错误的参数之间摇摆？

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 契约测试（Contract test） | "schema 检查" | 检查工具的签名和文档是否给了模型所需的东西 |
| 模糊测试（Fuzzing） | "随机测试" | 用许多生成的输入运行函数以发现崩溃 |
| 带类型的拒绝（Typed refusal） | "校验错误" | 一个带类别和消息的 `ToolError`，而不是崩溃 |
| 假后端（Fake backend） | "模拟服务器" | 一个行为像真实 API（包括其失败）的本地服务器 |
| 选择评测（Selection eval） | "工具使用评测" | 向真实模型发送真实请求，检查工具选择和参数 |

## 延伸阅读

- [Hypothesis documentation](https://hypothesis.readthedocs.io/)
- [Python docs, `http.server`](https://docs.python.org/3/library/http.server.html)
- [Model Context Protocol, Inspector](https://modelcontextprotocol.io/docs/tools/inspector)
- [Anthropic Engineering, *Writing effective tools for agents*: evaluating your tools](https://www.anthropic.com/engineering/writing-tools-for-agents)
