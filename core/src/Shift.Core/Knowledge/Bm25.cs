namespace Shift.Core.Knowledge;

/// <summary>A small in-memory BM25 index. Tokens are letters/digits; camelCase and snake_case identifiers are also split.</summary>
internal sealed class Bm25Index
{
    private const double K1 = 1.2, B = 0.75;
    private readonly Dictionary<string, List<(int Doc, int Tf)>> _postings = new();
    private readonly int[] _lengths;
    private readonly double _avg;

    public Bm25Index(IReadOnlyList<string> docs)
    {
        _lengths = new int[docs.Count];
        for (var i = 0; i < docs.Count; i++)
        {
            var counts = new Dictionary<string, int>();
            var total = 0;
            foreach (var t in Tokenize(docs[i]))
            {
                counts[t] = counts.GetValueOrDefault(t) + 1;
                total++;
            }
            _lengths[i] = total;
            foreach (var (term, tf) in counts)
            {
                if (!_postings.TryGetValue(term, out var list)) _postings[term] = list = new();
                list.Add((i, tf));
            }
        }
        _avg = docs.Count == 0 ? 0 : Math.Max(1.0, _lengths.Average());
    }

    public List<(int Doc, double Score)> Search(string query, int k)
    {
        var scores = new Dictionary<int, double>();
        var n = _lengths.Length;
        foreach (var term in Tokenize(query).Distinct())
        {
            if (!_postings.TryGetValue(term, out var list)) continue;
            var idf = Math.Log(1 + (n - list.Count + 0.5) / (list.Count + 0.5));
            foreach (var (doc, tf) in list)
            {
                var norm = tf * (K1 + 1) / (tf + K1 * (1 - B + B * _lengths[doc] / _avg));
                scores[doc] = scores.GetValueOrDefault(doc) + idf * norm;
            }
        }
        return scores.OrderByDescending(kv => kv.Value).Take(k).Select(kv => (kv.Key, kv.Value)).ToList();
    }

    public static IEnumerable<string> Tokenize(string text)
    {
        var tokens = new List<string>();
        var sb = new System.Text.StringBuilder();
        foreach (var ch in text)
        {
            if (char.IsLetterOrDigit(ch)) sb.Append(ch);
            else if (sb.Length > 0) { tokens.Add(sb.ToString()); sb.Clear(); }
        }
        if (sb.Length > 0) tokens.Add(sb.ToString());

        foreach (var tok in tokens)
        {
            var lower = tok.ToLowerInvariant();
            if (lower.Length > 1 || char.IsDigit(lower[0])) yield return lower;
            foreach (var piece in SplitCamel(tok))
                if (piece.Length > 1 && piece != lower) yield return piece;
        }
    }

    private static IEnumerable<string> SplitCamel(string tok)
    {
        var start = 0;
        var found = false;
        for (var i = 1; i < tok.Length; i++)
        {
            var boundary = (char.IsLower(tok[i - 1]) && char.IsUpper(tok[i])) ||
                           (char.IsLetter(tok[i - 1]) != char.IsLetter(tok[i]) && char.IsLetterOrDigit(tok[i]));
            if (!boundary) continue;
            found = true;
            yield return tok[start..i].ToLowerInvariant();
            start = i;
        }
        if (found) yield return tok[start..].ToLowerInvariant();
    }
}
