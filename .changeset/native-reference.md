---
'web-ai-evals': minor
---

Native reference backends and browser-vs-native parity. A backend with `runtime: 'node'` runs once in the runner process (Transformers.js on ONNX Runtime for Node, or the mock backend) under the browser id `node`, using the same pipeline and timing code as the page. A backend's `reference` names the backend it is compared with: HTML and Markdown reports gain a "Browser vs reference" table (score difference, identical outputs, examples that fail only in the browser) and a "vs reference" column. `withNativeReference(spec)` adds the native twin of a browser backend; `computeParity(cells)` exposes the comparison.
