using Shift.Core.Events;

namespace Shift.Core.Host;

/// <summary>Publishes a real <c>engine.heartbeat</c> event so clients can detect a stalled engine.</summary>
public sealed class HeartbeatService(IEventBus bus, TimeProvider clock) : BackgroundService
{
    public static readonly TimeSpan Interval = TimeSpan.FromSeconds(5);
    private readonly DateTimeOffset _started = clock.GetUtcNow();

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(Interval);
        try
        {
            while (await timer.WaitForNextTickAsync(stoppingToken))
            {
                var uptime = (clock.GetUtcNow() - _started).TotalSeconds;
                bus.Publish(EngineEvent.Now("engine.heartbeat", new { uptimeSeconds = Math.Round(uptime) }));
            }
        }
        catch (OperationCanceledException)
        {
            // Normal shutdown.
        }
    }
}
