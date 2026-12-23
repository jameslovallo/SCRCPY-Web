using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

[assembly: AssemblyTitle("Scrcpy ADB Bridge")]
[assembly: AssemblyDescription("Local loopback WebSocket bridge connecting browsers to system ADB (127.0.0.1:5037).")]
[assembly: AssemblyConfiguration("")]
[assembly: AssemblyCompany("SCRCPY-Web")]
[assembly: AssemblyProduct("Scrcpy ADB Bridge")]
[assembly: AssemblyCopyright("MIT License")]
[assembly: AssemblyTrademark("")]
[assembly: AssemblyCulture("")]
[assembly: ComVisible(false)]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]

namespace ScrcpyAdbBridge
{
    internal static class NativeMethods
    {
        [DllImport("user32.dll", SetLastError = true)]
        internal static extern bool DestroyIcon(IntPtr hIcon);
    }

    internal sealed class BridgeConfig
    {
        public int WsPort = 8037;
        public string AdbHost = "127.0.0.1";
        public int AdbPort = 5037;
        public string AppUrl = "https://jameslovallo.github.io/SCRCPY-Web/";
    }

    internal enum AdbEnsureStatus
    {
        AlreadyRunning,
        Started,
        Skipped,
        Failed
    }

    internal sealed class AdbEnsureResult
    {
        public AdbEnsureStatus Status;
        public string Message;

        public AdbEnsureResult(AdbEnsureStatus status, string message)
        {
            Status = status;
            Message = message;
        }
    }

    internal sealed class AdbServerLauncher
    {
        private static readonly TimeSpan AutoRetryCooldown = TimeSpan.FromSeconds(10);

        private readonly BridgeConfig _config;
        private readonly SemaphoreSlim _startLock = new SemaphoreSlim(1, 1);
        private DateTime _lastAutoAttemptUtc = DateTime.MinValue;

        public AdbServerLauncher(BridgeConfig config)
        {
            _config = config;
        }

        public static bool IsLoopbackHost(string host)
        {
            if (string.IsNullOrEmpty(host)) return false;
            string trimmed = host.Trim();
            if (string.Equals(trimmed, "localhost", StringComparison.OrdinalIgnoreCase)) return true;
            IPAddress ip;
            if (IPAddress.TryParse(trimmed, out ip))
            {
                return IPAddress.IsLoopback(ip);
            }
            return false;
        }

        public static string FindAdbExecutable()
        {
            string[] envVars = new string[] { "ANDROID_HOME", "ANDROID_SDK_ROOT" };
            for (int i = 0; i < envVars.Length; i++)
            {
                string root = Environment.GetEnvironmentVariable(envVars[i]);
                if (!string.IsNullOrEmpty(root))
                {
                    string candidate = Path.Combine(root, "platform-tools", "adb.exe");
                    if (File.Exists(candidate)) return candidate;
                }
            }

            string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            if (!string.IsNullOrEmpty(localAppData))
            {
                string sdkPath = Path.Combine(localAppData, "Android", "Sdk", "platform-tools", "adb.exe");
                if (File.Exists(sdkPath)) return sdkPath;
            }

            try
            {
                string appDir = Path.GetDirectoryName(Application.ExecutablePath);
                if (!string.IsNullOrEmpty(appDir))
                {
                    string localAdb = Path.Combine(appDir, "adb.exe");
                    if (File.Exists(localAdb)) return localAdb;
                }
            }
            catch
            {
                // Ignore path lookup errors
            }

            string pathVar = Environment.GetEnvironmentVariable("PATH");
            if (!string.IsNullOrEmpty(pathVar))
            {
                string[] dirs = pathVar.Split(Path.PathSeparator);
                for (int i = 0; i < dirs.Length; i++)
                {
                    string dir = dirs[i].Trim();
                    if (string.IsNullOrEmpty(dir)) continue;
                    try
                    {
                        string candidate = Path.Combine(dir, "adb.exe");
                        if (File.Exists(candidate)) return candidate;
                    }
                    catch
                    {
                        // Ignore invalid PATH entries
                    }
                }
            }

            return "adb.exe";
        }

        public static async Task<TcpClient> TryConnectAsync(string host, int port, int timeoutMs)
        {
            TcpClient client = new TcpClient();
            client.NoDelay = true;
            try
            {
                Task connectTask = client.ConnectAsync(host, port);
                Task timeoutTask = Task.Delay(timeoutMs);
                Task completed = await Task.WhenAny(connectTask, timeoutTask).ConfigureAwait(false);
                if (completed == connectTask && connectTask.Status == TaskStatus.RanToCompletion && client.Connected)
                {
                    return client;
                }

                // Observe late faults so .NET does not raise UnobservedTaskException
                connectTask.ContinueWith(delegate(Task t)
                {
                    Exception ignored = t.Exception;
                }, TaskContinuationOptions.OnlyOnFaulted);

                try { client.Close(); } catch { }
                return null;
            }
            catch
            {
                try { client.Close(); } catch { }
                return null;
            }
        }

