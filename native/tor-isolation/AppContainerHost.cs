using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;

// User-level AppContainer launcher. All handles reaching the child are explicit.
internal static partial class AppContainerHost
{
    private const uint ExtendedStartupInfo = 0x80000;
    private const uint CreateSuspended = 4;
    private const uint CreateNoWindow = 0x08000000;
    private const uint UnicodeEnvironment = 0x400;
    private const uint StartUseStdHandles = 0x100;
    private const uint KillOnJobClose = 0x2000;
    private const uint ActiveProcessLimit = 8;
    private const int MaxProcesses = 32;

    private static int Main(string[] args)
    {
        uint parentId;
        if (args.Length < 4 || args[0] != "--parent-pid" || !UInt32.TryParse(args[1], out parentId) ||
            parentId < 4 || !Environment.Is64BitProcess) return 64;
        var directory = Path.GetFullPath(args[2]);
        var fileName = args[3];
        if (fileName != Path.GetFileName(fileName) || !fileName.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) return 64;
        var profile = "Zovik.Tor." + Guid.NewGuid().ToString("N");
        var argumentOffset = 4;
        if (args.Length >= 5 && args[4] == "--zovik-container-profile")
        {
            if (args.Length < 6 || !Regex.IsMatch(args[5], @"\AZovik\.Tor\.[0-9a-f]{32}\z")) return 64;
            profile = args[5];
            argumentOffset = 6;
        }
        string diagnostics = null;
        if (args.Length > argumentOffset && args[argumentOffset] == "--zovik-debug-startup")
        {
            if (args.Length <= argumentOffset + 1 || !Path.IsPathRooted(args[argumentOffset + 1])) return 64;
            var target = new DirectoryInfo(Path.GetFullPath(args[argumentOffset + 1]));
            if (!target.Exists || (target.Attributes & FileAttributes.ReparsePoint) != 0 ||
                File.Exists(Path.Combine(target.FullName, "worker.pid")) || File.Exists(Path.Combine(target.FullName, "resume"))) return 64;
            diagnostics = target.FullName;
            argumentOffset += 2;
        }
        var parent = OpenProcess(0x100000, false, parentId);
        if (parent == IntPtr.Zero) return 65;
        try { return Run(directory, fileName, profile, args, argumentOffset, parent, diagnostics); }
        catch (Exception error) { Console.Error.WriteLine("Isolation host: " + error.Message); return 70; }
        finally { Close(parent); }
    }

    private static int Run(string directory, string fileName, string profile, string[] args, int argumentOffset, IntPtr parent, string diagnostics)
    {
        var info = new DirectoryInfo(directory);
        var executable = new FileInfo(Path.Combine(directory, fileName));
        if (!info.Exists || !executable.Exists || (info.Attributes & FileAttributes.ReparsePoint) != 0 ||
            (executable.Attributes & FileAttributes.ReparsePoint) != 0)
            throw new InvalidOperationException("Invalid isolated staging directory.");
        IntPtr sid;
        var result = CreateAppContainerProfile(profile, "ZOVIK isolated Tor worker", "Temporary ZOVIK network boundary", IntPtr.Zero, 0, out sid);
        if (result < 0) Marshal.ThrowExceptionForHR(result);
        var identity = new SecurityIdentifier(sid);
        var access = new FileSystemAccessRule(identity, FileSystemRights.ReadAndExecute,
            InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit, PropagationFlags.None, AccessControlType.Allow);
        string chromiumLog = null;
        try
        {
            ChangeAccess(info, access, true);
            if (diagnostics != null) chromiumLog = Path.Combine(AppContainerFolder(identity), "zovik-chromium-startup.log");
            return Launch(executable.FullName, directory, args, argumentOffset, sid, parent, diagnostics, chromiumLog,
                process => VerifyToken(process, identity), () => {}, WorkerEnvironment());
        }
        finally
        {
            try
            {
                try
                {
                    if (chromiumLog != null && File.Exists(chromiumLog))
                        File.Copy(chromiumLog, Path.Combine(diagnostics, "appcontainer.chromium.log"));
                }
                finally { ChangeAccess(info, access, false); }
            }
            finally
            {
                FreeSid(sid);
                var deleted = DeleteAppContainerProfile(profile);
                if (deleted < 0) Marshal.ThrowExceptionForHR(deleted);
            }
        }
    }

    private static void ChangeAccess(DirectoryInfo directory, FileSystemAccessRule access, bool grant)
    {
        var security = directory.GetAccessControl(AccessControlSections.Access);
        if (grant) security.AddAccessRule(access); else security.RemoveAccessRuleSpecific(access);
        directory.SetAccessControl(security);
    }

