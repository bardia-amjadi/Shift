using Shift.Core.Providers;
using Xunit;

namespace Shift.Core.Tests;

public class SystemProbeTests
{
    private sealed class FakeRunner(string? output) : IProbeRunner
    {
        public List<(string File, string[] Args)> Calls { get; } = [];
        public Task<string?> RunAsync(string file, string[] args, CancellationToken ct) { Calls.Add((file, args)); return Task.FromResult(output); }
    }

    [Fact]
    public void Nvidia_output_is_parsed_and_the_biggest_card_wins()
    {
        var r = SystemProbe.ParseNvidia("NVIDIA GeForce GTX 1650, 4096\nNVIDIA GeForce RTX 4080, 16376\n");
        Assert.NotNull(r);
        Assert.Equal("NVIDIA GeForce RTX 4080", r!.Value.Name);
        Assert.Equal(16.0, r.Value.Gb);
        Assert.Null(SystemProbe.ParseNvidia(null));
        Assert.Null(SystemProbe.ParseNvidia("garbage"));
        Assert.Null(SystemProbe.ParseNvidia("Card, not-a-number"));
    }

    [Theory]
    [InlineData(8, null, "light")]
    [InlineData(16, null, "mid")]
    [InlineData(16, 8.0, "mid")]
    [InlineData(32, null, "mid")]
    [InlineData(32, 16.0, "full")]
    [InlineData(64, 24.0, "full")]
    [InlineData(32, 8.0, "mid")]
    public void Tier_follows_memory_and_graphics_memory(double ram, double? vram, string tier) =>
        Assert.Equal(tier, SystemProbe.TierFor(ram, vram));

    [Fact]
    public async Task Probe_runs_only_the_fixed_nvidia_query_and_reports_the_tier()
    {
        var runner = new FakeRunner("NVIDIA GeForce RTX 4090, 24564");
        var info = await new SystemProbe(runner, () => 63.7).ProbeAsync();
        Assert.Equal("full", info.Tier);
        Assert.Equal("NVIDIA GeForce RTX 4090", info.Gpu);
        Assert.Equal(24.0, info.GpuMemoryGb);
        var call = Assert.Single(runner.Calls);
        Assert.Equal("nvidia-smi", call.File);
        Assert.Contains("--format=csv,noheader,nounits", call.Args);
    }

    [Fact]
    public async Task No_graphics_card_found_is_reported_honestly()
    {
        var info = await new SystemProbe(new FakeRunner(null), () => 8).ProbeAsync();
        if (!(OperatingSystem.IsMacOS() && System.Runtime.InteropServices.RuntimeInformation.OSArchitecture == System.Runtime.InteropServices.Architecture.Arm64))
        {
            Assert.Null(info.Gpu);
            Assert.Null(info.GpuMemoryGb);
        }
        Assert.Equal("light", info.Tier);
    }
}