        public async Task<TcpClient> ConnectOrStartAsync(CancellationToken token)
        {
            TcpClient client = await TryConnectAsync(_config.AdbHost, _config.AdbPort, 2000).ConfigureAwait(false);
            if (client != null)
            {
                return client;
            }

            AdbEnsureResult result = await EnsureRunningAsync(false, token).ConfigureAwait(false);
            if (result.Status == AdbEnsureStatus.AlreadyRunning || result.Status == AdbEnsureStatus.Started)
            {
                return await TryConnectAsync(_config.AdbHost, _config.AdbPort, 2000).ConfigureAwait(false);
            }

            return null;
        }

        public async Task<AdbEnsureResult> EnsureRunningAsync(bool manual, CancellationToken token)
        {
            if (!manual && !IsLoopbackHost(_config.AdbHost))
            {
                return new AdbEnsureResult(AdbEnsureStatus.Skipped, "Remote ADB host is not started automatically.");
            }

            TcpClient existing = await TryConnectAsync(_config.AdbHost, _config.AdbPort, 1000).ConfigureAwait(false);
            if (existing != null)
            {
                try { existing.Close(); } catch { }
                return new AdbEnsureResult(AdbEnsureStatus.AlreadyRunning, "System ADB is already running.");
            }

            await _startLock.WaitAsync(token).ConfigureAwait(false);
            try
            {
                existing = await TryConnectAsync(_config.AdbHost, _config.AdbPort, 1000).ConfigureAwait(false);
                if (existing != null)
                {
                    try { existing.Close(); } catch { }
                    return new AdbEnsureResult(AdbEnsureStatus.AlreadyRunning, "System ADB is already running.");
                }

                if (!manual && (DateTime.UtcNow - _lastAutoAttemptUtc) < AutoRetryCooldown)
                {
                    return new AdbEnsureResult(AdbEnsureStatus.Skipped, "Waiting before retrying ADB start.");
                }

                _lastAutoAttemptUtc = DateTime.UtcNow;

                string adbPath = FindAdbExecutable();
                string arguments = _config.AdbPort == 5037
                    ? "start-server"
                    : string.Format("-P {0} start-server", _config.AdbPort);

                string launchError = null;
                try
                {
                    ProcessStartInfo psi = new ProcessStartInfo();
                    psi.FileName = adbPath;
                    psi.Arguments = arguments;
                    psi.UseShellExecute = false;
                    psi.CreateNoWindow = true;
                    psi.WindowStyle = ProcessWindowStyle.Hidden;

                    using (Process proc = Process.Start(psi))
                    {
                        if (proc != null)
                        {
                            proc.WaitForExit(10000);
                        }
                    }
                }
                catch (Exception ex)
                {
                    launchError = ex.Message;
                }

                if (launchError != null)
                {
                    return new AdbEnsureResult(AdbEnsureStatus.Failed, launchError);
                }

                for (int attempt = 0; attempt < 8; attempt++)
                {
                    token.ThrowIfCancellationRequested();
                    TcpClient probe = await TryConnectAsync(_config.AdbHost, _config.AdbPort, 1000).ConfigureAwait(false);
                    if (probe != null)
                    {
                        try { probe.Close(); } catch { }
                        return new AdbEnsureResult(
                            AdbEnsureStatus.Started,
                            string.Format("System ADB started on {0}:{1}.", _config.AdbHost, _config.AdbPort));
                    }
                    await Task.Delay(250, token).ConfigureAwait(false);
                }

                return new AdbEnsureResult(
                    AdbEnsureStatus.Failed,
                    string.Format("Executed adb start-server, but {0}:{1} is still unreachable.", _config.AdbHost, _config.AdbPort));
            }
            finally
            {
                _startLock.Release();
            }
        }
    }

    internal sealed class WebSocketAdbBridge : IDisposable
    {
        private const string WsGuid = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
        private static readonly byte[] EmptyBytes = new byte[0];

        private readonly BridgeConfig _config;
        private readonly AdbServerLauncher _adbLauncher;
        private readonly Action _onStateChanged;
        private readonly object _stateLock = new object();

        private TcpListener _listener;
        private CancellationTokenSource _cts;
        private int _activeClients;
        private string _lastError;
        private bool _running;

