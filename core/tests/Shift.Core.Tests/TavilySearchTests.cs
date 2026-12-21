using System.Net;
using System.Text;
using Shift.Core;
using Shift.Core.Knowledge;
using Shift.Core.Secrets;
using Xunit;

namespace Shift.Core.Tests;

public class TavilySearchTests : TempDirTest
{
    private WebSearchService Create(StubHandler handler)
    {
        var paths = new ShiftPaths(Dir);
        return new WebSearchService(paths, new FileSecretStore(paths.File("s.json"), new AesKeyFileProtector(paths.File("s.key"))), new HttpClient(handler));
    }

    [Fact]
    public async Task Tavily_needs_a_key_and_sends_it_as_a_bearer_token()
    {
        var handler = new StubHandler((req, _) => new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent("""{"results":[{"title":"Result one","url":"https://example.org/a","content":"First snippet"},{"title":"Dup","url":"https://example.org/a","content":"same url"},{"title":"Two","url":"https://example.org/b","content":"Second"}]}""", Encoding.UTF8, "application/json"),
        });
        var search = Create(handler);
        var before = await search.SetAsync("tavily", null, null);
        Assert.False(before.Configured);
        await Assert.ThrowsAsync<KnowledgeException>(() => search.SearchAsync("anything", 3, default));

        var status = await search.SetAsync("tavily", null, "tvly-SECRET");
        Assert.True(status.Configured);
        Assert.True(status.HasKey);
        var results = await search.SearchAsync("shift", 5, default);
        Assert.Equal(2, results.Count);
        Assert.Equal("Result one", results[0].Title);
        var call = handler.Calls[0].Request;
        Assert.Equal("api.tavily.com", call.RequestUri!.Host);
        Assert.Equal("Bearer", call.Headers.Authorization!.Scheme);
        Assert.Equal("tvly-SECRET", call.Headers.Authorization.Parameter);
    }

    [Fact]
    public async Task Tavily_key_is_kept_apart_from_the_brave_key()
    {
        var search = Create(new StubHandler((_, _) => new HttpResponseMessage(HttpStatusCode.OK)));
        await search.SetAsync("brave", null, "BRAVE-KEY");
        var status = await search.SetAsync("tavily", null, null);
        Assert.False(status.HasKey); // the Brave key is not reused for Tavily
    }

    [Fact]
    public async Task Tavily_rejected_key_and_quota_errors_are_plain()
    {
        var search = Create(new StubHandler((_, _) => new HttpResponseMessage(HttpStatusCode.Unauthorized)));
        await search.SetAsync("tavily", null, "bad");
        var ex = await Assert.ThrowsAsync<KnowledgeException>(() => search.SearchAsync("x y", 3, default));
        Assert.Contains("rejected", ex.Message);

        var limited = Create(new StubHandler((_, _) => new HttpResponseMessage((HttpStatusCode)432)));
        await limited.SetAsync("tavily", null, "k");
        var ex2 = await Assert.ThrowsAsync<KnowledgeException>(() => limited.SearchAsync("x y", 3, default));
        Assert.Contains("432", ex2.Message);
    }
}
