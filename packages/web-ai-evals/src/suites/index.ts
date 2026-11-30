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
import { chrF, classification, contains, decisions, jsonFieldMatch, jsonSchema, rougeL, wordCount } from '../scorers/index.js';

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

/**
 * Support-ticket triage as a `decide` task: three questions per ticket, as the
 * Decisions API (`DecisionModel`) asks them. Generative backends answer the same
 * questions as constrained JSON, so both kinds can be compared on one dataset.
 */
export const triage: SuiteConfig = {
  id: 'triage',
  description: 'Support-ticket triage: category (choice), urgency (boolean) and frustration (0-4 scale) per ticket.',
  dataset: suitePath('triage/data.jsonl'),
  license: 'CC0-1.0',
  task: {
    type: 'decide',
    questions: [
      {
        id: 'category',
        type: 'choice',
        prompt: 'Which team should handle this support ticket?',
        options: [
          { label: 'billing', description: 'Charges, refunds, invoices, prices, payment methods' },
          { label: 'technical', description: 'Bugs, crashes, errors, slow or broken features' },
          { label: 'account', description: 'Login, passwords, security, account data and settings' },
          { label: 'shipping', description: 'Deliveries, parcels, couriers, damaged or wrong items' },
          { label: 'other', description: 'Anything else: feedback, sales, questions, jobs' },
        ],
      },
      { id: 'urgent', type: 'boolean', prompt: 'Does this ticket need a response today because of a security risk, money or access lost, an outage, or a deadline today?' },
      {
        id: 'frustration',
        type: 'score',
        prompt: 'How frustrated is the customer?',
        options: [
          { label: '0', description: 'Calm or positive' },
          { label: '1', description: 'Mildly inconvenienced' },
          { label: '2', description: 'Annoyed' },
          { label: '3', description: 'Frustrated' },
          { label: '4', description: 'Furious' },
        ],
      },
    ],
  },
  scorers: [decisions()],
};

export const allSuites: SuiteConfig[] = [sentiment, summarization, extraction, translation];