        public WebSocketAdbBridge(BridgeConfig config, AdbServerLauncher adbLauncher, Action onStateChanged)
        {
            _config = config;
            _adbLauncher = adbLauncher;
            _onStateChanged = onStateChanged;
        }

        public bool IsRunning
        {
            get { lock (_stateLock) { return _running; } }
        }

        public int ActiveClients
        {
            get { return Interlocked.CompareExchange(ref _activeClients, 0, 0); }
        }

        public string LastError
        {
            get { lock (_stateLock) { return _lastError; } }
        }

        public void Start()
        {
            Stop();

            try
            {
                var cts = new CancellationTokenSource();
                var listener = new TcpListener(IPAddress.Loopback, _config.WsPort);
                listener.Start();

                lock (_stateLock)
                {
                    _cts = cts;
                    _listener = listener;
                    _running = true;
                    _lastError = null;
                }

                NotifyStateChanged();
                Task.Run(async () => await AcceptLoopAsync(listener, cts.Token).ConfigureAwait(false));
            }
            catch (Exception ex)
            {
                lock (_stateLock)
                {
                    _running = false;
                    _lastError = ex.Message;
                }
                NotifyStateChanged();
            }
        }

        public void Stop()
        {
            CancellationTokenSource cts;
            TcpListener listener;
            lock (_stateLock)
            {
                cts = _cts;
                listener = _listener;
                _cts = null;
                _listener = null;
                _running = false;
            }

            if (cts != null)
            {
                try { cts.Cancel(); } catch { }
                try { cts.Dispose(); } catch { }
            }
            if (listener != null)
            {
                try { listener.Stop(); } catch { }
            }

            NotifyStateChanged();
        }

        public void Dispose()
        {
            Stop();
        }

        private void NotifyStateChanged()
        {
            if (_onStateChanged != null)
            {
                _onStateChanged();
            }
        }

        private async Task AcceptLoopAsync(TcpListener listener, CancellationToken token)
        {
            while (!token.IsCancellationRequested)
            {
                TcpClient client = null;
                try
                {
                    client = await listener.AcceptTcpClientAsync().ConfigureAwait(false);
                    client.NoDelay = true;
                    TcpClient captured = client;
                    Task ignored = Task.Run(async () => await HandleClientAsync(captured, token).ConfigureAwait(false));
                }
                catch (ObjectDisposedException)
                {
                    break;
                }
                catch (SocketException)
                {
                    if (token.IsCancellationRequested) break;
                }
                catch (Exception)
                {
                    if (client != null)
                    {
                        try { client.Close(); } catch { }
                    }
                    if (token.IsCancellationRequested) break;
                }
            }
        }

        private async Task HandleClientAsync(TcpClient wsClient, CancellationToken token)
        {
            TcpClient adbClient = null;
            SemaphoreSlim wsWriteLock = null;
            bool counted = false;

            try
            {
                NetworkStream wsStream = wsClient.GetStream();
                string headersText = await ReadHttpHeadersAsync(wsStream, token).ConfigureAwait(false);
                if (string.IsNullOrEmpty(headersText))
                {
                    return;
                }

                Dictionary<string, string> headers = ParseHeaders(headersText);
                string wsKey;
                if (!headers.TryGetValue("sec-websocket-key", out wsKey) || string.IsNullOrEmpty(wsKey))
                {
                    byte[] body = Encoding.UTF8.GetBytes("ADB WebSocket Bridge is running.\n");
                    string response =
                        "HTTP/1.1 200 OK\r\n" +
                        "Content-Type: text/plain; charset=utf-8\r\n" +
                        "Content-Length: " + body.Length + "\r\n" +
                        "Connection: close\r\n\r\n";
                    byte[] headerBytes = Encoding.ASCII.GetBytes(response);
                    await wsStream.WriteAsync(headerBytes, 0, headerBytes.Length, token).ConfigureAwait(false);
                    await wsStream.WriteAsync(body, 0, body.Length, token).ConfigureAwait(false);
                    return;
                }

                string acceptKey = ComputeWebSocketAccept(wsKey);
                string handshake =
                    "HTTP/1.1 101 Switching Protocols\r\n" +
                    "Upgrade: websocket\r\n" +
                    "Connection: Upgrade\r\n" +
                    "Sec-WebSocket-Accept: " + acceptKey + "\r\n\r\n";
                byte[] handshakeBytes = Encoding.ASCII.GetBytes(handshake);
                await wsStream.WriteAsync(handshakeBytes, 0, handshakeBytes.Length, token).ConfigureAwait(false);

                wsWriteLock = new SemaphoreSlim(1, 1);

                adbClient = await _adbLauncher.ConnectOrStartAsync(token).ConfigureAwait(false);
                if (adbClient == null)
                {
                    byte[] reason = Encoding.UTF8.GetBytes("ADB server not reachable");
                    byte[] closePayload = new byte[2 + reason.Length];
                    closePayload[0] = 0x03; // 1011 = Internal Error (big-endian)
                    closePayload[1] = 0xF3;
                    Buffer.BlockCopy(reason, 0, closePayload, 2, reason.Length);
                    await SendFrameAsync(wsStream, wsWriteLock, 0x8, closePayload, token).ConfigureAwait(false);
                    return;
                }

                Interlocked.Increment(ref _activeClients);
                counted = true;
                NotifyStateChanged();

                NetworkStream adbStream = adbClient.GetStream();
                using (CancellationTokenSource sessionCts = CancellationTokenSource.CreateLinkedTokenSource(token))
                {
                    Task adbToWs = PumpAdbToWsAsync(adbStream, wsStream, wsWriteLock, sessionCts.Token);
                    Task wsToAdb = PumpWsToAdbAsync(wsStream, wsWriteLock, adbStream, sessionCts.Token);
                    await Task.WhenAny(adbToWs, wsToAdb).ConfigureAwait(false);
                    sessionCts.Cancel();
                    try { await SendFrameAsync(wsStream, wsWriteLock, 0x8, EmptyBytes, CancellationToken.None).ConfigureAwait(false); } catch { }
                    try { await Task.WhenAll(adbToWs, wsToAdb).ConfigureAwait(false); } catch { }
                }
            }
            catch
            {
                // Ignore client disconnects and network errors
            }
            finally
            {
                if (adbClient != null)
                {
                    try { adbClient.Close(); } catch { }
                }
                try { wsClient.Close(); } catch { }
                if (wsWriteLock != null)
                {
                    try { wsWriteLock.Dispose(); } catch { }
                }
                if (counted)
                {
                    Interlocked.Decrement(ref _activeClients);
                    NotifyStateChanged();
                }
            }
        }

