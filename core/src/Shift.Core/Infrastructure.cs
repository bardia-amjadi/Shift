using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Shift.Core;

/// <summary>Shared JSON settings for the public API and on-disk files.</summary>
public static class ShiftJson
{
    public static JsonSerializerOptions Options { get; } = Create();

    private static JsonSerializerOptions Create()
    {
        var o = new JsonSerializerOptions(JsonSerializerDefaults.Web) { WriteIndented = false };
        o.Converters.Add(new JsonStringEnumConverter(JsonNamingPolicy.CamelCase));
        return o;
    }
}

/// <summary>Where Shift keeps its data. Override with SHIFT_DATA_DIR.</summary>
public sealed class ShiftPaths
{
    public string DataDir { get; }

    public ShiftPaths(string? overrideDir = null)
    {
        DataDir = overrideDir
                  ?? Environment.GetEnvironmentVariable("SHIFT_DATA_DIR")
                  ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Shift");
        Directory.CreateDirectory(DataDir);
    }

    public string File(string name) => Path.Combine(DataDir, name);
}

/// <summary>Per-session bearer token shared by the app and the engine it launches.</summary>
public static class TokenAuth
{
    /// <summary>If no token is configured (development), everything is allowed.</summary>
    public static bool IsAuthorized(string? expected, string? authorizationHeader, string? queryToken)
    {
        if (string.IsNullOrEmpty(expected)) return true;

        string? supplied = queryToken;
        const string prefix = "Bearer ";
        if (!string.IsNullOrEmpty(authorizationHeader) &&
            authorizationHeader.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
            supplied = authorizationHeader[prefix.Length..].Trim();

        if (string.IsNullOrEmpty(supplied)) return false;
        return CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(expected), Encoding.UTF8.GetBytes(supplied));
    }
}

public static class HostPolicy
{
    /// <summary>Loopback, RFC1918 private ranges, and .local/.lan names.</summary>
    public static bool IsLocalOrPrivate(string host)
    {
        if (host.Equals("localhost", StringComparison.OrdinalIgnoreCase)) return true;
        if (host.EndsWith(".local", StringComparison.OrdinalIgnoreCase) ||
            host.EndsWith(".lan", StringComparison.OrdinalIgnoreCase)) return true;
        if (!IPAddress.TryParse(host.Trim('[', ']'), out var ip)) return false;
        if (IPAddress.IsLoopback(ip)) return true;
        if (ip.AddressFamily != System.Net.Sockets.AddressFamily.InterNetwork) return ip.IsIPv6LinkLocal || ip.IsIPv6SiteLocal;
        var b = ip.GetAddressBytes();
        return b[0] == 10 || (b[0] == 172 && b[1] is >= 16 and <= 31) || (b[0] == 192 && b[1] == 168);
    }
}
