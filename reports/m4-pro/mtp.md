# Diff 2026-12-20T21-29-40-f049a8 → 2026-12-20T21-29-40-f049a8

**3 flagged change(s):**

- extraction/gemma4-greedy (chrome-gemma4 → chrome-gemma4-mtp): totalMs.p50 changed ×0.65: 523.5 → 338.3
- extraction/gemma4-greedy (chrome-gemma4 → chrome-gemma4-mtp): tokensPerSecond.p50 changed ×1.97: 96.0 → 189.4
- triage/gemma4-greedy (chrome-gemma4 → chrome-gemma4-mtp): tokensPerSecond.p50 changed ×1.67: 95.6 → 160.1

### summarization/gemma4-greedy (chrome-gemma4 → chrome-gemma4-mtp)

- browser: 160.0.8195.45 → 160.0.8195.45; model: gemma4 2026.12.4.1031 → gemma4 2026.12.4.1031
- rougeL: 0.324 → 0.329 (+0.006, 95% CI [-0.002, +0.014])
- words: 47.810 → 47.800 (-0.010, 95% CI [-0.930, +0.880])
- outputs changed: 85/100

### summarization/gemma4-summarizer (chrome-gemma4 → chrome-gemma4-mtp)

- browser: 160.0.8195.45 → 160.0.8195.45; model: gemma4 2026.12.4.1031 → gemma4 2026.12.4.1031
- rougeL: 0.348 → 0.354 (+0.006, 95% CI [-0.009, +0.021])
- words: 45.810 → 47.420 (+1.610, 95% CI [-0.250, +3.490])
- outputs changed: 100/100

### extraction/gemma4-greedy (chrome-gemma4 → chrome-gemma4-mtp)

- browser: 160.0.8195.45 → 160.0.8195.45; model: gemma4 2026.12.4.1031 → gemma4 2026.12.4.1031
- fields: 0.985 → 0.982 (-0.003, 95% CI [-0.010, +0.003])
- jsonSchema: 1.000 → 1.000 (+0.000, 95% CI [+0.000, +0.000])
- outputs changed: 4/150

### translation/gemma4-greedy (chrome-gemma4 → chrome-gemma4-mtp)

- browser: 160.0.8195.45 → 160.0.8195.45; model: gemma4 2026.12.4.1031 → gemma4 2026.12.4.1031
- chrF: 0.806 → 0.812 (+0.006, 95% CI [-0.003, +0.015])
- contains: 0.270 → 0.270 (+0.000, 95% CI [-0.025, +0.025])
- outputs changed: 49/200

### triage/gemma4-greedy (chrome-gemma4 → chrome-gemma4-mtp)

- browser: 160.0.8195.45 → 160.0.8195.45; model: gemma4 2026.12.4.1031 → gemma4 2026.12.4.1031
- decisions: 0.731 → 0.729 (-0.002, 95% CI [-0.016, +0.013])
- decisions.category.accuracy: 0.873 → 0.867 (-0.007)
- decisions.urgent.accuracy: 0.907 → 0.907 (+0.000)
- decisions.frustration.accuracy: 0.413 → 0.413 (+0.000)
- decisions.frustration.mae: 0.647 → 0.653 (+0.007)
- outputs changed: 13/150

### Unmatched cells

- only before: sentiment/gemma4-builtin, summarization/gemma4-builtin, extraction/gemma4-builtin, translation/gemma4-builtin, triage/gemma4-builtin
- only after: none