        private static async Task<string> ReadHttpHeadersAsync(NetworkStream stream, CancellationToken token)
        {
            const int maxBytes = 16384;
            List<byte> buffer = new List<byte>(512);
            byte[] single = new byte[1];
            int matchState = 0;

            while (buffer.Count < maxBytes)
            {
                int read = await stream.ReadAsync(single, 0, 1, token).ConfigureAwait(false);
                if (read == 0) return null;

                byte b = single[0];
                buffer.Add(b);

                if (matchState == 0 && b == 13) matchState = 1;
                else if (matchState == 1 && b == 10) matchState = 2;
                else if (matchState == 2 && b == 13) matchState = 3;
                else if (matchState == 3 && b == 10)
                {
                    return Encoding.ASCII.GetString(buffer.ToArray());
                }
                else
                {
                    matchState = (b == 13) ? 1 : 0;
                }
            }
            return null;
        }

        private static Dictionary<string, string> ParseHeaders(string raw)
        {
            Dictionary<string, string> result = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            string[] lines = raw.Split(new string[] { "\r\n" }, StringSplitOptions.RemoveEmptyEntries);
            for (int i = 1; i < lines.Length; i++)
            {
                int colon = lines[i].IndexOf(':');
                if (colon <= 0) continue;
                string key = lines[i].Substring(0, colon).Trim();
                string value = lines[i].Substring(colon + 1).Trim();
                result[key] = value;
            }
            return result;
        }

        private static string ComputeWebSocketAccept(string key)
        {
            using (SHA1 sha1 = SHA1.Create())
            {
                byte[] hash = sha1.ComputeHash(Encoding.ASCII.GetBytes(key + WsGuid));
                return Convert.ToBase64String(hash);
            }
        }

        private static async Task PumpAdbToWsAsync(
            NetworkStream adbStream,
            NetworkStream wsStream,
            SemaphoreSlim wsWriteLock,
            CancellationToken token)
        {
            byte[] buffer = new byte[65536];
            while (!token.IsCancellationRequested)
            {
                int read = await adbStream.ReadAsync(buffer, 0, buffer.Length, token).ConfigureAwait(false);
                if (read <= 0) break;
                await SendFrameAsync(wsStream, wsWriteLock, 0x2, buffer, 0, read, token).ConfigureAwait(false);
            }
        }

