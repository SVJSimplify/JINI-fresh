# Third-party notices

Jini uses the following open-source software. Their licenses apply to those parts.

| Component | Use in Jini | License |
|---|---|---|
| [Vercel AI SDK](https://github.com/vercel/ai) (`ai`, `@ai-sdk/openai-compatible`, `@ai-sdk/anthropic`) | Model providers, tool calling, multi-step agent loop | Apache-2.0, Copyright 2023 Vercel, Inc. |
| [OpenCode](https://github.com/sst/opencode) | Design reference for the session/message/part storage layout and the repeated-tool-call guard (`packages/core/src/sessions.ts`, `packages/core/src/agent.ts`) | MIT, Copyright (c) 2025 opencode |
| [Zod](https://github.com/colinhacks/zod) | Tool argument schemas and validation | MIT |
| [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) (`sherpa-onnx-node`) | On-device speech recognition, voice activity detection and speech synthesis | Apache-2.0 |
| [Silero VAD](https://github.com/snakers4/silero-vad) model (downloaded on first use) | Detects when the user starts and stops talking | MIT |
| [NVIDIA Parakeet TDT 0.6B v2](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v2) model, sherpa-onnx int8 export (downloaded on first use) | Speech to text | CC-BY-4.0, by NVIDIA |
| [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) model v1.0, sherpa-onnx int8 export (downloaded on first use) | Jini's voice | Apache-2.0 |
| [Freefall for Windows](https://github.com/ELEVENCROWN9350/freefall) (port of [Freefall](https://github.com/walidboulanouar/freefall)), built from commit 31a00bb and shipped as `resources/freefall/Freefall.exe` | Screen and app control (observe, act, point, guide) through its MCP server; its LICENSE ships alongside it | MIT, Copyright (c) 2026 Walid Boulanouar & Freefall contributors |
| [Model Context Protocol SDK](https://github.com/modelcontextprotocol/typescript-sdk) | MCP server connections | MIT |

The full license texts ship with each package under `node_modules/<package>/LICENSE`.

## OpenCode (MIT)

Copyright (c) 2025 opencode

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
