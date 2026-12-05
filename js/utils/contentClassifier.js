/**
 * Smart Content Classifier & Safe Validator
 * Detects JSON, HTTP/HTTPS URLs, Code snippets, Markdown, and Plain Text.
 */

/**
 * Validate whether a string is a safe http/https URL.
 * @param {string} value
 * @returns {string|null} normalized href or null
 */
export function parseSafeHttpUrl(value) {
  const trimmed = value.trim();
  if (!/^https?:\/\/\S+$/i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Classify clipboard text into structured metadata without any HTML injection.
 * @param {string} text
 * @returns {{ kind: 'empty'|'json'|'url'|'code'|'markdown'|'text', label: string, meta: string, preview: string, safeUrl?: string }}
 */
export function classifyContent(text) {
  if (!text || text.trim().length === 0) {
    return { kind: 'empty', label: 'Empty', meta: '', preview: '' };
  }

  const trimmed = text.trim();

  // 1. JSON
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    try {
      JSON.parse(trimmed);
      return {
        kind: 'json',
        label: 'Valid JSON',
        meta: `${text.length} chars • Formattable`,
        preview: trimmed.slice(0, 400)
      };
    } catch {
      // Not valid JSON, fall through
    }
  }

  // 2. Safe Web URL
  const safeUrl = parseSafeHttpUrl(trimmed);
  if (safeUrl) {
    return {
      kind: 'url',
      label: 'Web URL',
      meta: 'Verified http(s) link',
      preview: safeUrl,
      safeUrl
    };
  }

  // 3. Code Snippet
  const codeSignals = ['function ', 'const ', 'let ', 'import ', 'export ', 'def ', 'class ', '=>', 'SELECT ', 'CREATE TABLE'];
  if (codeSignals.some((sig) => trimmed.includes(sig))) {
    return {
      kind: 'code',
      label: 'Code Snippet',
      meta: `${text.split('\n').length} lines • Runnable in Sandbox`,
      preview: trimmed.slice(0, 400)
    };
  }

  // 4. Markdown
  if (/^(#{1,6}\s|[-*]\s|\d+\.\s|```)/m.test(trimmed)) {
    return {
      kind: 'markdown',
      label: 'Markdown',
      meta: `${text.split('\n').length} lines`,
      preview: trimmed.slice(0, 400)
    };
  }

  // 5. Plain Text
  return {
    kind: 'text',
    label: 'Plain Text',
    meta: `${text.length} characters`,
    preview: trimmed.slice(0, 400)
  };
}

/**
 * Prettify JSON string safely.
 * @param {string} text
 * @returns {string}
 */
export function prettifyJson(text) {
  const parsed = JSON.parse(text.trim());
  return JSON.stringify(parsed, null, 2);
}
