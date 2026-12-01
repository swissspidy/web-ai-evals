---
'web-ai-evals': patch
---

Report charts stay readable with many backends and close scores: the quality axis is zoomed to the data, points are numbered by score with a ranked list under the chart instead of labels pushed away from them, and color shows the backend's family (built-in API, in-page model, native reference, cloud as a neutral diamond) instead of running out of distinct colors after eight backends. The browser-vs-reference chart no longer draws a line to 0 for a browser run that failed.
