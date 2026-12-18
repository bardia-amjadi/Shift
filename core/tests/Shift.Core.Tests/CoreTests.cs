using Shift.Core;
using Shift.Core.Events;
using Shift.Core.Security;
using Xunit;

namespace Shift.Core.Tests;

public class EventBusTests
{
    [Fact]
    public async Task Subscriber_receives_published_events_in_order()
    {
        var bus = new EventBus();
        using var sub = bus.Subscribe();

        bus.Publish(EngineEvent.Now("a"));
        bus.Publish(EngineEvent.Now("b"));

        var first = await sub.Reader.ReadAsync();
        var second = await sub.Reader.ReadAsync();
        Assert.Equal("a", first.Type);
        Assert.Equal("b", second.Type);
    }

    [Fact]
    public void Disposing_a_subscription_removes_it()
    {
        var bus = new EventBus();
        var sub = bus.Subscribe();
        Assert.Equal(1, bus.SubscriberCount);
        sub.Dispose();
        Assert.Equal(0, bus.SubscriberCount);
    }

    [Fact]
    public void Slow_subscriber_never_blocks_publisher_and_keeps_newest_events()
    {
        var bus = new EventBus();
        using var sub = bus.Subscribe();

        for (var i = 0; i < 1000; i++) bus.Publish(EngineEvent.Now("e" + i));

        // Buffer is bounded at 256: oldest were dropped, newest retained.
        var last = (EngineEvent?)null;
        var count = 0;
        while (sub.Reader.TryRead(out var e)) { last = e; count++; }
        Assert.Equal(256, count);
        Assert.Equal("e999", last!.Type);
    }
}

public class OriginPolicyTests
{
    [Theory]
    [InlineData(null, true)]
    [InlineData("", true)]
    [InlineData("tauri://localhost", true)]
    [InlineData("http://tauri.localhost", true)]
    [InlineData("https://tauri.localhost", true)]
    [InlineData("http://localhost:1420", true)]
    [InlineData("http://127.0.0.1:5173", true)]
    [InlineData("https://evil.example", false)]
    [InlineData("http://localhost.evil.example", false)]
    [InlineData("file://", false)]
    [InlineData("not a url", false)]
    public void Only_local_and_app_origins_are_allowed(string? origin, bool expected)
        => Assert.Equal(expected, OriginPolicy.IsAllowed(origin));
}

public class EngineInfoTests
{
    [Fact]
    public void Reports_api_version_and_a_version_string()
    {
        var info = EngineInfo.Current;
        Assert.Equal("v1", info.ApiVersion);
        Assert.Equal("shift-core", info.Name);
        Assert.False(string.IsNullOrWhiteSpace(info.Version));
    }
}
