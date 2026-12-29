---
kind: upgrade-guide
description: "本地 oMLX 适配器将工具调用错误与通用提供商错误分开报告。"
---

# 处理 oMLX 工具错误

[English](guide.md) | 中文

## 变更

以前，oMLX 在流式响应中报告工具参数无效或不完整时，本地适配器会返回 `PI_AI_ERROR`。现在，若在交付前识别到此类错误，主会话会收到 `OMLX_INVALID_TOOL_CALL` 或 `OMLX_INCOMPLETE_TOOL_CALL`。若已交付部分输出或无法确定交付状态，则返回 `OMLX_PARTIAL_TOOL_CALL`。

## 迁移

1. 如果自定义错误处理逻辑只匹配 `PI_AI_ERROR`，请增加对这些错误码的处理并保留未知错误的后备逻辑。
2. 交付部分输出后若出错，应停止并先检查会话日志。由代理循环管理重试，避免重复执行先前的操作。
