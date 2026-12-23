using System.Drawing;
using System.IO.Compression;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace VoxelForge.Launcher;

public sealed partial class MainForm : Form
{
    private const string VirtualHost = "voxelforge.local";
    private static readonly Regex SafeIdRegex = new("^[a-zA-Z0-9_-]{1,80}$", RegexOptions.Compiled);

    private readonly WebView2 _webView;
    private readonly string _appDataRoot;
    private readonly string _worldsDir;
    private readonly string _settingsPath;
    private readonly string _worldIndexPath;

    private bool _isFullscreen;
    private FormBorderStyle _savedBorderStyle = FormBorderStyle.Sizable;
    private FormWindowState _savedWindowState = FormWindowState.Normal;
    private Rectangle _savedBounds;

    public MainForm()
    {
        Text = "VoxelForge";
        BackColor = Color.FromArgb(16, 19, 26);
        MinimumSize = new Size(960, 560);
        ClientSize = new Size(1280, 760);
        StartPosition = FormStartPosition.CenterScreen;
        KeyPreview = true;

        _appDataRoot = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
            "VoxelForge");
        _worldsDir = Path.Combine(_appDataRoot, "worlds");
        _settingsPath = Path.Combine(_appDataRoot, "settings.json");
        _worldIndexPath = Path.Combine(_worldsDir, "index.json");

        Directory.CreateDirectory(_worldsDir);

        _webView = new WebView2
        {
            Dock = DockStyle.Fill,
            DefaultBackgroundColor = Color.FromArgb(16, 19, 26),
        };
        Controls.Add(_webView);

