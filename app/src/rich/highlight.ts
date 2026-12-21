/** A small syntax highlighter: enough colour to read code at a glance, with no dependencies and no HTML strings. */
export type TokenKind = "kw" | "str" | "com" | "num" | "fn" | "key" | "add" | "del" | "";
export interface Token { kind: TokenKind; text: string }

const C_LIKE = "abstract as async await break case catch class const continue default delete do else enum export extends false final finally fn for from func function go if implements import in interface let match mod mut namespace new nil null of override package private protected pub public readonly return self static struct super switch this throw throws true try type typeof undefined use using var void while with yield int string bool float double long char byte decimal object record out ref";
const PY = "and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield self print";
const SH = "if then else elif fi for while do done case esac function in echo export cd ls cat grep sed awk git npm npx pip python node dotnet docker sudo set unset source return exit";
const SQL = "select from where insert into values update set delete create table alter drop index join left right inner outer on group by order having limit offset as and or not null is in like distinct union primary key foreign references default";

const sets = (words: string, ci = false) => ({ ci, words: new Set(words.split(" ").map((w) => (ci ? w.toLowerCase() : w))) });
const KEYWORDS: Record<string, ReturnType<typeof sets>> = {};
for (const l of ["js", "javascript", "ts", "typescript", "jsx", "tsx", "c", "cpp", "cs", "csharp", "java", "go", "rust", "rs", "kotlin", "swift", "php"]) KEYWORDS[l] = sets(C_LIKE);
for (const l of ["py", "python"]) KEYWORDS[l] = sets(PY);
for (const l of ["sh", "bash", "shell", "zsh", "powershell", "ps1", "bat", "cmd"]) KEYWORDS[l] = sets(SH);
KEYWORDS.sql = sets(SQL, true);
KEYWORDS.json = sets("true false null");
KEYWORDS.yaml = sets("true false null yes no");
KEYWORDS.yml = KEYWORDS.yaml;

const HASH_COMMENT = new Set(["py", "python", "sh", "bash", "shell", "zsh", "powershell", "ps1", "yaml", "yml", "toml", "ruby", "rb", "dockerfile"]);
const SLASH_COMMENT = new Set(["js", "javascript", "ts", "typescript", "jsx", "tsx", "c", "cpp", "cs", "csharp", "java", "go", "rust", "rs", "kotlin", "swift", "php", "css", "scss", "json", "jsonc"]);

/** Splits one code block into coloured tokens. Unknown languages come back as one plain token per line. */
export function highlight(code: string, langName: string): Token[][] {
  const lang = langName.toLowerCase();
  const lines = code.split("\n");
  if (lang === "diff" || lang === "patch") {
    return lines.map((l) => [{ kind: l.startsWith("+") && !l.startsWith("+++") ? "add" : l.startsWith("-") && !l.startsWith("---") ? "del" : l.startsWith("@@") ? "kw" : "", text: l } as Token]);
  }
  const kw = KEYWORDS[lang];
  const hash = HASH_COMMENT.has(lang), slash = SLASH_COMMENT.has(lang), dash = lang === "sql", html = lang === "html" || lang === "xml" || lang === "svg";
  if (!kw && !hash && !slash && !dash && !html) return lines.map((l) => [{ kind: "" as TokenKind, text: l }]);

  const out: Token[][] = [];
  let inBlock = false;
  for (const line of lines) {
    const toks: Token[] = [];
    let i = 0;
    const push = (kind: TokenKind, text: string) => { if (text) toks.push({ kind, text }); };
    while (i < line.length) {
      if (inBlock) {
        const end = line.indexOf("*/", i);
        if (end < 0) { push("com", line.slice(i)); i = line.length; } else { push("com", line.slice(i, end + 2)); i = end + 2; inBlock = false; }
        continue;
      }
      const rest = line.slice(i);
      if (html && rest.startsWith("<!--")) { const e = rest.indexOf("-->"); push("com", e < 0 ? rest : rest.slice(0, e + 3)); i += e < 0 ? rest.length : e + 3; continue; }
      if (html) { const m = /^<\/?[A-Za-z][\w:-]*/.exec(rest); if (m) { push("kw", m[0]); i += m[0].length; continue; } }
      if (slash && rest.startsWith("//")) { push("com", rest); break; }
      if (slash && rest.startsWith("/*")) { inBlock = true; push("com", "/*"); i += 2; continue; }
      if ((hash && rest.startsWith("#")) || (dash && rest.startsWith("--"))) { push("com", rest); break; }
      const q = rest[0];
      if (q === '"' || q === "'" || q === "`") {
        let j = 1;
        while (j < rest.length && rest[j] !== q) j += rest[j] === "\\" ? 2 : 1;
        const text = rest.slice(0, Math.min(j + 1, rest.length));
        // A quoted word followed by a colon is a key in JSON and YAML.
        const isKey = (lang === "json" || lang === "jsonc") && /^\s*:/.test(rest.slice(text.length));
        push(isKey ? "key" : "str", text); i += text.length; continue;
      }
      const num = /^(?:0x[0-9a-fA-F]+|\d+(?:\.\d+)?)(?![\w.])/.exec(rest);
      if (num && (i === 0 || !/[\w]/.test(line[i - 1]))) { push("num", num[0]); i += num[0].length; continue; }
      const word = /^[A-Za-z_$][\w$]*/.exec(rest);
      if (word) {
        const w = word[0];
        const isKw = kw ? kw.words.has(kw.ci ? w.toLowerCase() : w) : false;
        const call = /^\s*\(/.test(rest.slice(w.length));
        push(isKw ? "kw" : call && !hash ? "fn" : call && lang.startsWith("py") ? "fn" : "", w); i += w.length; continue;
      }
      push("", q); i++;
    }
    // Merge neighbouring plain tokens so the DOM stays small.
    const merged: Token[] = [];
    for (const t of toks) { const p = merged[merged.length - 1]; if (p && p.kind === t.kind) p.text += t.text; else merged.push({ ...t }); }
    out.push(merged.length ? merged : [{ kind: "", text: "" }]);
  }
  return out;
}
