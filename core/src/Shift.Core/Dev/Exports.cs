using System.Diagnostics;
using System.Text;
using System.Text.RegularExpressions;
using Shift.Core.Agents;

namespace Shift.Core.Dev;

public sealed record ExportResult(string Path, string Format, long Bytes);

/// <summary>
/// Saves presentations and reports the app built as files in the project's exports folder.
/// HTML is stored as given (the app builds it as one self-contained file). PDF is printed by the system browser from a
/// script-free copy of the HTML, so exported content can never run code during conversion.
/// </summary>
public static partial class DocumentExporter
{
    public const int MaxBytes = 8 * 1024 * 1024;

    [GeneratedRegex(@"<\s*(script|iframe|object|embed|link|base)\b|<\s*meta\b[^>]*http-equiv\s*=\s*[""']?\s*refresh", RegexOptions.IgnoreCase)]
    private static partial Regex ActiveContent();

    public static string SafeName(string? name)
    {
        var cleaned = Regex.Replace(name ?? "", @"[^\p{L}\p{N}._ -]+", "-").Trim(' ', '-', '.');
        if (cleaned.EndsWith(".pdf", StringComparison.OrdinalIgnoreCase) || cleaned.EndsWith(".html", StringComparison.OrdinalIgnoreCase)) cleaned = cleaned[..cleaned.LastIndexOf('.')];
        return cleaned.Length == 0 ? "presentation" : cleaned[..Math.Min(cleaned.Length, 60)];
    }

    /// <summary>True when the markup contains elements that can run code or load things.</summary>
    public static bool HasActiveContent(string html) => ActiveContent().IsMatch(html);

    public static async Task<ExportResult> SaveAsync(string projectPath, string? name, string format, string html, DateTimeOffset now, CancellationToken ct)
    {
        if (format is not ("html" or "pdf")) throw new AgentException("invalid", "format must be html or pdf.");
        if (string.IsNullOrWhiteSpace(html)) throw new AgentException("invalid", "There is nothing to export.");
        if (Encoding.UTF8.GetByteCount(html) > MaxBytes) throw new AgentException("too_large", "The document is larger than 8 MB.");

        var dir = System.IO.Path.Combine(projectPath, "exports");
        Directory.CreateDirectory(dir);
        var file = $"{SafeName(name)}-{now:yyyyMMdd-HHmmss}.{format}";
        var full = System.IO.Path.Combine(dir, file);

        if (format == "html")
        {
            await File.WriteAllTextAsync(full, html, new UTF8Encoding(false), ct);
        }
        else
        {
            if (HasActiveContent(html)) throw new AgentException("invalid", "A PDF can only be made from static content (no scripts, frames or external links).");
            var browser = PageShot.FindBrowser() ?? throw new AgentException("unavailable", "PDF export needs Edge, Chrome or Chromium on this computer. HTML export works without one.");
            var temp = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "shift-pdf-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(temp);
            try
            {
                var src = System.IO.Path.Combine(temp, "doc.html");
                await File.WriteAllTextAsync(src, html, new UTF8Encoding(false), ct);
                var psi = new ProcessStartInfo(browser) { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
                foreach (var a in new[] { "--headless=new", "--disable-gpu", "--no-first-run", "--disable-extensions", "--no-pdf-header-footer", $"--user-data-dir={System.IO.Path.Combine(temp, "profile")}", $"--print-to-pdf={full}" }) psi.ArgumentList.Add(a);
                if (Environment.IsPrivilegedProcess) psi.ArgumentList.Add("--no-sandbox");
                psi.ArgumentList.Add(new Uri(src).AbsoluteUri);
                ProcessEnv.Scrub(psi);
                using var p = new Process { StartInfo = psi };
                p.OutputDataReceived += (_, _) => { }; p.ErrorDataReceived += (_, _) => { };
                try { p.Start(); } catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException) { throw new AgentException("unavailable", "Could not start the browser: " + e.Message); }
                p.BeginOutputReadLine(); p.BeginErrorReadLine();
                using var t = new CancellationTokenSource(TimeSpan.FromSeconds(60));
                using var linked = CancellationTokenSource.CreateLinkedTokenSource(ct, t.Token);
                try { await p.WaitForExitAsync(linked.Token); }
                catch (OperationCanceledException)
                {
                    try { p.Kill(entireProcessTree: true); } catch (InvalidOperationException) { }
                    if (ct.IsCancellationRequested) throw;
                    throw new AgentException("unavailable", "The PDF took too long to produce.");
                }
                if (!File.Exists(full) || new FileInfo(full).Length < 200) throw new AgentException("unavailable", "The browser did not produce a PDF.");
            }
            finally { try { Directory.Delete(temp, true); } catch (IOException) { } catch (UnauthorizedAccessException) { } }
        }
        return new ExportResult(System.IO.Path.Combine("exports", file).Replace('\\', '/'), format, new FileInfo(full).Length);
    }
}