    private static int Launch(string executable, string directory, string[] args, int argumentOffset, IntPtr sid,
        IntPtr parent, string diagnostics, string chromiumLog, Action<IntPtr> verifyProcess,
        Action verifyPolicy, string environmentBlock, bool managedPage = false, Action<IntPtr> beforeResume = null)
    {
        var job = CreateJobObject(IntPtr.Zero, null);
        Require(job != IntPtr.Zero, "Create job");
        var inherited = new IntPtr[3];
        var child = new ProcessInfo();
        IntPtr attributes = IntPtr.Zero, capabilities = IntPtr.Zero, handles = IntPtr.Zero, jobList = IntPtr.Zero, environment = IntPtr.Zero;
        bool initialized = false;
        try
        {
            var limits = new ExtendedLimit();
            limits.Basic.Flags = KillOnJobClose | ActiveProcessLimit;
            limits.Basic.ActiveLimit = MaxProcesses;
            Require(SetInformationJobObject(job, 9, ref limits, Marshal.SizeOf(typeof(ExtendedLimit))), "Set job limits");
            for (int index = 0; index < inherited.Length; index++)
            {
                var self = GetCurrentProcess();
                Require(DuplicateHandle(self, GetStdHandle(-10 - index), self, out inherited[index], 0, true, 2), "Duplicate private standard handle");
            }
            handles = Marshal.AllocHGlobal(IntPtr.Size * inherited.Length);
            Marshal.Copy(inherited, 0, handles, inherited.Length);
            jobList = Marshal.AllocHGlobal(IntPtr.Size);
            Marshal.WriteIntPtr(jobList, job);
            var attributeCount = sid == IntPtr.Zero ? 2 : 3;
            var bytes = IntPtr.Zero;
            InitializeProcThreadAttributeList(IntPtr.Zero, attributeCount, 0, ref bytes);
            attributes = Marshal.AllocHGlobal(bytes);
            initialized = InitializeProcThreadAttributeList(attributes, attributeCount, 0, ref bytes);
            Require(initialized, "Initialize process attributes");
            AddAttribute(attributes, 0x20002, handles, IntPtr.Size * inherited.Length);
            if (sid != IntPtr.Zero)
            {
                var security = new SecurityCapabilities { Sid = sid };
                var capabilitySize = Marshal.SizeOf(typeof(SecurityCapabilities));
                capabilities = Marshal.AllocHGlobal(capabilitySize);
                Marshal.StructureToPtr(security, capabilities, false);
                AddAttribute(attributes, 0x20009, capabilities, capabilitySize);
            }
            AddAttribute(attributes, 0x2000d, jobList, IntPtr.Size);
            var start = new StartupInfoEx();
            start.Info.Size = Marshal.SizeOf(typeof(StartupInfoEx));
            start.Info.Flags = StartUseStdHandles;
            start.Info.Input = inherited[0];
            start.Info.Output = inherited[1];
            start.Info.Error = inherited[2];
            start.Attributes = attributes;
            var command = new StringBuilder(Quote(executable));
            for (var index = argumentOffset; index < args.Length; index++) command.Append(' ').Append(Quote(args[index]));
            if (chromiumLog != null) command.Append(' ').Append(Quote("--enable-logging=file"))
                .Append(' ').Append(Quote("--log-file=" + chromiumLog));
            environment = Marshal.StringToHGlobalUni(environmentBlock);
            Require(CreateProcess(executable, command, IntPtr.Zero, IntPtr.Zero, true,
                ExtendedStartupInfo | CreateSuspended | CreateNoWindow | UnicodeEnvironment,
                environment, directory, ref start, out child), "Create suspended worker");
            bool inJob;
            Require(IsProcessInJob(child.Process, job, out inJob) && inJob, "Verify worker job");
            verifyProcess(child.Process);
            verifyPolicy();
            if (diagnostics != null && !WaitForDebugger(diagnostics, child.Pid, parent)) return 74;
            if (WaitForSingleObject(parent, 0) != 258) return 74;
            if (beforeResume != null) beforeResume(job);
            Require(ResumeThread(child.Thread) != uint.MaxValue, "Resume verified worker");
            var handlesToWait = new[] { child.Process, parent };
            var observed = new HashSet<uint> { child.Pid };
            var time = Stopwatch.StartNew();
            while (true)
            {
                var completed = WaitForMultipleObjects((uint)handlesToWait.Length, handlesToWait, false, 100);
                if (completed == 0) break;
                if (completed == 1 || (!managedPage && time.ElapsedMilliseconds >= 25000)) return 74;
                Require(completed == 258, "Wait for isolated worker");
                VerifyJobMembers(job, verifyProcess, observed);
                verifyPolicy();
            }
            int exitCode;
            Require(GetExitCodeProcess(child.Process, out exitCode), "Get worker result");
            Console.Error.WriteLine("Verified " + (sid == IntPtr.Zero ? "application" : "AppContainer") +
                " identities in job: " + observed.Count + ".");
            if (exitCode != 0) Console.Error.WriteLine("Isolated worker exited with 0x" + exitCode.ToString("X8") + ".");
            return exitCode;
        }
        finally
        {
            TerminateJobObject(job, 70);
            if (child.Process != IntPtr.Zero) WaitForSingleObject(child.Process, 5000);
            Close(child.Thread);
            Close(child.Process);
            Close(job);
            foreach (var handle in inherited) Close(handle);
            if (initialized) DeleteProcThreadAttributeList(attributes);
            foreach (var memory in new[] { attributes, capabilities, handles, jobList, environment })
                if (memory != IntPtr.Zero) Marshal.FreeHGlobal(memory);
        }
    }