        private static async Task PumpWsToAdbAsync(
            NetworkStream wsStream,
            SemaphoreSlim wsWriteLock,
            NetworkStream adbStream,
            CancellationToken token)
        {
            byte[] header2 = new byte[2];
            byte[] ext2 = new byte[2];
            byte[] ext8 = new byte[8];
            byte[] mask = new byte[4];
            MemoryStream fragBuffer = null;

            while (!token.IsCancellationRequested)
            {
                if (!await ReadExactAsync(wsStream, header2, 0, 2, token).ConfigureAwait(false)) break;

                bool fin = (header2[0] & 0x80) != 0;
                int opcode = header2[0] & 0x0F;
                bool masked = (header2[1] & 0x80) != 0;
                long payloadLen = header2[1] & 0x7F;

                if (payloadLen == 126)
                {
                    if (!await ReadExactAsync(wsStream, ext2, 0, 2, token).ConfigureAwait(false)) break;
                    payloadLen = (ext2[0] << 8) | ext2[1];
                }
                else if (payloadLen == 127)
                {
                    if (!await ReadExactAsync(wsStream, ext8, 0, 8, token).ConfigureAwait(false)) break;
                    ulong bigLen = 0;
                    for (int i = 0; i < 8; i++)
                    {
                        bigLen = (bigLen << 8) | ext8[i];
                    }
                    if (bigLen > 64UL * 1024UL * 1024UL) break;
                    payloadLen = (long)bigLen;
                }

                if (masked)
                {
                    if (!await ReadExactAsync(wsStream, mask, 0, 4, token).ConfigureAwait(false)) break;
                }

                byte[] payload = payloadLen > 0 ? new byte[payloadLen] : EmptyBytes;
                if (payloadLen > 0)
                {
                    if (!await ReadExactAsync(wsStream, payload, 0, (int)payloadLen, token).ConfigureAwait(false)) break;
                    if (masked)
                    {
                        for (int i = 0; i < payload.Length; i++)
                        {
                            payload[i] = (byte)(payload[i] ^ mask[i & 3]);
                        }
                    }
                }

                if (opcode == 0x8)
                {
                    break;
                }
                if (opcode == 0x9)
                {
                    await SendFrameAsync(wsStream, wsWriteLock, 0xA, payload, 0, payload.Length, token).ConfigureAwait(false);
                    continue;
                }
                if (opcode == 0xA)
                {
                    continue;
                }

                if (opcode == 0x0)
                {
                    if (fragBuffer == null) continue;
                    if (payload.Length > 0) fragBuffer.Write(payload, 0, payload.Length);
                    if (fin)
                    {
                        byte[] combined = fragBuffer.ToArray();
                        fragBuffer.Dispose();
                        fragBuffer = null;
                        if (combined.Length > 0)
                        {
                            await adbStream.WriteAsync(combined, 0, combined.Length, token).ConfigureAwait(false);
                        }
                    }
                }
                else if (fin)
                {
                    if (payload.Length > 0)
                    {
                        await adbStream.WriteAsync(payload, 0, payload.Length, token).ConfigureAwait(false);
                    }
                }
                else
                {
                    if (fragBuffer != null) fragBuffer.Dispose();
                    fragBuffer = new MemoryStream();
                    if (payload.Length > 0) fragBuffer.Write(payload, 0, payload.Length);
                }
            }

            if (fragBuffer != null)
            {
                fragBuffer.Dispose();
            }
        }

        private static async Task<bool> ReadExactAsync(
            NetworkStream stream,
            byte[] buffer,
            int offset,
            int count,
            CancellationToken token)
        {
            int total = 0;
            while (total < count)
            {
                int read = await stream.ReadAsync(buffer, offset + total, count - total, token).ConfigureAwait(false);
                if (read <= 0) return false;
                total += read;
            }
            return true;
        }

        private static Task SendFrameAsync(
            NetworkStream stream,
            SemaphoreSlim writeLock,
            byte opcode,
            byte[] payload,
            CancellationToken token)
        {
            return SendFrameAsync(stream, writeLock, opcode, payload, 0, payload.Length, token);
        }

        private static async Task SendFrameAsync(
            NetworkStream stream,
            SemaphoreSlim writeLock,
            byte opcode,
            byte[] payload,
            int offset,
            int count,
            CancellationToken token)
        {
            byte[] header;
            if (count < 126)
            {
                header = new byte[2];
                header[0] = (byte)(0x80 | opcode);
                header[1] = (byte)count;
            }
            else if (count < 65536)
            {
                header = new byte[4];
                header[0] = (byte)(0x80 | opcode);
                header[1] = 126;
                header[2] = (byte)((count >> 8) & 0xFF);
                header[3] = (byte)(count & 0xFF);
            }
            else
            {
                header = new byte[10];
                header[0] = (byte)(0x80 | opcode);
                header[1] = 127;
                ulong len = (ulong)count;
                for (int i = 9; i >= 2; i--)
                {
                    header[i] = (byte)(len & 0xFF);
                    len >>= 8;
                }
            }

            await writeLock.WaitAsync(token).ConfigureAwait(false);
            try
            {
                await stream.WriteAsync(header, 0, header.Length, token).ConfigureAwait(false);
                if (count > 0)
                {
                    await stream.WriteAsync(payload, offset, count, token).ConfigureAwait(false);
                }
            }
            finally
            {
                writeLock.Release();
            }
        }
    }

