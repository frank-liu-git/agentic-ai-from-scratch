# 用 Ollama 运行本地模型

> 本地模型免费、私密、随时可用。但它也会悄悄截断你的提示词、冷启动很慢，而且不一定能调用工具。在 Agent 发现之前，先你自己搞清楚这些。

**Type:** 构建
**Languages:** Python 3.10+（仅用标准库）
**Prerequisites:** 阶段 0 · 你的 Agent 开发环境
**Time:** 约 40 分钟

## 学习目标

- 查询 Ollama 原生 API，获取模型列表、真实上下文长度，以及是否支持工具。
- 测量对 Agent 真正重要的指标：冷启动加载时间、热调用延迟、每秒 token 数。
- 用 `temperature: 0` 和 `seed` 让本地模型在测试中变得确定。
- 发现并修复由过小的 `num_ctx` 引起的静默提示词截断。

## 问题所在

你拉取了 `llama3.2`，把 Agent 指向它，然后粘贴进一份 20 页的文档。模型自信地回答了，但它根本没看到文档的前半部分。没有报错，没有任何警告。

本地模型的故障模式与托管 API 不同：

- **上下文是配置出来的，不是天生就有的。** `llama3.2` *训练*时用的是 131,072 token 的上下文，但 Ollama 按你要求的任意 `num_ctx` 运行它，而默认值远远更小。超出的部分会被静默丢弃。
- **能力因模型而异。** 有些模型根本不能调用工具，embedding 模型不能聊天。而你的 Agent 循环默认它们都能。
- **第一次调用很慢。** 把 2 GB 权重加载进内存需要几秒钟。然后模型在空闲 5 分钟后会自行卸载。

本节课构建的客户端会让这三点都可见。

## 核心概念

### 两套 API，一个服务器

Ollama 在端口 `11434` 上提供两套 API：

| API | 端点 | 用来做什么 |
|-----|-----------|------------|
| **原生** | `/api/tags`、`/api/show`、`/api/chat`、`/api/ps` | 模型元数据、加载控制、耗时统计 |
| **OpenAI 兼容** | `/v1/chat/completions` | 那些也需要跑在托管服务商上的 Agent 代码 |

Agent 课程使用 OpenAI 兼容 API，以保持可移植性。本节用原生 API，因为只有它会报告能力、上下文长度和耗时。

### `/api/show` 告诉你什么

```json
{
  "capabilities": ["completion", "tools"],
  "details": {"family": "llama", "parameter_size": "3.2B", "quantization_level": "Q4_K_M"},
  "model_info": {"llama.context_length": 131072}
}
```

- `capabilities` 是对“这个模型能调用工具吗？”（`tools`）、“它能聊天吗？”（`completion`）、“它是用来搜索的吗？”（`embedding`）的诚实回答。
- `*.context_length` 是模型**训练**时的上下文，是 `num_ctx` 的上限。
- `Q4_K_M` 是量化方式：权重以约 4 位存储，这就是 3.2B 模型能塞进 2 GB 的原因。

### 对 Agent 重要的选项

| 选项 | 默认值 | 为什么你要关心 |
|--------|---------|--------------|
| `num_ctx` | 很小（几千 token） | 超出它的提示词 token 会被静默丢弃。长输入要设置它；它会消耗内存 |
| `temperature` | 0.8 | 工具调用和测试用 `0` |
| `seed` | 随机 | 固定它（配合 temperature 0）以获得可复现的输出 |
| `keep_alive` | `5m` | 模型保持加载的时长。开发时用 `"1h"`，`0` 表示立即卸载 |

### 耗时就在响应里

每个非流式的 `/api/chat` 回复都包含 `load_duration`、`prompt_eval_count`、`prompt_eval_duration`、`eval_count` 和 `eval_duration`，所有时长单位都是**纳秒**。每秒 token 数是 `eval_count / eval_duration`。留意 `prompt_eval_count`：它才是模型实际读取的提示词 token 数。

## 动手构建

```bash
cd code
python3 main.py           # offline, replays numbers recorded from a real run
python3 main.py --live    # your Ollama
```

### 第 1 步：可替换传输层的客户端

`Ollama` 接受一个 `transport(method, path, body) -> dict`。生产环境中是 `http_transport`（urllib）。测试中是 `fake_transport`，重放从真实 Ollama 0.15 运行记录下来的响应。客户端代码相同，无需服务器。

### 第 2 步：带能力信息的模型清单

`models()` 调用 `/api/tags`，再对每个模型调用 `/api/show`。`pick_chat_model` 优先选 `$AGENT_MODEL`，然后是有 `tools` 的任意模型，绝不选 embedding 模型。下面是在笔记本上的一次真实运行：

