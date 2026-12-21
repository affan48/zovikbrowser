using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

internal static class AleApplicationPolicy
{
    private static int Main(string[] args)
    {
        try { return WfpTorPolicy.ApplicationCommand(args); }
        catch (Exception error) { Console.Error.WriteLine(error.Message); return 70; }
    }
}

internal static partial class WfpTorPolicy
{
    private static readonly Guid ApplicationId = new Guid("d78e1e87-8644-4ea5-9437-d809ecefc971");
    private static readonly Guid AcceptV4 = new Guid("e1cd9fe7-f4b5-4273-96c0-592e487b8650");
    private static readonly Guid AcceptV6 = new Guid("a3b42c97-9f04-4672-b87e-cee9c483257f");
    private const uint PersistentBlock = 0x00000001 | 0x00000008;
    private const uint Indexed = 0x00000040;
    private const uint FilterNotFound = 0x80320003;
    private const string WorkerName = "ZovikTorWorker.exe";
    private const string GuardName = "launch.guard";

    internal static int ApplicationCommand(string[] args)
    {
        // Read-only smoke to prove that Windows resolves two different paths as distinct ALE identities.
        if (args.Length == 3 && args[0] == "compare")
        {
            var first = IntPtr.Zero;
            var second = IntPtr.Zero;
            try
            {
                Check(FwpmGetAppIdFromFileName0(Path.GetFullPath(args[1]), out first), "Resolve first ALE identity");
                Check(FwpmGetAppIdFromFileName0(Path.GetFullPath(args[2]), out second), "Resolve second ALE identity");
                if (EqualsBlob(first, second)) throw new InvalidOperationException("The executable identities match.");
                Console.WriteLine("Windows returned distinct ALE application identities.");
                return 0;
            }
            finally { Free(ref first); Free(ref second); }
        }
        ushort port;
        if (args.Length < 3 || args.Length > 4 || !Regex.IsMatch(args[1], @"\A[0-9a-f]{32}\z") ||
            !UInt16.TryParse(args[2], out port) || port < 1024 ||
            (args[0] != "install" && args[0] != "verify" && args[0] != "monitor" && args[0] != "remove" && args[0] != "absent")) return 64;
        if (args[0] == "absent" && args.Length == 3)
        {
            VerifyAbsent(args[1], port);
            Console.WriteLine("All six WFP filter keys are absent for " + args[1] + ".");
            return 0;
        }
        bool readOnly = args[0] == "verify" || args[0] == "monitor";
        bool installing = args[0] == "install";
        if (installing != (args.Length == 4)) return 64;
        SecurityIdentifier reader = installing ? new SecurityIdentifier(args[3]) : null;
        if (reader != null && !Regex.IsMatch(reader.Value, @"\AS-1-5-21-(?:[0-9]+-){3}[0-9]+\z")) return 64;
        if (!readOnly)
        {
            using (var identity = WindowsIdentity.GetCurrent())
                if (!new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator)) return 5;
        }
        var directory = WorkerDirectory(args[1]);
        // Remove must never acquire the guard while an accepted launch holds it.
        var share = readOnly ? FileShare.Read : FileShare.None;
        using (File.Open(Path.Combine(directory, GuardName), FileMode.Open, FileAccess.Read, share))
        using (var policy = new ApplicationPolicy(directory, args[1], port))
        {
            if (installing) policy.Install(reader);
            else if (readOnly)
            {
                policy.Verify();
                if (args[0] == "verify")
                    Console.WriteLine("Executable-scoped deny rules: " + policy.ImageRuleCount());
                if (args[0] == "monitor")
                {
                    Console.WriteLine("WFP application monitor ready.");
                    var deadline = Stopwatch.StartNew();
                    while (deadline.ElapsedMilliseconds < 20000) { Thread.Sleep(250); policy.Verify(); }
                }
            }
            else { RefuseLiveWorker(directory); policy.Remove(); }
        }
        Console.WriteLine("WFP application policy " + args[0] + " completed.");
        return 0;
    }

    internal static string WorkerDirectory(string deployment)
    {
        if (!Regex.IsMatch(deployment, @"\A[0-9a-f]{32}\z")) throw new ArgumentException("Invalid deployment ID.");
        var root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "ZovikTorWorkers");
        var directory = Path.Combine(root, deployment);
        foreach (var item in new[] { root, directory, Path.Combine(directory, WorkerName), Path.Combine(directory, GuardName) })
            if ((File.GetAttributes(item) & FileAttributes.ReparsePoint) != 0) throw new IOException("Reparse points are forbidden in the worker identity path.");
        return directory;
    }

    private static void RefuseLiveWorker(string directory)
    {
        var workerPath = Path.Combine(directory, WorkerName);
        foreach (var process in Process.GetProcessesByName(Path.GetFileNameWithoutExtension(WorkerName)))
        {
            using (process)
            {
                if (process.HasExited) continue;
                // Query failures also abort rollback. Preserve protection when the image cannot be checked.
                if (String.Equals(process.MainModule.FileName, workerPath, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidOperationException("The dedicated worker is still running. Its policy was preserved.");
            }
        }
    }

    internal sealed class ApplicationPolicy : IDisposable
    {
        private IntPtr engine, application;
        private readonly Rule[] rules;

        internal ApplicationPolicy(string directory, string deployment, ushort port)
        {
            try
            {
                Check(FwpmGetAppIdFromFileName0(Path.Combine(directory, WorkerName), out application), "Resolve dedicated worker ALE identity");
                var id = new Condition { Field = ApplicationId, Value = new Value(12, application) };
                rules = new[]
                {
                    new Rule(deployment, port, 0, ConnectV6, "Block IPv6 outbound", id),
                    new Rule(deployment, port, 1, ConnectV4, "Block non-TCP outbound", id, Except(Protocol, 1, 6)),
                    new Rule(deployment, port, 2, ConnectV4, "Block non-loopback IPv4 outbound", id, Except(RemoteAddress, 3, 0x7f000001)),
                    new Rule(deployment, port, 3, ConnectV4, "Block other TCP endpoints", id, Except(RemotePort, 2, port)),
                    new Rule(deployment, port, 4, AcceptV4, "Block unsolicited IPv4 inbound", id),
                    new Rule(deployment, port, 5, AcceptV6, "Block unsolicited IPv6 inbound", id),
                };
                var session = new Session { Display = new Display("ZOVIK Tor ALE application policy"), TransactionTimeout = 3000 };
                Check(FwpmEngineOpen0(null, 10, IntPtr.Zero, ref session, out engine), "Open WFP application policy session");
            }
            catch { Dispose(); throw; }
        }

        internal void Install(SecurityIdentifier reader)
        {
            // Let only the selected standard user read these six objects. The DACL
            // grants no BFE engine permissions or write/delete rights to that user.
            var security = new RawSecurityDescriptor("O:BAG:BAD:P(A;;GA;;;SY)(A;;GA;;;BA)(A;;0x80;;;" + reader.Value + ")");
            var bytes = new byte[security.BinaryLength];
            security.GetBinaryForm(bytes, 0);
            var descriptor = Marshal.AllocHGlobal(bytes.Length);
            try
            {
                Marshal.Copy(bytes, 0, descriptor, bytes.Length);
                InTransaction(() =>
                {
                    foreach (var rule in rules)
                    {
                        if (!Match(rule, true)) Add(engine, rule.Key, rule.Layer, "ZOVIK Tor " + rule.Title,
                            PersistentBlock, descriptor, rule.Conditions);
                    }
                    Verify();
                });
            }
            finally { Marshal.FreeHGlobal(descriptor); }
            Verify();
        }

        internal void Verify()
        {
            foreach (var rule in rules) Match(rule, false);
        }

        internal int ImageRuleCount()
        {
            int count = 0;
            // Verify has matched these conditions against the installed WFP objects.
            foreach (var rule in rules)
                foreach (var condition in rule.Conditions)
                    if (condition.Field == ApplicationId) { count++; break; }
            return count;
        }

        internal void Remove()
        {
            InTransaction(() =>
            {
                foreach (var rule in rules)
                {
                    if (!Match(rule, true)) continue;
                    var key = rule.Key;
                    Check(FwpmFilterDeleteByKey0(engine, ref key), "Remove exact ZOVIK Tor filter");
                }
            });
            foreach (var rule in rules)
                if (Match(rule, true)) throw new InvalidOperationException("A ZOVIK Tor filter remained after rollback.");
        }

        private bool Match(Rule rule, bool allowMissing)
        {
            var key = rule.Key;
            IntPtr pointer;
            var result = FwpmFilterGetByKey0(engine, ref key, out pointer);
            if (allowMissing && result == FilterNotFound) return false;
            Check(result, "Verify " + rule.Title);
            try
            {
                var filter = Marshal.PtrToStructure<Filter>(pointer);
                if (filter.Key != key || filter.Layer != rule.Layer || filter.Sublayer != Universal ||
                    filter.Action.Type != Block || (filter.Flags & ~Indexed) != PersistentBlock || filter.Count != rule.Conditions.Length ||
                    filter.Conditions == IntPtr.Zero || filter.Provider != IntPtr.Zero)
                    throw new InvalidOperationException("Unexpected WFP filter structure for " + rule.Title +
                        ": key=" + filter.Key + ", layer=" + filter.Layer + ", sublayer=" + filter.Sublayer +
                        ", action=0x" + filter.Action.Type.ToString("X") + ", flags=0x" + filter.Flags.ToString("X") +
                        ", conditions=" + filter.Count + ", provider=" + (filter.Provider != IntPtr.Zero) + ".");
                foreach (var expected in rule.Conditions)
                {
                    bool found = false;
                    for (var i = 0; i < filter.Count; i++)
                    {
                        var actual = Marshal.PtrToStructure<Condition>(IntPtr.Add(filter.Conditions, i * Marshal.SizeOf(typeof(Condition))));
                        if (actual.Field != expected.Field || actual.Match != expected.Match || actual.Value.Type != expected.Value.Type)
                            continue;
                        if (expected.Field == ApplicationId ? EqualsBlob(actual.Value.Data, expected.Value.Data) :
                            EqualScalar(actual.Value, expected.Value)) found = true;
                    }
                    if (!found) throw new InvalidOperationException("Unexpected WFP condition for " + rule.Title + ".");
                }
                return true;
            }
            finally { Free(ref pointer); }
        }

        private void InTransaction(Action action)
        {
            Check(FwpmTransactionBegin0(engine, 0), "Begin WFP transaction");
            try { action(); Check(FwpmTransactionCommit0(engine), "Commit WFP transaction"); }
            catch { FwpmTransactionAbort0(engine); throw; }
        }

        public void Dispose()
        {
            if (engine != IntPtr.Zero) { FwpmEngineClose0(engine); engine = IntPtr.Zero; }
            Free(ref application);
        }
    }

    private sealed class Rule
    {
        internal readonly Guid Key, Layer;
        internal readonly string Title;
        internal readonly Condition[] Conditions;

        internal Rule(string deployment, ushort port, int number, Guid layer, string title, params Condition[] conditions)
        {
            Key = FilterKey(deployment, port, number);
            Layer = layer;
            Title = title;
            Conditions = conditions;
        }
    }

    private static bool EqualsBlob(IntPtr left, IntPtr right)
    {
        if (left == IntPtr.Zero || right == IntPtr.Zero) return false;
        var a = Marshal.PtrToStructure<Blob>(left);
        var b = Marshal.PtrToStructure<Blob>(right);
        if (a.Size == 0 || a.Size > 8192 || a.Size != b.Size || a.Data == IntPtr.Zero || b.Data == IntPtr.Zero) return false;
        for (var i = 0; i < a.Size; i++)
            if (Marshal.ReadByte(a.Data, i) != Marshal.ReadByte(b.Data, i)) return false;
        return true;
    }

    private static bool EqualScalar(Value actual, Value expected)
    {
        // WFP stores scalar values in a pointer-sized union. Padding is not a policy value.
        long mask = expected.Type == 1 ? 0xffL : expected.Type == 2 ? 0xffffL : 0xffffffffL;
        return (actual.Data.ToInt64() & mask) == (expected.Data.ToInt64() & mask);
    }

    private static Guid FilterKey(string deployment, ushort port, int number)
    {
        using (var sha = SHA256.Create())
        {
            var hash = sha.ComputeHash(Encoding.ASCII.GetBytes("ZOVIK/Tor/ALE/1/" + deployment + "/" + port + "/" + number));
            var guid = new byte[16];
            Array.Copy(hash, guid, guid.Length);
            return new Guid(guid);
        }
    }

    private static void VerifyAbsent(string deployment, ushort port)
    {
        var session = new Session { Display = new Display("ZOVIK Tor ALE rollback check"), TransactionTimeout = 3000 };
        IntPtr engine;
        Check(FwpmEngineOpen0(null, 10, IntPtr.Zero, ref session, out engine), "Open WFP read-back session");
        try
        {
            for (var number = 0; number < 6; number++)
            {
                var key = FilterKey(deployment, port, number);
                IntPtr result;
                var found = FwpmFilterGetByKey0(engine, ref key, out result);
                Free(ref result);
                if (found == 0) throw new InvalidOperationException("A scoped WFP filter is still installed.");
                if (found != FilterNotFound) Check(found, "Confirm a scoped WFP filter is absent");
            }
        }
        finally { FwpmEngineClose0(engine); }
    }

    private static void Free(ref IntPtr value)
    {
        if (value != IntPtr.Zero) FwpmFreeMemory0(ref value);
    }

    [DllImport("fwpuclnt.dll", CharSet = CharSet.Unicode)] private static extern uint FwpmGetAppIdFromFileName0(string name, out IntPtr application);
    [DllImport("fwpuclnt.dll")] private static extern uint FwpmFilterGetByKey0(IntPtr engine, ref Guid key, out IntPtr filter);
    [DllImport("fwpuclnt.dll")] private static extern uint FwpmFilterDeleteByKey0(IntPtr engine, ref Guid key);
}
