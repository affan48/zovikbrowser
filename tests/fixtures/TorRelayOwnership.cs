using System;
using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Threading;

internal static partial class AppContainerHost
{
    private static int RelayClient(string[] args)
    {
        using (var client = new TcpClient())
        {
            client.Connect(IPAddress.Loopback, int.Parse(args[1]));
            var stream = client.GetStream();
            stream.ReadTimeout = 4000;
            stream.WriteByte(42);
            try { return stream.ReadByte() == 43 ? 0 : 1; }
            catch (System.IO.IOException) { return 1; }
        }
    }

    private static int Alternate(string[] args)
    {
        var server = new TcpListener(IPAddress.Loopback, int.Parse(args[1]));
        server.Start();
        Console.WriteLine("ready");
        using (var socket = server.AcceptTcpClient())
        {
            socket.ReceiveTimeout = 3000;
            try { return socket.GetStream().ReadByte() == -1 ? 0 : 1; }
            catch (System.IO.IOException ex)
            {
                var error = ex.InnerException as SocketException;
                return error != null && error.SocketErrorCode == SocketError.ConnectionReset ? 0 : 2;
            }
        }
    }

    [System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

    private static void VerifyRelay(bool swap)
    {
        var upstream = new TcpListener(IPAddress.Loopback, 0);
        upstream.Start();
        var port = (ushort)((IPEndPoint)upstream.LocalEndpoint).Port;
        var candidate = new TcpListener(IPAddress.Loopback, 0);
        candidate.Start();
        var local = (ushort)((IPEndPoint)candidate.LocalEndpoint).Port;
        candidate.Stop();
        var self = Process.GetCurrentProcess();
        var path = self.MainModule.FileName;
        VerifyListener(port, (uint)self.Id);
        var job = CreateJobObject(IntPtr.Zero, null);
        Require(job != IntPtr.Zero, "Create test job");
        Process other = null;
        try
        {
            using (var relay = new PageRelay(local, port, (uint)self.Id, self.Handle, p => VerifyImage(p, path)))
            {
                try { new TcpListener(IPAddress.Loopback, local).Start(); throw new Exception("Duplicate bind accepted"); }
                catch (SocketException) { }
                if (swap)
                {
                    upstream.Stop();
                    other = Process.Start(new ProcessStartInfo(path, "alternate " + port)
                        { UseShellExecute = false, RedirectStandardOutput = true, CreateNoWindow = true });
                    if (other.StandardOutput.ReadLine() != "ready") throw new Exception("No replacement");
                }
                using (var client = Process.Start(new ProcessStartInfo(path, "client " + local)
                    { UseShellExecute = false, CreateNoWindow = true }))
                {
                    Require(AssignProcessToJobObject(job, client.Handle), "Assign test client");
                    relay.Start(job);
                    if (!swap)
                    {
                        if (!upstream.Server.Poll(4000000, SelectMode.SelectRead)) throw new Exception("Valid peer missing");
                        using (var socket = upstream.AcceptTcpClient())
                        {
                            socket.ReceiveTimeout = 3000;
                            if (socket.GetStream().ReadByte() != 42) throw new Exception("Missing byte");
                            socket.GetStream().WriteByte(43);
                        }
                    }
                    if (!client.WaitForExit(6000) || client.ExitCode != (swap ? 1 : 0)) throw new Exception("Unexpected client outcome");
                    if (swap)
                    {
                        if (!other.WaitForExit(4000) || other.ExitCode != 0) throw new Exception("Replacement not rejected");
                        try { relay.Check(); throw new Exception("Relay still active"); }
                        catch (InvalidOperationException) { }
                    }
                    else relay.Check();
                }
            }
        }
        finally
        {
            if (other != null && !other.HasExited) other.Kill();
            upstream.Stop();
            TerminateJobObject(job, 70);
            Close(job);
        }
    }

    private static void VerifyForeignClient()
    {
        var upstream = new TcpListener(IPAddress.Loopback, 0);
        upstream.Start();
        var port = (ushort)((IPEndPoint)upstream.LocalEndpoint).Port;
        var candidate = new TcpListener(IPAddress.Loopback, 0);
        candidate.Start();
        var local = (ushort)((IPEndPoint)candidate.LocalEndpoint).Port;
        candidate.Stop();
        var self = Process.GetCurrentProcess();
        var job = CreateJobObject(IntPtr.Zero, null);
        Require(job != IntPtr.Zero, "Create empty job");
        try
        {
            using (var relay = new PageRelay(local, port, (uint)self.Id, self.Handle,
                process => VerifyImage(process, self.MainModule.FileName)))
            using (var client = new TcpClient())
            {
                relay.Start(job);
                // The exact executable is allowed, but this process isn't a member of the worker job.
                client.Connect(IPAddress.Loopback, local);
                client.ReceiveTimeout = 2000;
                try
                {
                    if (client.GetStream().ReadByte() >= 0) throw new Exception("Foreign client received data");
                }
                catch (System.IO.IOException ex)
                {
                    var socket = ex.InnerException as SocketException;
                    if (socket == null || socket.SocketErrorCode != SocketError.ConnectionReset) throw;
                }
                if (upstream.Server.Poll(200000, SelectMode.SelectRead)) throw new Exception("Unexpected daemon connection");
                relay.Check();
                Console.WriteLine("PASS same executable outside the worker job rejected before reaching upstream");
            }
        }
        finally { upstream.Stop(); Close(job); }
    }

    internal static int RelayTest(string[] args)
    {
        if (args.Length == 1 && args[0] == "foreign") { VerifyForeignClient(); return 0; }
        if (args.Length > 0) return args[0] == "client" ? RelayClient(args) : Alternate(args);
        VerifyRelay(false);
        VerifyRelay(true);
        Console.WriteLine("PASS exclusive bind, established socket identity, approved transfer, replacement received no bytes");
        return 0;
    }
}

internal static class RelayOwnership
{
    private static int Main(string[] args)
    {
        try { return AppContainerHost.RelayTest(args); }
        catch (Exception ex) { Console.Error.WriteLine(ex); return 1; }
    }
}
