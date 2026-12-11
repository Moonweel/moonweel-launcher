using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using Windows.Foundation;
using Windows.Media;
using Windows.Media.Control;
using Windows.Storage.Streams;

namespace MoonweelMedia
{
    internal static class Program
    {
        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 4 * 1024 * 1024 };
        private static GlobalSystemMediaTransportControlsSessionManager _mgr;
        private static string _pinnedAppId = "";
        private static bool _spotifyOnly = false;
        private static string _cachedArtKey = "";
        private static string _cachedArtDataUrl = "";
        private static string _cachedAccent = "#38bdf8";

        [MTAThread]
        private static int Main()
        {
            ForegroundWindowHelper.EnablePerMonitorDpi();
            Console.InputEncoding = new UTF8Encoding(false);
            Console.OutputEncoding = new UTF8Encoding(false);

            try
            {
                _mgr = AwaitOp(GlobalSystemMediaTransportControlsSessionManager.RequestAsync(), 4000);
            }
            catch (Exception ex)
            {
                WriteLineJson(new Dictionary<string, object> { { "ready", false }, { "error", ex.Message } });
                return 1;
            }

            WriteLineJson(new Dictionary<string, object> { { "ready", true } });

            string line;
            while ((line = Console.In.ReadLine()) != null)
            {
                line = line.Trim();
                if (line.Length == 0) continue;
                int reqId = 0;
                try
                {
                    var req = Json.Deserialize<Dictionary<string, object>>(line);
                    if (req == null) continue;
                    if (req.ContainsKey("id")) reqId = Convert.ToInt32(req["id"]);
                    string cmd = req.ContainsKey("cmd") ? Convert.ToString(req["cmd"]) ?? "" : "state";
                    string clientArtKey = req.ContainsKey("lastArtKey") ? Convert.ToString(req["lastArtKey"]) ?? "" : "";
                    if (req.ContainsKey("spotifyOnly"))
                    {
                        bool nextSpotOnly = Convert.ToBoolean(req["spotifyOnly"]);
                        if (nextSpotOnly != _spotifyOnly)
                        {
                            _spotifyOnly = nextSpotOnly;
                            clientArtKey = "";
                        }
                    }

                    if (cmd == "quit") break;

                    if (cmd == "fg")
                    {
                        var fgResp = ForegroundWindowHelper.Query();
                        fgResp["id"] = reqId;
                        fgResp["ok"] = true;
                        WriteLineJson(fgResp);
                        continue;
                    }

                    if (_mgr == null)
                    {
                        _mgr = AwaitOp(GlobalSystemMediaTransportControlsSessionManager.RequestAsync(), 2500);
                    }

                    var target = ResolveSession(_mgr);
                    bool mutated = false;

                    if (cmd == "select")
                    {
                        _pinnedAppId = req.ContainsKey("appId") ? (Convert.ToString(req["appId"]) ?? "").Trim() : "";
                        target = ResolveSession(_mgr);
                        clientArtKey = "";
                    }
                    else if (cmd == "toggle" && target != null)
                    {
                        var st = target.GetPlaybackInfo().PlaybackStatus;
                        if (st == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing)
                            mutated = AwaitOp(target.TryPauseAsync(), 1500);
                        else
                            mutated = AwaitOp(target.TryPlayAsync(), 1500);
                        if (!mutated) mutated = AwaitOp(target.TryTogglePlayPauseAsync(), 1500);
                    }
                    else if (cmd == "play" && target != null)
                    {
                        mutated = AwaitOp(target.TryPlayAsync(), 1500);
                    }
                    else if (cmd == "pause" && target != null)
                    {
                        mutated = AwaitOp(target.TryPauseAsync(), 1500);
                    }
                    else if (cmd == "next" && target != null)
                    {
                        mutated = AwaitOp(target.TrySkipNextAsync(), 1500);
                    }
                    else if (cmd == "prev" && target != null)
                    {
                        mutated = AwaitOp(target.TrySkipPreviousAsync(), 1500);
                    }
                    else if (cmd == "seek" && target != null && req.ContainsKey("positionMs"))
                    {
                        long posMs = Math.Max(0L, Convert.ToInt64(req["positionMs"]));
                        mutated = AwaitOp(target.TryChangePlaybackPositionAsync(posMs * 10000L), 1500);
                    }
                    else if (cmd == "shuffle" && target != null && req.ContainsKey("enabled"))
                    {
                        bool enabled = Convert.ToBoolean(req["enabled"]);
                        mutated = AwaitOp(target.TryChangeShuffleActiveAsync(enabled), 1500);
                    }
                    else if (cmd == "repeat" && target != null && req.ContainsKey("mode"))
                    {
                        string mode = (Convert.ToString(req["mode"]) ?? "none").ToLowerInvariant();
                        MediaPlaybackAutoRepeatMode rm = MediaPlaybackAutoRepeatMode.None;
                        if (mode == "list") rm = MediaPlaybackAutoRepeatMode.List;
                        else if (mode == "track") rm = MediaPlaybackAutoRepeatMode.Track;
                        mutated = AwaitOp(target.TryChangeAutoRepeatModeAsync(rm), 1500);
                    }
                    else if (cmd == "volume" && target != null && req.ContainsKey("level"))
                    {
                        float level = Math.Max(0f, Math.Min(1f, Convert.ToSingle(req["level"]) / 100f));
                        CoreAudioVolume.SetAppVolume(target.SourceAppUserModelId, level, null);
                    }
                    else if (cmd == "mute" && target != null && req.ContainsKey("muted"))
                    {
                        bool muted = Convert.ToBoolean(req["muted"]);
                        CoreAudioVolume.SetAppVolume(target.SourceAppUserModelId, null, muted);
                    }

                    if (mutated) System.Threading.Thread.Sleep(90);
                    var snapshot = BuildSnapshot(_mgr, clientArtKey);
                    snapshot["id"] = reqId;
                    snapshot["ok"] = true;
                    WriteLineJson(snapshot);
                }
                catch (Exception ex)
                {
                    WriteLineJson(new Dictionary<string, object>
                    {
                        { "id", reqId },
                        { "ok", false },
                        { "error", ex.Message }
                    });
                }
            }
            return 0;
        }

