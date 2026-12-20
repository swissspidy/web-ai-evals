# Example suites

Five suites, written for this project and released under CC0-1.0 (see
[LICENSE](LICENSE)). `index.ts` exports them as `SuiteConfig`s.

| Suite | Examples | Hard | Task | Scorers |
|---|---|---|---|---|
| `sentiment` | 300 | 140 | three-way classification of short reviews and statements | accuracy, macro-F1 |
| `extraction` | 150 | 90 | restaurant booking message → JSON (`name`, `date`, `city`, `guests`) | field accuracy, schema validity |
| `translation` | 200 | 80 | English → German | chrF, contains the reference |
| `summarization` | 100 | 20 | one-to-two sentence summary of a ~105-word news-style article | ROUGE-L, word count |
| `triage` | 150 | 75 | support ticket → category (choice), urgent (boolean), frustration (0–4 scale); a `decide` task for the Decisions API, answered as JSON by generative models | share of questions right, per-question accuracy, frustration MAE, calibration (Brier, ECE) for the Decisions API |

Hard examples carry `"meta": {"difficulty": "hard"}`:

- **Sentiment:** sarcasm, negation, litotes, mixed verdicts with a clear lean,
  neutral facts with emotional words.
- **Extraction:** written-out dates, guest counts that need arithmetic,
  distractor numbers and cities, corrected details, bookings under someone
  else's name.
- **Translation:** idioms, du/Sie register, separable verbs, false friends,
  German number and time formats, long two-clause sentences.
- **Summarization:** buried leads, competing claims, reversals, and studies
  whose headline effect isn't significant.
- **Triage:** sarcasm, polite tickets that are urgent ("no rush, but…"), loud
  tickets that aren't ("URGENT!!! purple theme"), tickets that touch two
  teams, and frustration expressed without anger words.

New examples are appended, so ids stay stable. A run with `limit: N` uses the
first N examples. The original suites were the first 60 (sentiment), 20
(extraction), 20 (translation) and 12 (summarization); the November 2026
`summarization` and `triage` suites were the first 60 of each (`sum01`–`sum60`,
`t001`–`t060`). Those limits reproduce them. Leave `limit` off to compare
models: with a few dozen examples, differences of a few points are noise.
