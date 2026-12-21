// Personal development deployment only. Never handles a URL or a host proxy.
using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Threading.Tasks;

internal static class OfflineChecks
{
    internal static void RequireOffline()
    {
        // A disconnected physical interface is also unexpected in this deployment.
        foreach (var nic in NetworkInterface.GetAllNetworkInterfaces())
        {
            if (nic.NetworkInterfaceType != NetworkInterfaceType.Loopback &&
                (nic.OperationalStatus == OperationalStatus.Up ||
                 nic.GetIPProperties().UnicastAddresses.Count != 0 ||
                 nic.GetIPProperties().GatewayAddresses.Count != 0))
                throw new InvalidOperationException("Non-loopback network interface detected.");
        }
    }

    internal static void RequireNoRoute(IPAddress address)
    {
        // A UDP connect checks routing locally. Do not send a packet or issue a DNS query.
        using (var socket = new Socket(address.AddressFamily, SocketType.Dgram, ProtocolType.Udp))
        {
            try { socket.Connect(new IPEndPoint(address, 443)); }
            catch (SocketException e)
            {
                if (e.SocketErrorCode == SocketError.NetworkUnreachable ||
                    e.SocketErrorCode == SocketError.HostUnreachable ||
                    e.SocketErrorCode == SocketError.AddressNotAvailable) return;
                throw;
            }
            throw new InvalidOperationException("An external route was available.");
        }
    }
}

// Compiled to an executable with a different Windows image identity from both the guard
// and Chromium. Its first socket operation is the routing check, before any IPC.
internal static class ChildRouteProbe
{
    private static int Main()
    {
        try
        {
            OfflineChecks.RequireNoRoute(IPAddress.Parse("192.0.2.1"));
            OfflineChecks.RequireNoRoute(IPAddress.Parse("2001:db8::1"));
            OfflineChecks.RequireOffline();
            using (var loopback = new Socket(AddressFamily.InterNetwork, SocketType.Dgram, ProtocolType.Udp))
                loopback.Connect(new IPEndPoint(IPAddress.Loopback, 49170));
            return 0;
        }
        catch (Exception e) { Console.Error.WriteLine(e.Message); return 1; }
    }
}

internal static class OfflineGuest
{
    private const string Mount = @"C:\ZovikOffline";
    private static readonly string Root = Path.Combine(Path.GetTempPath(), "Zovik-" + Guid.NewGuid().ToString("N"));

    private static ProcessStartInfo StartInfo(string name)
    {
        return new ProcessStartInfo(Path.Combine(Root, name)) {
            UseShellExecute = false, WorkingDirectory = Root, CreateNoWindow = true
        };
    }

    private static void CopyTree(string source, string target)
    {
        Directory.CreateDirectory(target);
        foreach (var item in new DirectoryInfo(source).GetFileSystemInfos())
        {
            if ((item.Attributes & FileAttributes.ReparsePoint) != 0)
                throw new IOException("Unexpected link in worker staging.");
            var destination = Path.Combine(target, item.Name);
            if (item is DirectoryInfo) CopyTree(item.FullName, destination);
            else File.Copy(item.FullName, destination, false);
        }
    }

    private static void Probe()
    {
        using (var probe = Process.Start(StartInfo("ChildRouteProbe.exe")))
        {
            if (!probe.WaitForExit(8000)) { probe.Kill(); throw new TimeoutException("Child check timed out."); }
            if (probe.ExitCode != 0) throw new InvalidOperationException("Child route check failed.");
        }
    }

    private static void CheckWorker()
    {
        var info = StartInfo("ZovikTorWorker.exe");
        info.Arguments = "\""+Path.Combine(Root, "worker-app")+"\" --user-data-dir=\""+Path.Combine(Root, "profile")+"\"";
        info.RedirectStandardInput = true;
        info.RedirectStandardOutput = true;
        info.RedirectStandardError = true;
        info.EnvironmentVariables.Remove("ELECTRON_RUN_AS_NODE");
        info.EnvironmentVariables.Remove("NODE_OPTIONS");
        info.EnvironmentVariables.Remove("ELECTRON_DISABLE_SANDBOX");
        info.EnvironmentVariables["ELECTRON_NO_ATTACH_CONSOLE"] = "1";
        info.EnvironmentVariables["LOCALAPPDATA"] = Root;
        byte[] secret = new byte[32];
        using (var random = RandomNumberGenerator.Create()) random.GetBytes(secret);
        var token = BitConverter.ToString(secret).Replace("-", "").ToLowerInvariant();
        Array.Clear(secret, 0, secret.Length);
        using (var worker = Process.Start(info))
        {
            try
            {
                worker.BeginErrorReadLine();
                worker.StandardInput.NewLine = "\n";
                worker.StandardInput.WriteLine("[\"" + token + "\",1,\"authenticate\"]");
                var line = worker.StandardOutput.ReadLineAsync();
                if (!line.Wait(10000) || line.Result != "{\"id\":1,\"authenticated\":true}")
                    throw new InvalidOperationException("Worker authentication failed.");
                OfflineChecks.RequireOffline();
                worker.StandardInput.WriteLine("[\"" + token + "\",2,\"stop\"]");
                if (!worker.WaitForExit(5000) || worker.ExitCode != 0)
                    throw new InvalidOperationException("Worker shutdown failed.");
            }
            finally { if (!worker.HasExited) worker.Kill(); }
        }
    }

    private static int Main(string[] args)
    {
        int result = 1;
        try
        {
            if (!String.Equals(Environment.UserName, "WDAGUtilityAccount", StringComparison.OrdinalIgnoreCase) ||
                !String.Equals(AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\'), Mount, StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("Run only inside the dedicated Windows Sandbox configuration.");
            OfflineChecks.RequireOffline();
            using (var identity = WindowsIdentity.GetCurrent())
            {
                if (new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator))
                {
                    if (args.Length != 0) throw new InvalidOperationException("Cannot start a restricted supervisor.");
                    result = GuestToken.RunRestricted();
                    if (result != 0) throw new InvalidOperationException("Restricted guest failed.");
                }
                else result = CheckDeployment();
            }
        }
        catch (Exception error) { Console.Error.WriteLine("Deployment stopped. " + error.Message); result = 1; }
        if (args.Length == 0 && Environment.UserName.Equals("WDAGUtilityAccount", StringComparison.OrdinalIgnoreCase))
        {
            Console.WriteLine("Close Windows Sandbox to discard the guest.");
            Console.ReadLine();
        }
        return result;
    }

    private static int CheckDeployment()
    {
        CopyTree(Mount, Root);
        Probe();
        Console.WriteLine("Child image has no IPv4 or IPv6 route. Loopback control succeeded.");
        using (var identity = WindowsIdentity.GetCurrent())
            if (new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator))
                throw new InvalidOperationException("Refusing elevated Chromium. A standard guest token is required.");
        CheckWorker();
        Console.WriteLine("Offline worker authenticated and stopped. Public browsing remains disabled.");
        return 0;
    }
}
