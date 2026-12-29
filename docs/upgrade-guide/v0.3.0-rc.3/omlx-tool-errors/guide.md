---
kind: upgrade-guide
description: "The local oMLX adapter reports tool-call errors separately from generic provider errors."
---

# Handling oMLX tool errors

English | [中文](guide.zh.md)

## Change

The local oMLX adapter used to return `PI_AI_ERROR` when oMLX reported invalid or incomplete tool arguments in a streamed response. The main session now receives `OMLX_INVALID_TOOL_CALL` or `OMLX_INCOMPLETE_TOOL_CALL` for recognized failures before delivery. A failure after partial output, or one whose delivery status is ambiguous, produces `OMLX_PARTIAL_TOOL_CALL`.

## Migration

1. Update any custom error handlers that match only `PI_AI_ERROR` to recognize these codes. Keep the fallback for unrecognized errors.
2. Treat partial delivery as terminal. Check the session log before taking further action. Let the agent loop own retries and never replay earlier operations.
