using System.Collections.Concurrent;
using System.Threading.Channels;

namespace Shift.Core.Events;

/// <summary>An event emitted by the engine. Clients (the desktop app, editors) subscribe to these.</summary>
public sealed record EngineEvent(string Type, DateTimeOffset Timestamp, object? Data = null)
{
    public static EngineEvent Now(string type, object? data = null) => new(type, DateTimeOffset.UtcNow, data);
}

public interface IEventSubscription : IDisposable
{
    ChannelReader<EngineEvent> Reader { get; }
}

/// <summary>In-process publish/subscribe. Foundation for the live presentation system.</summary>
public interface IEventBus
{
    void Publish(EngineEvent engineEvent);
    IEventSubscription Subscribe();
}

public sealed class EventBus : IEventBus
{
    private const int SubscriberBuffer = 256;
    private readonly ConcurrentDictionary<Guid, Channel<EngineEvent>> _subscribers = new();

    public void Publish(EngineEvent engineEvent)
    {
        foreach (var channel in _subscribers.Values)
        {
            // Bounded + DropOldest: a slow client can never block the engine or grow memory without limit.
            channel.Writer.TryWrite(engineEvent);
        }
    }

    public IEventSubscription Subscribe()
    {
        var channel = Channel.CreateBounded<EngineEvent>(new BoundedChannelOptions(SubscriberBuffer)
        {
            FullMode = BoundedChannelFullMode.DropOldest,
            SingleReader = true,
            SingleWriter = false,
        });
        var id = Guid.NewGuid();
        _subscribers[id] = channel;
        return new Subscription(channel, () =>
        {
            if (_subscribers.TryRemove(id, out var removed)) removed.Writer.TryComplete();
        });
    }

    public int SubscriberCount => _subscribers.Count;

    private sealed class Subscription(Channel<EngineEvent> channel, Action onDispose) : IEventSubscription
    {
        public ChannelReader<EngineEvent> Reader => channel.Reader;
        public void Dispose() => onDispose();
    }
}
