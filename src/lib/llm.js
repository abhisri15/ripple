import { chat } from '@forge/llm';
import { RIPPLE_MODEL } from '../spikes/llm-check';

/** Send one prompt to the Forge LLM and return its reply as plain text. */
export async function askText(prompt) {
  const response = await chat({ model: RIPPLE_MODEL, messages: [{ role: 'user', content: prompt }] });
  const content = response?.choices?.[0]?.message?.content;
  return Array.isArray(content) ? content.map((c) => c.text || '').join('') : String(content || '');
}

/** Pull the first {...} JSON object out of a model reply (models sometimes add prose or ``` fences). */
export function parseJson(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('No JSON in model reply');
  return JSON.parse(text.slice(start, end + 1));
}

/** Ask for JSON and parse it. Throws if the call or the parse fails, so callers can fall back. */
export const askJson = async (prompt) => parseJson(await askText(prompt));