    internal sealed class TrayApplicationContext : ApplicationContext
    {
        private const string StartupShortcutName = "Scrcpy ADB Bridge.lnk";

        private readonly BridgeConfig _config;
        private readonly SynchronizationContext _uiContext;
        private readonly AdbServerLauncher _adbLauncher;
        private readonly WebSocketAdbBridge _bridge;
        private readonly NotifyIcon _notifyIcon;
        private readonly Icon _trayIcon;
        private readonly ToolStripMenuItem _statusItem;
        private readonly ToolStripMenuItem _clientsItem;
        private readonly ToolStripMenuItem _startupItem;
        private bool _exiting;

        public TrayApplicationContext(BridgeConfig config)
        {
            _config = config;
            _uiContext = SynchronizationContext.Current ?? new WindowsFormsSynchronizationContext();
            _trayIcon = CreateTrayIcon();

            _statusItem = new ToolStripMenuItem("Starting...") { Enabled = false };
            _clientsItem = new ToolStripMenuItem("Active clients: 0") { Enabled = false };

            ToolStripMenuItem openWebItem = new ToolStripMenuItem("Open Scrcpy Web");
            openWebItem.Click += delegate { OpenWebApp(); };

            ToolStripMenuItem copyUrlItem = new ToolStripMenuItem("Copy Bridge URL");
            copyUrlItem.Click += delegate { CopyBridgeUrl(); };

            ToolStripMenuItem startAdbItem = new ToolStripMenuItem("Start System ADB");
            startAdbItem.Click += delegate { StartAdbServer(); };

            ToolStripMenuItem restartItem = new ToolStripMenuItem("Restart Bridge");
            restartItem.Click += delegate { _bridge.Start(); };

            _startupItem = new ToolStripMenuItem("Start with Windows")
            {
                Checked = IsStartupEnabled()
            };
            _startupItem.Click += delegate { ToggleStartup(); };

            ToolStripMenuItem exitItem = new ToolStripMenuItem("Exit");
            exitItem.Click += delegate { ExitApp(); };

            ContextMenuStrip menu = new ContextMenuStrip();
            menu.Items.Add(_statusItem);
            menu.Items.Add(_clientsItem);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(openWebItem);
            menu.Items.Add(copyUrlItem);
            menu.Items.Add(startAdbItem);
            menu.Items.Add(restartItem);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(_startupItem);
            menu.Items.Add(exitItem);

            _notifyIcon = new NotifyIcon();
            _notifyIcon.Icon = _trayIcon;
            _notifyIcon.Text = "Scrcpy ADB Bridge";
            _notifyIcon.ContextMenuStrip = menu;
            _notifyIcon.Visible = true;
            _notifyIcon.DoubleClick += delegate { OpenWebApp(); };

            _adbLauncher = new AdbServerLauncher(_config);
            _bridge = new WebSocketAdbBridge(_config, _adbLauncher, OnBridgeStateChanged);
            _bridge.Start();

            if (!_bridge.IsRunning && !string.IsNullOrEmpty(_bridge.LastError))
            {
                ShowBalloon("ADB Bridge Error", _bridge.LastError, ToolTipIcon.Error);
            }
            else
            {
                ShowBalloon(
                    "Scrcpy ADB Bridge Running",
                    string.Format("Listening on ws://127.0.0.1:{0}", _config.WsPort),
                    ToolTipIcon.Info);
                EnsureAdbOnStartup();
            }
        }

        private void OnBridgeStateChanged()
        {
            if (_exiting) return;
            _uiContext.Post(delegate { UpdateUi(); }, null);
        }

        private void UpdateUi()
        {
            if (_exiting) return;
            if (_bridge.IsRunning)
            {
                _statusItem.Text = string.Format("Listening: ws://127.0.0.1:{0} -> {1}", _config.WsPort, _config.AdbPort);
                _clientsItem.Text = string.Format("Active clients: {0}", _bridge.ActiveClients);
                string tooltip = string.Format("Scrcpy ADB Bridge (:{0}) - {1} client(s)", _config.WsPort, _bridge.ActiveClients);
                _notifyIcon.Text = tooltip.Length > 63 ? tooltip.Substring(0, 63) : tooltip;
            }
            else
            {
                _statusItem.Text = string.IsNullOrEmpty(_bridge.LastError) ? "Stopped" : "Error: " + _bridge.LastError;
                _clientsItem.Text = "Active clients: 0";
                _notifyIcon.Text = "Scrcpy ADB Bridge (Stopped)";
            }
        }

