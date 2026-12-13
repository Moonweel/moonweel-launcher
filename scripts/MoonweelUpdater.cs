using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

namespace MoonweelUpdater
{
    internal static class Program
    {
        private static string _logPath = "";
        private static Form _form;
        private static Label _statusLabel;
        private static Mutex _singleInstance;

        [STAThread]
        private static int Main(string[] args)
        {
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string jobPath = args.Length > 0 && !string.IsNullOrWhiteSpace(args[0])
                ? args[0]
                : Path.Combine(baseDir, "update-job.json");

            _logPath = Path.Combine(baseDir, "updater.log");
            string readyPath = Path.Combine(baseDir, "updater.ready");

            // Only one helper may ever run the install: two helpers racing NSIS corrupt the installation.
            bool createdNew = false;
            try { _singleInstance = new Mutex(true, "Local\\MoonweelLauncherUpdater", out createdNew); } catch { createdNew = true; }
            if (!createdNew)
            {
                Log("Another updater instance is already running; this duplicate exits.");
                return 0;
            }

            // Write handshake flag IMMEDIATELY so Electron knows we launched safely outside its shutdown path.
            try { File.WriteAllText(readyPath, Process.GetCurrentProcess().Id.ToString(), Encoding.UTF8); } catch { }
            Log("Updater v2 booted (pid=" + Process.GetCurrentProcess().Id + ", job=" + jobPath + ")");

            if (!File.Exists(jobPath))
            {
                Log("ERROR: job file missing.");
                return 2;
            }

            string raw;
            try
            {
                raw = File.ReadAllText(jobPath, Encoding.UTF8);
            }
            catch (Exception ex)
            {
                Log("ERROR: cannot read job file: " + ex.Message);
                return 3;
            }

            string installer = ReadJsonString(raw, "installerPath");
            _expectedSha256 = (ReadJsonString(raw, "installerSha256") ?? "").Trim().ToLowerInvariant();
            string sourceInstallDir = ReadJsonString(raw, "sourceInstallDir");
            string installDir = ReadJsonString(raw, "installDir");
            string relaunchExe = ReadJsonString(raw, "relaunchExe");
            if (string.IsNullOrEmpty(sourceInstallDir)) sourceInstallDir = installDir;
            string normalizedDir = NormalizeNestedInstallDir(installDir);
            if (!string.Equals(normalizedDir, (installDir ?? "").TrimEnd('\\'), StringComparison.OrdinalIgnoreCase))
            {
                Log("Normalizing nested installDir: " + installDir + " -> " + normalizedDir);
                installDir = normalizedDir;
                string exeName = !string.IsNullOrEmpty(relaunchExe) ? Path.GetFileName(relaunchExe) : "Moonweel Launcher.exe";
                relaunchExe = Path.Combine(installDir, exeName);
            }
            string fromVer = ReadJsonString(raw, "fromVersion");
            string toVer = ReadJsonString(raw, "toVersion");
            string customLog = ReadJsonString(raw, "logPath");
            string markerPath = ReadJsonString(raw, "markerPath");
            string customReady = ReadJsonString(raw, "readyFlagPath");
            string procName = ReadJsonString(raw, "processName");
            if (string.IsNullOrEmpty(procName)) procName = "Moonweel Launcher";
            bool relaunch = ReadJsonBool(raw, "relaunch", true);
            bool silentUi = ReadJsonBool(raw, "silentUi", false);
            int parentPid = ReadJsonInt(raw, "parentPid", 0);

            if (!string.IsNullOrEmpty(customLog)) _logPath = customLog;
            if (!string.IsNullOrEmpty(customReady) && !string.Equals(customReady, readyPath, StringComparison.OrdinalIgnoreCase))
            {
                try { File.WriteAllText(customReady, Process.GetCurrentProcess().Id.ToString(), Encoding.UTF8); } catch { }
            }

            Log("Update job: " + fromVer + " -> " + toVer + " | parentPid=" + parentPid + " | relaunch=" + relaunch + " | dir=" + installDir);

            int resultCode = 0;

            if (silentUi)
            {
                resultCode = RunInstall(installer, sourceInstallDir, installDir, relaunchExe, fromVer, toVer, markerPath, jobPath, readyPath, customReady, procName, parentPid, relaunch, true);
                return resultCode;
            }

            try
            {
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);

                var form = new Form
                {
                    Text = "Moonweel Launcher Güncelleme",
                    FormBorderStyle = FormBorderStyle.None,
                    StartPosition = FormStartPosition.CenterScreen,
                    Size = new Size(482, 158),
                    BackColor = Color.FromArgb(10, 17, 34),
                    TopMost = true,
                    ShowInTaskbar = true
                };
                form.Paint += (s, e) =>
                {
                    using (var pen = new Pen(Color.FromArgb(56, 189, 248), 2))
                    {
                        e.Graphics.DrawRectangle(pen, 1, 1, form.Width - 2, form.Height - 2);
                    }
                    using (var barBrush = new SolidBrush(Color.FromArgb(37, 99, 235)))
                    {
                        e.Graphics.FillRectangle(barBrush, 2, 2, form.Width - 4, 4);
                    }
                };

                var title = new Label
                {
                    Text = "Moonweel Launcher v" + toVer + " güncelleniyor...",
                    ForeColor = Color.White,
                    Font = new Font("Segoe UI", 12.5f, FontStyle.Bold),
                    Location = new Point(24, 22),
                    Size = new Size(434, 28),
                    AutoEllipsis = true
                };
                var status = new Label
                {
                    Text = relaunch ? "Eski pencere kapatılıyor — lütfen bekleyin..." : "Arka plan güncellemesi hazırlanıyor...",
                    ForeColor = Color.FromArgb(186, 230, 253),
                    Font = new Font("Segoe UI", 9.5f, FontStyle.Regular),
                    Location = new Point(24, 54),
                    Size = new Size(434, 22),
                    AutoEllipsis = true
                };
                var hint = new Label
                {
                    Text = relaunch ? "Güncelleme bitince Moonweel Launcher otomatik açılacak (15–35 sn)." : "Minecraft oturumunuz etkilenmez.",
                    ForeColor = Color.FromArgb(148, 163, 184),
                    Font = new Font("Segoe UI", 8.5f, FontStyle.Regular),
                    Location = new Point(24, 80),
                    Size = new Size(434, 20),
                    AutoEllipsis = true
                };
                var progress = new ProgressBar
                {
                    Style = ProgressBarStyle.Marquee,
                    MarqueeAnimationSpeed = 22,
                    Location = new Point(24, 114),
                    Size = new Size(434, 16)
                };

                form.Controls.Add(title);
                form.Controls.Add(status);
                form.Controls.Add(hint);
                form.Controls.Add(progress);
                _form = form;
                _statusLabel = status;

                form.Shown += (s, e) =>
                {
                    try { form.Activate(); } catch { }
                    var worker = new Thread(() =>
                    {
                        try
                        {
                            resultCode = RunInstall(installer, sourceInstallDir, installDir, relaunchExe, fromVer, toVer, markerPath, jobPath, readyPath, customReady, procName, parentPid, relaunch, false);
                        }
                        catch (Exception ex)
                        {
                            Log("FATAL worker exception: " + ex);
                            resultCode = 9;
                        }
                        finally
                        {
                            try
                            {
                                if (_form != null && !_form.IsDisposed && _form.IsHandleCreated)
                                {
                                    _form.BeginInvoke((Action)(() =>
                                    {
                                        try { _form.Close(); } catch { }
                                    }));
                                }
                            }
                            catch { }
                        }
                    }) { IsBackground = true };
                    worker.Start();
                };

                Application.Run(form);
            }
            catch (Exception ex)
            {
                Log("Splash UI error, running headless: " + ex.Message);
                resultCode = RunInstall(installer, sourceInstallDir, installDir, relaunchExe, fromVer, toVer, markerPath, jobPath, readyPath, customReady, procName, parentPid, relaunch, silentUi);
            }

