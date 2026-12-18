using UglyToad.PdfPig;

namespace Shift.Core.Knowledge;

internal static class PdfText
{
    public static (string? Title, List<ExtractedPart> Pages) Extract(byte[] bytes)
    {
        try
        {
            using var doc = PdfDocument.Open(bytes);
            var pages = new List<ExtractedPart>();
            foreach (var page in doc.GetPages())
            {
                var text = page.Text;
                if (!string.IsNullOrWhiteSpace(text)) pages.Add(new ExtractedPart($"page {page.Number}", text.Trim()));
            }
            return (doc.Information.Title, pages);
        }
        catch (Exception ex) when (ex is not KnowledgeException)
        {
            throw new KnowledgeException("unsupported", "The PDF could not be read (it may be encrypted or damaged).");
        }
    }
}
