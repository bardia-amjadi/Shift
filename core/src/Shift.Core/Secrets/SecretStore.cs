using System.Runtime.Versioning;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Shift.Core.Secrets;

public interface ISecretProtector
{
    string Description { get; }
    /// <summary>True when protection is tied to the OS user account (e.g. Windows DPAPI).</summary>
    bool IsOsBacked { get; }
    byte[] Protect(byte[] plain);
    byte[] Unprotect(byte[] protectedData);
}

public interface ISecretStore
{
    string Description { get; }
    bool IsOsBacked { get; }
    Task<string?> GetAsync(string name, CancellationToken ct = default);
    Task SetAsync(string name, string value, CancellationToken ct = default);
    Task<bool> DeleteAsync(string name, CancellationToken ct = default);
}

/// <summary>Windows DPAPI, scoped to the current user.</summary>
[SupportedOSPlatform("windows")]
public sealed class DpapiProtector : ISecretProtector
{
    private static readonly byte[] Entropy = Encoding.UTF8.GetBytes("Shift.Secrets.v1");
    public string Description => "Windows DPAPI (current user)";
    public bool IsOsBacked => true;
    public byte[] Protect(byte[] plain) => ProtectedData.Protect(plain, Entropy, DataProtectionScope.CurrentUser);
    public byte[] Unprotect(byte[] protectedData) => ProtectedData.Unprotect(protectedData, Entropy, DataProtectionScope.CurrentUser);
}

/// <summary>
/// AES-256-GCM with a random master key kept in a user-only file (mode 600 on Unix). This keeps keys out of
/// plain text, backups and accidental sharing, but a process running as the same user can read the key file.
/// It is deliberately reported as not OS-backed. An OS keyring adapter (libsecret / macOS Keychain) can replace it.
/// </summary>
public sealed class AesKeyFileProtector : ISecretProtector
{
    private readonly byte[] _key;
    public string Description => "Encrypted file (key stored in a user-only file)";
    public bool IsOsBacked => false;

    public AesKeyFileProtector(string keyPath)
    {
        if (File.Exists(keyPath))
        {
            _key = Convert.FromBase64String(File.ReadAllText(keyPath).Trim());
            if (_key.Length != 32) throw new InvalidOperationException("Master key file is corrupt.");
        }
        else
        {
            _key = RandomNumberGenerator.GetBytes(32);
            SecretFiles.WriteUserOnly(keyPath, Encoding.UTF8.GetBytes(Convert.ToBase64String(_key)));
        }
    }

    public byte[] Protect(byte[] plain)
    {
        var nonce = RandomNumberGenerator.GetBytes(12);
        var tag = new byte[16];
        var cipher = new byte[plain.Length];
        using var aes = new AesGcm(_key, 16);
        aes.Encrypt(nonce, plain, cipher, tag);
        return [.. nonce, .. tag, .. cipher];
    }

    public byte[] Unprotect(byte[] data)
    {
        if (data.Length < 28) throw new CryptographicException("Secret blob is too short.");
        var nonce = data.AsSpan(0, 12);
        var tag = data.AsSpan(12, 16);
        var cipher = data.AsSpan(28);
        var plain = new byte[cipher.Length];
        using var aes = new AesGcm(_key, 16);
        aes.Decrypt(nonce, cipher, tag, plain);
        return plain;
    }
}

internal static class SecretFiles
{
    /// <summary>Atomically writes a file that only the current user can read.</summary>
    public static void WriteUserOnly(string path, byte[] content)
    {
        var tmp = path + ".tmp";
        var options = new FileStreamOptions { Mode = FileMode.Create, Access = FileAccess.Write };
        if (!OperatingSystem.IsWindows())
            options.UnixCreateMode = UnixFileMode.UserRead | UnixFileMode.UserWrite;
        using (var fs = new FileStream(tmp, options)) fs.Write(content);
        if (!OperatingSystem.IsWindows())
            File.SetUnixFileMode(tmp, UnixFileMode.UserRead | UnixFileMode.UserWrite);
        File.Move(tmp, path, overwrite: true);
    }
}

public sealed class FileSecretStore(string path, ISecretProtector protector) : ISecretStore
{
    private readonly SemaphoreSlim _lock = new(1, 1);
    public string Description => protector.Description;
    public bool IsOsBacked => protector.IsOsBacked;

    public static FileSecretStore CreateDefault(ShiftPaths paths)
    {
        ISecretProtector protector = OperatingSystem.IsWindows()
            ? new DpapiProtector()
            : new AesKeyFileProtector(paths.File("secrets.key"));
        return new FileSecretStore(paths.File("secrets.json"), protector);
    }

    public async Task<string?> GetAsync(string name, CancellationToken ct = default)
    {
        await _lock.WaitAsync(ct);
        try
        {
            var all = Load();
            return all.TryGetValue(name, out var b64)
                ? Encoding.UTF8.GetString(protector.Unprotect(Convert.FromBase64String(b64)))
                : null;
        }
        finally { _lock.Release(); }
    }

    public async Task SetAsync(string name, string value, CancellationToken ct = default)
    {
        await _lock.WaitAsync(ct);
        try
        {
            var all = Load();
            all[name] = Convert.ToBase64String(protector.Protect(Encoding.UTF8.GetBytes(value)));
            Save(all);
        }
        finally { _lock.Release(); }
    }

    public async Task<bool> DeleteAsync(string name, CancellationToken ct = default)
    {
        await _lock.WaitAsync(ct);
        try
        {
            var all = Load();
            if (!all.Remove(name)) return false;
            Save(all);
            return true;
        }
        finally { _lock.Release(); }
    }

    private Dictionary<string, string> Load()
    {
        if (!File.Exists(path)) return new();
        return JsonSerializer.Deserialize<Dictionary<string, string>>(File.ReadAllText(path)) ?? new();
    }

    private void Save(Dictionary<string, string> all) =>
        SecretFiles.WriteUserOnly(path, JsonSerializer.SerializeToUtf8Bytes(all));
}
