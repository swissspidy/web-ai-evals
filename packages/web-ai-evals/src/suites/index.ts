/**
 * Example suites shipped with web-ai-evals. The data was written for this
 * project and is released under CC0-1.0. Each export is a ready-to-use
 * SuiteConfig; spread it to change the limit or the scorers:
 *
 *   import { sentiment } from 'web-ai-evals/suites';
 *   suites: [{ ...sentiment, limit: 30 }]
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { SuiteConfig } from '../runner/config.js';
import { chrF, classification, contains, jsonFieldMatch, jsonSchema, rougeL, wordCount } from '../scorers/index.js';

/** Absolute path of a file in the shipped suites directory. */
export const suitePath = (p: string): string => fileURLToPath(new URL(`./data/${p}`, import.meta.url));

const extractionSchema = JSON.parse(readFileSync(suitePath('extraction/schema.json'), 'utf8')) as Record<string, unknown>;

export const sentiment: SuiteConfig = {
  id: 'sentiment',
  description: 'Three-way sentiment classification of short reviews and statements.',
  dataset: suitePath('sentiment/data.jsonl'),
  license: 'CC0-1.0',
  task: {
    type: 'classify',
    labels: ['positive', 'negative', 'neutral'],
    system: 'You are a precise text classifier. Answer with a single lowercase label.',
  },
  scorers: [classification()],
};

export const summarization: SuiteConfig = {
  id: 'summarization',
  description: 'One-to-two sentence summaries of short news-style articles.',
  dataset: suitePath('summarization/data.jsonl'),
  license: 'CC0-1.0',
  task: {
    type: 'summarize',
    prompt: 'Summarize the following article in one or two sentences. Reply with the summary only.\n\n{{text}}',
    apiOptions: { type: 'tldr', length: 'short', format: 'plain-text' },
  },
  scorers: [rougeL(), wordCount()],
};

export const extraction: SuiteConfig = {
  id: 'extraction',
  description: 'Structured JSON extraction of restaurant booking requests.',
  dataset: suitePath('extraction/data.jsonl'),
  license: 'CC0-1.0',
  task: {
    type: 'extract',
    responseSchema: extractionSchema,
    prompt:
      'Extract the booking from the message as JSON with the keys "name" (string), "date" (YYYY-MM-DD), "city" (string) and "guests" (integer). Reply with JSON only.\n\nMessage: {{text}}',
  },
  scorers: [jsonFieldMatch(), jsonSchema()],
};

export const translation: SuiteConfig = {
  id: 'translation',
  description: 'English to German translation of everyday sentences.',
  dataset: suitePath('translation/data.jsonl'),
  license: 'CC0-1.0',
  task: { type: 'translate', sourceLanguage: 'en', targetLanguage: 'de' },
  scorers: [chrF(), contains()],
};

export const allSuites: SuiteConfig[] = [sentiment, summarization, extraction, translation];