        private static T AwaitOp<T>(IAsyncOperation<T> op, int timeoutMs)
        {
            if (op == null) return default(T);
            using (var ev = new System.Threading.ManualResetEventSlim(false))
            {
                AsyncStatus finalStatus = AsyncStatus.Started;
                op.Completed = (info, status) =>
                {
                    finalStatus = status;
                    try { ev.Set(); } catch { }
                };
                if (op.Status != AsyncStatus.Started)
                {
                    finalStatus = op.Status;
                    ev.Set();
                }
                if (!ev.Wait(timeoutMs)) return default(T);
                if (finalStatus != AsyncStatus.Completed) return default(T);
                return op.GetResults();
            }
        }

        private static void WriteLineJson(object obj)
        {
            Console.Out.WriteLine(Json.Serialize(obj));
            Console.Out.Flush();
        }

        private static bool IsSpotifyId(string appId)
        {
            return !string.IsNullOrEmpty(appId) && appId.IndexOf("spotify", StringComparison.OrdinalIgnoreCase) >= 0;
        }

        private static bool IsDedicatedMusicId(string appId)
        {
            if (string.IsNullOrEmpty(appId)) return false;
            string low = appId.ToLowerInvariant();
            return low.Contains("spotify")
                || low.Contains("youtubemusic")
                || low.Contains("ytmusic")
                || low.Contains("applemusic")
                || low.Contains("apple.music")
                || low.Contains("tidal")
                || low.Contains("deezer")
                || low.Contains("soundcloud")
                || low.Contains("musicbee")
                || low.Contains("foobar")
                || low.Contains("vlc");
        }

        private static bool IsAdTitle(string title)
        {
            if (string.IsNullOrWhiteSpace(title)) return false;
            string low = title.Trim().ToLowerInvariant();
            return low == "reklam"
                || low == "advertisement"
                || low == "reklam · youtube"
                || low == "youtube advertisement";
        }

