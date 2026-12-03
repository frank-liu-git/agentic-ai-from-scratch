# 计算机操作：从截图到点击

> 计算机操作模型会看一张截图，然后用像素坐标作答。在这两者之间，有一个由你编写的控制器。它缩小截图以适配模型，把模型给出的坐标按比例放大回真实屏幕，每次动作后都重新截图，让模型去检查而不是假设，并在不可撤销的点击之前停下来。缩放一旦搞错，每一次点击都会落在别处，而模型还报告成功。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** Phase 10 · Browser agents（浏览器智能体）；Phase 2 · Human approval gates（人工审批关卡）；Phase 10 · Anatomy of a coding agent（编码智能体的解剖）
**Time:** 约 60 分钟

## 学习目标

- 解释截图 → 动作 → 截图循环，以及计算机操作模型发出的动作。
- 实现截图空间与屏幕空间之间的坐标缩放，并展示没有缩放时的失败。
- 用新的截图验证每个动作，并标记没有任何变化的动作。
- 把敏感点击置于审批关卡之后，并用标准库渲染真实的 PNG 截图。

## 问题所在

有些软件既没有 API 也没有 DOM：遗留桌面应用、远程桌面、基于 canvas 的设计工具、PDF 表单。对它们来说，智能体必须做人类做的事：看屏幕，然后点击。

计算机操作模型可以做到这一点。但当你第一次在高分辨率笔记本上接好一个模型时，怪事发生了。模型说"我已经打开深色模式并保存了"，对话记录中每一步看起来都合理，然而什么都没变。模型看的是一张 1280×800 的截图，说的是"点击 (560, 280)"。你的代码在 2560×1600 的屏幕上点击了 (560, 280)——只走到目标四分之一的位置，落在空白背景上。

## 概念

**循环：**

| 步骤 | 谁 | 做什么 |
|------|-----|------|
| 1 | 控制器 | 捕获屏幕、缩小尺寸、发送 |
| 2 | 模型 | 选择动作：`left_click [x, y]`、`type "…"`、`key "ctrl+a"`、`scroll`、`screenshot` |
| 3 | 控制器 | 把坐标缩放到屏幕、检查策略、执行动作 |
| 4 | 控制器 | 捕获新截图，连同结果一起发送 |
| 5 | 模型 | 看：成功了吗？然后下一个动作 |

**两个坐标空间：**

| 空间 | 此处尺寸 | 谁使用 |
|-------|-----------|-------------|
| 屏幕（Screen） | 2560 × 1600（高 DPI 面板上的物理像素） | 操作系统、鼠标 |
| 截图（Screenshot） | 1280 × 800 | 模型 |

`screen_x = shot_x × screen_width / shot_width`。服务提供商建议以适中的分辨率发送截图，既是为了成本，也是因为模型在它训练时见过的尺寸上定位目标更可靠。缩放由你来完成，双向，每一次都要做。

**验证：** 每个动作都会返回一张新截图，控制器比较前后状态。"屏幕上什么都没变"会明确反馈给模型。点击落空却没有可见变化，是最常见的静默失败。

## 动手构建

```bash
cd code
python3 main.py
```

### 第 1 步：一个待控制的桌面

`Desktop.settings_app()` 是 2560×1600 屏幕上的一个设置对话框：一个标题、一个 "Dark mode" 复选框、一个 "Display name" 输入框、一个 "Save" 按钮，以及一个标为 `sensitive` 的红色 "Delete account" 按钮。`hit(x, y)` 找出某个点下方的控件，操作系统就是这样判断你点了什么。

### 第 2 步：截图

`render_rgb` 按截图尺寸对桌面做栅格化，`write_png` 用 `zlib` 和 `struct` 编码。那是一张真正可以打开的 PNG；演示每一步都会往临时文件夹写一张。对于没有视觉能力的模型，`text_screenshot` 把同一屏幕画成字符网格：

```text
                    Account settings........
                    ........................

                      [ ] Dark mode

                      |ada_l..............
                      ....................


                      <Save>..    <Delete account>
```

### 第 3 步：控制器

```python
def to_screen(self, x, y):
    if not self.scale_coordinates:
        return x, y                                          # the bug
    return round(x * self.desktop.width / self.shot_w), round(y * self.desktop.height / self.shot_h)
```

`act()` 做缩放，对照 `approve()` 检查 `sensitive` 控件，执行动作，比较状态，没有变化时记录 `[no change]`，然后返回结果和一张新截图。

### 第 4 步：运行两次

