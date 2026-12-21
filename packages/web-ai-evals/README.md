# web-ai-evals

**Evals for the AI that ships inside the browser.**

Chrome and Edge ship language models behind web APIs: the Prompt API (Gemini
Nano, Gemma 4, Aion Instruct), Summarizer, Writer, Rewriter, Translator and the
Decisions API (`DecisionModel`). The browser is the only place those models run,
and they change with browser releases. web-ai-evals launches Chrome or Edge with
Playwright, runs your dataset through them, scores the answers (with 95%
confidence intervals), and tells you when a browser update changes them.

It also runs open-weight models in the page (Transformers.js, WebLLM), and
can run the same Transformers.js model natively in Node or Bun as a reference, so
you can see whether the browser build keeps the model's quality. Time to
first token, latency, tokens/s and cold starts are measured alongside.

## Getting started

Requires Node 24+ and Google Chrome (or Microsoft Edge).

```sh
npm install --save-dev web-ai-evals
npx web-ai-evals init     # writes evals.config.ts
npx web-ai-evals doctor   # what can this machine run? is Chrome the latest release?
npx web-ai-evals run      # writes results/<runId>.json and .html
```

```ts
// evals.config.ts
import { backend, defineConfig, withNativeReference } from 'web-ai-evals';
import { classification } from 'web-ai-evals/scorers';
import { sentiment } from 'web-ai-evals/suites';

export default defineConfig({
  name: 'my-evals',
  browsers: ['chrome', 'chrome-canary'],
  backends: [
    backend.promptApi(), // Gemini Nano
    backend.summarizer(),
    // Needs @huggingface/transformers: the model in the page, plus the same weights natively in Node.
    ...withNativeReference(backend.transformers('onnx-community/Qwen3-0.6B-ONNX', { device: 'wasm', dtype: 'q4' })),
  ],
  suites: [
    { ...sentiment, limit: 30 }, // a bundled example suite
    {
      id: 'tickets',
      dataset: './tickets.jsonl', // {"id", "input", "expected"} per line, or an array of examples
      task: { type: 'classify', labels: ['billing', 'bug', 'feature-request'] },
      scorers: [classification()],
    },
  ],
});
```

The CLI also has `report` (combine runs from several machines), `merge` (fold
runs from the same machine together), `diff` (flag model, score and latency
changes between runs or browser channels, with paired 95% CIs), `nightly`,
`rescore` and `serve`. `--require-latest` skips any Chrome or Edge channel that
is a major version behind its latest release.

## Entry points

| Import | Contents |
|---|---|
| `web-ai-evals` | `defineConfig`, `backend.*`, `withNativeReference`, `runEvals`, `BrowserSession` (run requests in a browser from your own code), `computeParity`, types |
| `web-ai-evals/scorers` | `exactMatch`, `contains`, `regex`, `rougeL`, `chrF`, `wordCount`, `jsonValid`, `jsonSchema`, `jsonFieldMatch`, `classification`, `decisions`, `embeddingSimilarity`, `llmJudge`, `custom` |
| `web-ai-evals/suites` | Example suites with their data (CC0-1.0): `sentiment`, `summarization`, `extraction`, `translation`, `triage`, `allSuites` |
| `web-ai-evals/report` | HTML reports, run diffs, Markdown summaries |
| `web-ai-evals/promptfoo` | A [promptfoo](https://www.promptfoo.dev) provider: `id: file://node_modules/web-ai-evals/dist/promptfoo/provider.js` |

`embeddingSimilarity` and native Transformers.js backends use
`@huggingface/transformers` in Node; install it if you use them.

## Documentation

Getting started, backends, browser presets, metrics and reports:
[swissspidy.github.io/web-ai-evals](https://swissspidy.github.io/web-ai-evals/) and
[github.com/swissspidy/web-ai-evals](https://github.com/swissspidy/web-ai-evals#readme).

## License

Apache-2.0. The example suites' data is CC0-1.0. Models are downloaded from
their publishers at run time and keep their own terms.
