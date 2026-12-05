# On-device AI writer (LLM)

OpenCaptions can use a small instruct language model, running entirely in the browser, to
write better clip picks, hook titles, hashtags, chapter titles and caption fixes. It is
**off by default**, **downloads nothing until you press Download**, and every feature keeps
working without it through built-in rules.

## Models

| Choice in the AI panel | Model | Runs on | Licence | One-time download |
| --- | --- | --- | --- | --- |
| **Fast · 0.5B** | [Qwen2.5-0.5B-Instruct](https://huggingface.co/onnx-community/Qwen2.5-0.5B-Instruct) | WebGPU (`q4f16`) or CPU/WASM (`q8`) | Apache-2.0 | ~495 MB (GPU) / ~524 MB (CPU) |
| **Quality · 1.5B** | [Qwen2.5-1.5B-Instruct](https://huggingface.co/onnx-community/Qwen2.5-1.5B-Instruct) | WebGPU with `shader-f16` only (`q4f16`) | Apache-2.0 | ~1.23 GB |
| **Auto** (default) | 1.5B when the device can run it, otherwise 0.5B | | | |

`src/ai/llm/capability.ts` probes `navigator.gpu` (adapter, `shader-f16`, `maxBufferSize`) and
`navigator.deviceMemory` without loading anything. `src/ai/llm/tiers.ts` turns that into a plan:

- 1.5B needs WebGPU, `shader-f16`, an adapter that can hold a ~1.2 GB buffer and at least 4 GB of
  device memory (when the browser reports it). Otherwise the card says why and Auto uses 0.5B.
- 0.5B on a GPU without `shader-f16` would need the larger plain-`q4` file and is barely faster
  than CPU, so it runs on CPU (`q8`) instead.

Weights are fetched by transformers.js straight from the Hugging Face hub and stay in the
browser cache, so the next visit loads from disk. **Delete model** removes the files from every
cache; **Free memory** unloads it but keeps the download.

## What it does

| Feature | Without the model (rules) | With the model |
| --- | --- | --- |
| **AI Clips** ranking | Hook, completeness, keywords, energy and pace | The top candidates (2× the clips you asked for, max 8) are rated 0–10 in **one batched call** and blended in (25 % on 0.5B, 35 % on 1.5B); each clip shows the model's short reason |
| **Hook titles + hashtags** | Keyword titles, CamelCase topical tags | Three curiosity-driven titles in the transcript's language and five topical hashtags, merged with the rule-based ones |
| **Chapters + YouTube description** | Topic-shift chapters with keyword titles (the Chapters section) | Same boundaries; every chapter after Intro is named in **one batched call** (specific 2–6 word titles) plus a 1–2 sentence summary |
| **Fix this caption** | Removes fillers and stutters, fixes contractions, "i", spacing, danda and end punctuation | Also fixes misheard words, spelling and grammar |

Every result carries an **AI** or **Rules** badge so it is always clear which one wrote it.

## Guard rails

Small models drift, so nothing the model writes is trusted as-is (`src/ai/llm/tasks.ts`):

- Each task asks for a small JSON object. `src/ai/llm/json.ts` cuts the first JSON value out of
  chatty output, repairs curly quotes, bare / single-quoted keys and trailing commas, and closes
  output that ran out of tokens. Anything else is a parse failure.
- Every field is validated: ratings must be 0–10 (a model that gives every clip the same score is
  ignored), titles and reasons are single plain lines with control characters stripped, titles
  must be in the transcript's script (no English title on a Bengali video), chapter titles are
  2–8 words, generic tags (#fyp, #viral, …) are dropped.
- A caption fix is used only if it is clearly the same sentence (`isFaithfulRewrite`): same
  script, similar length, at least 60 % of the words kept, one line. Answers or translations
  are rejected and the rule-based fix is offered instead.
- A fix is shown as before / after and applied as **one undo step**. Unchanged words keep their
  id, timing, emphasis, colour and emoji (`src/ai/llm/rewrite.ts` matches words by LCS);
  replaced words share the time span of the words they replace. A stale suggestion (the
  sentence was edited meanwhile) is refused.
- If the model fails (no GPU memory, lost device, bad output) the rules result is used and the
  card shows the error once. Cancelling a download terminates the worker; cancelling a running
  generation interrupts it and keeps the model in memory.
- Output is rendered as React text only, never as HTML.

## Privacy and security

- Prompts and transcripts never leave the device; the only network traffic is the one-time
  weight download from `huggingface.co`, and only after the user presses Download.
- The model runs in the AI worker (`src/ai/worker.ts`). The worker accepts only the message
  shapes in `src/ai/protocol.ts`, checked by `src/ai/protocol-guard.ts`: a fixed set of tiers
  (never a free-form model id), known dtypes, at most 16 chat messages / 32,000 characters and
  1,024 new tokens, and messages only from its own origin.
- `env.allowLocalModels = false`: weights only come from the hub.

## Code map

| File | What it does |
| --- | --- |
| `src/ai/llm/tiers.ts` | Model table, capability → plan, sizes |
| `src/ai/llm/capability.ts` | WebGPU / memory probe |
| `src/ai/llm/engine.ts` | Opt-in, choice, download / cancel / delete / unload, cache check, `readyGenerate`, `withFallback` |
| `src/ai/llm/tasks.ts` | Prompts and validators for clip rating, titles + hashtags, chapter titles, caption fix |
| `src/ai/llm/json.ts` | Tolerant JSON extraction |
| `src/ai/llm/rules.ts` | Rule-based caption fixer and the faithfulness check |
| `src/ai/llm/rewrite.ts` | Applies a corrected sentence to timed words |
| `src/publish/actions.ts` | YouTube chapters + description: names chapters with `titleChapters()` and writes the summary when the model is ready |
| `src/ai/llm/actions.ts` | Editor glue for "Fix this caption" |
| `src/ai/ui/LlmCard.tsx`, `src/ai/ui/LlmTools.tsx` | AI panel UI |

Tests: `src/ai/__tests__/llm.test.ts` (unit, with a scripted fake model) and `e2e/llm.spec.ts`
(the fallback path in a real browser, with model downloads blocked).
