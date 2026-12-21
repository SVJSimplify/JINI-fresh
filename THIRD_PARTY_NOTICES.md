# Third-party notices

Jini uses the following open-source software. Their licenses apply to those parts.

| Component | Use in Jini | License |
|---|---|---|
| [Vercel AI SDK](https://github.com/vercel/ai) (`ai`, `@ai-sdk/openai-compatible`, `@ai-sdk/anthropic`) | Model providers, tool calling, multi-step agent loop | Apache-2.0, Copyright 2023 Vercel, Inc. |
| [OpenCode](https://github.com/sst/opencode) | Design reference for the session/message/part storage layout and the repeated-tool-call guard (`packages/core/src/sessions.ts`, `packages/core/src/agent.ts`) | MIT, Copyright (c) 2025 opencode |
| [Zod](https://github.com/colinhacks/zod) | Tool argument schemas and validation | MIT |
| [Model Context Protocol SDK](https://github.com/modelcontextprotocol/typescript-sdk) | MCP server connections | MIT |

The full license texts ship with each package under `node_modules/<package>/LICENSE`.

## OpenCode (MIT)

Copyright (c) 2025 opencode

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
