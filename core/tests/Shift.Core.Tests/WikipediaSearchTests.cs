using System.Net;
using System.Text;
using Shift.Core;
using Shift.Core.Knowledge;
using Shift.Core.Secrets;
using Xunit;

namespace Shift.Core.Tests;

public class WikipediaSearchTests : TempDirTest
{
    private WebSearchService Create(StubHandler handler)
    {
        var paths = new ShiftPaths(Dir);
        return new WebSearchService(paths, new FileSecretStore(paths.File("s.json"), new AesKeyFileProtector(paths.File("s.key"))), new HttpClient(handler));
    }

    [Fact]
    public async Task Wikipedia_needs_no_key_and_returns_article_links()
    {
        var handler = new StubHandler((req, _) => new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent("""{"query":{"search":[{"title":"Alan Turing","snippet":"English <span class=\"searchmatch\">mathematician</span> and computer scientist"},{"title":"Turing test","snippet":"a test of a machine"}]}}""", Encoding.UTF8, "application/json"),
        });
        var search = Create(handler);
        var status = await search.SetAsync("wikipedia", null, null);
        Assert.True(status.Configured);
        Assert.False(status.HasKey);

        var results = await search.SearchAsync("who was alan turing", 5, default);
        Assert.Equal(2, results.Count);
        Assert.Equal("https://en.wikipedia.org/wiki/Alan_Turing", results[0].Url);
        Assert.Equal("English mathematician and computer scientist", results[0].Snippet); // markup is stripped
        var called = handler.Calls[0].Request.RequestUri!;
        Assert.Equal("en.wikipedia.org", called.Host);
        Assert.Contains("srsearch=who%20was%20alan%20turing", called.Query);
    }

    [Fact]
    public async Task Wikipedia_errors_are_plain()
    {
        var search = Create(new StubHandler((_, _) => new HttpResponseMessage(HttpStatusCode.ServiceUnavailable)));
        await search.SetAsync("wikipedia", null, null);
        var ex = await Assert.ThrowsAsync<KnowledgeException>(() => search.SearchAsync("x y", 3, default));
        Assert.Contains("503", ex.Message);
    }

    [Fact]
    public async Task Unknown_backends_are_still_rejected()
    {
        var search = Create(new StubHandler((_, _) => new HttpResponseMessage(HttpStatusCode.OK)));
        await Assert.ThrowsAsync<KnowledgeException>(() => search.SetAsync("google", null, null));
    }
}