        private void OpenWebApp()
        {
            try
            {
                Process.Start(new ProcessStartInfo(_config.AppUrl) { UseShellExecute = true });
            }
            catch (Exception ex)
            {
                ShowBalloon("Could not open browser", ex.Message, ToolTipIcon.Warning);
            }
        }

        private void CopyBridgeUrl()
        {
            try
            {
                string url = string.Format("ws://127.0.0.1:{0}", _config.WsPort);
                Clipboard.SetText(url);
                ShowBalloon("Copied", url, ToolTipIcon.Info);
            }
            catch (Exception ex)
            {
                ShowBalloon("Copy failed", ex.Message, ToolTipIcon.Warning);
            }
        }

        private void EnsureAdbOnStartup()
        {
            Task.Run(async () =>
            {
                try
                {
                    AdbEnsureResult result = await _adbLauncher.EnsureRunningAsync(false, CancellationToken.None).ConfigureAwait(false);
                    if (_exiting) return;
                    if (result.Status == AdbEnsureStatus.Started)
                    {
                        _uiContext.Post(delegate
                        {
                            if (!_exiting)
                            {
                                ShowBalloon("System ADB Started", result.Message, ToolTipIcon.Info);
                            }
                        }, null);
                    }
                }
                catch
                {
                    // On-demand retry will handle subsequent browser connections
                }
            });
        }

        private void StartAdbServer()
        {
            Task.Run(async () =>
            {
                try
                {
                    AdbEnsureResult result = await _adbLauncher.EnsureRunningAsync(true, CancellationToken.None).ConfigureAwait(false);
                    if (_exiting) return;
                    _uiContext.Post(delegate
                    {
                        if (_exiting) return;
                        if (result.Status == AdbEnsureStatus.Failed)
                        {
                            ShowBalloon("Could not start ADB", result.Message, ToolTipIcon.Warning);
                        }
                        else
                        {
                            ShowBalloon("ADB Server", result.Message, ToolTipIcon.Info);
                        }
                    }, null);
                }
                catch (Exception ex)
                {
                    _uiContext.Post(delegate
                    {
                        if (!_exiting)
                        {
                            ShowBalloon("Could not start ADB", ex.Message, ToolTipIcon.Warning);
                        }
                    }, null);
                }
            });
        }

        private static string GetStartupShortcutPath()
        {
            string startupDir = Environment.GetFolderPath(Environment.SpecialFolder.Startup);
            if (string.IsNullOrEmpty(startupDir)) return null;
            return Path.Combine(startupDir, StartupShortcutName);
        }

        private bool IsStartupEnabled()
        {
            try
            {
                string shortcutPath = GetStartupShortcutPath();
                return !string.IsNullOrEmpty(shortcutPath) && File.Exists(shortcutPath);
            }
            catch
            {
                return false;
            }
        }

        private void ToggleStartup()
        {
            bool next = !_startupItem.Checked;
            object shell = null;
            object shortcut = null;
            try
            {
                string shortcutPath = GetStartupShortcutPath();
                if (string.IsNullOrEmpty(shortcutPath))
                {
                    throw new InvalidOperationException("Startup folder is unavailable.");
                }

                if (next)
                {
                    Type shellType = Type.GetTypeFromProgID("WScript.Shell");
                    if (shellType == null)
                    {
                        throw new InvalidOperationException("Windows Script Host is unavailable.");
                    }
                    shell = Activator.CreateInstance(shellType);
                    shortcut = shellType.InvokeMember(
                        "CreateShortcut",
                        BindingFlags.InvokeMethod,
                        null,
                        shell,
                        new object[] { shortcutPath });
                    Type shortcutType = shortcut.GetType();
                    shortcutType.InvokeMember(
                        "TargetPath",
                        BindingFlags.SetProperty,
                        null,
                        shortcut,
                        new object[] { Application.ExecutablePath });
                    shortcutType.InvokeMember(
                        "WorkingDirectory",
                        BindingFlags.SetProperty,
                        null,
                        shortcut,
                        new object[] { Path.GetDirectoryName(Application.ExecutablePath) });
                    shortcutType.InvokeMember(
                        "Description",
                        BindingFlags.SetProperty,
                        null,
                        shortcut,
                        new object[] { "Local WebSocket bridge for Scrcpy Web" });
                    shortcutType.InvokeMember(
                        "Save",
                        BindingFlags.InvokeMethod,
                        null,
                        shortcut,
                        null);
                }
                else if (File.Exists(shortcutPath))
                {
                    File.Delete(shortcutPath);
                }

                _startupItem.Checked = next;
            }
            catch (Exception ex)
            {
                ShowBalloon("Startup setting failed", ex.Message, ToolTipIcon.Warning);
            }
            finally
            {
                if (shortcut != null)
                {
                    try { Marshal.FinalReleaseComObject(shortcut); } catch { }
                }
                if (shell != null)
                {
                    try { Marshal.FinalReleaseComObject(shell); } catch { }
                }
            }
        }