```text
WITHOUT coordinate scaling (screen 2560x1600, screenshot 1280x800):
  left_click [560, 280] -> click at (560, 280) hit empty space  [no change]
  left_click [640, 375] -> click at (640, 375) hit empty space  [no change]
  key 'ctrl+a' -> pressed ctrl+a  [no change]
  key 'BackSpace' -> pressed BackSpace  [no change]
  type 'Ada' -> typed into nothing: no text field has focus  [no change]
  left_click [780, 510] -> click at (780, 510) hit empty space  [no change]
  left_click [520, 510] -> click at (520, 510) hit empty space  [no change]
  model says: Dark mode is on, the display name is Ada, and the settings are saved.
  actually saved: nothing · account deleted: False

WITH coordinate scaling (screen 2560x1600, screenshot 1280x800):
    [approval asked] click 'Delete account' -> no
  left_click [560, 280] -> click at (1120, 560) hit checkbox 'Dark mode'
  left_click [640, 375] -> click at (1280, 750) hit textbox 'Display name'
  key 'ctrl+a' -> selected all text in 'Display name'  [no change]
  key 'BackSpace' -> cleared 'Display name'
  type 'Ada' -> typed 'Ada' into 'Display name'
  left_click [780, 510] -> blocked: clicking 'Delete account' needs the user's approval, which was declined  [no change]
  left_click [520, 510] -> click at (1040, 1020) hit button 'Save'
  model says: Dark mode is on, the display name is Ada, and the settings are saved.
  actually saved: {'dark': True, 'name': 'Ada'} · account deleted: False
```

同样的模型回复，同样的最终消息，相反的结果。没有缩放时，每个动作都是 `[no change]`。真实模型会在截图中看到这一点，应该停下来。脚本化的模型不会，这就是为什么测试框架必须检查结果，绝不能相信最终消息。有缩放时，任务完成，而误点到 "Delete account"（两个按钮并排时很容易犯的错）被审批关卡挡住了。

### 运行测试

```bash
python3 -m unittest -v
```

## 实际应用

| 服务提供商／工具 | 动作空间 | 备注 |
|-----------------|--------------|-------|
| Anthropic computer use 工具 | `screenshot`、点击、`type`、`key`、鼠标移动、滚动等 | 由你运行控制器（通常在带虚拟显示的容器中） |
| OpenAI computer use（Responses API） | 点击、输入、按键、滚动、截图 | 同样的模式：应用执行动作并返回截图 |
| 仅浏览器的智能体（第 7 课） | DOM 引用 | 有 DOM 时优先选择这种 |
| 基准测试 | OSWorld、WebArena 等 | 在真实应用上测量任务成功率（第十一步 · 第 9 课） |

要在带虚拟显示的虚拟机或容器中运行计算机操作智能体，不要在你自己登录着各种账户的桌面上运行。

## 交付成果

`outputs/skill-computer-use-controller.md` 是一份构建计算机操作控制器的清单：截图尺寸与缩放、动作白名单、每个动作后的验证、敏感区域关卡，以及在隔离的虚拟机中运行。

## 练习

1. **简单。** 把截图尺寸改成 1024×640。`to_screen` 中什么会变，脚本中什么不变？（提示：脚本中的坐标也必须改。）
2. **中等。** 添加 `scroll` 动作和一个比屏幕还高的对话框，让 "Save" 只有滚动后才能到达。
3. **中等。** 连续 3 个 `[no change]` 动作后自动停止运行，返回 "stuck: my actions aren't changing the screen"。
4. **困难。** 给视觉模型提供 PNG（`AGENT_BASE_URL` 指向支持视觉的端点，以 base64 发送图片）。在 20 次运行中测量有无缩放时的点击准确率。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 计算机操作（Computer use） | "智能体使用计算机" | 模型根据截图选择鼠标和键盘动作 |
| 截图空间（Screenshot space） | "模型坐标" | 模型看到的缩小图像中的像素坐标 |
| 屏幕空间（Screen space） | "真实坐标" | 操作系统用于输入的物理像素坐标 |
| 命中测试（Hit testing） | "我点了什么？" | 找出某个点下方的控件 |
| 验证截图（Verification screenshot） | "检查你的工作" | 每个动作后的新捕获，与之前状态比较 |
| 敏感区域（Sensitive region） | "危险区" | 点击需要审批的控件：删除、发送、支付 |

## 延伸阅读

- [Anthropic，计算机操作工具](https://docs.claude.com/en/docs/agents-and-tools/tool-use/computer-use-tool)
- [Anthropic computer use 参考实现](https://github.com/anthropics/claude-quickstarts/tree/main/computer-use-demo)
- [OpenAI，计算机操作指南](https://platform.openai.com/docs/guides/tools-computer-use)
- [Xie 等人，OSWorld：在真实计算机环境中对开放式任务的多模态智能体进行基准测试（2024）](https://arxiv.org/abs/2404.07972)
- [PNG 规范（W3C）](https://www.w3.org/TR/png/)
