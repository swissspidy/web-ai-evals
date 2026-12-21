# Scorers and metrics

Every example's output is scored in Node by the suite's scorers, next to the
timings the page measured. Scoring never runs in the page, so API keys (for
an LLM judge) never reach the browser. To apply new scorers to an existing
run without launching a browser, run `web-ai-evals rescore`.

## Scorers

**Scorers** come from `web-ai-evals/scorers`:

| Scorer | Result key | What it measures |
|---|---|---|
| `exactMatch` | `exact` | Exact match |
| `contains` | `contains` | Output contains the expected text |
| `regex` | `regex` | Output matches a pattern |
| `rougeL` | `rougeL` | Summarization overlap |
| `chrF` | `chrF` | Translation overlap |
| `wordCount` | `words` | Output length in words |
| `jsonValid` | `jsonValid` | Output is valid JSON |
| `jsonSchema` | `jsonSchema` | Output matches a JSON schema |
| `jsonFieldMatch` | `fields` | Share of expected fields that match |
| `classification` | `accuracy` | Accuracy, macro-F1 and invalid-label rate |
| `decisions` | `decisions` | `decide` tasks: share of questions answered right; per-question accuracy, MAE on score questions, and calibration of the Decisions API's probabilities (Brier score, expected calibration error, mean confidence) |
| `embeddingSimilarity` | `similarity` | Similarity via a Transformers.js embedder in Node |
| `llmJudge` | `judge` | LLM-as-judge (Anthropic or an OpenAI-compatible API); the key is read from the environment |
| `custom(name, fn)` | `name` | Your own scoring function |

The first scorer of a suite is its primary quality metric: reports lead
with it, and *Browser vs reference* and parity flags use it. Every scorer takes a
`name` option to change its result key (keys must be unique within a suite).

Expected values can be a single reference or an array of acceptable
references; the text scorers compare against the best one.

### Text

- **`exactMatch({ normalize? })`**: 1 when the output equals any reference.
  Both sides are normalized first (Unicode NFKC, lower case, punctuation and
  symbols removed, whitespace collapsed); `normalize: false` only trims.
- **`contains()`**: 1 when the normalized output contains any normalized
  reference.
- **`regex(pattern?)`**: 1 when the output matches the pattern. A string
  pattern is case-insensitive. Without a pattern, each example's
  `meta.pattern` is used.
- **`rougeL()`**: ROUGE-L F1 (longest common subsequence of normalized
  words) against the best matching reference, 0 to 1.
- **`chrF({ maxN?, beta? })`**: chrF, the character n-gram F-score (n = 1 to
  6, beta = 2 by default), a standard translation metric that works without
  tokenization, 0 to 1.
- **`wordCount()`**: output length in words, not normalized to 0 to 1;
  useful to spot verbosity.

### JSON

- **`jsonValid({ strict? })`**: 1 when the output parses as JSON. By default
  (`strict: false`) code fences and text around the JSON are stripped first.
- **`jsonSchema(schema?, { strict? })`**: 1 when the output parses and
  validates against the schema: the one given, or the example's
  `input.schema`, or the task's `responseSchema`.
- **`jsonFieldMatch()`**: field-level accuracy against `example.expected` (an
  object): the share of expected leaf fields whose values match (strings
  compared case-insensitively, arrays as sets).

### Classification

**`classification({ labels? })`** scores `classify` tasks. The output is
mapped onto the candidate labels (exact match first, then the earliest
mention), so "Positive." counts as "positive". Per example it is 1 or 0
(`accuracy`). Across the dataset it adds:

- `macroF1`: the mean F1 over all labels;
- `f1:<label>`: F1 for each label;
- `invalidLabelRate`: the share of outputs that match none of the labels.

Labels compare case-insensitively. The labels come from the scorer's
`labels`, or the example's `input.labels`, or the task's `labels`.

### Decisions

**`decisions()`** scores `decide` tasks: the share of an example's questions
answered with the expected label (missing or invalid answers count as
wrong). It works for the Decisions API's structured result and for the JSON
written by generative models. Across the dataset it adds:

