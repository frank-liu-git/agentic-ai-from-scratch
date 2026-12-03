# 语音智能体

> 在语音中，时机就是界面。什么时候开始说话、第一个词多快到来、什么时候因为对方开始说话而停下：这些搞错了，再聪明的智能体听起来也像个坏掉的。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 14.01 · 为智能体构建流式 UI；13.04 · 提示缓存与延迟
**Time:** 约 55 分钟

## 学习目标

- 布置语音流水线（语音活动检测、语音转文字、智能体、文字转语音）及其延迟预算。
- 选择轮次结束的静默阈值，并观察太短（打断人说话）和太长（回复迟缓）分别是什么样子。
- 通过逐句说话、其余内容仍在生成时就开始播放，来缩短首个音频的时间。
- 处理抢话（barge-in）：忽略回声和咳嗽、在真正的人声时停下，并且只在历史中记录用户实际听到的内容。

## 问题所在

文字聊天能容忍很多。等两秒没关系，用户无法在回复中途插话，停顿也没有意义。语音几乎什么都不容忍：
- **停顿有歧义。**「我想改一下订单……改成周四送达」：中间那半秒停顿并不是轮次结束。
- **沉默让人以为坏了。** 在人类对话中，一个人说完到另一个人开始之间的间隔通常只有几百毫秒。
- **人会插话。**「不，等等，周三！」如果智能体继续说，它看起来就像没在听。如果它停下了，但历史说它已经说完了整段回复，那么下一轮就会提到用户从没听到过的内容。

## 核心概念

### 流水线及其预算

```text
mic ─▶ VAD ─▶ end of turn? ─▶ STT final ─▶ agent (LLM TTFT + generation) ─▶ TTS ─▶ speaker
          wait for silence      ~150 ms        ~400 ms + tokens              ~180 ms to first audio
```

模拟中的数字只是示意，并非对任何产品的测量。关键在于它们如何累加。每个能流式处理的阶段（STT 部分结果、LLM token、按句的 TTS）都会把自己的耗时从关键路径上拿掉。

### 轮次结束

| 静默阈值 | 效果 |
|----------|------|
| 太短 | 思考中的停顿被当成轮次结束：智能体回答了半个问题 |
| 太长 | 每次回复前都有一段死寂 |
| 更好 | 阈值加上对*说了什么*的检查：结尾的「to…」或「and…」说明对方还没说完（语义端点检测，semantic endpointing） |

### 抢话

| 信号 | 是否应让智能体停下？ |
|------|----------------------|
| 智能体自己的声音回声进麦克风 | 否：回声消除加阈值 |
| 咳嗽或短促噪声 | 否：要求约 200 ms 连续人声 |
| 用户说话 | 是：停止音频、取消剩余生成，转为聆听 |

抢话之后，历史中的助手消息必须**只包含实际播放过的词**，并标记为已中断。否则模型会以为自己说了用户从没听到的话，并在后面引用它们。

## 动手构建

```bash
cd code
python3 main.py
```

### 第 1 步：轮次结束

```python
def end_of_turn(energy, silence_ms):
    heard, quiet = False, 0
    for i, e in enumerate(energy):
        if e > SPEECH_THRESHOLD:
            heard, quiet = True, 0
        elif heard:
            quiet += FRAME_MS
            if quiet >= silence_ms:
                return (i + 1) * FRAME_MS
```

### 第 2 步：首个音频

使用「整段回复」时，TTS 在最后一个 token 之后才开始。使用「逐句」时，第一句完整后 TTS 立即开始，其余句子在第一句播放期间被合成。

### 第 3 步：抢话

```python
run = run + FRAME_MS if e > SPEECH_THRESHOLD else 0
if run >= confirm_ms:                                  # 200 ms of continuous speech
    heard = int(stop / 1000 * lat.words_per_s)         # words actually played so far
    return stop, " ".join(agent_words[:heard])
```

### 输出

