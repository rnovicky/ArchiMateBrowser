// 2.38.0: a property value shown formatted ("Format as…" in the properties of an item): JSON indented, XML
// indented, or as it is. No page needed beyond DOMParser (tests/unit/properties.test.js).

export const FORMATS = ['plain', 'json', 'xml'];

/** The format a value looks like it is in: 'json' (an object or a list), 'xml' (an element), or null. */
export function detectFormat(value) {
  const s = String(value ?? '').trim();
  if (/^[[{]/.test(s)) { try { JSON.parse(s); return 'json'; } catch { /* not JSON */ } }
  if (/^</.test(s) && !xmlError(s)) return 'xml';
  return null;
}

/** { text, error }: the value in the format; with an error, the text is the value as it is. */
export function formatValue(value, format) {
  const s = String(value ?? '');
  if (format === 'json') {
    try { return { text: JSON.stringify(JSON.parse(s), null, 2), error: null }; } catch (e) { return { text: s, error: e.message }; }
  }
  if (format === 'xml') {
    const error = xmlError(s.trim());
    return error ? { text: s, error } : { text: prettyXml(s.trim()), error: null };
  }
  return { text: s, error: null };
}

function parse(s) {
  return new DOMParser().parseFromString(s, 'application/xml');
}

function xmlError(s) {
  if (!s.startsWith('<')) return 'Not XML: it does not start with <.';
  const err = parse(s).querySelector('parsererror');
  return err ? (err.textContent || 'Not well-formed XML.').split('\n').find(l => l.trim())?.trim() || 'Not well-formed XML.' : null;
}

const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = s => esc(s).replace(/"/g, '&quot;');

/** The XML indented by two spaces an element; text-only elements stay on one line. */
export function prettyXml(s) {
  const doc = parse(s);
  const lines = [];
  const decl = /^<\?xml[^?]*\?>/.exec(s);
  if (decl) lines.push(decl[0]);
  const walk = (node, depth) => {
    const pad = '  '.repeat(depth);
    if (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE) {
      const text = node.nodeValue.trim();
      if (text) lines.push(pad + (node.nodeType === Node.CDATA_SECTION_NODE ? `<![CDATA[${node.nodeValue}]]>` : esc(text)));
      return;
    }
    if (node.nodeType === Node.COMMENT_NODE) { lines.push(`${pad}<!--${node.nodeValue}-->`); return; }
    if (node.nodeType === Node.PROCESSING_INSTRUCTION_NODE) { lines.push(`${pad}<?${node.target} ${node.data}?>`); return; }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const attrs = [...node.attributes].map(a => ` ${a.name}="${escAttr(a.value)}"`).join('');
    const kids = [...node.childNodes].filter(k => k.nodeType !== Node.TEXT_NODE || k.nodeValue.trim());
    if (!kids.length) { lines.push(`${pad}<${node.tagName}${attrs}/>`); return; }
    if (kids.length === 1 && kids[0].nodeType === Node.TEXT_NODE) {
      lines.push(`${pad}<${node.tagName}${attrs}>${esc(kids[0].nodeValue.trim())}</${node.tagName}>`);
      return;
    }
    lines.push(`${pad}<${node.tagName}${attrs}>`);
    kids.forEach(k => walk(k, depth + 1));
    lines.push(`${pad}</${node.tagName}>`);
  };
  [...doc.childNodes].forEach(n => walk(n, 0));
  return lines.join('\n');
}