        private static bool IsShortVideoTitle(string title)
        {
            if (string.IsNullOrWhiteSpace(title)) return false;
            string low = title.ToLowerInvariant();
            return low.Contains("tiktok")
                || low.Contains("#shorts")
                || low.Contains("youtube shorts")
                || low.Contains("instagram")
                || low.Contains("reels");
        }

        private static string DefaultAccentForApp(string appId)
        {
            if (string.IsNullOrWhiteSpace(appId)) return "#38bdf8";
            string low = appId.ToLowerInvariant();
            if (low.Contains("spotify")) return "#1db954";
            if (low.Contains("applemusic") || low.Contains("apple.music") || low.Contains("youtubemusic") || low.Contains("ytmusic")) return "#f43f5e";
            if (low.Contains("soundcloud")) return "#fb923c";
            if (low.Contains("deezer")) return "#a855f7";
            return "#38bdf8";
        }

        private static string FriendlyAppName(string appId)
        {
            if (string.IsNullOrWhiteSpace(appId)) return "Medya";
            string low = appId.ToLowerInvariant();
            if (low.Contains("spotify")) return "Spotify";
            if (low.Contains("applemusic") || low.Contains("apple.music")) return "Apple Music";
            if (low.Contains("youtubemusic") || low.Contains("ytmusic")) return "YouTube Music";
            if (low.Contains("opera")) return "Opera";
            if (low.Contains("msedge") || low.Contains("edge")) return "Edge";
            if (low.Contains("chrome")) return "Chrome";
            if (low.Contains("firefox")) return "Firefox";
            if (low.Contains("brave")) return "Brave";
            if (low.Contains("vivaldi")) return "Vivaldi";
            if (low.Contains("vlc")) return "VLC";
            if (low.Contains("foobar")) return "foobar2000";
            if (low.Contains("musicbee")) return "MusicBee";
            if (low.Contains("tidal")) return "TIDAL";
            if (low.Contains("deezer")) return "Deezer";
            if (low.Contains("zune") || low.Contains("mediaplayer")) return "Media Player";
            string clean = Path.GetFileNameWithoutExtension(appId);
            int bang = clean.IndexOf('!');
            if (bang > 0) clean = clean.Substring(0, bang);
            int dot = clean.LastIndexOf('.');
            if (dot >= 0 && dot + 1 < clean.Length) clean = clean.Substring(dot + 1);
            return clean.Length > 20 ? clean.Substring(0, 20) : clean;
        }

        private static string StatusString(GlobalSystemMediaTransportControlsSessionPlaybackStatus st)
        {
            switch (st)
            {
                case GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing: return "playing";
                case GlobalSystemMediaTransportControlsSessionPlaybackStatus.Paused: return "paused";
                case GlobalSystemMediaTransportControlsSessionPlaybackStatus.Changing: return "changing";
                case GlobalSystemMediaTransportControlsSessionPlaybackStatus.Stopped: return "stopped";
                default: return "closed";
            }
        }

        private static string PeekTitle(GlobalSystemMediaTransportControlsSession s)
        {
            try
            {
                var mp = AwaitOp(s.TryGetMediaPropertiesAsync(), 450);
                return mp != null ? (mp.Title ?? "").Trim() : "";
            }
            catch { return ""; }
        }