```text
1. END OF TURN: "I'd like to change my order..." (460 ms pause) "...to arrive on Thursday."

  the user actually stops talking at 2860 ms
  silence threshold  300 ms -> turn ends at 1800 ms: CUT OFF mid-sentence
  silence threshold  500 ms -> turn ends at 3360 ms: ok, waited 500 ms after they finished
  silence threshold  700 ms -> turn ends at 3560 ms: ok, waited 700 ms after they finished
  silence threshold 1200 ms -> turn ends at 4060 ms: ok, waited 1200 ms after they finished

2. TIME TO FIRST AUDIO (illustrative component latencies)

  whole reply            1480 ms after the end of turn
  sentence by sentence    880 ms after the end of turn
  add the 700 ms end-of-turn wait: the user hears silence for 1580 ms at best,
  against typical gaps of a few hundred ms between turns in human conversation

3. BARGE-IN: the user talks over the agent

  echo of the agent's own voice only: barge-in triggered? False
  a 100 ms cough: barge-in triggered? False
  the user says "no wait, Wednesday" at 1800 ms: agent stops at 2000 ms
  the user heard:        "Sure, I can change that."
  the agent had planned: "Sure, I can change that. Your order 1042 will now arrive on Thursday instead of Tuesday. Is there anything else you'd like to change?"
  history records: {'role': 'assistant', 'content': 'Sure, I can change that. [interrupted]'}
```

解读：

- **500 ms 勉强扛过了 460 ms 的停顿，但也只是勉强。** 用户的停顿可能更长，单靠静默阈值来检测轮次结束很脆弱。
- **即使逐句流式，间隔仍有 1.6 秒，**其中大部分花在确认用户已经说完上。这就是为什么生产系统会预测轮次结束，而不只是等待沉默，并会投机性地提前开始工作。
- **抢话之后，智能体的历史里只有「Sure, I can change that.」。** 这就是用户实际听到的全部，所以下一轮不会以为他们听到了「Thursday」。

### 运行测试

```bash
python3 -m unittest -v
```

## 应用场景

| 关注点 | 这里 | 生产环境 |
|---------|------|------------|
| VAD | 能量阈值 | Silero VAD、WebRTC VAD；轮次检测模型 |
| STT / TTS | 延迟数字 | 流式 STT 和 TTS 服务、本地 Whisper 与 TTS 模型 |
| 编排 | 单个函数 | 语音智能体框架（Pipecat、LiveKit Agents） |
| 语音到语音 | — | 实时语音模型，内置轮次检测和中断处理 |
| 回声 | 一个阈值 | 客户端的声学回声消除（WebRTC） |

无论使用哪种技术栈，都要检查中断后它往对话历史里写了什么。应该只有说出口的那部分。

## 交付成果

`outputs/skill-voice-agent-tuning.md` 是一项关于调优语音智能体的技能：每个阶段的延迟预算、轮次结束设置、逐句流式、抢话规则、历史截断，以及在真实通话中要衡量什么。

## 练习

1. **简单。** 给 `end_of_turn` 增加结尾词规则：如果目前的转录以 "and"、"to"、"but" 或 "um" 结尾，就多等一倍时间。
2. **中等。** 投机式生成：一旦出现 300 ms 静默，就用部分转录启动智能体，如果用户继续说话就丢弃结果。测量节省的时间和浪费的工作。
3. **中等。** 增加填充语：如果智能体需要调用一个超过一秒的工具，先说「让我查一下……」。什么时候有帮助，什么时候烦人？
4. **困难。** 跑一条真实的本地流水线：录下你的声音，用本地语音转文字模型转录，用 Ollama 回答，合成回复，并把每个阶段的真实延迟与上面的预算并列记录。

## 关键术语

| 术语 | 常见说法 | 实际含义 |
|------|-----------------|------------------------|
| VAD | 「语音检测」 | 语音活动检测（voice activity detection）：判断哪些音频帧包含人声 |
| 端点检测 | 「轮次检测」 | 判断用户已经说完自己的轮次 |
| 首个音频时间 | 「延迟」 | 从用户轮次结束到回复的第一个声音 |
| 抢话 | 「插话」 | 用户在智能体说话时开口，智能体让位 |
| 回声消除 | 「AEC」 | 从麦克风信号中去除智能体自己的声音 |

## 延伸阅读

- [Stivers 等人，对话轮次转换的普遍性与文化差异（PNAS，2009）](https://www.pnas.org/doi/10.1073/pnas.0903616106)
- [Pipecat，开源语音智能体框架](https://github.com/pipecat-ai/pipecat)
- [LiveKit Agents，轮次检测](https://docs.livekit.io/agents/build/turns/)
- [Silero VAD](https://github.com/snakers4/silero-vad)
- [OpenAI，Realtime API：语音活动检测](https://platform.openai.com/docs/guides/realtime-vad)
