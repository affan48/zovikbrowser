using System;
using System.ComponentModel;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Threading;
using System.Threading.Tasks;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;

internal static class AleWorkerHost
{
    private static int Main(string[] args)
    {
        try { return AppContainerHost.LaunchAleDiagnostic(args); }
        catch (Exception error) { Console.Error.WriteLine("Tor worker: " + error.Message); return 70; }
    }
}

internal static partial class AppContainerHost
{
    internal static int LaunchAleDiagnostic(string[] args)
    {
        uint parentId, ownerId = 0;
        ushort port;
        if (args.Length == 3 && args[0] == "listener-owner")
        {
            if (!UInt32.TryParse(args[1], out ownerId) || ownerId < 4 ||
                !UInt16.TryParse(args[2], out port) || port < 1024) return 64;
            VerifyListener(port, ownerId);
            Console.WriteLine("Loopback listener is owned by PID " + ownerId + ".");
            return 0;
        }
        bool managedPage = args.Length == 6 && args[0] == "tor-page";
        bool managedProbe = managedPage || (args.Length == 6 && args[0] == "tor-probe");
        if ((!managedProbe && (args.Length != 5 || (args[0] != "diagnostic" && args[0] != "local-renderer-test"))) ||
            !UInt32.TryParse(args[1], out parentId) || parentId < 4 ||
            !UInt16.TryParse(args[3], out port) || !Path.IsPathRooted(args[4])) return 64;
        if (managedProbe && (!UInt32.TryParse(args[5], out ownerId) || ownerId < 4 || ownerId == parentId)) return 64;
        using (var identity = WindowsIdentity.GetCurrent())
            if (new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator))
                throw new InvalidOperationException("The Chromium broker must run without elevation.");
        bool protectedLaunch = args[0] != "local-renderer-test";
        if (protectedLaunch && port < 1024) return 64;
        var directory = protectedLaunch ? WfpTorPolicy.WorkerDirectory(args[2]) : Path.GetFullPath(args[2]);
        var profile = new DirectoryInfo(Path.GetFullPath(args[4]));
        if (!profile.Exists || (profile.Attributes & FileAttributes.ReparsePoint) != 0 ||
            profile.GetFileSystemInfos().Length != 0)
            throw new InvalidOperationException("The diagnostic requires unused temporary profile storage.");
        var executable = Path.Combine(directory, "ZovikTorWorker.exe");
        var app = Path.Combine(directory, "worker-app");
        if (!File.Exists(executable) || !Directory.Exists(app)) throw new IOException("The staged Tor executable or worker entry is missing.");
        if (protectedLaunch && managedPage != File.Exists(Path.Combine(directory, "page-v1.json")))
            throw new InvalidOperationException("The deployment does not permit this worker mode.");
        ushort workerPort = port;
        if (managedPage && (!UInt16.TryParse(File.ReadAllText(Path.Combine(directory, "policy.port")), out workerPort) ||
            workerPort < 1024 || workerPort == port)) throw new InvalidOperationException("Invalid worker relay port.");
        var parent = OpenProcess(0x100000, false, parentId);
        Require(parent != IntPtr.Zero, "Open diagnostic parent");
        try
        {
            var launch = new[] { app, "--user-data-dir=" + profile.FullName, "--enable-logging=stderr",
                (managedPage ? "--zovik-page-socks=" : managedProbe ? "--zovik-managed-socks=" : "--zovik-diagnostic-socks=") + workerPort };
            Action<IntPtr> image = process => VerifyImage(process, executable);
            if (!protectedLaunch)
                return Launch(executable, directory, launch, 0, IntPtr.Zero, parent, null, null, image, () => {},
                    AleEnvironment(profile.FullName));
            using (File.Open(Path.Combine(directory, "launch.guard"), FileMode.Open, FileAccess.Read, FileShare.Read))
            using (var policy = new WfpTorPolicy.ApplicationPolicy(directory, args[2], workerPort))
            {
                if (!managedProbe) ownerId = parentId;
                var owner = OpenProcess(0x100000, false, ownerId);
                Require(owner != IntPtr.Zero, "Open authorized SOCKS owner");
                try
                {
                    Action verify = () =>
                    {
                        policy.Verify();
                        if (WaitForSingleObject(owner, 0) != 258)
                            throw new InvalidOperationException("The approved SOCKS process has exited.");
                        VerifyListener(port, ownerId);
                    };
                    verify();
                    if (!managedPage)
                        return Launch(executable, directory, launch, 0, IntPtr.Zero, parent, null, null, image, verify,
                            AleEnvironment(profile.FullName));
                    using (var relay = new PageRelay(workerPort, port, ownerId, owner, image))
                    {
                        return Launch(executable, directory, launch, 0, IntPtr.Zero, parent, null, null, image,
                            () => { relay.Check(); verify(); }, AleEnvironment(profile.FullName), true, relay.Start);
                    }
                }
                finally { Close(owner); }
            }
        }
        finally { Close(parent); }
    }

    private static void VerifyListener(ushort port, uint owner)
    {
        if (LookupOwner(port, 0) != owner) throw new InvalidOperationException("Unexpected SOCKS owner.");
    }

    // Never infer the owner of a connected socket from a listener snapshot.
    internal static uint LookupOwner(ushort port, ushort remotePort)
    {
        int kind = remotePort == 0 ? 3 : 4; // TCP_TABLE_OWNER_PID_LISTENER / CONNECTIONS
        uint found = 0;
        const int maximumBytes = 1024 * 1024;
        // MIB_TCPTABLE_OWNER_PID stores a DWORD count and MIB_TCPROW_OWNER_PID rows.
        const int rowBytes = 24;
        int bytes = 0;
        var result = GetExtendedTcpTable(IntPtr.Zero, ref bytes, false, 2, kind, 0);
        if (result != 122 || bytes < 4 || bytes > maximumBytes)
            throw new InvalidOperationException("Could not read the Windows IPv4 listener table.");
        for (var attempt = 0; attempt < 3; attempt++)
        {
            var capacity = bytes;
            var table = Marshal.AllocHGlobal(capacity);
            try
            {
                result = GetExtendedTcpTable(table, ref bytes, false, 2, kind, 0);
                if (result == 122 && bytes > capacity && bytes <= maximumBytes) continue;
                if (result != 0) throw new Win32Exception((int)result, "Could not verify the Windows SOCKS listener.");
                var count = Marshal.ReadInt32(table);
                if (count < 0 || count > (capacity - 4) / rowBytes)
                    throw new InvalidOperationException("Unexpected Windows IPv4 listener table layout.");
                var approved = 0;
                for (var i = 0; i < count; i++)
                {
                    var row = 4 + i * rowBytes;
                    var localPort = (Marshal.ReadByte(table, row + 8) << 8) | Marshal.ReadByte(table, row + 9);
                    if (localPort != port) continue;
                    if (remotePort != 0 && (Marshal.ReadInt32(table, row) != 5 ||
                        Marshal.ReadInt32(table, row + 12) != 0x0100007f ||
                        ((Marshal.ReadByte(table, row + 16) << 8) | Marshal.ReadByte(table, row + 17)) != remotePort)) continue;
                    if (Marshal.ReadInt32(table, row + 4) != 0x0100007f)
                        throw new InvalidOperationException("Unexpected interface for an isolated connection.");
                    found = unchecked((uint)Marshal.ReadInt32(table, row + 20));
                    approved++;
                }
                if (approved != 1 || found < 4) throw new InvalidOperationException("The approved SOCKS listener is unavailable.");
                return found;
            }
            finally { Marshal.FreeHGlobal(table); }
        }
        throw new InvalidOperationException("The Windows listener table changed during verification.");
    }

    // Keep an exclusive loopback bind from before worker resume until after job termination.
    // The upstream TCP connection carries no application bytes until both peers pass validation.
    private sealed class PageRelay : IDisposable
    {
        private readonly TcpListener listener;
        private readonly ushort port, upstream;
        private readonly uint daemon;
        private readonly IntPtr daemonHandle;
        private readonly Action<IntPtr> image;
        private volatile bool stopped, failed;
        private int active;
        private IntPtr job;

        internal PageRelay(ushort port, ushort upstream, uint daemon, IntPtr daemonHandle, Action<IntPtr> image)
        {
            this.port = port;
            this.upstream = upstream;
            this.daemon = daemon;
            this.daemonHandle = daemonHandle;
            this.image = image;
            listener = new TcpListener(IPAddress.Loopback, port);
            listener.ExclusiveAddressUse = true;
            listener.Start(32);
        }

        internal void Check()
        {
            if (failed || stopped) throw new InvalidOperationException("Isolated SOCKS relay stopped.");
        }

        internal void Start(IntPtr handle)
        {
            job = handle;
            Accept();
        }

        private async void Accept()
        {
            try
            {
                while (!stopped)
                {
                    var client = await listener.AcceptTcpClientAsync();
                    if (stopped || Interlocked.Increment(ref active) > 64)
                    {
                        client.Close();
                        failed = true;
                        return;
                    }
                    Forward(client);
                }
            }
            catch { failed = true; }
        }

        private async void Forward(TcpClient client)
        {
            try
            {
                using (client)
                using (var tor = new TcpClient(AddressFamily.InterNetwork))
                {
                    var source = (IPEndPoint)client.Client.RemoteEndPoint;
                    if (!IPAddress.Loopback.Equals(source.Address)) return;
                    var pid = LookupOwner((ushort)source.Port, port);
                    var process = OpenProcess(0x101000, false, pid);
                    if (process == IntPtr.Zero) return;
                    try
                    {
                        bool member;
                        if (!IsProcessInJob(process, job, out member) || !member) return;
                        image(process);
                        await tor.ConnectAsync(IPAddress.Loopback, upstream);
                        var local = (IPEndPoint)tor.Client.LocalEndPoint;
                        if (LookupOwner(upstream, (ushort)local.Port) != daemon ||
                            WaitForSingleObject(daemonHandle, 0) != 258 ||
                            WaitForSingleObject(process, 0) != 258 || stopped || failed)
                        {
                            failed = true;
                            return;
                        }
                    }
                    finally { Close(process); }
                    var browser = client.GetStream();
                    var network = tor.GetStream();
                    var send = browser.CopyToAsync(network, 16384);
                    var receive = network.CopyToAsync(browser, 16384);
                    await Task.WhenAny(send, receive);
                    client.Close();
                    tor.Close();
                    await Task.WhenAll(send, receive);
                }
            }
            catch (IOException) { /* Peer closed. No retry or alternate route. */ }
            catch (SocketException) { /* Connection unavailable. */ }
            catch (ObjectDisposedException) { }
            catch { failed = true; }
            finally { Interlocked.Decrement(ref active); }
        }

        public void Dispose() { stopped = true; listener.Stop(); }
    }

    private static string AleEnvironment(string profile)
    {
        var root = Environment.GetFolderPath(Environment.SpecialFolder.Windows);
        // The worker's diagnostics and Chromium profile never use the normal browser's application data.
        return "APPDATA=" + profile + "\0ELECTRON_NO_ATTACH_CONSOLE=1\0LOCALAPPDATA=" + profile +
            "\0SystemRoot=" + root + "\0TEMP=" + profile + "\0TMP=" + profile + "\0\0";
    }

    private static void VerifyImage(IntPtr process, string executable)
    {
        var image = new StringBuilder(32768);
        var length = (uint)image.Capacity;
        Require(QueryFullProcessImageName(process, 0, image, ref length), "Read worker process image");
        if (!String.Equals(image.ToString(), executable, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("The job spawned an image outside the dedicated WFP application identity.");
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool QueryFullProcessImageName(IntPtr process, uint flags, StringBuilder name, ref uint size);
    [DllImport("iphlpapi.dll")]
    private static extern uint GetExtendedTcpTable(IntPtr table, ref int size, bool order, uint family, int kind, uint reserved);
}