        private void ShowBalloon(string title, string text, ToolTipIcon icon)
        {
            _notifyIcon.BalloonTipTitle = title;
            _notifyIcon.BalloonTipText = text;
            _notifyIcon.BalloonTipIcon = icon;
            _notifyIcon.ShowBalloonTip(2500);
        }

        private void ExitApp()
        {
            if (_exiting) return;
            _exiting = true;
            _notifyIcon.Visible = false;
            _bridge.Dispose();
            _notifyIcon.Dispose();
            _trayIcon.Dispose();
            ExitThread();
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                _exiting = true;
                _bridge.Dispose();
                _notifyIcon.Visible = false;
                _notifyIcon.Dispose();
                _trayIcon.Dispose();
            }
            base.Dispose(disposing);
        }

        private static Icon CreateTrayIcon()
        {
            using (Bitmap bmp = new Bitmap(32, 32))
            using (Graphics g = Graphics.FromImage(bmp))
            {
                g.SmoothingMode = SmoothingMode.AntiAlias;
                g.Clear(Color.Transparent);

                using (SolidBrush bg = new SolidBrush(Color.FromArgb(255, 19, 26, 38)))
                using (Pen border = new Pen(Color.FromArgb(255, 59, 130, 246), 2f))
                {
                    g.FillRectangle(bg, 2, 2, 28, 28);
                    g.DrawRectangle(border, 2, 2, 28, 28);
                }

                // Minimalist phone / display glyph
                using (SolidBrush screen = new SolidBrush(Color.FromArgb(255, 59, 130, 246)))
                {
                    g.FillRectangle(screen, 10, 7, 12, 18);
                }
                using (SolidBrush inner = new SolidBrush(Color.FromArgb(255, 11, 15, 23)))
                {
                    g.FillRectangle(inner, 12, 9, 8, 12);
                }
                using (SolidBrush dot = new SolidBrush(Color.FromArgb(255, 226, 232, 240)))
                {
                    g.FillEllipse(dot, 14.5f, 22f, 3f, 3f);
                }

                IntPtr hIcon = bmp.GetHicon();
                try
                {
                    using (Icon temp = Icon.FromHandle(hIcon))
                    {
                        return (Icon)temp.Clone();
                    }
                }
                finally
                {
                    NativeMethods.DestroyIcon(hIcon);
                }
            }
        }
    }

    internal static class Program
    {
        [STAThread]
        private static void Main(string[] args)
        {
            BridgeConfig config = ParseArgs(args);

            bool createdNew;
            using (Mutex mutex = new Mutex(true, "Local\\ScrcpyAdbBridge_" + config.WsPort, out createdNew))
            {
                if (!createdNew)
                {
                    MessageBox.Show(
                        string.Format("Scrcpy ADB Bridge is already running on port {0}.", config.WsPort),
                        "Scrcpy ADB Bridge",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Information);
                    return;
                }

                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.Run(new TrayApplicationContext(config));
            }
        }

        private static BridgeConfig ParseArgs(string[] args)
        {
            BridgeConfig config = new BridgeConfig();
            if (args == null) return config;

            for (int i = 0; i < args.Length; i++)
            {
                string arg = args[i];
                if (arg.StartsWith("--port="))
                {
                    int port;
                    if (int.TryParse(arg.Substring(7), out port) && port > 0 && port <= 65535)
                    {
                        config.WsPort = port;
                    }
                }
                else if (arg.StartsWith("--adb-port="))
                {
                    int port;
                    if (int.TryParse(arg.Substring(11), out port) && port > 0 && port <= 65535)
                    {
                        config.AdbPort = port;
                    }
                }
                else if (arg.StartsWith("--adb-host="))
                {
                    string host = arg.Substring(11).Trim();
                    if (!string.IsNullOrEmpty(host))
                    {
                        config.AdbHost = host;
                    }
                }
                else if (arg.StartsWith("--url="))
                {
                    string url = arg.Substring(6).Trim();
                    if (url.StartsWith("http://") || url.StartsWith("https://"))
                    {
                        config.AppUrl = url;
                    }
                }
            }
            return config;
        }
    }
}
