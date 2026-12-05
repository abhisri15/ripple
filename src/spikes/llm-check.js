import { chat } from '@forge/llm';

// Cheapest active model; plenty for matching and short drafts. Bigger models only if quality needs it.
export const RIPPLE_MODEL = 'claude-haiku-5-5';

/** Smallest possible Forge LLM call: proves the llm module is enabled and billing works. */
export async function llmHello() {
  try {
    const response = await chat({
      model: RIPPLE_MODEL,
      messages: [{ role: 'user', content: 'Reply with exactly these words and nothing else: Ripple LLM ready' }],
    });
    const content = response?.choices?.[0]?.message?.content;
    const text = Array.isArray(content) ? content.map((c) => c.text || '').join('') : content;
    return { model: RIPPLE_MODEL, reply: text, usage: response?.usage };
  } catch (err) {
    // Forge LLM errors carry the server's explanation here.
    throw new Error(`LLM call failed: ${err?.context?.responseText || err?.message || err}`);
  }
}
