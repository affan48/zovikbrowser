using System;
using System.Runtime.InteropServices;

// Exercises the two Chromium Window Station calls before Electron starts JavaScript.
internal static class ChromiumBrokerProbe
{
    [StructLayout(LayoutKind.Sequential)]
    private struct SecurityAttributes
    {
        public uint Length;
        public IntPtr Descriptor;
        public int Inherit;
    }

    private static int Main()
    {
        var current = GetProcessWindowStation();
        if (current == IntPtr.Zero) return 2;
        IntPtr dacl, relative;
        var status = GetSecurityInfo(current, 7, 4, IntPtr.Zero, IntPtr.Zero, out dacl, IntPtr.Zero, out relative);
        Console.WriteLine("Current window station DACL status " + status);
        if (status != 0) return 3;
        // SECURITY_DESCRIPTOR is 40 bytes on Windows x64.
        var absolute = Marshal.AllocHGlobal(40);
        try
        {
            if (!InitializeSecurityDescriptor(absolute, 1) || !SetSecurityDescriptorDacl(absolute, true, dacl, false)) return 4;
            var attributes = new SecurityAttributes
            {
                Length = (uint)Marshal.SizeOf(typeof(SecurityAttributes)),
                Descriptor = absolute
            };
            Probe(0x80000008, "GENERIC_READ", ref attributes);
            Probe(0x0000000a, "WINSTA_READATTRIBUTES", ref attributes);
            return 0;
        }
        finally
        {
            Marshal.FreeHGlobal(absolute);
            LocalFree(relative);
        }
    }

    private static void Probe(uint access, string mode, ref SecurityAttributes attributes)
    {
        var station = CreateWindowStationW(null, 0, access, ref attributes);
        var error = station == IntPtr.Zero ? Marshal.GetLastWin32Error() : 0;
        if (station != IntPtr.Zero) CloseWindowStation(station);
        Console.WriteLine("CreateWindowStation " + mode + " status " + error);
    }

    [DllImport("user32.dll")] private static extern IntPtr GetProcessWindowStation();
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateWindowStationW(string name, uint flags, uint access, ref SecurityAttributes attributes);
    [DllImport("user32.dll")] private static extern bool CloseWindowStation(IntPtr station);
    [DllImport("advapi32.dll")]
    private static extern uint GetSecurityInfo(IntPtr handle, int type, uint information, IntPtr owner, IntPtr group,
        out IntPtr dacl, IntPtr sacl, out IntPtr descriptor);
    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool InitializeSecurityDescriptor(IntPtr descriptor, uint revision);
    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool SetSecurityDescriptorDacl(IntPtr descriptor, bool present, IntPtr dacl, bool defaulted);
    [DllImport("kernel32.dll")] private static extern IntPtr LocalFree(IntPtr memory);
}