        private static GlobalSystemMediaTransportControlsSession ResolveSession(GlobalSystemMediaTransportControlsSessionManager mgr)
        {
            if (mgr == null) return null;
            var list = mgr.GetSessions();
            if (list == null || list.Count == 0) return null;

            if (_spotifyOnly)
            {
                GlobalSystemMediaTransportControlsSession spotPlay = null;
                GlobalSystemMediaTransportControlsSession spotAny = null;
                foreach (var s in list)
                {
                    if (!IsSpotifyId(s.SourceAppUserModelId)) continue;
                    var st = s.GetPlaybackInfo().PlaybackStatus;
                    if (st == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing && spotPlay == null) spotPlay = s;
                    if (spotAny == null) spotAny = s;
                }
                return spotPlay ?? spotAny;
            }

            if (!string.IsNullOrEmpty(_pinnedAppId))
            {
                var pinned = list.FirstOrDefault(s => string.Equals(s.SourceAppUserModelId, _pinnedAppId, StringComparison.OrdinalIgnoreCase));
                if (pinned != null) return pinned;
            }

            GlobalSystemMediaTransportControlsSession best = null;
            int bestScore = int.MinValue;
            foreach (var s in list)
            {
                string aid = s.SourceAppUserModelId ?? "";
                var st = s.GetPlaybackInfo().PlaybackStatus;
                bool playing = st == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing;
                bool spot = IsSpotifyId(aid);
                bool dedicated = IsDedicatedMusicId(aid);
                string title = PeekTitle(s);
                if (!dedicated && IsAdTitle(title)) continue;
                bool shortVid = !dedicated && IsShortVideoTitle(title);

                // Ignore paused TikTok/Shorts/Reels browser tabs unless explicitly pinned by the user
                if (shortVid && !playing) continue;

                int score = 0;
                if (spot && playing) score = 100;
                else if (dedicated && playing) score = 90;
                else if (!shortVid && playing && title.Length > 0) score = 80;
                else if (spot) score = 70;
                else if (dedicated) score = 60;
                else if (shortVid && playing) score = 40;
                else if (title.Length > 0) score = 20;
                else score = 5;

                if (score > bestScore)
                {
                    bestScore = score;
                    best = s;
                }
            }

            return best;
        }