- `<question id>.accuracy` for each question;
- `<question id>.mae` for `score` questions: the mean distance on the scale,
  using the Decisions API's expected score where available;
- with the Decisions API's probabilities:
  - `brier`: the mean multi-class Brier score (lower is better);
  - `ece`: the expected calibration error of the confidence in the chosen
    label, over 10 bins (lower is better);
  - `confidence`: the mean confidence.

Calibration only applies to the Decisions API; generative models give no
probabilities. `aggregateDecisions(items, questions)` is exported for custom
scorers.

### Embedding similarity

**`embeddingSimilarity({ embed? })`**: the highest cosine similarity between
the output and any reference, clamped to 0 to 1. The default embedder is
Transformers.js feature extraction in Node with `Xenova/all-MiniLM-L6-v2`
(`@huggingface/transformers` must be installed; it is an optional peer).
`transformersEmbedder(model)` picks another model, or pass any
`(texts) => Promise<number[][]>`.

### llmJudge

**`llmJudge(options?)`** asks an LLM to grade each output on a 1 to 5 scale,
normalized to 0 to 1 (1 → 0, 5 → 1). The judge sees the task type, the
input, the references (as a guide, not as the only acceptable answer) and the
response. Calls are sequential per example; rescore a stored run to grade it
again without re-running the browser.

| Option | Default | What it does |
|---|---|---|
| `provider` | `'anthropic'` | `'anthropic'` or `'openai'` (any OpenAI-compatible chat completions endpoint) |
| `model` | `'claude-sonnet-5-5'` (Anthropic), `'gpt-4.1-mini'` (OpenAI) | Judge model |
| `apiKeyEnv` | `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` | Environment variable holding the key. Keys are never read from configs |
| `baseUrl` | the provider's | API base URL, e.g. for a local OpenAI-compatible server |
| `rubric` | a 1 to 5 correctness rubric | Grading rubric |
| `maxTokens` | 4096 (Anthropic), 200 (otherwise) | Output token limit. On Claude models that think before answering, thinking counts toward it |
| `effort` | `'low'` with the default model | Anthropic only: `output_config.effort`. Unset for other models, since older ones reject the parameter |

### Custom scorers

`custom(name, fn, aggregate?)` wraps a function. `fn` receives
`{ example, input, task, output, extra }` (`extra` holds backend extras, such
as the Decisions API's probabilities in `extra.decision`) and returns a
number, `{ score, detail }`, or a promise of either. `aggregate(items)`
optionally returns dataset-level metrics keyed by name. A `Scorer` is just
`{ name, score, aggregate? }`, so you can also write one by hand.

```ts
import { custom } from 'web-ai-evals/scorers';

const short = custom('short', ({ output }) => (output.split(/\s+/).length <= 30 ? 1 : 0));
```

## Metrics

Recorded for each example:

- output
- per-scorer score
- **time to first token**: the first streamed non-empty chunk
- **total latency**
- **tokens/second**: decode rate after the first output. The tokens and the
  interval come from the same events: per-token callbacks where the backend
  has them (Transformers.js), otherwise text chunks with the tokens
  already in the first chunk left out, so a streamer that buffers tokens
  before its first text doesn't inflate the rate. `tokensPerSecondBasis` says
  whether tokens or only chunks were counted, and `tokenCountSource` whether
  the token count was reported by the backend, re-tokenized, or taken from
  chunk counts. Built-in AI adapters subtract the empty-input framing overhead
  reported by `measureContextUsage('')` / `measureInputUsage('')` so
  `outputTokens` reflects the answer rather than the API's hidden prompt
  template; WebLLM counts streamed tokens with `engine.tokenize()`. Backends
  that report token counts without a local tokenizer (such as cloud SSE APIs)
  leave `tokensPerSecond` unset instead of reporting buffered network frames
  per second; chunk-based rates are labeled `chunks/s` in HTML reports. Rates
  derived from only a small share of examples (fewer than 25%, or fewer than 10
  and under 50% — e.g. a sentence-chunked translator or a 1-token classifier
  with a few multi-token outliers) are suppressed from cell summaries and
  reports
- status (`ok`, `error`, `timeout` or `unavailable`) and attempts
- JS heap

Recorded for each cell (suite × backend × browser):

- availability before loading and whether a download happened
- **cold start** (load time); `run.coldStarts` adds repeated cold starts, each
  in a fresh page
- the first example is tagged `cold`, later ones `warm`
- the **environment**:
  - browser name, channel and version (full version list), headless or not
  - OS, CPU, cores, RAM
  - WebGPU adapter info and features
  - backend, model id, dtype and device
  - built-in model version read from the profile (e.g. `v3Nano 2025.08.14.1358`)
  - flags

Recorded for each run: every browser's version and how it compares with the
latest release of its channel (`browsers[].freshness`: `latest`,
`behind-patch` or `behind-major`). Reports show a banner for older versions.

### Summaries

Each cell's summary has the counts (`ok`, `errors`, `timeouts`,
`unavailable`), the mean of each score, **95% confidence intervals**
(`scoreCIs`), optional run-to-run variability (`repeatStats` when
`repeats > 1`), the scorers' dataset-level metrics (computed per repeat and
averaged across repeats), and distributions (n, mean, p50, p90, p95, min, max,
plus a distribution-free 95% order-statistic CI `p50Ci` for the median when
n ≥ 6) of time to first token, total latency and tokens/second, both over all
examples and over warm examples only. Reports, Markdown summaries and diffs
display the warm distributions (falling back to all examples when none are
warm), so a cold first example never skews them.

