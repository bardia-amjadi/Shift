using System.Text;
using Shift.Core.Knowledge;
using Xunit;

namespace Shift.Core.Tests;

public class PdfTests
{
    /// <summary>Builds a minimal, valid one-page-per-string PDF with a correct cross-reference table.</summary>
    private static byte[] BuildPdf(params string[] pages)
    {
        var objects = new List<string>();
        objects.Add("<< /Type /Catalog /Pages 2 0 R >>");
        var kids = string.Join(" ", pages.Select((_, i) => $"{4 + i * 2} 0 R"));
        objects.Add($"<< /Type /Pages /Kids [{kids}] /Count {pages.Length} >>");
        objects.Add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
        for (var i = 0; i < pages.Length; i++)
        {
            objects.Add($"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 3 0 R >> >> /Contents {5 + i * 2} 0 R >>");
            var stream = $"BT /F1 12 Tf 20 100 Td ({pages[i]}) Tj ET";
            objects.Add($"<< /Length {stream.Length} >>\nstream\n{stream}\nendstream");
        }

        var sb = new StringBuilder("%PDF-1.4\n");
        var offsets = new List<int>();
        for (var i = 0; i < objects.Count; i++)
        {
            offsets.Add(sb.Length);
            sb.Append($"{i + 1} 0 obj\n{objects[i]}\nendobj\n");
        }
        var xref = sb.Length;
        sb.Append($"xref\n0 {objects.Count + 1}\n0000000000 65535 f \n");
        foreach (var o in offsets) sb.Append($"{o:D10} 00000 n \n");
        sb.Append($"trailer\n<< /Size {objects.Count + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n");
        return Encoding.ASCII.GetBytes(sb.ToString());
    }

    [Fact]
    public void Text_is_extracted_page_by_page()
    {
        var doc = DocumentExtractor.Extract("paper.pdf", BuildPdf("Pelicans eat fish", "Herons wade in shallows"));
        Assert.Equal(2, doc.Parts.Count);
        Assert.Equal("page 1", doc.Parts[0].Location);
        Assert.Contains("Pelicans", doc.Parts[0].Text);
        Assert.Contains("Herons", doc.Parts[1].Text);
    }

    [Fact]
    public void A_pdf_without_text_reports_that_ocr_is_missing()
    {
        var ex = Assert.Throws<KnowledgeException>(() => DocumentExtractor.Extract("scan.pdf", BuildPdf("")));
        Assert.Equal("no_text", ex.Code);
        Assert.Contains("OCR", ex.Message);
    }

    [Fact]
    public void Garbage_is_reported_not_thrown_raw() =>
        Assert.Equal("unsupported", Assert.Throws<KnowledgeException>(() => DocumentExtractor.Extract("x.pdf", Encoding.ASCII.GetBytes("not a pdf at all"))).Code);
}
