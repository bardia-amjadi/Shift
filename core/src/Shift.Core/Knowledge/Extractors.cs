using System.IO.Compression;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;
using System.Xml;
using System.Xml.Linq;

namespace Shift.Core.Knowledge;

public static class DocumentExtractor
{
    public const long MaxBytes = 25 * 1024 * 1024;

    private static readonly HashSet<string> Prose = new(StringComparer.OrdinalIgnoreCase)
        { ".txt", ".md", ".markdown", ".rst", ".adoc", ".log", ".csv", ".tsv", ".tex" };

    private static readonly HashSet<string> Code = new(StringComparer.OrdinalIgnoreCase)
    {
        ".cs", ".csx", ".fs", ".vb", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".py", ".rs", ".go", ".java", ".kt", ".kts",
        ".swift", ".c", ".h", ".cc", ".cpp", ".hpp", ".m", ".rb", ".php", ".lua", ".dart", ".scala", ".sh", ".bash", ".zsh",
        ".ps1", ".bat", ".cmd", ".sql", ".css", ".scss", ".less", ".json", ".jsonc", ".yml", ".yaml", ".toml", ".ini", ".cfg",
        ".xml", ".csproj", ".props", ".sln", ".gradle", ".proto", ".graphql", ".vue", ".svelte", ".dockerfile", ".tf", ".r",
    };

    public static bool IsSupportedExtension(string ext) =>
        Prose.Contains(ext) || Code.Contains(ext) || ext is ".html" or ".htm" or ".xhtml" or ".docx" or ".pdf";

    public static ExtractedDocument Extract(string fileName, byte[] bytes)
    {
        if (bytes.Length == 0) throw new KnowledgeException("no_text", "The file is empty.");
        if (bytes.Length > MaxBytes) throw new KnowledgeException("too_large", "The file is larger than 25 MB.");

        var name = Path.GetFileName(fileName);
        var ext = Path.GetExtension(name);
        if (ext.Length == 0 && string.Equals(name, "Dockerfile", StringComparison.OrdinalIgnoreCase)) ext = ".dockerfile";

        switch (ext.ToLowerInvariant())
        {
            case ".pdf":
            {
                var (title, pages) = PdfText.Extract(bytes);
                if (pages.Count == 0)
                    throw new KnowledgeException("no_text", "This PDF has no extractable text (it may be a scan). OCR is not supported yet.");
                return new ExtractedDocument(string.IsNullOrWhiteSpace(title) ? null : title.Trim(), pages, false);
            }
            case ".docx":
                return ExtractDocx(bytes);
            case ".html" or ".htm" or ".xhtml":
            {
                var (title, text) = HtmlText.Extract(DecodeText(bytes, name));
                if (string.IsNullOrWhiteSpace(text)) throw new KnowledgeException("no_text", "No readable text was found in this page.");
                return new ExtractedDocument(title, [new ExtractedPart(null, text)], false);
            }
        }

        if (!Prose.Contains(ext) && !Code.Contains(ext) && ext.Length > 0)
            throw new KnowledgeException("unsupported", $"Files of type '{ext}' are not supported. Supported: PDF, DOCX, HTML, Markdown, text and source code.");

        var content = DecodeText(bytes, name);
        if (string.IsNullOrWhiteSpace(content)) throw new KnowledgeException("no_text", "The file has no text.");
        return new ExtractedDocument(null, [new ExtractedPart(null, content)], Code.Contains(ext));
    }

    public static string DecodeText(byte[] bytes, string name)
    {
        var n = Math.Min(bytes.Length, 8192);
        for (var i = 0; i < n; i++)
            if (bytes[i] == 0) throw new KnowledgeException("unsupported", $"'{name}' looks like a binary file.");

        if (bytes.Length >= 3 && bytes[0] == 0xEF && bytes[1] == 0xBB && bytes[2] == 0xBF) return Encoding.UTF8.GetString(bytes, 3, bytes.Length - 3);
        if (bytes.Length >= 2 && bytes[0] == 0xFF && bytes[1] == 0xFE) return Encoding.Unicode.GetString(bytes, 2, bytes.Length - 2);
        if (bytes.Length >= 2 && bytes[0] == 0xFE && bytes[1] == 0xFF) return Encoding.BigEndianUnicode.GetString(bytes, 2, bytes.Length - 2);
        try { return new UTF8Encoding(false, true).GetString(bytes); }
        catch (DecoderFallbackException) { return Encoding.Latin1.GetString(bytes); }
    }