    private static string AppContainerFolder(SecurityIdentifier identity)
    {
        IntPtr folder;
        var result = GetAppContainerFolderPath(identity.Value, out folder);
        if (result < 0) Marshal.ThrowExceptionForHR(result);
        try { return Marshal.PtrToStringUni(folder); }
        finally { Marshal.FreeCoTaskMem(folder); }
    }

    private static bool WaitForDebugger(string directory, uint pid, IntPtr parent)
    {
        using (var output = new StreamWriter(new FileStream(Path.Combine(directory, "worker.pid"), FileMode.CreateNew)))
            output.WriteLine(pid);
        var time = Stopwatch.StartNew();
        while (time.ElapsedMilliseconds < 15000 && WaitForSingleObject(parent, 100) == 258)
            if (File.Exists(Path.Combine(directory, "resume"))) return true;
        return false;
    }

    private static void VerifyJobMembers(IntPtr job, Action<IntPtr> verifyProcess, HashSet<uint> observed)
    {
        int size = 8 + (IntPtr.Size * MaxProcesses);
        var list = Marshal.AllocHGlobal(size);
        try
        {
            int returned;
            Require(QueryInformationJobObject(job, 3, list, size, out returned), "Read child process job identities");
            var count = Marshal.ReadInt32(list, 4);
            if (count < 0 || count > MaxProcesses) throw new InvalidOperationException("Unexpected Windows job process list.");
            for (var index = 0; index < count; index++)
            {
                var pid = checked((uint)Marshal.ReadIntPtr(list, 8 + (index * IntPtr.Size)).ToInt64());
                var member = OpenProcess(0x101000, false, pid); // Query and synchronize on the same process object.
                if (member == IntPtr.Zero && Marshal.GetLastWin32Error() == 87) continue; // Exited after the snapshot.
                Require(member != IntPtr.Zero, "Inspect descendant token");
                try
                {
                    bool inJob;
                    Require(IsProcessInJob(member, job, out inJob), "Inspect descendant job");
                    if (!inJob) continue; // An exited process ID may already have been reused.
                    if (WaitForSingleObject(member, 0) == 0) continue;
                    try { verifyProcess(member); }
                    catch (Win32Exception error)
                    {
                        // Chromium can close a renderer between the snapshot and its image query.
                        if (error.NativeErrorCode != 5 || WaitForSingleObject(member, 100) != 0) throw;
                        continue;
                    }
                    observed.Add(pid);
                }
                finally { Close(member); }
            }
        }
        finally { Marshal.FreeHGlobal(list); }
    }

    private static void VerifyToken(IntPtr process, SecurityIdentifier identity)
    {
        IntPtr token;
        Require(OpenProcessToken(process, 8, out token), "Read worker token");
        const int tokenBufferSize = 4096;
        var value = Marshal.AllocHGlobal(tokenBufferSize);
        try
        {
            int used;
            Require(GetTokenInformation(token, 29, value, tokenBufferSize, out used) && Marshal.ReadInt32(value) == 1, "Verify AppContainer token");
            Require(GetTokenInformation(token, 30, value, tokenBufferSize, out used) && Marshal.ReadInt32(value) == 0, "Verify empty capability list");
            Require(GetTokenInformation(token, 31, value, tokenBufferSize, out used), "Read worker package identity");
            if (!identity.Equals(new SecurityIdentifier(Marshal.ReadIntPtr(value)))) throw new InvalidOperationException("Unexpected AppContainer package SID.");
        }
        finally { Marshal.FreeHGlobal(value); Close(token); }
    }

    private static string WorkerEnvironment()
    {
        // Windows rewrites the per-user AppContainer storage paths at launch.
        var allowed = new[] { "APPDATA", "LOCALAPPDATA", "SystemRoot", "TEMP", "TMP", "USERPROFILE", "windir" };
        var block = new StringBuilder();
        foreach (var name in allowed)
        {
            var value = Environment.GetEnvironmentVariable(name);
            if (!String.IsNullOrEmpty(value)) block.Append(name).Append('=').Append(value).Append('\0');
        }
        return block.Append("ELECTRON_NO_ATTACH_CONSOLE=1\0\0").ToString();
    }

