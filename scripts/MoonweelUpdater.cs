using System;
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

        [STAThread]
        private static int Main(string[] args)
        {
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string jobPath = args.Length > 0 && !string.IsNullOrWhiteSpace(args[0])
                ? args[0]
                : Path.Combine(baseDir, "update-job.json");

            _logPath = Path.Combine(baseDir, "updater.log");
            string readyPath = Path.Combine(baseDir, "updater.ready");

            // Write handshake flag IMMEDIATELY so Electron knows we launched safely outside its shutdown path.
            try { File.WriteAllText(readyPath, Process.GetCurrentProcess().Id.ToString(), Encoding.UTF8); } catch { }
            Log("Updater booted (pid=" + Process.GetCurrentProcess().Id + ", job=" + jobPath + ")");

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
                resultCode = RunInstall(installer, sourceInstallDir, installDir, relaunchExe, fromVer, toVer, markerPath, jobPath, readyPath, customReady, procName, parentPid, relaunch);
                return resultCode;
            }

            try
            {
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);

                var form = new Form
                {
                    Text = "Moonweel Launcher",
                    FormBorderStyle = FormBorderStyle.None,
                    StartPosition = FormStartPosition.CenterScreen,
                    Size = new Size(442, 134),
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
                        e.Graphics.FillRectangle(barBrush, 2, 2, form.Width - 4, 3);
                    }
                };

                var title = new Label
                {
                    Text = "Moonweel Launcher v" + toVer + " kuruluyor...",
                    ForeColor = Color.White,
                    Font = new Font("Segoe UI", 12f, FontStyle.Bold),
                    Location = new Point(22, 22),
                    Size = new Size(398, 26),
                    AutoEllipsis = true
                };
                var status = new Label
                {
                    Text = relaunch ? "Eski pencerenin kapanması bekleniyor..." : "Arka plan güncellemesi hazırlanıyor...",
                    ForeColor = Color.FromArgb(148, 163, 184),
                    Font = new Font("Segoe UI", 9.5f, FontStyle.Regular),
                    Location = new Point(22, 54),
                    Size = new Size(398, 22),
                    AutoEllipsis = true
                };
                var progress = new ProgressBar
                {
                    Style = ProgressBarStyle.Marquee,
                    MarqueeAnimationSpeed = 24,
                    Location = new Point(22, 90),
                    Size = new Size(398, 14)
                };

                form.Controls.Add(title);
                form.Controls.Add(status);
                form.Controls.Add(progress);
                _form = form;
                _statusLabel = status;

                form.Shown += (s, e) =>
                {
                    var worker = new Thread(() =>
                    {
                        try
                        {
                            resultCode = RunInstall(installer, sourceInstallDir, installDir, relaunchExe, fromVer, toVer, markerPath, jobPath, readyPath, customReady, procName, parentPid, relaunch);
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
                resultCode = RunInstall(installer, sourceInstallDir, installDir, relaunchExe, fromVer, toVer, markerPath, jobPath, readyPath, customReady, procName, parentPid, relaunch);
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
            bool relaunch)
        {
            if (string.IsNullOrEmpty(installer) || !File.Exists(installer))
            {
                Log("ERROR: installer missing: " + installer);
                return 4;
            }

            var vm = Regex.Match(Path.GetFileName(installer) ?? "", @"^MoonweelLauncher-Setup-(\d+\.\d+\.\d+)\.exe$", RegexOptions.IgnoreCase);
            if (vm.Success && !string.IsNullOrEmpty(toVer) && !string.Equals(vm.Groups[1].Value, toVer.Trim(), StringComparison.OrdinalIgnoreCase))
            {
                Log("ERROR: installer version mismatch (file=" + vm.Groups[1].Value + ", expected=" + toVer + "). Refusing install.");
                SafeDelete(readyPath);
                if (!string.IsNullOrEmpty(customReady)) SafeDelete(customReady);
                return 5;
            }

            string[] watchDirs = string.Equals((sourceInstallDir ?? "").TrimEnd('\\'), (installDir ?? "").TrimEnd('\\'), StringComparison.OrdinalIgnoreCase)
                ? new[] { installDir }
                : new[] { sourceInstallDir, installDir };

            // 1. Wait up to 12s for parent launcher and all Electron subprocesses to exit (NEVER touch javaw.exe).
            if (parentPid > 0)
            {
                for (int i = 0; i < 40; i++)
                {
                    if (!IsPidAlive(parentPid)) break;
                    Thread.Sleep(150);
                }
            }

            for (int i = 0; i < 60; i++)
            {
                if (GetTargetProcesses(procName, watchDirs).Length == 0) break;
                Thread.Sleep(200);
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
                Thread.Sleep(900);
            }

            // 3. Wait up to 6s until Moonweel Launcher.exe write lock is completely released.
            string asarPath = Path.Combine(installDir, "resources", "app.asar");
            for (int i = 0; i < 30; i++)
            {
                if (IsFileUnlocked(relaunchExe) && IsFileUnlocked(asarPath)) break;
                Thread.Sleep(200);
            }

            // 4. Launch NSIS installer silently (/D MUST be unquoted and the very last argument per NSIS spec).
            SetStatus("Yeni dosyalar yükleniyor (v" + toVer + ")...");
            int exitCode = -1;
            try
            {
                string trimmedDir = installDir.TrimEnd('\\');
                string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles) ?? "";
                string pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86) ?? "";
                bool isPerMachine = (!string.IsNullOrEmpty(pf) && trimmedDir.StartsWith(pf, StringComparison.OrdinalIgnoreCase))
                    || (!string.IsNullOrEmpty(pf86) && trimmedDir.StartsWith(pf86, StringComparison.OrdinalIgnoreCase));
                string modeFlag = isPerMachine ? "" : "/currentuser ";
                string argLine = "/S " + modeFlag + "/D=" + trimmedDir;
                Log("Launching NSIS: \"" + installer + "\" " + argLine);
                var psi = new ProcessStartInfo
                {
                    FileName = installer,
                    Arguments = argLine,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    WorkingDirectory = Path.GetDirectoryName(installer) ?? ""
                };
                using (var proc = Process.Start(psi))
                {
                    if (proc != null)
                    {
                        proc.WaitForExit(180000);
                        exitCode = proc.HasExited ? proc.ExitCode : -2;
                    }
                }
            }
            catch (Exception ex)
            {
                Log("Silent NSIS launch error: " + ex.Message);
            }
            Log("NSIS silent exit=" + exitCode);

            // 5. Verify resulting binary ProductVersion (or FileVersion).
            string detected = "";
            if (File.Exists(relaunchExe))
            {
                try
                {
                    var vi = FileVersionInfo.GetVersionInfo(relaunchExe);
                    detected = (vi.ProductVersion ?? vi.FileVersion ?? "").Trim();
                }
                catch { }
            }
            Log("Post-install detected version=" + detected + " (expected=" + toVer + ")");

            bool ok = exitCode == 0 && (detected == toVer || detected == toVer + ".0");
            if (ok)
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
                CleanupEmptyNestedParents(sourceInstallDir, installDir);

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
                return 0;
            }

            Log("Silent update failed verification (exit=" + exitCode + ", ver=" + detected + ").");
            SafeDelete(readyPath);
            if (!string.IsNullOrEmpty(customReady)) SafeDelete(customReady);

            if (relaunch && File.Exists(installer))
            {
                SetStatus("Kurulum penceresi açılıyor...");
                Thread.Sleep(320);
                try
                {
                    Process.Start(new ProcessStartInfo
                    {
                        FileName = installer,
                        UseShellExecute = true
                    });
                }
                catch (Exception ex)
                {
                    Log("Interactive fallback launch error: " + ex.Message);
                }
            }
            return 1;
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

        private static void CleanupEmptyNestedParents(string sourceDir, string targetDir)
        {
            try
            {
                string src = (sourceDir ?? "").TrimEnd('\\');
                string dst = (targetDir ?? "").TrimEnd('\\');
                if (string.IsNullOrEmpty(src) || string.Equals(src, dst, StringComparison.OrdinalIgnoreCase)) return;
                if (!Regex.IsMatch(src, @"\\Programs(?:\\Moonweel)+\\Moonweel Launcher$", RegexOptions.IgnoreCase)) return;
                string cur = src;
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
            var normDirs = new System.Collections.Generic.List<string>();
            if (installDirs != null)
            {
                foreach (var d in installDirs)
                {
                    string nd = (d ?? "").TrimEnd('\\').ToLowerInvariant();
                    if (!string.IsNullOrEmpty(nd) && !normDirs.Contains(nd)) normDirs.Add(nd);
                }
            }
            var list = new System.Collections.Generic.List<Process>();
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
