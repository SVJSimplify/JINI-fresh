# Third-party notices

Jini uses the following open-source software. Their licenses apply to those parts.

| Component | Use in Jini | License |
|---|---|---|
| [Vercel AI SDK](https://github.com/vercel/ai) (`ai`, `@ai-sdk/openai-compatible`, `@ai-sdk/anthropic`) | Model providers, tool calling, multi-step agent loop | Apache-2.0, Copyright 2023 Vercel, Inc. |
| [OpenCode](https://github.com/sst/opencode), commit 2130f3a | Session/message/part storage layout and repeated-tool-call guard (`sessions.ts`, `agent.ts`); retry classification (`agent.ts`); wildcard permission rules (`permissions.ts`); plan mode; the `todo_write` tool description, copied verbatim from `packages/core/src/tool/todowrite.txt` (`agentkit.ts`) | MIT, Copyright (c) 2025 opencode |
| [Cline SDK](https://github.com/cline/cline) (`@cline/agents`, `@cline/llms`, `@cline/shared` 0.2.3, npm) | Optional agent engine (Settings, Engine) in `cline-engine.ts`; compaction (`compact.ts`), helper-agent and plan/act designs followed in `agentkit.ts` | Apache-2.0, Copyright Cline Bot Inc. |
| [goose](https://github.com/block/goose), commit d7dcf76 | Recipe format read by routines (`agentkit.ts`) | Apache-2.0, Copyright Block, Inc. |
| [Claude Code plugin format](https://code.claude.com/docs/en/plugins) | Plugin layout read by `plugins.ts` (plugin.json, skills, commands, agents, hooks, .mcp.json) so existing plugins work as they are | Format compatibility only, no code copied |
| [unslop](https://heydamir.design/unslop) by Damir Sokolovsky ([@heydamir](https://x.com/heydamir)) | Design method behind the UI pass; its direction is recorded in `apps/desktop/src/app.css` | CC BY 4.0 |
| [Astryx](https://github.com/facebook/astryx) (`@astryxdesign/core`) with [StyleX](https://github.com/facebook/stylex) | Desktop interface components, themed in `apps/desktop/src/theme.ts` | MIT, Copyright (c) Meta Platforms, Inc. and affiliates |
| [three.js](https://github.com/mrdoob/three.js) | Draws the ring on the first screen (`apps/desktop/src/hud/orb.ts`) and the workshop (`apps/desktop/src/workshop`), and the globe (`apps/desktop/src/globe`) | MIT |
| [world-atlas](https://github.com/topojson/world-atlas) with [topojson-client](https://github.com/topojson/topojson-client) by Mike Bostock | Country outlines on the globe, made from [Natural Earth](https://www.naturalearthdata.com) | ISC; map data in the public domain |
| [satellite.js](https://github.com/shashwatak/satellite-js) | Where satellites are (`globe-sky.ts`, `apps/desktop/src/globe`) | MIT, Copyright (C) 2013 Shashwat Kandadai, UCSC Jack Baskin School of Engineering |
| [Astronomy Engine](https://github.com/cosinekitty/astronomy) | Sun, moon and planets in the sky | MIT, Copyright (c) 2019-2025 Don Cross |
| [God's Eye View](https://github.com/bilawalsidhu/gods-eye-view) by Bilawal Sidhu, commit 77cdafc | How a place is picked among the hits and how close the globe goes to it, ported to `packages/core/src/globe-places.ts`. How photos from the street are asked for (`globe-street.ts`) and looked about in (`apps/desktop/src/globe/panorama.ts`). The thermal, night vision and old screen looks (`globe/lens.ts`), the boxes around what is in view (`globe/boxes.ts`), and which public cameras there are and how their lists are read (`packages/core/src/globe-cameras.ts`). Not affiliated with it | MIT, see below |
| [pbf](https://github.com/mapbox/pbf) and [@mapbox/vector-tile](https://github.com/mapbox/vector-tile-js) by Mapbox | Read the pieces of the street map (`apps/desktop/src/globe/streets.ts`) | BSD 3-Clause, see below |
| [Sentinel-2 cloudless](https://s2maps.eu) by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2016 & 2017) | The ground from above on the Globe, asked for piece by piece and not kept | CC BY 4.0 |
| NASA [Blue Marble](https://visibleearth.nasa.gov/collection/1484/blue-marble), Black Marble city lights and topography, taken from the examples of [three-globe](https://github.com/vasturiano/three-globe), and [GIBS](https://www.earthdata.nasa.gov/engage/open-data-services-software/earthdata-developer-portal/gibs-api) (VIIRS and MODIS) | The whole earth, its lights, its mountains (`apps/desktop/src/assets/earth`) and yesterday's clouds. NASA does not endorse Jini | Public domain |
| [Wikipedia](https://en.wikipedia.org) | What is told about a sight on a tour, shortened, with a link to the article | CC BY-SA 4.0 |
| Road cameras of TfL, LTA Singapore, Hong Kong Transport Department / DATA.GOV.HK, City of Toronto, City of Calgary, DriveBC, Statens vegvesen, Vegagerðin, Fintraffic and Caltrans | Their pictures, when somebody looks. Contains information licensed under the Open Government Licence of Toronto, of the City of Calgary and of British Columbia, data under the Norwegian licence for Open Government data (NLOD) distributed by Statens vegvesen, and road camera images of the Icelandic Road and Coastal Administration (CC BY 4.0) | As named |
| Map data of [OpenStreetMap](https://www.openstreetmap.org/copyright), in the pieces of [OpenFreeMap](https://openfreemap.org) after the [OpenMapTiles](https://openmaptiles.org) schema, and through [Photon](https://photon.komoot.io) | Streets and places on the globe. Asked for when needed, not part of the installer; credited on the globe | ODbL 1.0, © OpenStreetMap contributors; schema CC-BY 4.0, © OpenMapTiles |
| Photos of [Panoramax](https://panoramax.fr) and [KartaView](https://kartaview.org) contributors | Street view on the globe. Fetched when asked for, shown with who took them, not part of the installer | Per picture, mostly CC BY-SA 4.0 |
| [hls.js](https://github.com/video-dev/hls.js) | Plays the live road cameras of California (`apps/desktop/src/globe/Film.tsx`) | Apache-2.0 |
| Live video of public cameras: [Caltrans](https://cwwp2.dot.ca.gov), streams on [YouTube](https://www.youtube.com) in its own player, and [Windy webcams](https://www.windy.com/webcams) with the user's own key | Fetched when asked for, never kept, not part of the installer | Of whoever films |
| Star map of [d3-celestial](https://github.com/ofrohn/d3-celestial) by Olaf Frohn, shortened to the brighter stars (`apps/desktop/src/globe/stars.json`) | Stars, their names and constellations | BSD 3-Clause, see below |
| [Lucide](https://github.com/lucide-icons/lucide) (`lucide-react`) | Icons | ISC |
| [Instrument Sans](https://github.com/Instrument/instrument-sans) | Interface typeface | SIL Open Font License 1.1 |
| [Source Serif 4](https://github.com/adobe-fonts/source-serif) | Typeface for headings and answers | SIL Open Font License 1.1 |
| [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) (`sherpa-onnx-node`) with [ONNX Runtime](https://github.com/microsoft/onnxruntime) | Runs Jini's ears and voice on the PC (`packages/core/src/speech`) | Apache-2.0; MIT |
| [Parakeet TDT 0.6B v2](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v2) by NVIDIA, converted by sherpa-onnx | Speech recognition model. Downloaded when the user sets up the voice, not part of the installer | CC BY 4.0 |
| [Supertonic 3](https://github.com/supertone-inc/supertonic) by Supertone, converted by sherpa-onnx | Speaking voice model. Downloaded when the user sets up the voice, not part of the installer | Code MIT, Copyright (c) 2025 Supertone Inc.; model under its own OpenRAIL-M licence |
| [Silero VAD](https://github.com/snakers4/silero-vad) | Tells speech from noise. Downloaded with the voice | MIT |
| [Zipformer keyword spotting model](https://github.com/k2-fsa/sherpa-onnx/releases/tag/kws-models) (GigaSpeech, 3.3M) from the sherpa-onnx project | Listens for "Hey Jini". Downloaded when the user switches it on, not part of the installer | Published with sherpa-onnx (Apache-2.0); trained on GigaSpeech |
| [MediaPipe](https://github.com/google-ai-edge/mediapipe) by Google (`@mediapipe/tasks-vision` 0.10.21, and its hand and pose landmarker models in `apps/desktop/models`; the pose model is the lite one of `@mediapipe/pose` 0.5 with the detector of `mediapipe` 0.10.21, packed as one file with the description of its input) | Finds hands and arms in the webcam picture, on the PC | Apache-2.0 |
| [xterm.js](https://github.com/xtermjs/xterm.js) (`@xterm/xterm`, `@xterm/headless`, `@xterm/addon-fit`) | Draws the terminal, and reads its screen for Jini | MIT |
| [node-pty](https://github.com/microsoft/node-pty), prebuilt by [lydell](https://github.com/lydell/node-pty) (`@lydell/node-pty`) | Runs the shells in the terminal | MIT, Copyright (c) Microsoft Corporation and others |
| [unpdf](https://github.com/unjs/unpdf), with a build of Mozilla's [PDF.js](https://github.com/mozilla/pdf.js) | Reads the text of attached PDFs (`attach.ts`) | MIT; Apache-2.0 |
| [fflate](https://github.com/101arrowz/fflate) | Opens attached Word, Excel and PowerPoint files (`attach.ts`) | MIT |
| [Zod](https://github.com/colinhacks/zod) | Tool argument schemas and validation | MIT |
| [Freefall for Windows](https://github.com/ELEVENCROWN9350/freefall) commit 31a00bb, a port of [Freefall](https://github.com/walidboulanouar/freefall) | App control: parts of its Windows UI Automation, input and window code, modified, in `packages/freefall-control` (its `LICENSE` and a list of changes in `NOTICE.md` ship with it as `resources/freefall`). Not the full Freefall app | MIT, Copyright (c) 2026 Walid Boulanouar & Freefall contributors; Copyright (c) 2026 ELEVENCROWN9350 |
| [comtypes](https://github.com/enthought/comtypes), [PyWinRT](https://github.com/pywinrt/pywinrt), [Python](https://www.python.org) | Bundled inside the app control program | MIT; MIT; PSF License |
| [Agent Client Protocol](https://agentclientprotocol.com) | Protocol spoken with coding agents (`acp.ts`), own implementation. The adapters [claude-agent-acp](https://github.com/agentclientprotocol/claude-agent-acp) and [codex-acp](https://github.com/agentclientprotocol/codex-acp) are fetched from npm when the user agrees, and are not part of Jini | Apache-2.0 |
| [Model Context Protocol SDK](https://github.com/modelcontextprotocol/typescript-sdk) | MCP server connections | MIT |

The full license texts ship with each package under `node_modules/<package>/LICENSE`; the Cline SDK license is also in `licenses/Apache-2.0-cline.txt`. Apache-2.0 components are used unmodified as npm packages; files in this repository that follow their designs say so in their header comments.

## d3-celestial (BSD 3-Clause)

Copyright (c) 2015, Olaf Frohn
All rights reserved.

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

## God's Eye View (MIT)

Copyright (c) 2026 Bilawal Sidhu

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

Only source code was ported. None of its bundled data or models are in Jini.

## pbf (BSD 3-Clause)

Copyright (c) 2024, Mapbox All rights reserved.

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

* Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.

* Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.

* Neither the name of pbf nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

## @mapbox/vector-tile (BSD 3-Clause)

Copyright (c) 2024, Mapbox

All rights reserved.

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

* Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer. * Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution. * Neither the name of Mapbox nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

## OpenCode (MIT)

Copyright (c) 2025 opencode

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
