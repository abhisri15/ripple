/**
 * Jira's v3 API returns rich text (descriptions, comments) as ADF (Atlassian Document Format),
 * a JSON tree. This flattens it into plain text so we can search and match it.
 */
export function adfToText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(adfToText).join('');
  let text = node.text || '';
  if (node.content) text += adfToText(node.content);
  // Put a newline after block-level nodes so words from different paragraphs don't merge.
  if (['paragraph', 'heading', 'listItem', 'codeBlock', 'blockquote'].includes(node.type)) text += '\n';
  return text;
}

/** "Brightline Logistics" -> "brightline-logistics" (safe for Jira labels). */
export const slugify = (value) =>
  String(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');

/**
 * Plain text -> ADF for Jira comments/descriptions.
 * Blank lines start a new paragraph; single newlines become line breaks.
 */
export function textToAdf(text) {
  const paragraphs = String(text || '').trim().split(/\n\s*\n/);
  return {
    type: 'doc',
    version: 1,
    content: paragraphs.map((para) => {
      const lines = para.split('\n');
      const content = [];
      lines.forEach((line, i) => {
        if (i > 0) content.push({ type: 'hardBreak' });
        if (line) content.push({ type: 'text', text: line });
      });
      return { type: 'paragraph', content };
    }),
  };
}