            return resultCode;
        }

        private static int RunInstall(
            string installer,
            string sourceInstallDir,
            string installDir,
            string relaunchExe,
            string fromVer,
            string toVer,
            string markerPath,
            string jobPath,
            string readyPath,
            string customReady,
            string procName,
            int parentPid,
            bool relaunch,
            bool silentUi)
        {
            if (string.IsNullOrEmpty(installer) || !File.Exists(installer))
            {
                Log("ERROR: installer missing: " + installer);
                ShowErrorIfInteractive(silentUi, "Güncelleme kurulum dosyası bulunamadı.\nLütfen launcher içinden güncellemeyi tekrar indirin.");
                FailAndRecover(markerPath, toVer, 4, relaunch, relaunchExe, installDir, readyPath, customReady);
                return 4;
            }

            // Re-verify the package right before running it (the updates folder is user-writable).
            if (!string.IsNullOrEmpty(_expectedSha256))
            {
                string actual = Sha256OfFile(installer);
                if (!string.Equals(actual, _expectedSha256, StringComparison.OrdinalIgnoreCase))
                {
                    Log("ERROR: installer sha256 mismatch (actual=" + actual + "). Refusing install.");
                    SafeDelete(installer);
                    ShowErrorIfInteractive(silentUi, "Güncelleme paketi doğrulanamadı ve silindi.\nLauncher yeniden indirip tekrar deneyecek.");
                    FailAndRecover(markerPath, toVer, 6, relaunch, relaunchExe, installDir, readyPath, customReady);
                    return 6;
                }
            }

            var vm = Regex.Match(Path.GetFileName(installer) ?? "", @"^MoonweelLauncher-Setup-(\d+\.\d+\.\d+)\.exe$", RegexOptions.IgnoreCase);
            if (vm.Success && !string.IsNullOrEmpty(toVer) && !string.Equals(vm.Groups[1].Value, toVer.Trim(), StringComparison.OrdinalIgnoreCase))
            {
                Log("ERROR: installer version mismatch (file=" + vm.Groups[1].Value + ", expected=" + toVer + "). Refusing install.");
                FailAndRecover(markerPath, toVer, 5, relaunch, relaunchExe, installDir, readyPath, customReady);
                return 5;
            }

            string[] watchDirs = string.Equals((sourceInstallDir ?? "").TrimEnd('\\'), (installDir ?? "").TrimEnd('\\'), StringComparison.OrdinalIgnoreCase)
                ? new[] { installDir }
                : new[] { sourceInstallDir, installDir };

            // 1. Wait up to 8s for parent launcher and all Electron subprocesses to exit (NEVER touch javaw.exe).
            if (parentPid > 0)
            {
                for (int i = 0; i < 40; i++)
                {
                    if (!IsPidAlive(parentPid)) break;
                    Thread.Sleep(150);
                }
            }

            // Always stop moonweel-media.exe immediately (lives inside resources\ and locks NSIS overwrite).
            KillHelperProcesses("moonweel-media", watchDirs, true);

            for (int i = 0; i < 40; i++)
            {
                if (GetTargetProcesses(procName, watchDirs).Length == 0) break;
                Thread.Sleep(180);
            }

            // 2. Force-close any lingering Electron helper processes of the launcher (never javaw.exe).
            var lingering = GetTargetProcesses(procName, watchDirs);
            if (lingering.Length > 0)
            {
                SetStatus("Arka plan bileşenleri kapatılıyor...");
                foreach (var p in lingering)
                {
                    try
                    {
                        Log("Stopping lingering process pid=" + p.Id);
                        p.Kill();
                    }
                    catch { }
                    finally
                    {
                        try { p.Dispose(); } catch { }
                    }
                }
                Thread.Sleep(700);
            }
            KillHelperProcesses("moonweel-media", watchDirs, true);
            KillHelperProcesses("Uninstall Moonweel Launcher", watchDirs, false);

            // 3. Wait up to 8s until all core installDir binaries are completely unlocked.
            string asarPath = Path.Combine(installDir, "resources", "app.asar");
            string mediaPath = Path.Combine(installDir, "resources", "moonweel-media.exe");
            string mediaRootPath = Path.Combine(installDir, "moonweel-media.exe");
            for (int i = 0; i < 40; i++)
            {
                if (IsFileUnlocked(relaunchExe) && IsFileUnlocked(asarPath) && IsFileUnlocked(mediaPath) && IsFileUnlocked(mediaRootPath)) break;
                if (i == 15) KillHelperProcesses("moonweel-media", watchDirs, true);
                Thread.Sleep(200);
            }
            Log("Locks after wait: exe=" + IsFileUnlocked(relaunchExe) + " asar=" + IsFileUnlocked(asarPath) + " media=" + IsFileUnlocked(mediaPath) + " mediaRoot=" + IsFileUnlocked(mediaRootPath));

            // 4. Launch NSIS installer silently (/D MUST be unquoted and the very last argument per NSIS spec).
            string trimmedDir = installDir.TrimEnd('\\');
            string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles) ?? "";
            string pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86) ?? "";
            bool isProgramFiles = (!string.IsNullOrEmpty(pf) && trimmedDir.StartsWith(pf, StringComparison.OrdinalIgnoreCase))
                || (!string.IsNullOrEmpty(pf86) && trimmedDir.StartsWith(pf86, StringComparison.OrdinalIgnoreCase));
            bool needsElevation = isProgramFiles || !CanWriteDirectory(trimmedDir);
            string modeFlag = needsElevation ? "" : "/currentuser ";
            string argLine = "/S " + modeFlag + "/D=" + trimmedDir;

            int exitCode = -1;
            string detected = "";
            bool ok = false;

            for (int attempt = 1; attempt <= 2; attempt++)
            {
                SetStatus(attempt == 1
                    ? "Yeni sürüm dosyaları yükleniyor (v" + toVer + ")..."
                    : "Dosya kilidi beklenip tekrar deneniyor (v" + toVer + ")...");
                exitCode = RunNsisSilent(installer, argLine, needsElevation);
                Log("NSIS silent attempt #" + attempt + " exit=" + exitCode + " elevated=" + needsElevation);

                detected = DetectInstalledVersion(relaunchExe);
                Log("Post-install attempt #" + attempt + " detected=" + detected + " (expected=" + toVer + ")");

                ok = exitCode == 0 && VersionsMatch(detected, toVer);
                if (ok) break;

                if (attempt == 1)
                {
                    KillHelperProcesses("moonweel-media", watchDirs, true);
                    foreach (var p in GetTargetProcesses(procName, watchDirs))
                    {
                        try { p.Kill(); } catch { } finally { try { p.Dispose(); } catch { } }
                    }
                    Thread.Sleep(2000);
                }
            }

            if (ok)
            {
                FinishCleanSuccess(installer, sourceInstallDir, installDir, relaunchExe, fromVer, toVer, markerPath, jobPath, readyPath, customReady, relaunch);
                return 0;
            }

            Log("Silent update failed after 2 attempts (exit=" + exitCode + ", ver=" + detected + "). Falling back to interactive NSIS.");
            SafeDelete(readyPath);
            if (!string.IsNullOrEmpty(customReady)) SafeDelete(customReady);

            if (relaunch && File.Exists(installer))
            {
                SetStatus("Otomatik kurulum engellendi — kurulum penceresi açılıyor...");
                Thread.Sleep(350);
                try
                {
                    var psi = new ProcessStartInfo
                    {
                        FileName = installer,
                        Arguments = "/D=" + trimmedDir,
                        UseShellExecute = true
                    };
                    if (needsElevation) psi.Verb = "runas";
                    using (var proc = Process.Start(psi))
                    {
                        if (proc != null)
                        {
                            proc.WaitForExit(300000);
                            Log("Interactive fallback exit=" + (proc.HasExited ? proc.ExitCode.ToString() : "timeout"));
                        }
                    }
                    string afterFallback = DetectInstalledVersion(relaunchExe);
                    Log("Post-interactive detected=" + afterFallback);
                    if (VersionsMatch(afterFallback, toVer))
                    {
                        FinishCleanSuccess(installer, sourceInstallDir, installDir, relaunchExe, fromVer, toVer, markerPath, jobPath, readyPath, customReady, true);
                        return 0;
                    }
                }
                catch (Exception ex)
                {
                    Log("Interactive fallback launch error: " + ex.Message);
                    ShowErrorIfInteractive(silentUi, "Güncelleme başlatılamadı (antivirüs veya izin engeli olabilir):\n" + ex.Message + "\n\nKurulum dosyası: " + installer);
                }
            }
            FailAndRecover(markerPath, toVer, exitCode == 0 ? 1 : exitCode, relaunch, relaunchExe, installDir, readyPath, customReady);
            return 1;
        }

        private static string _expectedSha256 = "";

        private static string Sha256OfFile(string path)
        {
            try
            {
                using (var sha = System.Security.Cryptography.SHA256.Create())
                using (var fs = File.OpenRead(path))
                {
                    var hash = sha.ComputeHash(fs);
                    var sb = new StringBuilder(hash.Length * 2);
                    foreach (var b in hash) sb.Append(b.ToString("x2"));
                    return sb.ToString();
                }
            }
            catch (Exception ex)
            {
                Log("SHA-256 read error: " + ex.Message);
                return "";
            }
        }

        /// <summary>
        /// Every failed install must leave the user with a working launcher: write a failure marker
        /// (so the launcher shows the error and stops silent re-tries of this version) and reopen the
        /// existing launcher if it is still there.
        /// </summary>
        private static void FailAndRecover(string markerPath, string toVer, int code, bool relaunch, string relaunchExe, string installDir, string readyPath, string customReady)
        {
            SafeDelete(readyPath);
            if (!string.IsNullOrEmpty(customReady)) SafeDelete(customReady);
            try
            {
                string dir = !string.IsNullOrEmpty(markerPath) ? Path.GetDirectoryName(markerPath) : AppDomain.CurrentDomain.BaseDirectory;
                if (!string.IsNullOrEmpty(dir))
                {
                    long tsMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                    string json = "{\"to\":\"" + EscapeJson(toVer) + "\",\"code\":" + code + ",\"ts\":" + tsMs + "}";
                    File.WriteAllText(Path.Combine(dir, "update-failed.json"), json, new UTF8Encoding(false));
                }
            }
            catch (Exception ex)
            {
                Log("Failure marker write warning: " + ex.Message);
            }

            if (relaunch && !string.IsNullOrEmpty(relaunchExe) && File.Exists(relaunchExe))
            {
                try
                {
                    Log("Reopening existing launcher after failed update (code=" + code + ").");
                    Process.Start(new ProcessStartInfo
                    {
                        FileName = relaunchExe,
                        WorkingDirectory = installDir ?? "",
                        UseShellExecute = true
                    });
                }
                catch (Exception ex)
                {
                    Log("Recovery relaunch error: " + ex.Message);
                }
            }
        }

        private static int RunNsisSilent(string installer, string argLine, bool elevate)
        {
            try
            {
                Log("Launching NSIS (elevate=" + elevate + "): \"" + installer + "\" " + argLine);
                var psi = new ProcessStartInfo
                {
                    FileName = installer,
                    Arguments = argLine,
                    UseShellExecute = elevate,
                    CreateNoWindow = !elevate,
                    WindowStyle = ProcessWindowStyle.Hidden,
                    WorkingDirectory = Path.GetDirectoryName(installer) ?? ""
                };
                if (elevate) psi.Verb = "runas";
                using (var proc = Process.Start(psi))
                {
                    if (proc == null) return -3;
                    proc.WaitForExit(180000);
                    return proc.HasExited ? proc.ExitCode : -2;
                }
            }
            catch (Exception ex)
            {
                Log("Silent NSIS launch error: " + ex.Message);
                return -1;
            }
        }

        private static void FinishCleanSuccess(
            string installer,
            string sourceInstallDir,
            string installDir,
            string relaunchExe,
            string fromVer,
            string toVer,
            string markerPath,
            string jobPath,
            string readyPath,
            string customReady,
            bool relaunch)
        {
            try
            {
                long tsMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                string json = "{\"from\":\"" + EscapeJson(fromVer) + "\",\"to\":\"" + EscapeJson(toVer) + "\",\"ts\":" + tsMs + "}";
                File.WriteAllText(markerPath, json, new UTF8Encoding(false));
            }
            catch (Exception ex)
            {
                Log("Marker write warning: " + ex.Message);
            }

            SafeDelete(installer);
            SafeDelete(jobPath);
            SafeDelete(readyPath);
            if (!string.IsNullOrEmpty(customReady)) SafeDelete(customReady);
            CleanupLegacyNestedInstall(sourceInstallDir, installDir);

            if (relaunch && File.Exists(relaunchExe))
            {
                SetStatus("Tamamlandı! Moonweel Launcher v" + toVer + " açılıyor...");
                Thread.Sleep(420);
                try
                {
                    Process.Start(new ProcessStartInfo
                    {
                        FileName = relaunchExe,
                        WorkingDirectory = installDir,
                        UseShellExecute = true
                    });
                }
                catch (Exception ex)
                {
                    Log("Relaunch error: " + ex.Message);
                }
            }
            Log("Update completed cleanly.");
        }

        private static bool VersionsMatch(string detected, string expected)
        {
            if (string.IsNullOrEmpty(detected) || string.IsNullOrEmpty(expected)) return false;
            return string.Equals(detected, expected, StringComparison.OrdinalIgnoreCase)
                || string.Equals(detected, expected + ".0", StringComparison.OrdinalIgnoreCase);
        }

        private static string DetectInstalledVersion(string exePath)
        {
            if (string.IsNullOrEmpty(exePath) || !File.Exists(exePath)) return "";
            try
            {
                var vi = FileVersionInfo.GetVersionInfo(exePath);
                return (vi.ProductVersion ?? vi.FileVersion ?? "").Trim();
            }
            catch
            {
                return "";
            }
        }

        private static bool CanWriteDirectory(string dirPath)
        {
            try
            {
                string target = dirPath;
                while (!string.IsNullOrEmpty(target) && !Directory.Exists(target))
                {
                    target = Path.GetDirectoryName(target);
                }
                if (string.IsNullOrEmpty(target)) return false;
                string probe = Path.Combine(target, ".mw-write-test-" + Process.GetCurrentProcess().Id + ".tmp");
                File.WriteAllText(probe, "ok");
                File.Delete(probe);
                return true;
            }
            catch
            {
                return false;
            }
        }

        private static void KillHelperProcesses(string processName, string[] watchDirs, bool allowNameOnlyMatch)
        {
            try
            {
                var normDirs = new List<string>();
                if (watchDirs != null)
                {
                    foreach (var d in watchDirs)
                    {
                        string nd = (d ?? "").TrimEnd('\\').ToLowerInvariant();
                        if (!string.IsNullOrEmpty(nd) && !normDirs.Contains(nd)) normDirs.Add(nd);
                    }
                }
                foreach (var p in Process.GetProcessesByName(processName))
                {
                    bool match = allowNameOnlyMatch;
                    try
                    {
                        string mp = p.MainModule != null ? p.MainModule.FileName : null;
                        if (!string.IsNullOrEmpty(mp) && normDirs.Count > 0)
                        {
                            string lp = mp.ToLowerInvariant();
                            match = false;
                            foreach (var nd in normDirs)
                            {
                                if (lp.StartsWith(nd + "\\") || lp == nd) { match = true; break; }
                            }
                        }
                    }
                    catch { }
                    if (match)
                    {
                        try
                        {
                            Log("Stopping helper process " + processName + " pid=" + p.Id);
                            p.Kill();
                            p.WaitForExit(1500);
                        }
                        catch { }
                    }
                    try { p.Dispose(); } catch { }
                }
            }
            catch { }
        }

        private static void ShowErrorIfInteractive(bool silentUi, string msg)
        {
            if (silentUi) return;
            try
            {
                MessageBox.Show(msg, "Moonweel Launcher Güncelleme", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
            catch { }
        }

        private static bool IsPidAlive(int pid)
        {
            try
            {
                using (var p = Process.GetProcessById(pid))
                {
                    return !p.HasExited;
                }
            }
            catch
            {
                return false;
            }
        }

        private static string NormalizeNestedInstallDir(string dirPath)
        {
            string cleaned = (dirPath ?? "").TrimEnd('\\', '/');
            return Regex.Replace(cleaned, @"([\\/]+Programs)(?:[\\/]+Moonweel)+([\\/]+Moonweel Launcher)$", "$1$2", RegexOptions.IgnoreCase);
        }

        private static void CleanupLegacyNestedInstall(string sourceDir, string targetDir)
        {
            try
            {
                string src = (sourceDir ?? "").TrimEnd('\\');
                string dst = (targetDir ?? "").TrimEnd('\\');
                if (string.IsNullOrEmpty(src) || string.Equals(src, dst, StringComparison.OrdinalIgnoreCase)) return;
                if (!Regex.IsMatch(src, @"\\Programs(?:\\Moonweel)+\\Moonweel Launcher$", RegexOptions.IgnoreCase)) return;
                if (Directory.Exists(src))
                {
                    Log("Removing stale nested legacy install folder: " + src);
                    try { Directory.Delete(src, true); } catch (Exception ex) { Log("Nested delete warning: " + ex.Message); }
                }
                string cur = Path.GetDirectoryName(src);
                for (int i = 0; i < 16; i++)
                {
                    if (string.IsNullOrEmpty(cur) || cur.EndsWith(@"\Programs", StringComparison.OrdinalIgnoreCase)) break;
                    if (Directory.Exists(cur) && Directory.GetFileSystemEntries(cur).Length == 0)
                    {
                        Directory.Delete(cur, false);
                    }
                    else break;
                    cur = Path.GetDirectoryName(cur);
                }
            }
            catch { }
        }

        private static Process[] GetTargetProcesses(string procName, string[] installDirs)
        {
            var selfId = Process.GetCurrentProcess().Id;
            var normDirs = new List<string>();
            if (installDirs != null)
            {
                foreach (var d in installDirs)
                {
                    string nd = (d ?? "").TrimEnd('\\').ToLowerInvariant();
                    if (!string.IsNullOrEmpty(nd) && !normDirs.Contains(nd)) normDirs.Add(nd);
                }
            }
            var list = new List<Process>();
            try
            {
                foreach (var p in Process.GetProcessesByName(procName))
                {
                    if (p.Id == selfId) { p.Dispose(); continue; }
                    bool match = true;
                    try
                    {
                        string path = p.MainModule != null ? p.MainModule.FileName : null;
                        if (!string.IsNullOrEmpty(path) && normDirs.Count > 0)
                        {
                            string lp = path.ToLowerInvariant();
                            match = false;
                            foreach (var nd in normDirs)
                            {
                                if (lp.StartsWith(nd + "\\") || lp == nd) { match = true; break; }
                            }
                        }
                    }
                    catch
                    {
                        // Sandboxed Chromium/Electron helper processes often restrict MainModule queries.
                        match = string.Equals(procName, "Moonweel Launcher", StringComparison.OrdinalIgnoreCase);
                    }
                    if (match) list.Add(p);
                    else p.Dispose();
                }
            }
            catch { }
            return list.ToArray();
        }

        private static bool IsFileUnlocked(string path)
        {
            if (string.IsNullOrEmpty(path) || !File.Exists(path)) return true;
            try
            {
                using (var fs = new FileStream(path, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
                {
                    return true;
                }
            }
            catch
            {
                return false;
            }
        }

        private static void SetStatus(string text)
        {
            Log(text);
            try
            {
                if (_form != null && _statusLabel != null && !_form.IsDisposed && _form.IsHandleCreated)
                {
                    _form.BeginInvoke((Action)(() =>
                    {
                        try { _statusLabel.Text = text; } catch { }
                    }));
                }
            }
            catch { }
        }

        private static void Log(string msg)
        {
            try
            {
                if (string.IsNullOrEmpty(_logPath)) return;
                string dir = Path.GetDirectoryName(_logPath);
                if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir)) Directory.CreateDirectory(dir);
                File.AppendAllText(_logPath, "[" + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss.fff") + "] " + msg + Environment.NewLine, Encoding.UTF8);
            }
            catch { }
        }

        private static void SafeDelete(string path)
        {
            try { if (!string.IsNullOrEmpty(path) && File.Exists(path)) File.Delete(path); } catch { }
        }

        private static string ReadJsonString(string json, string key)
        {
            var m = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*\"((?:\\\\.|[^\"\\\\])*)\"");
            if (!m.Success) return "";
            return Regex.Unescape(m.Groups[1].Value);
        }

        private static bool ReadJsonBool(string json, string key, bool fallback)
        {
            var m = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*(true|false)", RegexOptions.IgnoreCase);
            return m.Success ? string.Equals(m.Groups[1].Value, "true", StringComparison.OrdinalIgnoreCase) : fallback;
        }

        private static int ReadJsonInt(string json, string key, int fallback)
        {
            var m = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*(-?\\d+)");
            int v;
            return m.Success && int.TryParse(m.Groups[1].Value, out v) ? v : fallback;
        }

        private static string EscapeJson(string s)
        {
            return (s ?? "").Replace("\\", "\\\\").Replace("\"", "\\\"");
        }
    }
}
