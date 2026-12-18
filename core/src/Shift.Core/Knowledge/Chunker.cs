using System.Text;

namespace Shift.Core.Knowledge;

public static class Chunker
{
    public const int Target = 1000;
    public const int Max = 1500;
    private const int Overlap = 150;

    public static List<RawChunk> Chunk(ExtractedPart part, bool isCode) =>
        isCode ? ChunkCode(part) : ChunkProse(part);

    private static List<RawChunk> ChunkProse(ExtractedPart part)
    {
        var result = new List<RawChunk>();
        var text = part.Text.Replace("\r\n", "\n").Replace('\r', '\n');
        string? heading = null;
        var buffer = new StringBuilder();
        string? bufferHeading = null;

        void Flush()
        {
            var s = buffer.ToString().Trim();
            if (s.Length > 0) result.Add(new RawChunk(part.Location, bufferHeading, s));
            buffer.Clear();
        }

        foreach (var para in text.Split("\n\n", StringSplitOptions.RemoveEmptyEntries))
        {
            var p = para.Trim();
            if (p.Length == 0) continue;

            if (IsHeading(p, out var h) && !p.Contains('\n'))
            {
                Flush();
                heading = h;
                continue;
            }

            if (!string.Equals(heading, bufferHeading, StringComparison.Ordinal) && buffer.Length > 0) Flush();
            bufferHeading = heading;

            if (p.Length > Max)
            {
                Flush();
                bufferHeading = heading;
                foreach (var piece in HardSplit(p)) result.Add(new RawChunk(part.Location, heading, piece));
                continue;
            }

            if (buffer.Length > 0 && buffer.Length + p.Length + 2 > Target) { Flush(); bufferHeading = heading; }
            if (buffer.Length > 0) buffer.Append("\n\n");
            buffer.Append(p);
        }
        Flush();
        return result;
    }

    private static bool IsHeading(string line, out string heading)
    {
        heading = "";
        if (line.Length < 3 || line[0] != '#') return false;
        var i = 0;
        while (i < line.Length && line[i] == '#') i++;
        if (i > 6 || i >= line.Length || line[i] != ' ') return false;
        heading = line[(i + 1)..].Trim();
        return heading.Length > 0;
    }

    /// <summary>Splits an over-long paragraph at sentence/line ends where possible, with a small overlap.</summary>
    private static IEnumerable<string> HardSplit(string p)
    {
        var start = 0;
        while (start < p.Length)
        {
            var end = Math.Min(start + Target, p.Length);
            if (end < p.Length)
            {
                var window = p.AsSpan(start, end - start);
                var cut = Math.Max(window.LastIndexOf(". "), Math.Max(window.LastIndexOf('\n'), window.LastIndexOf("。")));
                if (cut > Target / 2) end = start + cut + 1;
            }
            var piece = p[start..end].Trim();
            if (piece.Length > 0) yield return piece;
            if (end >= p.Length) yield break;
            start = Math.Max(end - Overlap, start + 1);
        }
    }

    private static List<RawChunk> ChunkCode(ExtractedPart part)
    {
        var result = new List<RawChunk>();
        var lines = part.Text.Replace("\r\n", "\n").Replace('\r', '\n').Split('\n');
        var window = new List<string>();
        var size = 0;

        void Flush(bool keepOverlap)
        {
            var s = string.Join("\n", window).Trim('\n');
            if (s.Trim().Length > 0) result.Add(new RawChunk(part.Location, null, s));
            if (keepOverlap && window.Count > 3) window = window.Skip(window.Count - 3).ToList();
            else window = new List<string>();
            size = window.Sum(l => l.Length + 1);
        }

        foreach (var raw in lines)
        {
            var line = raw.Length > Max ? raw[..Max] : raw;
            if (size + line.Length + 1 > Target && window.Count > 0) Flush(true);
            window.Add(line);
            size += line.Length + 1;
        }
        Flush(false);
        return result;
    }
}