    private static void AddAttribute(IntPtr list, int attribute, IntPtr data, int size)
    {
        Require(UpdateProcThreadAttribute(list, 0, new IntPtr(attribute), data, new IntPtr(size), IntPtr.Zero, IntPtr.Zero),
            "Set process creation attribute " + attribute.ToString("X"));
    }

    private static string Quote(string argument)
    {
        // Windows command-line quoting, including backslashes before quotes or at the end.
        var output = new StringBuilder("\"");
        int slashes = 0;
        foreach (char character in argument)
        {
            if (character == '\\') { slashes++; continue; }
            output.Append('\\', character == '"' ? slashes * 2 + 1 : slashes).Append(character);
            slashes = 0;
        }
        return output.Append('\\', slashes * 2).Append('"').ToString();
    }

    private static void Close(IntPtr handle) { if (handle != IntPtr.Zero) CloseHandle(handle); }
    private static void Require(bool passed, string action)
    {
        if (!passed) throw new Win32Exception(Marshal.GetLastWin32Error(), action + " failed (" + Marshal.GetLastWin32Error() + ").");
    }

    [StructLayout(LayoutKind.Sequential)] private struct SecurityCapabilities { public IntPtr Sid, Capabilities; public uint Count, Reserved; }
    [StructLayout(LayoutKind.Sequential)] private struct StartupInfo
    {
        public int Size;
        public IntPtr Reserved, Desktop, Title;
        public int X, Y, Width, Height, XChars, YChars, Fill;
        public uint Flags;
        public short Show, ReservedBytes;
        public IntPtr ReservedData, Input, Output, Error;
    }
    [StructLayout(LayoutKind.Sequential)] private struct StartupInfoEx { public StartupInfo Info; public IntPtr Attributes; }
    [StructLayout(LayoutKind.Sequential)] private struct ProcessInfo { public IntPtr Process, Thread; public uint Pid, Tid; }
    [StructLayout(LayoutKind.Sequential)] private struct BasicLimit
    {
        public long ProcessTime, JobTime;
        public uint Flags;
        public UIntPtr MinWorkingSet, MaxWorkingSet;
        public uint ActiveLimit;
        public UIntPtr Affinity;
        public uint Priority, Scheduling;
    }
    [StructLayout(LayoutKind.Sequential)] private struct ExtendedLimit
    {
        public BasicLimit Basic;
        public ulong ReadOps, WriteOps, OtherOps, ReadBytes, WriteBytes, OtherBytes;
        public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
    }

    [DllImport("userenv.dll", CharSet = CharSet.Unicode)] private static extern int CreateAppContainerProfile(string name, string display, string description, IntPtr capabilities, uint count, out IntPtr sid);
    [DllImport("userenv.dll", CharSet = CharSet.Unicode)] private static extern int DeleteAppContainerProfile(string name);
    [DllImport("userenv.dll", CharSet = CharSet.Unicode)] private static extern int GetAppContainerFolderPath(string sid, out IntPtr folder);
    [DllImport("advapi32.dll")] private static extern IntPtr FreeSid(IntPtr sid);
    [DllImport("advapi32.dll", SetLastError = true)] private static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
    [DllImport("advapi32.dll", SetLastError = true)] private static extern bool GetTokenInformation(IntPtr token, int type, IntPtr value, int size, out int used);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, uint flags, ref IntPtr size);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool UpdateProcThreadAttribute(IntPtr list, uint flags, IntPtr key, IntPtr value, IntPtr size, IntPtr previous, IntPtr returned);
    [DllImport("kernel32.dll")] private static extern void DeleteProcThreadAttributeList(IntPtr list);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true, EntryPoint = "CreateProcessW")]
    private static extern bool CreateProcess(string app, StringBuilder command, IntPtr process, IntPtr thread, bool inherit, uint flags, IntPtr environment, string directory, ref StartupInfoEx start, out ProcessInfo result);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool SetInformationJobObject(IntPtr job, int kind, ref ExtendedLimit limits, int size);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool QueryInformationJobObject(IntPtr job, int kind, IntPtr value, int size, out int returned);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool IsProcessInJob(IntPtr process, IntPtr job, out bool member);
    [DllImport("kernel32.dll")] private static extern bool TerminateJobObject(IntPtr job, uint code);
    [DllImport("kernel32.dll")] private static extern IntPtr GetCurrentProcess();
    [DllImport("kernel32.dll", SetLastError = true)] private static extern IntPtr GetStdHandle(int kind);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool DuplicateHandle(IntPtr source, IntPtr handle, IntPtr target, out IntPtr copy, uint access, bool inherit, uint options);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern uint WaitForMultipleObjects(uint count, IntPtr[] handles, bool all, uint milliseconds);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool GetExitCodeProcess(IntPtr process, out int code);
    [DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr handle);
}
