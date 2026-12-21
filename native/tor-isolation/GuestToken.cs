using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;

// Only used for the offline guest. Drop the administrator group and elevated integrity
// before starting the guest supervisor. No stored credentials or account changes.
internal static class GuestToken
{
    [StructLayout(LayoutKind.Sequential)]
    private struct Group { internal IntPtr Sid; internal uint Attributes; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct Startup {
        internal int Size;
        internal IntPtr Reserved, Desktop, Title;
        internal int X, Y, XSize, YSize, XChars, YChars, Fill, Flags;
        internal short Show, Extra;
        internal IntPtr Data, Input, Output, Error;
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct Child { internal IntPtr Process, Thread; internal uint Pid, Tid; }

    private static IntPtr Sid(string value)
    {
        var sid = new SecurityIdentifier(value);
        var bytes = new byte[sid.BinaryLength];
        sid.GetBinaryForm(bytes, 0);
        var ptr = Marshal.AllocHGlobal(bytes.Length);
        Marshal.Copy(bytes, 0, ptr, bytes.Length);
        return ptr;
    }

    private static void Check(bool ok) { if (!ok) throw new Win32Exception(Marshal.GetLastWin32Error()); }

    internal static int RunRestricted()
    {
        var admin = new Group { Sid = Sid("S-1-5-32-544") };
        var medium = new Group { Sid = Sid("S-1-16-8192"), Attributes = 0x20 };
        var original = IntPtr.Zero;
        var restricted = IntPtr.Zero;
        var child = new Child();
        try
        {
            Check(OpenProcessToken(GetCurrentProcess(), 0x8B, out original));
            Check(CreateRestrictedToken(original, 1, 1, ref admin, 0, IntPtr.Zero, 0, IntPtr.Zero, out restricted));
            Check(SetTokenInformation(restricted, 25, ref medium, Marshal.SizeOf(typeof(Group)) + 12));
            var start = new Startup { Size = Marshal.SizeOf(typeof(Startup)) };
            var path = Process.GetCurrentProcess().MainModule.FileName;
            Check(CreateProcessAsUser(restricted, path, new StringBuilder("\"" + path + "\" --restricted"),
                IntPtr.Zero, IntPtr.Zero, false, 0, IntPtr.Zero, AppDomain.CurrentDomain.BaseDirectory, ref start, out child));
            if (WaitForSingleObject(child.Process, 60000) != 0)
                throw new TimeoutException("Guest supervisor did not finish. Close the sandbox.");
            uint result;
            Check(GetExitCodeProcess(child.Process, out result));
            return (int)result;
        }
        finally
        {
            foreach (var handle in new[] { child.Thread, child.Process, original, restricted })
                if (handle != IntPtr.Zero) CloseHandle(handle);
            Marshal.FreeHGlobal(admin.Sid);
            Marshal.FreeHGlobal(medium.Sid);
        }
    }

    [DllImport("kernel32.dll")] private static extern IntPtr GetCurrentProcess();
    [DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll")] private static extern uint WaitForSingleObject(IntPtr handle, uint timeout);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool GetExitCodeProcess(IntPtr handle, out uint result);
    [DllImport("advapi32.dll", SetLastError = true)] private static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
    [DllImport("advapi32.dll", SetLastError = true)] private static extern bool CreateRestrictedToken(IntPtr token, uint flags,
        uint disableCount, ref Group disable, uint privCount, IntPtr privs, uint restrictCount, IntPtr restrict, out IntPtr result);
    [DllImport("advapi32.dll", SetLastError = true)] private static extern bool SetTokenInformation(IntPtr token, int kind, ref Group group, int length);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern bool CreateProcessAsUser(
        IntPtr token, string image, StringBuilder args, IntPtr processSecurity, IntPtr threadSecurity, bool inherit, uint flags,
        IntPtr environment, string directory, ref Startup startup, out Child child);
}
