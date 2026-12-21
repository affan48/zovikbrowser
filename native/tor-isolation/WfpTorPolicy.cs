using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text.RegularExpressions;
using System.Threading;

// Dynamic WFP lease for one disposable ZOVIK AppContainer. The rules only
// block traffic. They never create a loopback exemption or grant a capability.
internal static partial class WfpTorPolicy
{
    private static readonly Guid ConnectV4 = new Guid("c38d57d1-05a7-4c33-904f-7fbceee60e82");
    private static readonly Guid ConnectV6 = new Guid("4a72393b-319f-44bc-84c3-ba54dcb3b6b4");
    private static readonly Guid Universal = new Guid("eebecc03-ced4-4380-819a-2734397b2b74");
    private static readonly Guid PackageId = new Guid("71bc78fa-f17c-4997-a602-6abb261f351c");
    private static readonly Guid Protocol = new Guid("3971ef2b-623e-4f9a-8cb1-6e79b806b9a7");
    private static readonly Guid RemoteAddress = new Guid("b235ae9a-1d64-49b8-a44c-5ff3d9095045");
    private static readonly Guid RemotePort = new Guid("c35a604d-d22b-4e1a-91b4-68f674ee674b");
    private const uint NotEqual = 10, Block = 0x1001, Dynamic = 1;

