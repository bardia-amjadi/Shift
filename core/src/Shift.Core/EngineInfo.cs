using System.Reflection;

namespace Shift.Core;

/// <summary>Version of the public HTTP/WebSocket contract. Bump only on breaking changes.</summary>
public static class ApiVersion
{
    public const string Current = "v1";
}

/// <summary>Static facts about the running engine.</summary>
public sealed record EngineInfo(string Name, string Version, string ApiVersion, string Os, string Architecture)
{
    public static EngineInfo Current { get; } = Create();

    private static EngineInfo Create()
    {
        var asm = typeof(EngineInfo).Assembly;
        var version = asm.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion
                      ?? asm.GetName().Version?.ToString()
                      ?? "0.0.0";
        // Strip SourceLink build metadata ("0.1.0+abcdef").
        var plus = version.IndexOf('+');
        if (plus >= 0) version = version[..plus];

        return new EngineInfo(
            "shift-core",
            version,
            Core.ApiVersion.Current,
            System.Runtime.InteropServices.RuntimeInformation.OSDescription,
            System.Runtime.InteropServices.RuntimeInformation.OSArchitecture.ToString());
    }
}
