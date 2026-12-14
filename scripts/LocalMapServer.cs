using System;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Collections.Generic;
using System.Globalization;
using System.Security.Cryptography;
using System.Text.RegularExpressions;

public static class LocalMapServer {
    static readonly Dictionary<string, string> Types = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase) {
        {".html", "text/html; charset=utf-8"}, {".css", "text/css; charset=utf-8"}, {".js", "text/javascript; charset=utf-8"}, {".json", "application/json; charset=utf-8"}, {".webp", "image/webp"}, {".png", "image/png"}, {".svg", "image/svg+xml"}, {".woff2", "font/woff2"}, {".glb", "model/gltf-binary"}
    };
    static readonly SemaphoreSlim Clients = new SemaphoreSlim(16);
    static readonly object PlayerLock = new object();
    static readonly DateTime UnixEpoch = new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc);
    static long PlayerCount = -1;
    static long PlayerCheckedAt = 0;
    static long NextPlayerAttempt = 0;
    static string PlayerSource = "";
    static bool PlayerFailed = false;
    static readonly HttpClient PlayerClient = new HttpClient();

    static long NowMilliseconds() { return (long)(DateTime.UtcNow - UnixEpoch).TotalMilliseconds; }

    static string RequestPlayers(string url) {
        using (CancellationTokenSource timeout = new CancellationTokenSource(5000))
        using (HttpResponseMessage response = PlayerClient.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, timeout.Token).GetAwaiter().GetResult()) {
            response.EnsureSuccessStatusCode();
            using (Stream stream = response.Content.ReadAsStreamAsync().GetAwaiter().GetResult())
            using (MemoryStream content = new MemoryStream()) {
                byte[] buffer = new byte[4096];
                int length;
                while ((length = stream.ReadAsync(buffer, 0, buffer.Length, timeout.Token).GetAwaiter().GetResult()) > 0) {
                    if (content.Length + length > 16384) throw new InvalidDataException("Player response too large");
                    content.Write(buffer, 0, length);
                }
                return Encoding.UTF8.GetString(content.ToArray());
            }
        }
    }

    static long PlayerNumber(string json, string key) {
        Match match = Regex.Match(json, "\"" + key + "\"\\s*:\\s*(0|[1-9][0-9]*)\\s*[,}]");
        long value;
        if (!match.Success || !long.TryParse(match.Groups[1].Value, NumberStyles.None, CultureInfo.InvariantCulture, out value) || value > 9007199254740991) throw new InvalidDataException("Invalid player response");
        return value;
    }

    static string SteamPlayers() {
        lock (PlayerLock) {
            if (NowMilliseconds() >= NextPlayerAttempt) {
                try {
                    long count;
                    long checkedAt;
                    string source;
                    try {
                        string json = RequestPlayers("https://metaforge.app/api/wardogs/server-status?summary=1");
                        count = PlayerNumber(json, "steam_players");
                        checkedAt = PlayerNumber(json, "steam_checked_at");
                        if (checkedAt <= 0 || checkedAt > NowMilliseconds() + 60000 || NowMilliseconds() - checkedAt > 150000) throw new InvalidDataException("Stale player response");
                        source = "MetaForge / Steam";
                    } catch {
                        string json = RequestPlayers("https://api.steampowered.com/ISteamUserStats/GetNumberOfCurrentPlayers/v1/?appid=1867240");
                        if (PlayerNumber(json, "result") != 1) throw new InvalidDataException("Steam count unavailable");
                        count = PlayerNumber(json, "player_count");
                        checkedAt = NowMilliseconds();
                        source = "Steam";
                    }
                    PlayerCount = count;
                    PlayerCheckedAt = checkedAt;
                    PlayerSource = source;
                    PlayerFailed = false;
                } catch { PlayerFailed = true; }
                NextPlayerAttempt = NowMilliseconds() + 60000;
            }
            long age = NowMilliseconds() - PlayerCheckedAt;
            bool available = PlayerCount >= 0 && age <= 900000;
            string countText = available ? PlayerCount.ToString(CultureInfo.InvariantCulture) : "null";
            string updatedAt = available ? "\"" + UnixEpoch.AddMilliseconds(PlayerCheckedAt).ToString("o", CultureInfo.InvariantCulture) + "\"" : "null";
            string sourceText = available ? "\"" + PlayerSource + "\"" : "null";
            string stale = available && (PlayerFailed || age > 150000) ? "true" : "false";
            return "{\"appId\":1867240,\"playerCount\":" + countText + ",\"updatedAt\":" + updatedAt + ",\"source\":" + sourceText + ",\"stale\":" + stale + ",\"refreshAfterMs\":60000}";
        }
    }

    static void Header(Stream stream, int status, string contentType, long length, string cacheControl = "no-cache", string etag = null) {
        string message = status == 200 ? "OK" : status == 304 ? "Not Modified" : status == 404 ? "Not Found" : status == 405 ? "Method Not Allowed" : "Forbidden";
        string lengthHeader = status == 304 ? "" : "Content-Length: " + length + "\r\n";
        string etagHeader = etag == null ? "" : "ETag: " + etag + "\r\n";
        byte[] header = Encoding.ASCII.GetBytes("HTTP/1.1 " + status + " " + message + "\r\nContent-Type: " + contentType + "\r\n" + lengthHeader + "Cache-Control: " + cacheControl + "\r\n" + etagHeader + "X-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n");
        stream.Write(header, 0, header.Length);
    }

    static string VerifiedVersion(FileStream file, string path, string extension, string query) {
        if (!path.StartsWith("/assets/", StringComparison.Ordinal) || (extension != ".webp" && extension != ".bin" && extension != ".glb")) return null;
        string version = null;
        foreach (string entry in query.Split('&')) {
            string[] pair = entry.Split(new char[] { '=' }, 2);
            if (Uri.UnescapeDataString(pair[0]) != "v") continue;
            if (version != null || pair.Length != 2) return null;
            version = Uri.UnescapeDataString(pair[1]);
        }
        if (version == null || !Regex.IsMatch(version, @"\A[0-9a-f]{64}\z")) return null;

        using (SHA256 checksum = SHA256.Create()) {
            string actual = BitConverter.ToString(checksum.ComputeHash(file)).Replace("-", "").ToLowerInvariant();
            file.Position = 0;
            return actual == version ? actual : null;
        }
    }

    static bool EtagMatches(string[] lines, string etag) {
        string value = etag.StartsWith("W/", StringComparison.Ordinal) ? etag.Substring(2) : etag;
        for (int index = 1; index < lines.Length; index++) {
            const string name = "If-None-Match:";
            if (!lines[index].StartsWith(name, StringComparison.OrdinalIgnoreCase)) continue;
            foreach (string tag in lines[index].Substring(name.Length).Split(',')) {
                string candidate = tag.Trim();
                if (candidate.StartsWith("W/", StringComparison.Ordinal)) candidate = candidate.Substring(2);
                if (candidate == "*" || candidate == value) return true;
            }
        }
        return false;
    }
    static void Serve(TcpClient client, string root) {
        try {
            client.ReceiveTimeout = 5000;
            client.SendTimeout = 30000;
            using (NetworkStream stream = client.GetStream()) {
                StringBuilder request = new StringBuilder();
                while (request.Length < 8192) { int next = stream.ReadByte(); if (next < 0) return; request.Append((char)next); if (request.ToString().EndsWith("\r\n\r\n")) break; }
                if (request.Length >= 8192) { Header(stream, 403, "text/plain", 0); return; }
                string[] lines = request.ToString().Split(new string[] {"\r\n"}, StringSplitOptions.None);
                string[] firstLine = lines[0].Split(' ');
                if (firstLine.Length != 3 || (firstLine[0] != "GET" && firstLine[0] != "HEAD")) { Header(stream, 405, "text/plain", 0); return; }
                string[] target = firstLine[1].Split(new char[] { '?' }, 2);
                string raw = target[0];
                string query = target.Length == 2 ? target[1] : "";
                if (!raw.StartsWith("/") || raw.IndexOf('\\') >= 0) { Header(stream, 403, "text/plain", 0); return; }
                string path = Uri.UnescapeDataString(raw);
                if (path == "/api/steam/players") {
                    byte[] players = Encoding.UTF8.GetBytes(SteamPlayers());
                    Header(stream, 200, "application/json; charset=utf-8", players.Length);
                    if (firstLine[0] != "HEAD") stream.Write(players, 0, players.Length);
                    return;
                }
                if (path == "/api/local/health") {
                    byte[] health = Encoding.UTF8.GetBytes("{\"app\":\"wardogs-local-map\",\"version\":\"3.0\",\"backend\":\"windows\"}");
                    Header(stream, 200, "application/json", health.Length);
                    if (firstLine[0] != "HEAD") stream.Write(health, 0, health.Length);
                    return;
                }
                bool hiddenPath = false;
                foreach (string segment in path.Split(new char[] { '/', '\\' })) if (segment.StartsWith(".", StringComparison.Ordinal)) hiddenPath = true;
                if (hiddenPath) { Header(stream, 403, "text/plain", 0); return; }
                string filename = Path.GetFullPath(Path.Combine(root, path == "/" ? "index.html" : path.TrimStart('/')));
                if (!filename.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) || path.IndexOf('\0') >= 0) { Header(stream, 403, "text/plain", 0); return; }
                if (!File.Exists(filename)) { Header(stream, 404, "text/plain", 0); return; }
                using (FileStream file = new FileStream(filename, FileMode.Open, FileAccess.Read, FileShare.Read)) {
                    string extension = Path.GetExtension(filename).ToLowerInvariant();
                    string type;
                    if (!Types.TryGetValue(extension, out type)) type = "application/octet-stream";
                    string digest = VerifiedVersion(file, path, extension, query);
                    string cacheControl = digest == null ? "no-cache" : "public, max-age=31536000, immutable";
                    string etag = digest == null ? "W/\"" + file.Length.ToString("x") + "-" + File.GetLastWriteTimeUtc(filename).Ticks.ToString("x") + "\"" : "\"" + digest + "\"";
                    if (EtagMatches(lines, etag)) { Header(stream, 304, type, 0, cacheControl, etag); return; }
                    Header(stream, 200, type, file.Length, cacheControl, etag);
                    if (firstLine[0] != "HEAD") file.CopyTo(stream);
                }
            }
        } catch { }
        finally { client.Close(); Clients.Release(); }
    }
    public static void Run(string directory, int port, bool openPage = false) {
        string root = Path.GetFullPath(directory).TrimEnd(Path.DirectorySeparatorChar);
        TcpListener listener = new TcpListener(IPAddress.Loopback, port);
        listener.Start();
        if (openPage) System.Diagnostics.Process.Start("http://127.0.0.1:" + port);
        try {
            while (true) {
                Clients.Wait();
                TcpClient client;
                try { client = listener.AcceptTcpClient(); }
                catch { Clients.Release(); throw; }
                Task.Run(() => Serve(client, root));
            }
        } finally { listener.Stop(); }
    }
}