    private static int Main(string[] args)
    {
        ushort port;
        if (args.Length != 3 || !Regex.IsMatch(args[0], @"\AZovik\.Tor\.[0-9a-f]{32}\z") ||
            !UInt16.TryParse(args[1], out port) || port < 1024 || !Path.IsPathRooted(args[2])) return 64;
        var identity = WindowsIdentity.GetCurrent();
        if (!new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator))
        {
            Console.Error.WriteLine("The dynamic WFP lease requires an administrator token.");
            return 5;
        }
        try { return Lease(args[0], port, args[2]); }
        catch (Exception error) { Console.Error.WriteLine(error.Message); return 70; }
        finally { identity.Dispose(); }
    }

    private static int Lease(string name, ushort port, string stopFile)
    {
        if (File.Exists(stopFile)) throw new InvalidOperationException("The WFP lease was cancelled before startup.");
        IntPtr sid;
        var result = DeriveAppContainerSidFromAppContainerName(name, out sid);
        if (result < 0) Marshal.ThrowExceptionForHR(result);
        IntPtr engine = IntPtr.Zero;
        try
        {
            var session = new Session { Display = new Display("ZOVIK Tor isolation lease"), Flags = Dynamic, TransactionTimeout = 3000 };
            Check(FwpmEngineOpen0(null, 10, IntPtr.Zero, ref session, out engine), "Open dynamic WFP session");
            Check(FwpmTransactionBegin0(engine, 0), "Begin WFP transaction");
            var package = new Condition { Field = PackageId, Value = new Value(13, sid) };
            var installed = new List<ulong>();
            try
            {
                installed.Add(Add(engine, ConnectV6, "Deny IPv6", package));
                installed.Add(Add(engine, ConnectV4, "Deny non-TCP", package, Except(Protocol, 1, 6)));
                installed.Add(Add(engine, ConnectV4, "Deny remote IPv4 addresses", package, Except(RemoteAddress, 3, 0x7f000001)));
                installed.Add(Add(engine, ConnectV4, "Deny other TCP ports", package, Except(RemotePort, 2, port)));
                Check(FwpmTransactionCommit0(engine), "Commit WFP rules");
            }
            catch { FwpmTransactionAbort0(engine); throw; }

            Verify(engine, installed);
            Console.WriteLine("WFP block lease ready for " + name + " on TCP 127.0.0.1:" + port);
            var time = Stopwatch.StartNew();
            while (time.Elapsed < TimeSpan.FromMinutes(5) && !File.Exists(stopFile))
            {
                Thread.Sleep(500);
                Verify(engine, installed);
            }
            return 0;
        }
        finally
        {
            try { if (engine != IntPtr.Zero) Check(FwpmEngineClose0(engine), "Release WFP lease"); }
            finally { FreeSid(sid); }
        }
    }

    private static Condition Except(Guid field, uint type, int value)
    {
        return new Condition { Field = field, Match = NotEqual, Value = new Value(type, new IntPtr(value)) };
    }

    private static ulong Add(IntPtr engine, Guid layer, string title, params Condition[] conditions)
    {
        return Add(engine, Guid.NewGuid(), layer, title, 0, IntPtr.Zero, conditions);
    }

    private static ulong Add(IntPtr engine, Guid key, Guid layer, string title, uint flags, IntPtr security, params Condition[] conditions)
    {
        int size = Marshal.SizeOf(typeof(Condition));
        var memory = Marshal.AllocHGlobal(size * conditions.Length);
        try
        {
            for (var index = 0; index < conditions.Length; index++)
                Marshal.StructureToPtr(conditions[index], IntPtr.Add(memory, index * size), false);
            var filter = new Filter { Key = key, Display = new Display(title), Layer = layer, Sublayer = Universal, Flags = flags,
                Count = (uint)conditions.Length, Conditions = memory, Action = new ActionData { Type = Block } };
            ulong id;
            Check(FwpmFilterAdd0(engine, ref filter, security, out id), title);
            return id;
        }
        finally { Marshal.FreeHGlobal(memory); }
    }

    private static void Verify(IntPtr engine, List<ulong> installed)
    {
        foreach (var id in installed)
        {
            IntPtr filter;
            Check(FwpmFilterGetById0(engine, id, out filter), "Recheck WFP lease");
            FwpmFreeMemory0(ref filter);
        }
    }

    private static void Check(uint result, string action)
    {
        if (result != 0) throw new InvalidOperationException(action + " failed with 0x" + result.ToString("X8") + ".");
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct Display
    {
        public string Name, Description;
        public Display(string name) { Name = name; Description = "ZOVIK Tor experimental AppContainer"; }
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct Session { public Guid Key; public Display Display; public uint Flags, TransactionTimeout, ProcessId; public IntPtr Sid, User; public int KernelMode; }
    [StructLayout(LayoutKind.Sequential)]
    private struct Value { public uint Type; public IntPtr Data; public Value(uint type, IntPtr data) { Type = type; Data = data; } }
    [StructLayout(LayoutKind.Sequential)]
    private struct Condition { public Guid Field; public uint Match; public Value Value; }
    [StructLayout(LayoutKind.Sequential)]
    private struct Blob { public uint Size; public IntPtr Data; }
    [StructLayout(LayoutKind.Sequential)]
    private struct ActionData { public uint Type; public Guid Key; }
    [StructLayout(LayoutKind.Sequential)]
    private struct Filter
    {
        public Guid Key;
        public Display Display;
        public uint Flags;
        public IntPtr Provider;
        public Blob ProviderData;
        public Guid Layer, Sublayer;
        public Value Weight;
        public uint Count;
        public IntPtr Conditions;
        public ActionData Action;
        public ulong Context, ContextPadding;
        public IntPtr Reserved;
        public ulong Id;
        public Value EffectiveWeight;
    }

    [DllImport("userenv.dll", CharSet = CharSet.Unicode)] private static extern int DeriveAppContainerSidFromAppContainerName(string name, out IntPtr sid);
    [DllImport("advapi32.dll")] private static extern IntPtr FreeSid(IntPtr sid);
    [DllImport("fwpuclnt.dll", CharSet = CharSet.Unicode)] private static extern uint FwpmEngineOpen0(string server, uint authentication, IntPtr identity, ref Session session, out IntPtr engine);
    [DllImport("fwpuclnt.dll")] private static extern uint FwpmEngineClose0(IntPtr engine);
    [DllImport("fwpuclnt.dll")] private static extern uint FwpmTransactionBegin0(IntPtr engine, uint flags);
    [DllImport("fwpuclnt.dll")] private static extern uint FwpmTransactionCommit0(IntPtr engine);
    [DllImport("fwpuclnt.dll")] private static extern uint FwpmTransactionAbort0(IntPtr engine);
    [DllImport("fwpuclnt.dll")] private static extern uint FwpmFilterAdd0(IntPtr engine, ref Filter filter, IntPtr descriptor, out ulong id);
    [DllImport("fwpuclnt.dll")] private static extern uint FwpmFilterGetById0(IntPtr engine, ulong id, out IntPtr filter);
    [DllImport("fwpuclnt.dll")] private static extern void FwpmFreeMemory0(ref IntPtr memory);
}
