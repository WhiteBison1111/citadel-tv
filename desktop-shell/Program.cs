namespace CitadelTV.Shell;

internal static class Program
{
    [STAThread]
    private static void Main(string[] args)
    {
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
        Application.ThreadException += (_, e) => LogFatal("UI ThreadException", e.Exception);
        AppDomain.CurrentDomain.UnhandledException += (_, e) =>
            LogFatal("AppDomain UnhandledException", e.ExceptionObject as Exception);

        ApplicationConfiguration.Initialize();

        // Override with CITADEL_APP_URL or --url= to point the shell at your own deployment.
        string startUrl = Environment.GetEnvironmentVariable("CITADEL_APP_URL")?.Trim() ?? "";
        if (string.IsNullOrWhiteSpace(startUrl)) startUrl = "http://localhost:5173";
        foreach (string arg in args)
        {
            if (arg.StartsWith("--url=", StringComparison.OrdinalIgnoreCase))
            {
                string val = arg.Substring("--url=".Length).Trim();
                if (!string.IsNullOrWhiteSpace(val)) startUrl = val;
            }
        }

        Application.Run(new HostForm(startUrl));
    }

    private static void LogFatal(string kind, Exception? ex)
    {
        try
        {
            string logDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Citadel TV");
            Directory.CreateDirectory(logDir);
            string logPath = Path.Combine(logDir, "shell.log");
            File.AppendAllText(
                logPath,
                $"[{DateTime.UtcNow:O}] {kind}: {ex?.ToString() ?? "Unknown exception"}{Environment.NewLine}");
        }
        catch
        {
            // Ignore logging error
        }
    }
}
