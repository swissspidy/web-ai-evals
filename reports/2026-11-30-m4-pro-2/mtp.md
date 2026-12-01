# Diff 2026-11-30T20-56-19-ee3bad → 2026-11-30T20-56-19-ee3bad

**3 flagged change(s):**

- extraction/gemma4-greedy (chrome-gemma4 → chrome-gemma4-mtp): totalMs.p50 changed ×0.66: 528.9 → 349.4
- extraction/gemma4-greedy (chrome-gemma4 → chrome-gemma4-mtp): tokensPerSecond.p50 changed ×1.90: 95.0 → 179.9
- triage/gemma4-greedy (chrome-gemma4 → chrome-gemma4-mtp): tokensPerSecond.p50 changed ×1.54: 95.9 → 148.1

### sentiment/gemma4-greedy (chrome-gemma4 → chrome-gemma4-mtp)

- browser: 159.0.8154.34 → 159.0.8154.34; model: gemma4 component 2026.11.3.1140 → gemma4 component 2026.11.3.1140
- accuracy: 0.883 → 0.880 (-0.003)
- accuracy.macroF1: 0.884 → 0.880 (-0.003)
- accuracy.invalidLabelRate: 0.000 → 0.000 (+0.000)
- outputs changed: 3/300

### summarization/gemma4-greedy (chrome-gemma4 → chrome-gemma4-mtp)

- browser: 159.0.8154.34 → 159.0.8154.34; model: gemma4 component 2026.11.3.1140 → gemma4 component 2026.11.3.1140
- rougeL: 0.324 → 0.331 (+0.007)
- words: 49.383 → 48.750 (-0.633)
- outputs changed: 51/60

### summarization/gemma4-summarizer (chrome-gemma4 → chrome-gemma4-mtp)

- browser: 159.0.8154.34 → 159.0.8154.34; model: gemma4 component 2026.11.3.1140 → gemma4 component 2026.11.3.1140
- rougeL: 0.331 → 0.354 (+0.022)
- words: 45.350 → 45.233 (-0.117)
- outputs changed: 59/60

### extraction/gemma4-greedy (chrome-gemma4 → chrome-gemma4-mtp)

- browser: 159.0.8154.34 → 159.0.8154.34; model: gemma4 component 2026.11.3.1140 → gemma4 component 2026.11.3.1140
- fields: 0.985 → 0.982 (-0.003)
- jsonSchema: 1.000 → 1.000 (+0.000)
- outputs changed: 2/150

### translation/gemma4-greedy (chrome-gemma4 → chrome-gemma4-mtp)

- browser: 159.0.8154.34 → 159.0.8154.34; model: gemma4 component 2026.11.3.1140 → gemma4 component 2026.11.3.1140
- chrF: 0.804 → 0.803 (-0.001)
- contains: 0.255 → 0.265 (+0.010)
- outputs changed: 58/200

### triage/gemma4-greedy (chrome-gemma4 → chrome-gemma4-mtp)

- browser: 159.0.8154.34 → 159.0.8154.34; model: gemma4 component 2026.11.3.1140 → gemma4 component 2026.11.3.1140
- decisions: 0.689 → 0.689 (+0.000)
- decisions.category.accuracy: 0.817 → 0.817 (+0.000)
- decisions.urgent.accuracy: 0.883 → 0.883 (+0.000)
- decisions.frustration.accuracy: 0.367 → 0.367 (+0.000)
- decisions.frustration.mae: 0.667 → 0.667 (+0.000)
- outputs changed: 14/60

### Unmatched cells

- only before: sentiment/gemma4-builtin, summarization/gemma4-builtin, extraction/gemma4-builtin, translation/gemma4-builtin, triage/gemma4-builtin
- only after: none

