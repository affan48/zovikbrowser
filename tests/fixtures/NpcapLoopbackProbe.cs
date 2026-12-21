using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

// Counts packets only on Npcap's loopback adapter and the two controlled ports.
// No packet contents are saved. Installation and use are separate approvals.
internal static class NpcapLoopbackProbe
{
    private static int Main(string[] args)
    {
        ushort port;
        if (args.Length != 2 || !UInt16.TryParse(args[0], out port) || port < 1024 || port == UInt16.MaxValue ||
            !Path.IsPathRooted(args[1])) return 64;
        var capture = IntPtr.Zero;
        var compiled = new BpfProgram();
        bool hasProgram = false;
        try
        {
            var dll = Path.Combine(Environment.SystemDirectory, @"Npcap\wpcap.dll");
            if (LoadLibraryExW(dll, IntPtr.Zero, 0x00000100 | 0x00000800) == IntPtr.Zero)
                throw new InvalidOperationException("The Npcap capture library is unavailable.");
            var error = new StringBuilder(256);
            capture = pcap_open_live(@"\Device\NPF_Loopback", 128, 0, 100, error);
            if (capture == IntPtr.Zero) throw new InvalidOperationException("Could not open the loopback capture: " + error);
            if (pcap_datalink(capture) != 0) throw new InvalidOperationException("Unexpected Npcap loopback link type.");
            var filter = "(tcp or udp) and (dst host 127.0.0.1 or dst host ::1) and (dst port " + port +
                " or dst port " + (port + 1) + ")";
            if (pcap_compile(capture, out compiled, filter, 1, UInt32.MaxValue) != 0)
                throw new InvalidOperationException("Could not compile the scoped capture filter.");
            hasProgram = true;
            if (pcap_setfilter(capture, ref compiled) != 0 || pcap_setnonblock(capture, 1, error) != 0)
                throw new InvalidOperationException("Could not apply the scoped capture filter.");

            var counts = new SortedDictionary<string, int>();
            var duration = Stopwatch.StartNew();
            Console.WriteLine("READY");
            while (duration.ElapsedMilliseconds < 75000)
            {
                IntPtr header, data;
                int step = pcap_next_ex(capture, out header, out data);
                if (step == 0)
                {
                    if (File.Exists(args[1])) break;
                    Thread.Sleep(15);
                    continue;
                }
                if (step != 1) throw new InvalidOperationException("The scoped packet capture ended unexpectedly.");
                var length = Marshal.ReadInt32(header, 8);
                if (length <= 4 || length > 128) continue;
                var bytes = new byte[length];
                Marshal.Copy(data, bytes, 0, length);
                var category = Classify(bytes, port);
                if (category == null) continue;
                int count;
                counts.TryGetValue(category, out count);
                counts[category] = count + 1;
            }
            if (!File.Exists(args[1])) throw new InvalidOperationException("The scoped capture timed out.");
            PcapStats stats;
            if (pcap_stats(capture, out stats) != 0 || stats.Dropped != 0 || stats.InterfaceDropped != 0)
                throw new InvalidOperationException("Capture packet loss prevents verification.");
            foreach (var row in counts) Console.WriteLine(row.Key + " " + row.Value);
            return 0;
        }
        catch (Exception error) { Console.Error.WriteLine(error.Message); return 70; }
        finally
        {
            if (hasProgram) pcap_freecode(ref compiled);
            if (capture != IntPtr.Zero) pcap_close(capture);
        }
    }

    private static string Classify(byte[] bytes, int port)
    {
        var version = bytes[4] >> 4;
        int protocol, offset;
        if (version == 4 && bytes.Length >= 24)
        {
            protocol = bytes[13];
            offset = 4 + (bytes[4] & 15) * 4;
        }
        else if (version == 6 && bytes.Length >= 44)
        {
            protocol = bytes[10];
            offset = 44;
        }
        else return null;
        if ((protocol != 6 && protocol != 17) || bytes.Length < offset + 8) return null;
        var dest = (bytes[offset + 2] << 8) | bytes[offset + 3];
        if (dest != port && dest != port + 1) return null;
        return "IPv" + version + (protocol == 6 ? " TCP " : " UDP ") + dest;
    }

    [StructLayout(LayoutKind.Sequential)] private struct BpfProgram { public uint Length; public IntPtr Instructions; }
    [StructLayout(LayoutKind.Sequential)]
    private struct PcapStats { public uint Received, Dropped, InterfaceDropped, Captured, Sent, NetworkDropped; }
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr LoadLibraryExW(string filename, IntPtr file, uint flags);
    [DllImport("wpcap.dll", CharSet = CharSet.Ansi, CallingConvention = CallingConvention.Cdecl)]
    private static extern IntPtr pcap_open_live(string device, int snapshot, int promiscuous, int timeout, StringBuilder error);
    [DllImport("wpcap.dll", CallingConvention = CallingConvention.Cdecl)]
    private static extern int pcap_datalink(IntPtr capture);
    [DllImport("wpcap.dll", CharSet = CharSet.Ansi, CallingConvention = CallingConvention.Cdecl)]
    private static extern int pcap_compile(IntPtr capture, out BpfProgram program, string filter, int optimize, uint mask);
    [DllImport("wpcap.dll", CallingConvention = CallingConvention.Cdecl)]
    private static extern int pcap_setfilter(IntPtr capture, ref BpfProgram program);
    [DllImport("wpcap.dll", CharSet = CharSet.Ansi, CallingConvention = CallingConvention.Cdecl)]
    private static extern int pcap_setnonblock(IntPtr capture, int enabled, StringBuilder error);
    [DllImport("wpcap.dll", CallingConvention = CallingConvention.Cdecl)]
    private static extern int pcap_next_ex(IntPtr capture, out IntPtr header, out IntPtr data);
    [DllImport("wpcap.dll", CallingConvention = CallingConvention.Cdecl)]
    private static extern int pcap_stats(IntPtr capture, out PcapStats stats);
    [DllImport("wpcap.dll", CallingConvention = CallingConvention.Cdecl)]
    private static extern void pcap_freecode(ref BpfProgram program);
    [DllImport("wpcap.dll", CallingConvention = CallingConvention.Cdecl)]
    private static extern void pcap_close(IntPtr capture);
}