### Confidence intervals and repeats

- **Per-cell score CIs (`scoreCIs`)** are 95% intervals clustered by
  `exampleId`: when `repeats > 1`, each example's repeats are averaged first so
  repeating the same dataset does not artificially shrink the interval
  (pseudoreplication). Binary 0/1 scores use the **Wilson score interval**
  (accurate near 0 and 1); continuous or fractional scores use a deterministic
  2,000-resample **percentile bootstrap**.
- **Paired comparisons (`vs best` / `vs best local`, parity, and `diff`)** compute a
  deterministic 2,000-resample **paired bootstrap** 95% CI over per-example
  differences on shared examples, and mark a difference as excluding 0 when
  n ≥ 6 and the interval does not cross 0. When a table mixes local and cloud
  backends, HTML reports compare against the best local (non-cloud) cell so
  on-device ties stay visible and cloud rows show the gain over local.
- **Repeat stability (`repeatStats`)** records, when `repeats > 1`, the sample
  standard deviation of each scorer's per-repeat dataset mean (`scoreSd`) and
  the share of examples whose repeats all succeeded with the same
  whitespace-normalized output (`outputAgreement`). For built-in generative
  APIs (`prompt-api`, `summarizer`, `writer`, `rewriter`), the runner recreates
  the session between repeats: in Chrome 160, `LanguageModel.clone()` and
  repeated `Summarizer.summarize()` calls reuse a per-instance sampling seed,
  so a fresh `create()` is needed to measure real run-to-run variance (Edge
  sessions are recreated the same way for consistency).

Summaries count failed examples as 0, so a backend can't look better by
failing the hard ones.

### Browser vs reference

Computed in reports: **browser vs reference** for each backend with a
`reference`: the difference in the primary metric, the share of identical
outputs, the mean per-example score difference, and examples that failed only
in the browser. A difference of 0.05 or more in the primary metric is
flagged. `computeParity(cells)` computes the same from code.

### Diffs

`web-ai-evals diff` and `nightly` flag changes to the built-in model version,
scores that move by at least 0.05 (`--score-threshold`), and latency or
throughput that changes by ×1.5 or more (`--latency-ratio`); see the
[CLI reference](cli.md#diff).

The full schema is in [ADR 0001](adr/0001-architecture.md) and
[packages/web-ai-evals/src/core/types.ts](../packages/web-ai-evals/src/core/types.ts).
