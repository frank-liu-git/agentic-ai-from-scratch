---
name: streaming-review
description: >
  审查并修复通过 SSE 流式输出 LLM 响应的代码：按网络数据块切行的解析器、非增量 UTF-8 解码、
  在流结束前就解析工具调用参数、缺失用量统计、没有 TTFT 测量，以及会缓冲的代理。
  当流式“本地正常但生产环境出错”、回复乱码，或工具调用只在流式时失败时使用。
---

# Streaming Review

逐项检查。引用代码，解释故障，然后修复它。

1. **行缓冲。** 代码是否直接对每个网络数据块按 `\n` 切分？它必须跨数据块缓冲不完整的行，并处理 `\n`、`\r\n` 和 `\r`（包括被切到两个数据块之间的 `\r\n`）。
2. **UTF-8。** 是否对每个数据块调用 `.decode()`？用增量解码器（Python 中 `codecs.getincrementaldecoder("utf-8")`，JavaScript 中带 `{stream: true}` 的 `TextDecoder`）。
3. **事件边界。** 事件以空行结束。多个 `data:` 行用 `\n` 连接。注释行（`:`）要忽略。`event:` 名要遵守（Anthropic 使用它们）。
4. **工具调用。** 分片必须按 `index`（OpenAI）或内容块索引（Anthropic `input_json_delta`）合并。参数只在流或块结束后才解析。
5. **读取。** 用近似非阻塞的读取（`read1`、`iter_bytes`、`reader.read()`），而不是等缓冲区填满的定长读取。
6. **用量与指标。** 需要的地方是否设置了 `stream_options.include_usage`？是否记录了首 token 时间？
7. **基础设施。** 代理是否缓冲 SSE（nginx `proxy_buffering off` 或 `X-Accel-Buffering: no`）？读取和空闲超时对慢速生成是否足够长？
8. **健壮性。** 小模型可能把工具调用流式输出成纯文本。是否被检测到并校验，还是原样展示给用户？

永远加一个测试：把录制的流**逐字节**喂入，检查结果与整体喂入时一致。

参考：Agentic AI from Scratch，阶段 0，第 6 课。
