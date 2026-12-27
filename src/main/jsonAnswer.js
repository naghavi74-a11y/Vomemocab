// Reads the JSON an AI answered. Models that are not held to a schema by their
// company sometimes add words around it, or forget to escape a quotation mark
// inside a text. Then the answer is read with more patience, and used only when
// it has everything that was asked for.

function strict(text) {
  const t = String(text).trim();
  const tries = [t];
  const fenced = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) tries.push(fenced[1].trim());
  const first = t.indexOf("{");
  const last = t.lastIndexOf("}");
  if (first !== -1 && last > first) tries.push(t.slice(first, last + 1));
  let error;
  for (const x of tries) {
    try {
      return JSON.parse(x);
    } catch (e) {
      error = error || e;
    }
  }
  throw error;
}

// A reader that forgives: quotation marks and line breaks inside texts, commas
// before a closing bracket. It decides by what follows whether a mark ends a text.
function patient(text) {
  const s = String(text);
  let i = s.indexOf("{");
  if (i < 0) throw new Error("no JSON");
  const bad = (what) => {
    throw new Error(`${what} at ${i}`);
  };
  const skip = (k) => {
    while (k < s.length && /\s/.test(s[k])) k++;
    return k;
  };
  const KEY = /^"[^"\n]{1,60}"\s*:/;
  const ITEM = /^(?:["{[]|(?:true|false|null|-?\d[\d.eE+-]*)\s*[,\]])/;
  const endsHere = (k, where) => {
    const n = skip(k + 1);
    const c = s[n];
    if (where === "key") return c === ":";
    const close = where === "object" ? "}" : "]";
    if (c === close) return true;
    if (c !== ",") return false;
    const m = skip(n + 1);
    if (s[m] === close) return true;
    return (where === "object" ? KEY : ITEM).test(s.slice(m, m + 80));
  };
  const readText = (where) => {
    let out = "";
    for (i++; i < s.length; i++) {
      const c = s[i];
      if (c === "\\") {
        const n = s[i + 1];
        const hex = n === "u" && /^[0-9a-fA-F]{4}$/.test(s.slice(i + 2, i + 6));
        if (hex) {
          out += String.fromCharCode(parseInt(s.slice(i + 2, i + 6), 16));
          i += 5;
        } else {
          out += { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f" }[n] || n || "";
          i++;
        }
      } else if (c === '"' && endsHere(i, where)) {
        i++;
        return out;
      } else out += c;
    }
    return bad("text without end");
  };
  const read = (where) => {
    i = skip(i);
    const c = s[i];
    if (c === '"') return readText(where);
    if (c === "{") {
      const o = {};
      i = skip(i + 1);
      while (s[i] !== "}") {
        if (s[i] !== '"') bad("no name");
        const k = readText("key");
        i = skip(i);
        if (s[i] !== ":") bad("no colon");
        i++;
        o[k] = read("object");
        i = skip(i);
        if (s[i] === ",") i = skip(i + 1);
        else if (s[i] !== "}") bad("no comma");
      }
      i++;
      return o;
    }
    if (c === "[") {
      const a = [];
      i = skip(i + 1);
      while (s[i] !== "]") {
        a.push(read("array"));
        i = skip(i);
        if (s[i] === ",") i = skip(i + 1);
        else if (s[i] !== "]") bad("no comma");
      }
      i++;
      return a;
    }
    const m = /^(?:true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(s.slice(i, i + 40));
    if (!m) bad("no value");
    i += m[0].length;
    return JSON.parse(m[0]);
  };
  return read("object");
}

/** Does a value have the form that was asked for? */
function fits(schema, v) {
  if (!schema || !schema.type || Array.isArray(schema.type)) return true;
  switch (schema.type) {
    case "object":
      return !!v && typeof v === "object" && !Array.isArray(v) && (schema.required || []).every((k) => k in v) && Object.entries(schema.properties || {}).every(([k, s]) => !(k in v) || fits(s, v[k]));
    case "array":
      return Array.isArray(v) && v.every((x) => fits(schema.items, x));
    case "integer":
    case "number":
      return typeof v === "number";
    case "string":
      return typeof v === "string" && (!schema.enum || schema.enum.includes(v));
    case "boolean":
      return typeof v === "boolean";
    default:
      return true;
  }
}

/** The answer as an object, or an error. mended: it was not quite JSON. */
function readAnswer(text, schema) {
  try {
    return { data: strict(text), mended: false };
  } catch (e) {
    const data = patient(text);
    if (!fits(schema, data)) throw e;
    return { data, mended: true };
  }
}

module.exports = { readAnswer, fits };