        private static Dictionary<string, object> BuildSnapshot(GlobalSystemMediaTransportControlsSessionManager mgr, string clientArtKey)
        {
            var sessionsOut = new List<Dictionary<string, object>>();
            var active = ResolveSession(mgr);
            string activeId = active != null ? active.SourceAppUserModelId : "";

            if (mgr != null)
            {
                var list = mgr.GetSessions();
                var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                foreach (var s in list)
                {
                    string aid = s.SourceAppUserModelId ?? "";
                    if (string.IsNullOrEmpty(aid) || !seen.Add(aid)) continue;
                    string sTitle = "";
                    try
                    {
                        var mp = AwaitOp(s.TryGetMediaPropertiesAsync(), 600);
                        if (mp != null) sTitle = (mp.Title ?? "").Trim();
                    }
                    catch { }
                    string st = StatusString(s.GetPlaybackInfo().PlaybackStatus);
                    sessionsOut.Add(new Dictionary<string, object>
                    {
                        { "appId", aid },
                        { "label", FriendlyAppName(aid) },
                        { "isSpotify", IsSpotifyId(aid) },
                        { "status", st },
                        { "title", sTitle },
                        { "active", string.Equals(aid, activeId, StringComparison.OrdinalIgnoreCase) }
                    });
                }
            }

            bool spotifyRunning = false;
            try { spotifyRunning = Process.GetProcessesByName("Spotify").Length > 0; } catch { }

            var res = new Dictionary<string, object>
            {
                { "hasSession", active != null },
                { "spotifyRunning", spotifyRunning },
                { "sessions", sessionsOut },
                { "nowMs", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() }
            };

            if (active == null) return res;

            string title = "";
            string artist = "";
            string album = "";
            IRandomAccessStreamReference thumbRef = null;
            try
            {
                var props = AwaitOp(active.TryGetMediaPropertiesAsync(), 1200);
                if (props != null)
                {
                    title = (props.Title ?? "").Trim();
                    artist = (props.Artist ?? "").Trim();
                    album = (props.AlbumTitle ?? "").Trim();
                    if (string.IsNullOrEmpty(artist)) artist = (props.AlbumArtist ?? "").Trim();
                    thumbRef = props.Thumbnail;
                }
            }
            catch { }

            var pb = active.GetPlaybackInfo();
            var ctrl = pb.Controls;
            var tl = active.GetTimelineProperties();

            long startMs = (long)Math.Max(0, tl.StartTime.TotalMilliseconds);
            long endMs = (long)Math.Max(startMs, tl.EndTime.TotalMilliseconds);
            long rawPosMs = (long)Math.Max(startMs, tl.Position.TotalMilliseconds);
            long durationMs = Math.Max(0, endMs - startMs);
            long posMs = Math.Max(0, Math.Min(durationMs > 0 ? durationMs : rawPosMs, rawPosMs - startMs));
            long nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            double playbackRate = (pb.PlaybackRate.HasValue && pb.PlaybackRate.Value > 0.1 && pb.PlaybackRate.Value <= 4.0)
                ? pb.PlaybackRate.Value
                : 1.0;
            long lastUpdMs = tl.LastUpdatedTime.Year >= 2000
                ? tl.LastUpdatedTime.ToUnixTimeMilliseconds()
                : nowMs;
            if (lastUpdMs > nowMs) lastUpdMs = nowMs;
            res["nowMs"] = nowMs;

            string rep = "none";
            if (pb.AutoRepeatMode.HasValue)
            {
                if (pb.AutoRepeatMode.Value == MediaPlaybackAutoRepeatMode.List) rep = "list";
                else if (pb.AutoRepeatMode.Value == MediaPlaybackAutoRepeatMode.Track) rep = "track";
            }

            string artKey = activeId + "|" + title + "|" + artist + "|" + album;
            bool artUnchanged = !string.IsNullOrEmpty(clientArtKey) && string.Equals(clientArtKey, artKey, StringComparison.Ordinal);
            if (!artUnchanged)
            {
                if (!string.Equals(_cachedArtKey, artKey, StringComparison.Ordinal))
                {
                    string accent;
                    _cachedArtDataUrl = ReadThumbnailDataUrl(thumbRef, activeId, out accent);
                    _cachedAccent = accent;
                    _cachedArtKey = artKey;
                }
            }

            int vol;
            bool muted;
            bool hasVol = CoreAudioVolume.TryGetAppVolume(activeId, out vol, out muted);

            res["appId"] = activeId;
            res["appLabel"] = FriendlyAppName(activeId);
            res["isSpotify"] = IsSpotifyId(activeId);
            res["status"] = StatusString(pb.PlaybackStatus);
            res["title"] = title;
            res["artist"] = artist;
            res["album"] = album;
            res["positionMs"] = posMs;
            res["durationMs"] = durationMs;
            res["lastUpdatedMs"] = lastUpdMs;
            res["playbackRate"] = playbackRate;
            res["shuffle"] = pb.IsShuffleActive.HasValue && pb.IsShuffleActive.Value;
            res["repeat"] = rep;
            res["canToggle"] = ctrl != null && (ctrl.IsPlayPauseToggleEnabled || ctrl.IsPlayEnabled || ctrl.IsPauseEnabled);
            res["canPrevious"] = ctrl != null && ctrl.IsPreviousEnabled;
            res["canNext"] = ctrl != null && ctrl.IsNextEnabled;
            res["canSeek"] = ctrl != null && ctrl.IsPlaybackPositionEnabled && durationMs > 0;
            res["canShuffle"] = ctrl != null && ctrl.IsShuffleEnabled;
            res["canRepeat"] = ctrl != null && ctrl.IsRepeatEnabled;
            res["artKey"] = artKey;
            res["artUnchanged"] = artUnchanged;
            if (!artUnchanged)
            {
                res["artDataUrl"] = _cachedArtDataUrl;
                res["accentColor"] = _cachedAccent;
            }
            res["hasVolume"] = hasVol;
            res["volume"] = vol;
            res["muted"] = muted;
            return res;
        }

