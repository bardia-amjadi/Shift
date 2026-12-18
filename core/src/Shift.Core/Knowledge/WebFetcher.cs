using System.Net;
using System.Net.Sockets;

namespace Shift.Core.Knowledge;

public sealed record FetchedContent(string RequestedUrl, string FinalUrl, string FileName, string ContentType, byte[] Bytes, DateTimeOffset RetrievedAt);

/// <summary>
/// Fetches public web pages for research. Connections to loopback, private, link-local and other non-public
/// addresses are refused at connect time (so DNS rebinding and redirects cannot get around the check).
/// </summary>
public sealed class WebFetcher : IDisposable
{
    public const int MaxBytes = 8 * 1024 * 1024;
    private const int MaxRedirects = 5;

    private sealed class BlockedAddressException(string message) : Exception(message);

    private readonly HttpClient _http;
    private readonly TimeProvider _clock;

    public WebFetcher(bool allowPrivate = false, TimeProvider? clock = null)
    {
        _clock = clock ?? TimeProvider.System;
        var handler = new SocketsHttpHandler
        {
            AllowAutoRedirect = false,
            UseProxy = false,
            AutomaticDecompression = DecompressionMethods.All,
            ConnectTimeout = TimeSpan.FromSeconds(10),
            ConnectCallback = async (context, ct) =>
            {
                var addresses = await Dns.GetHostAddressesAsync(context.DnsEndPoint.Host, ct);
                if (!allowPrivate && (addresses.Length == 0 || addresses.Any(a => !IsPublic(a))))
                    throw new BlockedAddressException($"'{context.DnsEndPoint.Host}' is not a public internet address.");
                var socket = new Socket(SocketType.Stream, ProtocolType.Tcp) { NoDelay = true };
                try
                {
                    await socket.ConnectAsync(addresses, context.DnsEndPoint.Port, ct);
                    return new NetworkStream(socket, ownsSocket: true);
                }
                catch
                {
                    socket.Dispose();
                    throw;
                }
            },
        };
        _http = new HttpClient(handler) { Timeout = TimeSpan.FromSeconds(30) };
        _http.DefaultRequestHeaders.UserAgent.ParseAdd("Shift/0.4 (local research client)");
        _http.DefaultRequestHeaders.Accept.ParseAdd("text/html, text/plain, text/markdown, application/pdf;q=0.9, */*;q=0.1");
    }

    public static Uri ParseUrl(string url)
    {
        if (!Uri.TryCreate(url.Trim(), UriKind.Absolute, out var uri) || uri.Scheme is not ("http" or "https"))
            throw new KnowledgeException("invalid", "Enter a full http:// or https:// address.");
        if (!string.IsNullOrEmpty(uri.UserInfo))
            throw new KnowledgeException("invalid", "Addresses with embedded credentials are not allowed.");
        return uri;
    }