```text
model                      params    quant    size  trained ctx  capabilities
nomic-embed-text:latest      137M      F16   0.3GB        2,048  embedding
moondream:latest               1B     Q4_0   1.7GB        2,048  completion, vision
llama3.2:latest              3.2B   Q4_K_M   2.0GB      131,072  completion, tools

using llama3.2:latest (tools: yes)
```

### 第 3 步：冷启动、热调用、速度

演示会卸载模型（`keep_alive: 0`），然后调用两次：

```text
cold start: load 4.37s   warm: load 0.10s   speed 37 tok/s
```

4 秒的首次调用对人来说没问题。对 Agent 测试套件，或者对一个 3 秒超时的请求，就不行了。预热模型，或者提高 `keep_alive`。

### 第 4 步：确定性

```text
deterministic (temperature 0, seed 42): 'Paris.' == 'Paris.' -> True
```

这正是本地模型能用于“打到真实模型”的测试的原因。

### 第 5 步：静默截断

同一段约 21,000 字符的提示词，用两种上下文大小发送：

```text
same prompt (21,230 chars, chars/4 guesses ~5,307 tokens):
  num_ctx=2048 -> model read 2,048 tokens   num_ctx=8192 -> 4,033 tokens
```

在 `num_ctx=2048` 时，一半提示词被丢弃了，没有报错也没有警告，只有一个被封顶的 `prompt_eval_count`。还要注意估算错了：“字符数 ÷ 4”猜的是 5,307 token，而真正的 tokenizer 数出的是 4,033。这个经验法则只能用来做预算，绝不能用来设上限；要相信 `prompt_eval_count`。

### 运行测试

```bash
python3 -m unittest -v test_main
```

## 应用

- **Modelfile** 可以把选项固化进去：`FROM llama3.2` 加上 `PARAMETER num_ctx 16384` 就创建了一个始终以更大窗口运行的模型（`ollama create`）。
- **`OLLAMA_CONTEXT_LENGTH`** 和 **`OLLAMA_KEEP_ALIVE`** 设置服务器范围的默认值。**`OLLAMA_NUM_PARALLEL`** 控制一个模型同时处理多少请求；到 Phase 8 你就会撞上它。
- **`ollama ps`** 显示什么被加载了、占多少内存、何时卸载。
- **LM Studio**、**llama.cpp 的 server** 和 **vLLM** 暴露同样的 OpenAI 兼容 API，所以本课程的 Agent 代码无需修改就能在它们上面跑。

## 交付

`outputs/skill-local-model-check.md` 是一份你的编码 Agent 可以加载的 skill。它检查你的本地模型，为 Agent 任务挑出合适的那个，并为该任务设置 `num_ctx`、`temperature`、`seed` 和 `keep_alive`。

## 练习

1. **简单。** 调用 `/api/ps`，打印 `ollama ps` 风格的输出：哪些模型被加载了，何时过期。
2. **中等。** 写 `fits(prompt, model, num_ctx)`：发送提示词时带上 `num_predict: 0`，读取 `prompt_eval_count`，当提示词被截断时返回 `False`。
3. **中等。** 对你拥有的每个聊天模型，在 `num_ctx` 为 2048、8192、32768 时测每秒 token 数。更大的窗口会让生成慢多少？
4. **困难。** 拉取 `qwen3`（或其他支持工具的模型），分别对 `llama3.2` 和它运行 Phase 3 · 第 1 课的 Agent 循环。哪一个把工具调用写成了文本，而不是使用 `tool_calls`？

## 关键术语

| 术语 | 大家怎么说 | 实际含义 |
|------|-----------------|------------------------|
| `num_ctx` | “上下文大小” | Ollama 为本次运行分配的上下文窗口；超出部分会被丢弃 |
| 训练上下文（Trained context） | “最大上下文” | 模型训练时所用的最长上下文：`num_ctx` 的上限 |
| 量化（Quantization） | “Q4” | 用更少的位数（约 4 位）存储权重以节省内存，代价是少量质量损失 |
| 冷启动（Cold start） | “第一次调用很慢” | 在产出第一个 token 前把权重加载进内存 |
| `keep_alive` | “保持加载” | 模型在最后一次请求后留在内存里多久 |

## 延伸阅读

- [Ollama API 参考](https://github.com/ollama/ollama/blob/main/docs/api.md)
- [Ollama FAQ：上下文窗口、keep_alive、并行请求](https://github.com/ollama/ollama/blob/main/docs/faq.md)
- [Ollama Modelfile 参考](https://github.com/ollama/ollama/blob/main/docs/modelfile.md)
- [Hugging Face，量化概览](https://huggingface.co/docs/transformers/main/en/quantization/overview)
