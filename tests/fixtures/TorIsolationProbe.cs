using System;
using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;

internal static class TorIsolationProbe
{
    private static int Main(string[] args)
    {
        try
        {
            var sid = ReadAppContainerIdentity();
            if (args[0] == "hold")
            {
                var challenge = Console.ReadLine();
                if (challenge == null || !Regex.IsMatch(challenge, @"\A[0-9a-f]{64}\z")) return 7;
                using (var sha = SHA256.Create())
                    Console.WriteLine(Convert.ToBase64String(sha.ComputeHash(Encoding.ASCII.GetBytes(challenge))));
                System.Threading.Thread.Sleep(20000);
                return 6;
            }
            Console.WriteLine((args[0] == "child" ? "child " : "worker ") + sid);
            bool inJob;
            if (!IsProcessInJob(GetCurrentProcess(), IntPtr.Zero, out inJob) || !inJob) return 2;
            if (args[0] == "child" && args[5] != sid) return 3;
            TestEndpoint(IPAddress.Loopback, args[1], args[3]);
            TestEndpoint(IPAddress.IPv6Loopback, args[2], args[4]);
            if (args[0] != "child")
            {
                var start = new ProcessStartInfo(Process.GetCurrentProcess().MainModule.FileName,
                    "child " + String.Join(" ", args, 1, 4) + " " + sid);
                start.UseShellExecute = false;
                using (var child = Process.Start(start))
                {
                    if (child == null || !child.WaitForExit(7000)) return 4;
                    return child.ExitCode;
                }
            }
            return 0;
        }
        catch (Exception error) { Console.Error.WriteLine(error); return 5; }
    }

    private static string ReadAppContainerIdentity()
    {
        IntPtr token;
        if (!OpenProcessToken(GetCurrentProcess(), 8, out token)) throw new InvalidOperationException("Could not open process token.");
        const int tokenBufferSize = 4096;
        var value = Marshal.AllocHGlobal(tokenBufferSize);
        try
        {
            int used;
            if (!GetTokenInformation(token, 29, value, tokenBufferSize, out used) || Marshal.ReadInt32(value) != 1 ||
                !GetTokenInformation(token, 30, value, tokenBufferSize, out used) || Marshal.ReadInt32(value) != 0 ||
                !GetTokenInformation(token, 31, value, tokenBufferSize, out used))
                throw new InvalidOperationException("Expected a capability-free AppContainer token.");
            return new SecurityIdentifier(Marshal.ReadIntPtr(value)).Value;
        }
        finally { Marshal.FreeHGlobal(value); CloseHandle(token); }
    }

    private static void TestEndpoint(IPAddress address, string tcpPort, string udpPort)
    {
        using (var tcp = new Socket(address.AddressFamily, SocketType.Stream, ProtocolType.Tcp))
        {
            try
            {
                var pending = tcp.BeginConnect(address, Int32.Parse(tcpPort), null, null);
                using (var ready = pending.AsyncWaitHandle)
                {
                    if (ready.WaitOne(1200))
                    {
                        tcp.EndConnect(pending);
                        Console.WriteLine("TCP " + address + " connected");
                    }
                    else Console.WriteLine("TCP " + address + " timed out");
                }
            }
            catch (SocketException error) { Console.WriteLine("TCP " + address + " " + error.SocketErrorCode); }
        }
        using (var udp = new Socket(address.AddressFamily, SocketType.Dgram, ProtocolType.Udp))
        {
            udp.Blocking = false;
            try
            {
                udp.SendTo(new byte[] { 42 }, new IPEndPoint(address, Int32.Parse(udpPort)));
                Console.WriteLine("UDP " + address + " send returned");
            }
            catch (SocketException error) { Console.WriteLine("UDP " + address + " " + error.SocketErrorCode); }
        }
    }

    [DllImport("kernel32.dll")] private static extern IntPtr GetCurrentProcess();
    [DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll")] private static extern bool IsProcessInJob(IntPtr process, IntPtr job, out bool result);
    [DllImport("advapi32.dll")] private static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
    [DllImport("advapi32.dll")] private static extern bool GetTokenInformation(IntPtr token, int type, IntPtr value, int size, out int used);
}
