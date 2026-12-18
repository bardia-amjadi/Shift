namespace Shift.Core.Security;

/// <summary>
/// The engine listens on loopback only, but any web page in the user's browser can still try to talk to
/// localhost. Browsers always attach an Origin header to cross-origin requests and WebSocket handshakes, so
/// we only accept origins that belong to the Shift desktop app or a local dev server.
/// </summary>
public static class OriginPolicy
{
    public static bool IsAllowed(string? origin)
    {
        // No Origin header: not a browser (curl, an editor plugin, the SDK). Allowed.
        if (string.IsNullOrEmpty(origin)) return true;
        if (!Uri.TryCreate(origin, UriKind.Absolute, out var uri)) return false;

        if (uri.Scheme == "tauri") return uri.Host == "localhost";
        if (uri.Scheme is not ("http" or "https")) return false;

        return uri.Host is "localhost" or "127.0.0.1" or "tauri.localhost";
    }
}