    private static ExtractedDocument ExtractDocx(byte[] bytes)
    {
        try
        {
            using var zip = new ZipArchive(new MemoryStream(bytes), ZipArchiveMode.Read);
            var entry = zip.GetEntry("word/document.xml") ?? throw new KnowledgeException("unsupported", "This is not a valid .docx file.");
            if (entry.Length > 100 * 1024 * 1024) throw new KnowledgeException("too_large", "The document is too large.");

            XDocument doc;
            using (var s = entry.Open())
            using (var reader = XmlReader.Create(s, new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null }))
                doc = XDocument.Load(reader);

            XNamespace w = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
            var sb = new StringBuilder();
            foreach (var p in doc.Descendants(w + "p"))
            {
                var text = new StringBuilder();
                foreach (var node in p.Descendants())
                {
                    if (node.Name == w + "t") text.Append(node.Value);
                    else if (node.Name == w + "tab") text.Append('\t');
                    else if (node.Name == w + "br") text.Append('\n');
                }
                var line = text.ToString().Trim();
                if (line.Length == 0) continue;

                var style = p.Element(w + "pPr")?.Element(w + "pStyle")?.Attribute(w + "val")?.Value;
                if (style is not null && style.StartsWith("Heading", StringComparison.OrdinalIgnoreCase)
                    && int.TryParse(style["Heading".Length..], out var level) && level is >= 1 and <= 6)
                    line = new string('#', level) + " " + line;
                else if (string.Equals(style, "Title", StringComparison.OrdinalIgnoreCase))
                    line = "# " + line;

                sb.Append(line).Append("\n\n");
            }

            string? title = null;
            var core = zip.GetEntry("docProps/core.xml");
            if (core is not null)
            {
                using var cs = core.Open();
                using var cr = XmlReader.Create(cs, new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null });
                title = XDocument.Load(cr).Descendants().FirstOrDefault(e => e.Name.LocalName == "title")?.Value;
            }

            var result = sb.ToString().Trim();
            if (result.Length == 0) throw new KnowledgeException("no_text", "The document has no text.");
            return new ExtractedDocument(string.IsNullOrWhiteSpace(title) ? null : title.Trim(), [new ExtractedPart(null, result)], false);
        }
        catch (InvalidDataException)
        {
            throw new KnowledgeException("unsupported", "This is not a valid .docx file.");
        }
        catch (XmlException)
        {
            throw new KnowledgeException("unsupported", "The .docx file is damaged.");
        }
    }
}

public static partial class HtmlText
{
    [GeneratedRegex(@"<(script|style|noscript|svg|template|head|nav|footer|aside|form|iframe)\b[^>]*>.*?</\1\s*>", RegexOptions.Singleline | RegexOptions.IgnoreCase)]
    private static partial Regex Junk();

    [GeneratedRegex(@"<!--.*?-->", RegexOptions.Singleline)]
    private static partial Regex Comments();

    [GeneratedRegex(@"<title[^>]*>(.*?)</title>", RegexOptions.Singleline | RegexOptions.IgnoreCase)]
    private static partial Regex TitleTag();

    [GeneratedRegex(@"<(main|article)\b[^>]*>(.*)</\1\s*>", RegexOptions.Singleline | RegexOptions.IgnoreCase)]
    private static partial Regex MainTag();

    [GeneratedRegex(@"<h([1-6])\b[^>]*>(.*?)</h\1\s*>", RegexOptions.Singleline | RegexOptions.IgnoreCase)]
    private static partial Regex Heading();

    [GeneratedRegex(@"</?(p|div|section|li|ul|ol|table|tr|pre|blockquote|br|hr|dt|dd|figure|figcaption)\b[^>]*>", RegexOptions.IgnoreCase)]
    private static partial Regex Block();

    [GeneratedRegex(@"<[^>]+>")]
    private static partial Regex AnyTag();

    [GeneratedRegex(@"[ \t\f\v]+")]
    private static partial Regex Spaces();

    [GeneratedRegex(@"\n{3,}")]
    private static partial Regex Blank();

    public static (string? Title, string Text) Extract(string html)
    {
        var title = TitleTag().Match(html) is { Success: true } t ? Clean(t.Groups[1].Value) : null;

        var body = Comments().Replace(html, "");
        // Title lives in <head>, which Junk() removes, so it was read first above.
        body = Junk().Replace(body, " ");
        if (MainTag().Match(body) is { Success: true } m && m.Groups[2].Value.Length > 200) body = m.Groups[2].Value;

        body = Heading().Replace(body, mm => "\n\n" + new string('#', int.Parse(mm.Groups[1].Value)) + " " + Clean(mm.Groups[2].Value) + "\n\n");
        body = Block().Replace(body, "\n\n");
        body = AnyTag().Replace(body, "");
        body = WebUtility.HtmlDecode(body);
        body = Spaces().Replace(body, " ");
        body = string.Join("\n", body.Split('\n').Select(l => l.Trim()));
        body = Blank().Replace(body, "\n\n").Trim();
        return (string.IsNullOrWhiteSpace(title) ? null : title, body);
    }

    private static string Clean(string fragment) =>
        Spaces().Replace(WebUtility.HtmlDecode(AnyTag().Replace(fragment, "")), " ").Replace('\n', ' ').Trim();
}