    public async Task<FetchedContent> FetchAsync(string url, CancellationToken ct)
    {
        var current = ParseUrl(url);
        for (var hop = 0; hop <= MaxRedirects; hop++)
        {
            HttpResponseMessage resp;
            try
            {
                using var req = new HttpRequestMessage(HttpMethod.Get, current);
                resp = await _http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct);
            }
            catch (HttpRequestException ex) when (FindBlocked(ex) is { } blocked)
            {
                throw new KnowledgeException("blocked", blocked.Message + " Shift only fetches public web pages.");
            }
            catch (HttpRequestException ex)
            {
                throw new KnowledgeException("fetch_failed", "Could not reach the site: " + (ex.InnerException?.Message ?? ex.Message));
            }
            catch (TaskCanceledException) when (!ct.IsCancellationRequested)
            {
                throw new KnowledgeException("fetch_failed", "The site did not respond in time.");
            }

            using (resp)
            {
                var status = (int)resp.StatusCode;
                if (status is 301 or 302 or 303 or 307 or 308)
                {
                    var location = resp.Headers.Location ?? throw new KnowledgeException("fetch_failed", "The site redirected without a destination.");
                    current = ParseUrl(new Uri(current, location).AbsoluteUri);
                    continue;
                }
                if (!resp.IsSuccessStatusCode)
                    throw new KnowledgeException("fetch_failed", $"The site answered {status} {resp.ReasonPhrase}.");

                if (resp.Content.Headers.ContentLength is > MaxBytes)
                    throw new KnowledgeException("too_large", "The page is larger than 8 MB.");

                var bytes = await ReadCappedAsync(resp, ct);
                var contentType = resp.Content.Headers.ContentType?.MediaType ?? "";
                return new FetchedContent(url.Trim(), current.AbsoluteUri, FileNameFor(current, contentType), contentType, bytes, _clock.GetUtcNow());
            }
        }
        throw new KnowledgeException("fetch_failed", "Too many redirects.");
    }

    private static BlockedAddressException? FindBlocked(Exception ex)
    {
        for (var e = ex; e is not null; e = e.InnerException!)
        {
            if (e is BlockedAddressException b) return b;
            if (e.InnerException is null) break;
        }
        return null;
    }

    private static async Task<byte[]> ReadCappedAsync(HttpResponseMessage resp, CancellationToken ct)
    {
        await using var stream = await resp.Content.ReadAsStreamAsync(ct);
        var ms = new MemoryStream();
        var buffer = new byte[81920];
        int n;
        while ((n = await stream.ReadAsync(buffer, ct)) > 0)
        {
            ms.Write(buffer, 0, n);
            if (ms.Length > MaxBytes) throw new KnowledgeException("too_large", "The page is larger than 8 MB.");
        }
        return ms.ToArray();
    }

    /// <summary>Chooses a file name so the extractor picks the right parser (content type wins over the URL).</summary>
    internal static string FileNameFor(Uri uri, string contentType)
    {
        var ct = contentType.ToLowerInvariant();
        if (ct.Contains("html")) return "page.html";
        if (ct.Contains("pdf")) return "document.pdf";
        if (ct.Contains("wordprocessingml")) return "document.docx";
        if (ct.Contains("markdown")) return "document.md";
        if (ct.Contains("json")) return "data.json";

        var name = Path.GetFileName(uri.AbsolutePath);
        var ext = Path.GetExtension(name);
        if (ext.Length > 0 && DocumentExtractor.IsSupportedExtension(ext)) return name;
        if (ct.StartsWith("text/", StringComparison.Ordinal) || ct.Length == 0) return ext.Length == 0 && ct.Length == 0 ? "page.html" : "document.txt";
        return name.Length > 0 ? name : "document.bin";
    }

    internal static bool IsPublic(IPAddress ip)
    {
        if (ip.IsIPv4MappedToIPv6) ip = ip.MapToIPv4();
        if (IPAddress.IsLoopback(ip) || ip.Equals(IPAddress.Any) || ip.Equals(IPAddress.IPv6Any)) return false;

        var b = ip.GetAddressBytes();
        if (ip.AddressFamily == AddressFamily.InterNetwork)
        {
            return !(b[0] == 0 || b[0] == 10 || b[0] >= 224
                     || (b[0] == 100 && b[1] is >= 64 and <= 127)
                     || (b[0] == 169 && b[1] == 254)
                     || (b[0] == 172 && b[1] is >= 16 and <= 31)
                     || (b[0] == 192 && b[1] == 168)
                     || (b[0] == 192 && b[1] == 0 && b[2] == 0));
        }
        if (ip.AddressFamily == AddressFamily.InterNetworkV6)
        {
            return !(ip.IsIPv6LinkLocal || ip.IsIPv6SiteLocal || ip.IsIPv6Multicast || (b[0] & 0xFE) == 0xFC);
        }
        return false;
    }

    public static Reliability Assess(Uri uri)
    {
        const string note = "A hint from the address only. It does not verify the content.";
        var host = uri.Host.ToLowerInvariant();
        if (uri.Scheme != "https") return new Reliability("lower", "Unencrypted connection. " + note);

        bool Ends(string suffix) => host == suffix.TrimStart('.') || host.EndsWith(suffix, StringComparison.Ordinal);
        if (Ends(".gov") || host.Contains(".gov.") || Ends(".edu") || host.Contains(".edu.") || host.Contains(".ac.") || Ends(".int"))
            return new Reliability("higher", "Government, education or intergovernmental domain. " + note);
        if (host.StartsWith("docs.", StringComparison.Ordinal) || host.StartsWith("developer.", StringComparison.Ordinal)
            || host.StartsWith("learn.", StringComparison.Ordinal) || host == "github.com" || host == "raw.githubusercontent.com"
            || Ends(".readthedocs.io") || host == "developer.mozilla.org")
            return new Reliability("higher", "Looks like official documentation or a code host. " + note);
        if (Ends(".wikipedia.org") || Ends(".wikimedia.org") || host == "medium.com" || Ends(".medium.com") || Ends(".reddit.com") || host == "reddit.com" || Ends(".quora.com"))
            return new Reliability("lower", "Community-written content. " + note);
        return new Reliability("unrated", "Publisher not recognised. " + note);
    }

    public void Dispose() => _http.Dispose();
}