        private static string ReadThumbnailDataUrl(IRandomAccessStreamReference thumbRef, string appId, out string accentHex)
        {
            accentHex = DefaultAccentForApp(appId);
            if (thumbRef == null) return "";
            try
            {
                using (var stream = AwaitOp(thumbRef.OpenReadAsync(), 1500))
                {
                    if (stream == null || stream.Size == 0 || stream.Size > 8 * 1024 * 1024) return "";
                    uint byteLen = (uint)stream.Size;
                    byte[] rawBytes;
                    using (var reader = new DataReader(stream.GetInputStreamAt(0)))
                    {
                        var loadOp = reader.LoadAsync(byteLen);
                        using (var ev = new System.Threading.ManualResetEventSlim(false))
                        {
                            AsyncStatus st = AsyncStatus.Started;
                            loadOp.Completed = (info, status) => { st = status; try { ev.Set(); } catch { } };
                            if (loadOp.Status != AsyncStatus.Started) { st = loadOp.Status; ev.Set(); }
                            if (!ev.Wait(1500) || st != AsyncStatus.Completed) return "";
                        }
                        uint avail = reader.UnconsumedBufferLength;
                        if (avail == 0) return "";
                        rawBytes = new byte[avail];
                        reader.ReadBytes(rawBytes);
                    }
                    using (var netStream = new MemoryStream(rawBytes))
                    using (var rawBmp = new Bitmap(netStream))
                    {
                        // Center-crop transparent/near-black Windows SMTC letterbox borders (e.g. Spotify 300x300 padded square)
                        int w = rawBmp.Width;
                        int h = rawBmp.Height;
                        int top = 0, bottom = h - 1, left = 0, right = w - 1;
                        Func<int, int, bool> isPad = (x, y) =>
                        {
                            var c = rawBmp.GetPixel(x, y);
                            return c.A < 20 || (c.R < 10 && c.G < 10 && c.B < 10);
                        };
                        while (top < h / 4 && isPad(w / 2, top) && isPad(w / 4, top) && isPad(3 * w / 4, top)) top++;
                        while (bottom > 3 * h / 4 && isPad(w / 2, bottom) && isPad(w / 4, bottom) && isPad(3 * w / 4, bottom)) bottom--;
                        while (left < w / 4 && isPad(left, h / 2) && isPad(left, h / 4) && isPad(left, 3 * h / 4)) left++;
                        while (right > 3 * w / 4 && isPad(right, h / 2) && isPad(right, h / 4) && isPad(right, 3 * h / 4)) right--;
                        int cw = Math.Max(16, right - left + 1);
                        int ch = Math.Max(16, bottom - top + 1);
                        int side = Math.Min(cw, ch);
                        int sx = left + (cw - side) / 2;
                        int sy = top + (ch - side) / 2;

                        const int outSize = 180;
                        using (var dst = new Bitmap(outSize, outSize, PixelFormat.Format24bppRgb))
                        {
                            using (var g = Graphics.FromImage(dst))
                            {
                                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                                g.SmoothingMode = SmoothingMode.HighQuality;
                                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                                g.DrawImage(rawBmp, new Rectangle(0, 0, outSize, outSize), new Rectangle(sx, sy, side, side), GraphicsUnit.Pixel);
                            }

                            accentHex = ExtractVibrantAccent(dst);

                            using (var ms = new MemoryStream())
                            {
                                var codec = ImageCodecInfo.GetImageEncoders().FirstOrDefault(c => c.MimeType == "image/jpeg");
                                if (codec != null)
                                {
                                    var ep = new EncoderParameters(1);
                                    ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 86L);
                                    dst.Save(ms, codec, ep);
                                }
                                else
                                {
                                    dst.Save(ms, ImageFormat.Jpeg);
                                }
                                return "data:image/jpeg;base64," + Convert.ToBase64String(ms.ToArray());
                            }
                        }
                    }
                }
            }
            catch
            {
                return "";
            }
        }

        private static string ExtractVibrantAccent(Bitmap bmp)
        {
            double rSum = 0, gSum = 0, bSum = 0, wSum = 0;
            for (int y = 10; y < bmp.Height - 10; y += 12)
            {
                for (int x = 10; x < bmp.Width - 10; x += 12)
                {
                    var c = bmp.GetPixel(x, y);
                    int max = Math.Max(c.R, Math.Max(c.G, c.B));
                    int min = Math.Min(c.R, Math.Min(c.G, c.B));
                    if (max < 42 || min > 235) continue;
                    double sat = (max - min) / (double)(max + 1);
                    double weight = 0.25 + sat * sat * 3.5;
                    rSum += c.R * weight;
                    gSum += c.G * weight;
                    bSum += c.B * weight;
                    wSum += weight;
                }
            }
            if (wSum < 0.5) return "#38bdf8";
            int r = (int)Math.Round(rSum / wSum);
            int g = (int)Math.Round(gSum / wSum);
            int b = (int)Math.Round(bSum / wSum);
            // Lift luminance gently so glow always stays vivid on dark glass background
            int hi = Math.Max(r, Math.Max(g, b));
            if (hi > 0 && hi < 155)
            {
                double scale = 155.0 / hi;
                r = Math.Min(255, (int)(r * scale));
                g = Math.Min(255, (int)(g * scale));
                b = Math.Min(255, (int)(b * scale));
            }
            return string.Format("#{0:x2}{1:x2}{2:x2}", r, g, b);
        }
    }

    internal static class CoreAudioVolume
    {
        private static readonly Guid CLSID_MMDeviceEnumerator = new Guid("BCDE0395-E52F-467C-8E3D-C4579291692E");
        private static readonly Guid IID_IAudioSessionManager2 = new Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F");

        private static string MatchProcHint(string appId)
        {
            if (string.IsNullOrEmpty(appId)) return "";
            string low = appId.ToLowerInvariant();
            string[] known = { "spotify", "chrome", "msedge", "opera", "firefox", "brave", "vivaldi", "vlc", "tidal", "deezer", "applemusic", "musicbee", "foobar2000" };
            foreach (var k in known)
            {
                if (low.Contains(k)) return k;
            }
            return Path.GetFileNameWithoutExtension(low);
        }

        public static bool TryGetAppVolume(string appId, out int volumePct, out bool muted)
        {
            volumePct = 100;
            muted = false;
            string hint = MatchProcHint(appId);
            if (string.IsNullOrEmpty(hint)) return false;
            int foundVol = 100;
            bool foundMute = false;
            bool found = false;
            ForEachMatchingSession(hint, sav =>
            {
                float v;
                bool m;
                if (sav.GetMasterVolume(out v) == 0 && sav.GetMute(out m) == 0)
                {
                    foundVol = Math.Max(0, Math.Min(100, (int)Math.Round(v * 100f)));
                    foundMute = m;
                    found = true;
                }
            });
            volumePct = foundVol;
            muted = foundMute;
            return found;
        }

        public static void SetAppVolume(string appId, float? level, bool? mute)
        {
            string hint = MatchProcHint(appId);
            if (string.IsNullOrEmpty(hint)) return;
            Guid ctx = Guid.Empty;
            ForEachMatchingSession(hint, sav =>
            {
                if (level.HasValue) sav.SetMasterVolume(level.Value, ref ctx);
                if (mute.HasValue) sav.SetMute(mute.Value, ref ctx);
            });
        }

        private static void ForEachMatchingSession(string procHint, Action<ISimpleAudioVolume> action)
        {
            IMMDeviceEnumerator enumerator = null;
            IMMDevice device = null;
            IAudioSessionManager2 mgr = null;
            IAudioSessionEnumerator sessionEnum = null;
            try
            {
                var type = Type.GetTypeFromCLSID(CLSID_MMDeviceEnumerator);
                enumerator = (IMMDeviceEnumerator)Activator.CreateInstance(type);
                if (enumerator.GetDefaultAudioEndpoint(0 /* eRender */, 1 /* eMultimedia */, out device) != 0 || device == null) return;
                object mgrObj;
                Guid iid = IID_IAudioSessionManager2;
                if (device.Activate(ref iid, 23 /* CLSCTX_ALL */, IntPtr.Zero, out mgrObj) != 0 || mgrObj == null) return;
                mgr = (IAudioSessionManager2)mgrObj;
                if (mgr.GetSessionEnumerator(out sessionEnum) != 0 || sessionEnum == null) return;
                int count;
                if (sessionEnum.GetCount(out count) != 0) return;

                for (int i = 0; i < count; i++)
                {
                    IAudioSessionControl ctl = null;
                    try
                    {
                        if (sessionEnum.GetSession(i, out ctl) != 0 || ctl == null) continue;
                        var ctl2 = ctl as IAudioSessionControl2;
                        if (ctl2 == null) continue;
                        uint pid;
                        if (ctl2.GetProcessId(out pid) != 0 || pid == 0) continue;
                        string pname = "";
                        try
                        {
                            using (var p = Process.GetProcessById((int)pid)) pname = (p.ProcessName ?? "").ToLowerInvariant();
                        }
                        catch { continue; }
                        if (pname == "javaw" || pname == "java") continue;
                        if (!pname.Contains(procHint)) continue;
                        var sav = ctl as ISimpleAudioVolume;
                        if (sav != null) action(sav);
                    }
                    finally
                    {
                        if (ctl != null) Marshal.ReleaseComObject(ctl);
                    }
                }
            }
            catch { }
            finally
            {
                if (sessionEnum != null) Marshal.ReleaseComObject(sessionEnum);
                if (mgr != null) Marshal.ReleaseComObject(mgr);
                if (device != null) Marshal.ReleaseComObject(device);
                if (enumerator != null) Marshal.ReleaseComObject(enumerator);
            }
        }

        [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IMMDeviceEnumerator
        {
            int NotImpl1();
            [PreserveSig]
            int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppDevice);
        }

        [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IMMDevice
        {
            [PreserveSig]
            int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
        }

        [ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IAudioSessionManager2
        {
            int NotImpl1();
            int NotImpl2();
            [PreserveSig]
            int GetSessionEnumerator(out IAudioSessionEnumerator SessionEnum);
        }

        [ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IAudioSessionEnumerator
        {
            [PreserveSig]
            int GetCount(out int SessionCount);
            [PreserveSig]
            int GetSession(int SessionCount, out IAudioSessionControl Session);
        }

        [ComImport, Guid("F4B1A599-7266-4319-A8CA-E70ACB11E8CD"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IAudioSessionControl
        {
            int NotImpl1();
            int NotImpl2();
            int NotImpl3();
            int NotImpl4();
            int NotImpl5();
            int NotImpl6();
            int NotImpl7();
            int NotImpl8();
            int NotImpl9();
        }

        [ComImport, Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IAudioSessionControl2
        {
            int NotImpl1();
            int NotImpl2();
            int NotImpl3();
            int NotImpl4();
            int NotImpl5();
            int NotImpl6();
            int NotImpl7();
            int NotImpl8();
            int NotImpl9();
            int NotImpl10();
            int NotImpl11();
            [PreserveSig]
            int GetProcessId(out uint pRetVal);
        }

        [ComImport, Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface ISimpleAudioVolume
        {
            [PreserveSig]
            int SetMasterVolume(float fLevel, ref Guid EventContext);
            [PreserveSig]
            int GetMasterVolume(out float pfLevel);
            [PreserveSig]
            int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, ref Guid EventContext);
            [PreserveSig]
            int GetMute([MarshalAs(UnmanagedType.Bool)] out bool pbMute);
        }
    }

    internal static class ForegroundWindowHelper
    {
        [StructLayout(LayoutKind.Sequential)]
        private struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct POINT
        {
            public int X;
            public int Y;
        }

        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool GetClientRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool ClientToScreen(IntPtr hWnd, ref POINT lpPoint);

        [DllImport("user32.dll")]
        private static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);

        public static void EnablePerMonitorDpi()
        {
            try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { }
        }

        public static Dictionary<string, object> Query()
        {
            var outMap = new Dictionary<string, object> { { "fgPid", 0 }, { "fgRect", null } };
            try
            {
                IntPtr hwnd = GetForegroundWindow();
                if (hwnd == IntPtr.Zero || IsIconic(hwnd)) return outMap;
                uint pid;
                GetWindowThreadProcessId(hwnd, out pid);
                outMap["fgPid"] = (int)pid;
                RECT rc;
                if (GetClientRect(hwnd, out rc))
                {
                    int w = rc.Right - rc.Left;
                    int h = rc.Bottom - rc.Top;
                    if (w >= 200 && h >= 120)
                    {
                        var pt = new POINT { X = rc.Left, Y = rc.Top };
                        if (ClientToScreen(hwnd, ref pt))
                        {
                            outMap["fgRect"] = new Dictionary<string, object>
                            {
                                { "x", pt.X },
                                { "y", pt.Y },
                                { "width", w },
                                { "height", h }
                            };
                        }
                    }
                }
            }
            catch { }
            return outMap;
        }
    }
}