        Load += async (_, _) => await InitializeWebViewAsync();
    }

    private string ResolveWebContentFolder()
    {
        var baseDir = AppContext.BaseDirectory;
        var bundled = Path.Combine(baseDir, "www");
        if (Directory.Exists(bundled) && File.Exists(Path.Combine(bundled, "index.html")))
        {
            return bundled;
        }

        // Development fallback when launched from launcher/bin/Debug/...
        var dir = new DirectoryInfo(baseDir);
        for (int i = 0; i < 6 && dir is not null; i++)
        {
            var devDist = Path.Combine(dir.FullName, "game", "dist");
            if (Directory.Exists(devDist) && File.Exists(Path.Combine(devDist, "index.html")))
            {
                return devDist;
            }
            dir = dir.Parent;
        }

        return bundled;
    }

    private async Task InitializeWebViewAsync()
    {
        try
        {
            var userDataFolder = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "VoxelForge",
                "WebView2Data");
            Directory.CreateDirectory(userDataFolder);

            var envOptions = new CoreWebView2EnvironmentOptions
            {
                AdditionalBrowserArguments = "--autoplay-policy=no-user-gesture-required",
            };
            var env = await CoreWebView2Environment.CreateAsync(null, userDataFolder, envOptions);
            await _webView.EnsureCoreWebView2Async(env);

            var core = _webView.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Settings.IsBuiltInErrorPageEnabled = true;
#if DEBUG
            core.Settings.AreDevToolsEnabled = true;
#else
            core.Settings.AreDevToolsEnabled = false;
#endif

            var contentDir = ResolveWebContentFolder();
            if (!Directory.Exists(contentDir) || !File.Exists(Path.Combine(contentDir, "index.html")))
            {
                MessageBox.Show(
                    $"VoxelForge game assets were not found at:\n{contentDir}\n\nPlease run install.ps1 or build /game first.",
                    "VoxelForge",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error);
                Close();
                return;
            }

            core.SetVirtualHostNameToFolderMapping(
                VirtualHost,
                contentDir,
                CoreWebView2HostResourceAccessKind.Allow);

            core.WebMessageReceived += OnWebMessageReceived;
            _webView.KeyDown += OnWebViewKeyDown;

            core.Navigate($"https://{VirtualHost}/index.html");
        }
        catch (Exception ex)
        {
            MessageBox.Show(
                $"Failed to initialize Microsoft Edge WebView2 Runtime:\n{ex.Message}\n\nEnsure the WebView2 Runtime is installed.",
                "VoxelForge Startup Error",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
            Close();
        }
    }

    private void OnWebViewKeyDown(object? sender, KeyEventArgs e)
    {
        if (e.KeyCode == Keys.F11 || (e.Alt && e.KeyCode == Keys.Enter))
        {
            e.Handled = true;
            e.SuppressKeyPress = true;
            SetFullscreen(!_isFullscreen);
        }
    }

    protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
    {
        if (keyData == Keys.F11 || keyData == (Keys.Alt | Keys.Enter))
        {
            SetFullscreen(!_isFullscreen);
            return true;
        }
        return base.ProcessCmdKey(ref msg, keyData);
    }

    private void SetFullscreen(bool enable)
    {
        if (_isFullscreen == enable) return;
        _isFullscreen = enable;

        if (enable)
        {
            _savedBorderStyle = FormBorderStyle;
            _savedWindowState = WindowState;
            _savedBounds = Bounds;

            FormBorderStyle = FormBorderStyle.None;
            WindowState = FormWindowState.Normal;
            Bounds = Screen.FromControl(this).Bounds;
            TopMost = false;
        }
        else
        {
            FormBorderStyle = _savedBorderStyle;
            Bounds = _savedBounds;
            WindowState = _savedWindowState;
        }
    }

    private async void OnWebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        int rpcId = 0;
        try
        {
            var raw = e.TryGetWebMessageAsString();
            if (string.IsNullOrWhiteSpace(raw)) return;

            var doc = JsonNode.Parse(raw)?.AsObject();
            if (doc is null) return;

            rpcId = doc["id"]?.GetValue<int>() ?? 0;
            var action = doc["action"]?.GetValue<string>() ?? string.Empty;
            var payload = doc["payload"]?.AsObject();

            JsonNode? result = null;

            switch (action)
            {
                case "listWorlds":
                    result = await Task.Run(ListWorlds);
                    break;
                case "loadWorld":
                {
                    var worldId = RequireSafeWorldId(payload?["worldId"]?.GetValue<string>());
                    result = await Task.Run(() => LoadWorld(worldId));
                    break;
                }
                case "saveWorld":
                {
                    var worldId = RequireSafeWorldId(payload?["worldId"]?.GetValue<string>());
                    var data = payload?["data"] ?? throw new InvalidOperationException("Missing world data");
                    await Task.Run(() => SaveWorld(worldId, data));
                    result = JsonValue.Create(true);
                    break;
                }
                case "deleteWorld":
                {
                    var worldId = RequireSafeWorldId(payload?["worldId"]?.GetValue<string>());
                    await Task.Run(() => DeleteWorld(worldId));
                    result = JsonValue.Create(true);
                    break;
                }
                case "loadSettings":
                    result = await Task.Run(LoadSettings);
                    break;
                case "saveSettings":
                {
                    var settings = payload?["settings"];
                    if (settings is not null)
                    {
                        await Task.Run(() => WriteJsonAtomic(_settingsPath, settings.ToJsonString()));
                    }
                    result = JsonValue.Create(true);
                    break;
                }
                case "setFullscreen":
                {
                    var enable = payload?["fullscreen"]?.GetValue<bool>() ?? !_isFullscreen;
                    SetFullscreen(enable);
                    result = JsonValue.Create(_isFullscreen);
                    break;
                }
                case "quitToDesktop":
                    PostRpcResponse(rpcId, JsonValue.Create(true), null);
                    BeginInvoke(Close);
                    return;
                default:
                    throw new InvalidOperationException($"Unknown bridge action: {action}");
            }

            PostRpcResponse(rpcId, result, null);
        }
        catch (Exception ex)
        {
            if (rpcId != 0)
            {
                PostRpcResponse(rpcId, null, ex.Message);
            }
        }
    }

    private void PostRpcResponse(int id, JsonNode? result, string? error)
    {
        if (_webView.CoreWebView2 is null) return;
        var resp = new JsonObject
        {
            ["id"] = id,
            ["result"] = result?.DeepClone(),
            ["error"] = error,
        };
        _webView.CoreWebView2.PostWebMessageAsJson(resp.ToJsonString());
    }

    private static string RequireSafeWorldId(string? worldId)
    {
        if (string.IsNullOrWhiteSpace(worldId) || !SafeIdRegex.IsMatch(worldId))
        {
            throw new ArgumentException("Invalid world identifier.");
        }
        return worldId;
    }

    private string GetWorldFilePath(string worldId) =>
        Path.Combine(_worldsDir, $"{worldId}.vfworld.gz");

    private JsonArray ListWorlds()
    {
        Directory.CreateDirectory(_worldsDir);
        if (File.Exists(_worldIndexPath))
        {
            try
            {
                var node = JsonNode.Parse(File.ReadAllText(_worldIndexPath, Encoding.UTF8));
                if (node is JsonArray arr) return arr;
            }
            catch
            {
                // Rebuild index below if corrupted
            }
        }

        var rebuilt = new JsonArray();
        foreach (var file in Directory.EnumerateFiles(_worldsDir, "*.vfworld.gz"))
        {
            try
            {
                var data = ReadCompressedJson(file);
                var meta = data?["meta"];
                if (meta is not null) rebuilt.Add(meta.DeepClone());
            }
            catch
            {
                // Skip unreadable save
            }
        }
        WriteJsonAtomic(_worldIndexPath, rebuilt.ToJsonString());
        return rebuilt;
    }

    private JsonNode? LoadWorld(string worldId)
    {
        var path = GetWorldFilePath(worldId);
        if (!File.Exists(path)) return null;
        return ReadCompressedJson(path);
    }

    private void SaveWorld(string worldId, JsonNode data)
    {
        Directory.CreateDirectory(_worldsDir);
        var target = GetWorldFilePath(worldId);
        var tmp = target + ".tmp";

        var jsonBytes = Encoding.UTF8.GetBytes(data.ToJsonString());
        using (var fs = new FileStream(tmp, FileMode.Create, FileAccess.Write, FileShare.None))
        using (var gz = new GZipStream(fs, CompressionLevel.Optimal))
        {
            gz.Write(jsonBytes, 0, jsonBytes.Length);
        }
        File.Move(tmp, target, overwrite: true);

        // Update world index
        var index = ListWorlds();
        var next = new JsonArray();
        foreach (var item in index)
        {
            var id = item?["id"]?.GetValue<string>();
            if (id != worldId && item is not null)
            {
                next.Add(item.DeepClone());
            }
        }
        var meta = data["meta"];
        if (meta is not null) next.Add(meta.DeepClone());
        WriteJsonAtomic(_worldIndexPath, next.ToJsonString());
    }

    private void DeleteWorld(string worldId)
    {
        var path = GetWorldFilePath(worldId);
        if (File.Exists(path)) File.Delete(path);

        var index = ListWorlds();
        var next = new JsonArray();
        foreach (var item in index)
        {
            if (item?["id"]?.GetValue<string>() != worldId && item is not null)
            {
                next.Add(item.DeepClone());
            }
        }
        WriteJsonAtomic(_worldIndexPath, next.ToJsonString());
    }

    private JsonNode? LoadSettings()
    {
        if (!File.Exists(_settingsPath)) return null;
        return JsonNode.Parse(File.ReadAllText(_settingsPath, Encoding.UTF8));
    }

    private static JsonNode? ReadCompressedJson(string filePath)
    {
        using var fs = new FileStream(filePath, FileMode.Open, FileAccess.Read, FileShare.Read);
        using var gz = new GZipStream(fs, CompressionMode.Decompress);
        using var reader = new StreamReader(gz, Encoding.UTF8);
        return JsonNode.Parse(reader.ReadToEnd());
    }

    private static void WriteJsonAtomic(string path, string content)
    {
        var dir = Path.GetDirectoryName(path);
        if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
        var tmp = path + ".tmp";
        File.WriteAllText(tmp, content, Encoding.UTF8);
        File.Move(tmp, path, overwrite: true);
    }
}
