using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Mail;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;

namespace SritNbaServer
{
    public class Program
    {
        private static readonly object DbLock = new object();
        private static readonly object RateLock = new object();
        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 50 * 1024 * 1024 };

        private static string RootDir;
        private static string DataDir;
        private static string DbPath;
        private static string OutboxPath;
        private static string SessionSecret;
        private static bool AllowDevOutbox;
        private static bool PasswordRequired;
        private static Dictionary<string, object> Db;
        private static readonly Dictionary<string, List<DateTime>> RateBuckets = new Dictionary<string, List<DateTime>>();

        private static readonly string[] DefaultDepartments = new string[]
        {
            "Civil Engineering",
            "Electrical & Electronics Engineering",
            "Mechanical Engineering",
            "Electronics & Communication Engineering",
            "Computer Science & Engineering",
            "Computer Science & Engineering (AI & ML)",
            "Computer Science & Engineering (CAD)"
        };

        public static void Main(string[] args)
        {
            RootDir = ResolveRootDir();
            LoadDotEnv(Path.Combine(RootDir, ".env"));

            DataDir = Path.Combine(RootDir, "server", "data");
            Directory.CreateDirectory(DataDir);
            DbPath = Path.Combine(DataDir, "db.json");
            OutboxPath = Path.Combine(DataDir, "email_outbox.json");

            SessionSecret = Environment.GetEnvironmentVariable("SESSION_SECRET");
            if (string.IsNullOrEmpty(SessionSecret))
            {
                SessionSecret = GenerateRandomHex(32);
            }

            string allowOutboxEnv = Environment.GetEnvironmentVariable("ALLOW_DEV_OUTBOX");
            AllowDevOutbox = string.Equals(allowOutboxEnv, "true", StringComparison.OrdinalIgnoreCase);

            string pwdReqEnv = Environment.GetEnvironmentVariable("AUTH_PASSWORD_REQUIRED");
            PasswordRequired = string.Equals(pwdReqEnv, "true", StringComparison.OrdinalIgnoreCase);

            int port = 3847;
            string portEnv = Environment.GetEnvironmentVariable("PORT");
            int parsedPort;
            if (!string.IsNullOrEmpty(portEnv) && int.TryParse(portEnv, out parsedPort) && parsedPort > 0)
            {
                port = parsedPort;
            }

            InitDatabase();

            TcpListener v4 = new TcpListener(IPAddress.Loopback, port);
            v4.Start();
            TcpListener v6 = null;
            try
            {
                v6 = new TcpListener(IPAddress.IPv6Loopback, port);
                v6.Start();
            }
            catch { v6 = null; }

            Console.WriteLine("SRIT NBA 2024 Attainment Server listening on http://localhost:" + port + "/");
            Console.WriteLine("Root directory: " + RootDir);

            if (v6 != null)
            {
                ThreadPool.QueueUserWorkItem(delegate { AcceptLoop(v6); });
            }
            AcceptLoop(v4);
        }

        private static void AcceptLoop(TcpListener listener)
        {
            while (true)
            {
                try
                {
                    TcpClient client = listener.AcceptTcpClient();
                    ThreadPool.QueueUserWorkItem(delegate(object state)
                    {
                        HandleTcpClient((TcpClient)state);
                    }, client);
                }
                catch (Exception ex)
                {
                    Console.Error.WriteLine("Listener error: " + ex.Message);
                }
            }
        }

        private static void HandleTcpClient(TcpClient client)
        {
            using (client)
            {
                try
                {
                    client.ReceiveTimeout = 15000;
                    client.SendTimeout = 15000;
                    NetworkStream stream = client.GetStream();
                    SimpleRequest req = ParseHttpRequest(stream, client);
                    if (req == null) return;
                    SimpleResponse res = new SimpleResponse(stream);
                    SimpleContext ctx = new SimpleContext { Request = req, Response = res };
                    HandleRequest(ctx);
                }
                catch (Exception ex)
                {
                    Console.Error.WriteLine("Socket handling error: " + ex.Message);
                }
            }
        }

        private static SimpleRequest ParseHttpRequest(NetworkStream stream, TcpClient client)
        {
            List<byte> headerBuf = new List<byte>();
            byte[] one = new byte[4096];
            int headerEnd = -1;
            while (headerEnd < 0)
            {
                int read = stream.Read(one, 0, one.Length);
                if (read <= 0) return null;
                for (int i = 0; i < read; i++) headerBuf.Add(one[i]);
                if (headerBuf.Count > 65536) return null;
                byte[] arr = headerBuf.ToArray();
                for (int i = 0; i <= arr.Length - 4; i++)
                {
                    if (arr[i] == 13 && arr[i + 1] == 10 && arr[i + 2] == 13 && arr[i + 3] == 10)
                    {
                        headerEnd = i;
                        break;
                    }
                }
            }

            byte[] allBytes = headerBuf.ToArray();
            string headerText = Encoding.ASCII.GetString(allBytes, 0, headerEnd);
            string[] lines = headerText.Split(new string[] { "\r\n" }, StringSplitOptions.None);
            if (lines.Length == 0) return null;
            string[] reqLine = lines[0].Split(' ');
            if (reqLine.Length < 2) return null;

            var req = new SimpleRequest();
            req.HttpMethod = reqLine[0].ToUpperInvariant();
            string rawUrl = reqLine[1];
            int qIdx = rawUrl.IndexOf('?');
            req.AbsolutePath = qIdx >= 0 ? Uri.UnescapeDataString(rawUrl.Substring(0, qIdx)) : Uri.UnescapeDataString(rawUrl);
            string queryStr = qIdx >= 0 ? rawUrl.Substring(qIdx + 1) : "";
            req.Query = ParseQuery(queryStr);
            req.Authority = "localhost";

            var remoteEp = client.Client.RemoteEndPoint as IPEndPoint;
            req.RemoteIp = remoteEp != null ? remoteEp.Address.ToString() : "127.0.0.1";

            int contentLength = 0;
            for (int i = 1; i < lines.Length; i++)
            {
                int cIdx = lines[i].IndexOf(':');
                if (cIdx <= 0) continue;
                string hName = lines[i].Substring(0, cIdx).Trim().ToLowerInvariant();
                string hVal = lines[i].Substring(cIdx + 1).Trim();
                if (hName == "content-length") int.TryParse(hVal, out contentLength);
                else if (hName == "host") req.Authority = hVal;
                else if (hName == "cookie")
                {
                    foreach (string part in hVal.Split(';'))
                    {
                        int eq = part.IndexOf('=');
                        if (eq > 0)
                        {
                            string ck = part.Substring(0, eq).Trim();
                            string cv = part.Substring(eq + 1).Trim();
                            req.Cookies[ck] = cv;
                        }
                    }
                }
            }

            int bodyStart = headerEnd + 4;
            int alreadyRead = allBytes.Length - bodyStart;
            if (contentLength > 0)
            {
                byte[] bodyBytes = new byte[contentLength];
                int copied = Math.Min(alreadyRead, contentLength);
                if (copied > 0) Buffer.BlockCopy(allBytes, bodyStart, bodyBytes, 0, copied);
                int pos = copied;
                while (pos < contentLength)
                {
                    int r = stream.Read(bodyBytes, pos, contentLength - pos);
                    if (r <= 0) break;
                    pos += r;
                }
                req.BodyText = Encoding.UTF8.GetString(bodyBytes, 0, pos);
            }
            else
            {
                req.BodyText = "";
            }
            return req;
        }

        private static Dictionary<string, string> ParseQuery(string qs)
        {
            var dict = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            if (string.IsNullOrEmpty(qs)) return dict;
            foreach (string pair in qs.Split('&'))
            {
                if (string.IsNullOrEmpty(pair)) continue;
                int eq = pair.IndexOf('=');
                if (eq >= 0)
                {
                    string k = Uri.UnescapeDataString(pair.Substring(0, eq).Replace('+', ' '));
                    string v = Uri.UnescapeDataString(pair.Substring(eq + 1).Replace('+', ' '));
                    dict[k] = v;
                }
                else
                {
                    dict[Uri.UnescapeDataString(pair.Replace('+', ' '))] = "";
                }
            }
            return dict;
        }

        private class SimpleContext
        {
            public SimpleRequest Request;
            public SimpleResponse Response;
        }

        private class SimpleRequest
        {
            public string HttpMethod;
            public string AbsolutePath;
            public string Authority;
            public string RemoteIp;
            public string BodyText;
            public Dictionary<string, string> Query = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            public Dictionary<string, string> Cookies = new Dictionary<string, string>();
        }

        private class SimpleResponse
        {
            private readonly NetworkStream _stream;
            public int StatusCode = 200;
            public string ContentType = "application/octet-stream";
            public readonly List<KeyValuePair<string, string>> Headers = new List<KeyValuePair<string, string>>();
            private bool _sent = false;

            public SimpleResponse(NetworkStream stream)
            {
                _stream = stream;
            }

            public void AddHeader(string name, string val)
            {
                Headers.Add(new KeyValuePair<string, string>(name, val));
            }

            public void Send(byte[] body)
            {
                if (_sent) return;
                _sent = true;
                if (body == null) body = new byte[0];
                string statusText = StatusCode == 200 ? "OK" :
                                    StatusCode == 201 ? "Created" :
                                    StatusCode == 400 ? "Bad Request" :
                                    StatusCode == 401 ? "Unauthorized" :
                                    StatusCode == 403 ? "Forbidden" :
                                    StatusCode == 404 ? "Not Found" :
                                    StatusCode == 409 ? "Conflict" :
                                    StatusCode == 423 ? "Locked" :
                                    StatusCode == 429 ? "Too Many Requests" : "Internal Server Error";
                var sb = new StringBuilder();
                sb.Append("HTTP/1.1 ").Append(StatusCode).Append(" ").Append(statusText).Append("\r\n");
                sb.Append("Content-Type: ").Append(ContentType).Append("\r\n");
                sb.Append("Content-Length: ").Append(body.Length).Append("\r\n");
                sb.Append("Connection: close\r\n");
                foreach (var h in Headers)
                {
                    sb.Append(h.Key).Append(": ").Append(h.Value).Append("\r\n");
                }
                sb.Append("\r\n");
                byte[] headBytes = Encoding.ASCII.GetBytes(sb.ToString());
                _stream.Write(headBytes, 0, headBytes.Length);
                if (body.Length > 0) _stream.Write(body, 0, body.Length);
                _stream.Flush();
            }
        }

        private static string ResolveRootDir()
        {
            string cwd = Directory.GetCurrentDirectory();
            if (File.Exists(Path.Combine(cwd, "index.html"))) return cwd;
            string exeDir = AppDomain.CurrentDomain.BaseDirectory;
            DirectoryInfo dir = new DirectoryInfo(exeDir);
            while (dir != null)
            {
                if (File.Exists(Path.Combine(dir.FullName, "index.html"))) return dir.FullName;
                dir = dir.Parent;
            }
            return cwd;
        }

        private static void LoadDotEnv(string path)
        {
            if (!File.Exists(path)) return;
            foreach (string rawLine in File.ReadAllLines(path))
            {
                string line = rawLine.Trim();
                if (string.IsNullOrEmpty(line) || line.StartsWith("#")) continue;
                int idx = line.IndexOf('=');
                if (idx <= 0) continue;
                string key = line.Substring(0, idx).Trim();
                string val = line.Substring(idx + 1).Trim();
                if ((val.StartsWith("\"") && val.EndsWith("\"")) || (val.StartsWith("'") && val.EndsWith("'")))
                {
                    if (val.Length >= 2) val = val.Substring(1, val.Length - 2);
                }
                if (string.IsNullOrEmpty(Environment.GetEnvironmentVariable(key)))
                {
                    Environment.SetEnvironmentVariable(key, val);
                }
            }
        }

        private static void InitDatabase()
        {
            lock (DbLock)
            {
                if (File.Exists(DbPath))
                {
                    string raw = File.ReadAllText(DbPath, Encoding.UTF8);
                    Db = Json.Deserialize<Dictionary<string, object>>(raw);
                }
                if (Db == null)
                {
                    Db = new Dictionary<string, object>();
                }

                EnsureList("programs");
                EnsureList("batches");
                EnsureList("batch_settings");
                EnsureList("roles");
                EnsureList("users");
                EnsureList("auth_tokens");
                EnsureList("sessions");
                EnsureList("courses");
                EnsureList("course_submissions");
                EnsureList("surveys");
                EnsureList("overrides");
                EnsureList("program_custom_rows");
                EnsureList("program_custom_cols");
                EnsureList("cell_notes");
                EnsureList("criterion8_items");
                EnsureList("audit_log");

                SeedDefaultRoles();
                SeedProgramsAndBatches();
                SeedAdminUser();
                SaveDb();
            }
        }

        private static ArrayList EnsureList(string key)
        {
            if (!Db.ContainsKey(key) || !(Db[key] is ArrayList))
            {
                Db[key] = new ArrayList();
            }
            return (ArrayList)Db[key];
        }

        private static ArrayList GetList(string key)
        {
            return EnsureList(key);
        }

        private static void SaveDb()
        {
            string json = Json.Serialize(Db);
            string tmp = DbPath + ".tmp";
            File.WriteAllText(tmp, json, Encoding.UTF8);
            if (File.Exists(DbPath)) File.Delete(DbPath);
            File.Move(tmp, DbPath);
        }

        private static void SeedProgramsAndBatches()
        {
            var programs = GetList("programs");
            if (programs.Count == 0)
            {
                string[] codes = { "BTECH-CIV", "BTECH-EEE", "BTECH-MECH", "BTECH-ECE", "BTECH-CSE", "BTECH-AIML", "BTECH-CAD" };
                for (int i = 0; i < DefaultDepartments.Length; i++)
                {
                    var p = new Dictionary<string, object>();
                    p["id"] = "prog-" + codes[i].ToLower();
                    p["code"] = codes[i];
                    p["name"] = "B.Tech in " + DefaultDepartments[i];
                    p["department"] = DefaultDepartments[i];
                    p["degree"] = "B.Tech";
                    p["psos"] = new ArrayList
                    {
                        new Dictionary<string, object> { { "id", "PSO1" }, { "title", "Domain Analysis & Modeling in " + DefaultDepartments[i] } },
                        new Dictionary<string, object> { { "id", "PSO2" }, { "title", "Sustainable & Ethical Engineering Design in " + DefaultDepartments[i] } }
                    };
                    programs.Add(p);
                }
            }

            var batches = GetList("batches");
            var settingsList = GetList("batch_settings");
            var courses = GetList("courses");
            var surveys = GetList("surveys");

            if (batches.Count == 0)
            {
                string[] batchLabels = { "2022-26", "2023-27", "2024-28" };
                foreach (Dictionary<string, object> prog in programs)
                {
                    string progId = Str(prog["id"]);
                    string dept = Str(prog["department"]);
                    for (int b = 0; b < batchLabels.Length; b++)
                    {
                        string batchId = progId + "-" + batchLabels[b];
                        var batch = new Dictionary<string, object>();
                        batch["id"] = batchId;
                        batch["program_id"] = progId;
                        batch["label"] = batchLabels[b];
                        batch["cay"] = "2025-26";
                        batch["locked"] = false;
                        batch["locked_by"] = null;
                        batch["locked_at"] = null;
                        batches.Add(batch);

                        var bs = new Dictionary<string, object>();
                        bs["batch_id"] = batchId;
                        bs["cie_weight"] = 0.30;
                        bs["see_weight"] = 0.70;
                        bs["direct_weight"] = 0.80;
                        bs["indirect_weight"] = 0.20;
                        bs["co_level3_min_pct"] = 70.0;
                        bs["co_level2_min_pct"] = 60.0;
                        bs["co_level1_min_pct"] = 50.0;
                        bs["co_target"] = 2.0;
                        bs["po_target"] = 2.0;
                        bs["averaging_mode"] = "simple";
                        settingsList.Add(bs);

                        if (b == 0 || b == 1)
                        {
                            SeedDefaultCoursesForBatch(courses, progId, batchId, dept);
                            SeedDefaultSurveysForBatch(surveys, progId, batchId);
                        }
                    }
                }
            }
            if (GetList("course_submissions").Count == 0)
            {
                SeedSampleBatchWalkthrough("prog-btech-eee", "prog-btech-eee-2022-26", null, "Sample Faculty (Batch 2022-26)");
                SeedSampleBatchWalkthrough("prog-btech-cse", "prog-btech-cse-2022-26", null, "Sample Faculty (Batch 2022-26)");
            }
        }

        private static void SeedDefaultCoursesForBatch(ArrayList courses, string progId, string batchId, string dept)
        {
            string prefix = dept.Contains("Electrical") ? "23EEE" :
                            dept.Contains("Civil") ? "23CIV" :
                            dept.Contains("Mechanical") ? "23MEC" :
                            dept.Contains("Electronics") ? "23ECE" :
                            dept.Contains("AI & ML") ? "23CSM" :
                            dept.Contains("CAD") ? "23CSD" : "23CSE";

            string[,] defs = new string[,]
            {
                { "III", prefix + "301", "Core Engineering Fundamentals", "3" },
                { "IV",  prefix + "402", "Systems Modeling & Analysis", "3" },
                { "V",   dept.Contains("Electrical") ? "23EEE503" : prefix + "503", dept.Contains("Electrical") ? "Power Systems-II" : "Applied Engineering Design", "3" },
                { "VI",  prefix + "604", "Design & Modern Engineering Tools Lab", "2" }
            };

            for (int i = 0; i < defs.GetLength(0); i++)
            {
                var c = new Dictionary<string, object>();
                c["id"] = batchId + "-" + defs[i, 1];
                c["program_id"] = progId;
                c["batch_id"] = batchId;
                c["semester"] = defs[i, 0];
                c["code"] = defs[i, 1];
                c["title"] = defs[i, 2];
                c["credits"] = Convert.ToDouble(defs[i, 3]);
                c["faculty_id"] = null;
                c["faculty_email"] = null;
                courses.Add(c);
            }
        }

        private static void SeedDefaultSurveysForBatch(ArrayList surveys, string progId, string batchId)
        {
            string[,] defs = new string[,]
            {
                { "Graduate Exit Survey", "graduate_exit", "124" },
                { "Alumni Survey", "alumni", "46" },
                { "Employer Survey", "employer", "18" }
            };
            double[,] sampleScores = new double[,]
            {
                { 2.55, 2.42, 2.38, 2.15, 2.60, 2.25, 1.88, 2.40, 2.48, 1.92, 2.35, 2.44, 2.30 },
                { 2.48, 2.36, 2.30, 2.10, 2.52, 2.18, 1.85, 2.35, 2.40, 1.88, 2.28, 2.38, 2.25 },
                { 2.40, 2.30, 2.24, 2.05, 2.46, 2.12, 1.80, 2.28, 2.32, 1.82, 2.20, 2.32, 2.18 }
            };
            string[] cols = { "PO1", "PO2", "PO3", "PO4", "PO5", "PO6", "PO7", "PO8", "PO9", "PO10", "PO11", "PSO1", "PSO2" };

            for (int i = 0; i < defs.GetLength(0); i++)
            {
                var scores = new Dictionary<string, object>();
                for (int c = 0; c < cols.Length; c++)
                {
                    scores[cols[c]] = sampleScores[i, c];
                }
                var sv = new Dictionary<string, object>();
                sv["id"] = batchId + "-srv-" + (i + 1);
                sv["batch_id"] = batchId;
                sv["program_id"] = progId;
                sv["name"] = defs[i, 0];
                sv["survey_type"] = defs[i, 1];
                sv["respondents"] = Convert.ToInt32(defs[i, 2]);
                sv["scale_max"] = 3;
                sv["scores"] = scores;
                surveys.Add(sv);
            }
        }

        private static void SeedSampleBatchWalkthrough(string progId, string batchId, string facultyEmail, string facultyName)
        {
            var courses = GetList("courses");
            var submissions = GetList("course_submissions");
            var batchCourses = new List<Dictionary<string, object>>();
            foreach (Dictionary<string, object> c in courses)
            {
                if (Str(c["batch_id"]) == batchId) batchCourses.Add(c);
            }
            if (batchCourses.Count == 0) return;

            // Realistic sample CO & PO/PSO attainments across 4 courses (with PO7 & PO10 intentionally < 2.00 to showcase Gap & Criterion 8.1.2)
            double[][] coursePoSamples = new double[][]
            {
                new double[] { 2.45, 2.30, 2.15, 0.00, 2.20, 2.10, 1.75, 2.15, 2.25, 1.80, 2.10, 2.35, 2.18 },
                new double[] { 2.32, 2.24, 2.10, 2.08, 2.40, 0.00, 0.00, 2.20, 2.15, 1.72, 2.05, 2.28, 2.12 },
                new double[] { 2.28, 2.18, 2.05, 1.98, 2.35, 2.05, 1.82, 2.25, 2.30, 1.85, 2.12, 2.30, 2.15 },
                new double[] { 2.50, 2.35, 2.22, 2.12, 2.55, 2.15, 1.88, 2.32, 2.42, 1.90, 2.24, 2.40, 2.26 }
            };
            string[] cols = { "PO1", "PO2", "PO3", "PO4", "PO5", "PO6", "PO7", "PO8", "PO9", "PO10", "PO11", "PSO1", "PSO2" };

            for (int i = 0; i < batchCourses.Count; i++)
            {
                var c = batchCourses[i];
                string courseId = Str(c["id"]);
                bool alreadyHas = false;
                foreach (Dictionary<string, object> s in submissions)
                {
                    if (Str(s["batch_id"]) == batchId && Str(s["course_id"]) == courseId && BoolVal(s["is_active"]))
                    {
                        alreadyHas = true;
                        break;
                    }
                }
                if (alreadyHas) continue;

                c["faculty_email"] = facultyEmail;

                var coResults = new ArrayList
                {
                    new Dictionary<string, object> { { "co_code", "CO1" }, { "statement", "Apply fundamental principles to model core engineering problems." }, { "bloom", "L3" }, { "cie_level", 3 }, { "see_level", 2 }, { "direct_level", 2.30 }, { "indirect_level", 2.45 }, { "overall_level", 2.33 }, { "target", 2.0 }, { "gap", -0.33 }, { "attained", true } },
                    new Dictionary<string, object> { { "co_code", "CO2" }, { "statement", "Analyze system performance and transient behavior." }, { "bloom", "L4" }, { "cie_level", 2 }, { "see_level", 2 }, { "direct_level", 2.00 }, { "indirect_level", 2.30 }, { "overall_level", 2.06 }, { "target", 2.0 }, { "gap", -0.06 }, { "attained", true } },
                    new Dictionary<string, object> { { "co_code", "CO3" }, { "statement", "Design and simulate sustainable solutions using modern engineering tools." }, { "bloom", "L5" }, { "cie_level", 2 }, { "see_level", 1 }, { "direct_level", 1.30 }, { "indirect_level", 2.20 }, { "overall_level", 1.48 }, { "target", 2.0 }, { "gap", 0.52 }, { "attained", false } },
                    new Dictionary<string, object> { { "co_code", "CO4" }, { "statement", "Communicate technical findings and follow ethical & safety standards." }, { "bloom", "L5" }, { "cie_level", 2 }, { "see_level", 2 }, { "direct_level", 2.00 }, { "indirect_level", 2.15 }, { "overall_level", 2.03 }, { "target", 2.0 }, { "gap", -0.03 }, { "attained", true } }
                };

                double[] poVals = coursePoSamples[i % coursePoSamples.Length];
                var poPsoResults = new ArrayList();
                var mapMat = new Dictionary<string, object>();
                var co1Map = new Dictionary<string, object>();
                var co2Map = new Dictionary<string, object>();
                var co3Map = new Dictionary<string, object>();
                var co4Map = new Dictionary<string, object>();

                for (int k = 0; k < cols.Length; k++)
                {
                    if (poVals[k] <= 0) continue;
                    string colId = cols[k];
                    poPsoResults.Add(new Dictionary<string, object>
                    {
                        { "outcome_code", colId },
                        { "outcome_type", colId.StartsWith("PSO") ? "PSO" : "PO" },
                        { "mapping_avg", 2.25 },
                        { "direct_val", poVals[k] },
                        { "indirect_val", 2.30 },
                        { "overall_val", poVals[k] }
                    });
                    co1Map[colId] = k < 4 ? 3 : 2;
                    co2Map[colId] = k < 6 ? 2 : 1;
                    co3Map[colId] = k >= 4 ? 3 : 2;
                    co4Map[colId] = k >= 6 ? 3 : 1;
                }
                mapMat["CO1"] = co1Map;
                mapMat["CO2"] = co2Map;
                mapMat["CO3"] = co3Map;
                mapMat["CO4"] = co4Map;

                submissions.Add(new Dictionary<string, object>
                {
                    { "id", "sub-sample-" + courseId },
                    { "batch_id", batchId },
                    { "program_id", progId },
                    { "course_id", courseId },
                    { "semester", c["semester"] },
                    { "course_code", c["code"] },
                    { "course_title", c["title"] },
                    { "credits", c["credits"] },
                    { "version", 1 },
                    { "is_active", true },
                    { "consent_given", true },
                    { "consent_text", "I consent to storing the overall attainment results of this course for this batch in the program database." },
                    { "consent_timestamp", NowIso() },
                    { "consent_user_id", "usr-fac-sample" },
                    { "created_by", "usr-fac-sample" },
                    { "faculty_name", facultyName },
                    { "faculty_email", facultyEmail },
                    { "submitted_at", NowIso() },
                    { "formula_version", "NBA-2024-UG-T1-v1" },
                    { "settings_snapshot", new Dictionary<string, object> { { "cieWeight", 30 }, { "seeWeight", 70 }, { "directWeight", 80 }, { "indirectWeight", 20 }, { "mappingMatrix", mapMat } } },
                    { "co_results", coResults },
                    { "po_pso_results", poPsoResults }
                });
            }
        }

        private static void SeedDefaultRoles()
        {
            var roles = GetList("roles");
            if (roles.Count > 0) return;
            roles.Add(new Dictionary<string, object>
            {
                { "id", "role-faculty" },
                { "name", "Faculty" },
                { "permission_level", "Faculty" },
                { "description", "Course Studio inputs, submit own courses, view own submissions (Default role)" },
                { "is_system", true },
                { "created_at", NowIso() }
            });
            roles.Add(new Dictionary<string, object>
            {
                { "id", "role-hod" },
                { "name", "HOD/Coordinator" },
                { "permission_level", "HOD/Coordinator" },
                { "description", "Department courses, Criterion 3 (3.8.1-3.8.3), Criterion 8, Lock batch, Export" },
                { "is_system", true },
                { "created_at", NowIso() }
            });
            roles.Add(new Dictionary<string, object>
            {
                { "id", "role-admin" },
                { "name", "Admin" },
                { "permission_level", "Admin" },
                { "description", "Full privileges: all departments, Rubrics & PO/WK frameworks, User & Role management, Audit log" },
                { "is_system", true },
                { "created_at", NowIso() }
            });
        }

        private static string GetEffectiveRole(Dictionary<string, object> user)
        {
            if (user == null) return "Faculty";
            string roleName = Str(user["role"]);
            if (roleName == "Admin" || roleName == "HOD/Coordinator" || roleName == "Faculty") return roleName;
            var r = FindByField(GetList("roles"), "name", roleName);
            if (r != null)
            {
                string perm = Str(r["permission_level"]);
                if (perm == "Admin" || perm == "HOD/Coordinator" || perm == "Faculty") return perm;
            }
            return "Faculty";
        }

        private static void SeedAdminUser()
        {
            var users = GetList("users");
            string adminEmail = "vijayabhaskarm.cse@srit.ac.in";
            Dictionary<string, object> existing = FindByField(users, "email", adminEmail);

            if (!PasswordRequired)
            {
                // Initial passwordless mode across all 3 roles (Admin, HOD/Coordinator, Faculty)
                if (existing == null)
                {
                    users.Add(new Dictionary<string, object>
                    {
                        { "id", "usr-admin-seed" },
                        { "email", adminEmail },
                        { "password_hash", "" },
                        { "name", "Dr. Vijayabhaskar M (Admin)" },
                        { "role", "Admin" },
                        { "department", "Computer Science & Engineering" },
                        { "program_id", "prog-btech-cse" },
                        { "approved", true },
                        { "active", true },
                        { "email_verified", true },
                        { "must_change_password", false },
                        { "created_at", NowIso() },
                        { "updated_at", NowIso() }
                    });
                    AddAuditLog("usr-admin-seed", adminEmail, "Admin", "ADMIN_SEEDED_PASSWORDLESS", "user", "usr-admin-seed", new Dictionary<string, object>());
                }
                SeedDefaultRoleUser(users, "usr-hod-eee", "hod.eee@srit.ac.in", "Dr. K. Rajendra Prasad (HOD - EEE)", "HOD/Coordinator", "Electrical & Electronics Engineering", "prog-btech-eee");
                SeedDefaultRoleUser(users, "usr-fac-eee", "faculty.eee@srit.ac.in", "Prof. M. Suresh Babu (Faculty - EEE)", "Faculty", "Electrical & Electronics Engineering", "prog-btech-eee");
                SeedDefaultRoleUser(users, "usr-hod-cse", "hod.cse@srit.ac.in", "Dr. Sunita K. Verma (HOD - CSE)", "HOD/Coordinator", "Computer Science & Engineering", "prog-btech-cse");
                SeedDefaultRoleUser(users, "usr-fac-cse", "faculty.cse@srit.ac.in", "Prof. Ananya Rao (Faculty - CSE)", "Faculty", "Computer Science & Engineering", "prog-btech-cse");
                return;
            }

            string seedPwd = Environment.GetEnvironmentVariable("ADMIN_SEED_PASSWORD");
            bool forceChange = !string.Equals(Environment.GetEnvironmentVariable("ADMIN_FORCE_PASSWORD_CHANGE"), "false", StringComparison.OrdinalIgnoreCase);

            if (existing == null)
            {
                if (string.IsNullOrEmpty(seedPwd))
                {
                    Console.WriteLine("[WARN] ADMIN_SEED_PASSWORD is not set. Admin user " + adminEmail + " was NOT seeded.");
                }
                else
                {
                    var admin = new Dictionary<string, object>();
                    admin["id"] = "usr-admin-seed";
                    admin["email"] = adminEmail;
                    admin["password_hash"] = HashPassword(seedPwd);
                    admin["name"] = "Dr. Vijayabhaskar M (Admin)";
                    admin["role"] = "Admin";
                    admin["department"] = "Computer Science & Engineering";
                    admin["program_id"] = "prog-btech-cse";
                    admin["approved"] = true;
                    admin["active"] = true;
                    admin["email_verified"] = true;
                    admin["must_change_password"] = forceChange;
                    admin["created_at"] = NowIso();
                    admin["updated_at"] = NowIso();
                    users.Add(admin);

                    AddAuditLog(Str(admin["id"]), adminEmail, "Admin", "ADMIN_SEEDED", "user", Str(admin["id"]), new Dictionary<string, object> { { "must_change_password", forceChange } });
                    Console.WriteLine("Seeded initial Admin (" + adminEmail + "), must_change_password=" + forceChange);
                }
            }
            else if (string.IsNullOrEmpty(Str(existing["password_hash"])) && !string.IsNullOrEmpty(seedPwd))
            {
                existing["password_hash"] = HashPassword(seedPwd);
                existing["must_change_password"] = forceChange;
                existing["updated_at"] = NowIso();
            }
            // In strict login mode, only Admin (vijayabhaskarm.cse@srit.ac.in) is seeded;
            // all other User IDs, passwords, and roles are decided & created by Admin.
        }

        private static void SeedDefaultRoleUser(ArrayList users, string id, string email, string name, string role, string dept, string progId)
        {
            if (FindByField(users, "email", email) != null) return;
            users.Add(new Dictionary<string, object>
            {
                { "id", id },
                { "email", email },
                { "password_hash", "" },
                { "name", name },
                { "role", role },
                { "department", dept },
                { "program_id", progId },
                { "approved", true },
                { "active", true },
                { "email_verified", true },
                { "must_change_password", false },
                { "created_at", NowIso() },
                { "updated_at", NowIso() }
            });
        }

        // --------------------------------------------------------------------
        // HTTP Request Routing
        // --------------------------------------------------------------------

        private static void HandleRequest(SimpleContext ctx)
        {
            SimpleRequest req = ctx.Request;
            SimpleResponse res = ctx.Response;
            try
            {
                string path = req.AbsolutePath;
                if (path.StartsWith("/api/"))
                {
                    res.AddHeader("Cache-Control", "no-store, max-age=0");
                    res.AddHeader("X-Content-Type-Options", "nosniff");
                    HandleApi(ctx, path);
                }
                else
                {
                    ServeStaticFile(ctx, path);
                }
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("Request error (" + req.AbsolutePath + "): " + ex.ToString());
                try
                {
                    SendJson(res, 500, new Dictionary<string, object> { { "error", "Internal server error" } });
                }
                catch { }
            }
        }

        private static void HandleApi(SimpleContext ctx, string path)
        {
            SimpleRequest req = ctx.Request;
            SimpleResponse res = ctx.Response;
            string method = req.HttpMethod.ToUpperInvariant();
            string ip = req.RemoteIp ?? "127.0.0.1";

            // Public Auth Routes
            if (path == "/api/health" && method == "GET")
            {
                SendJson(res, 200, new Dictionary<string, object> { { "ok", true }, { "service", "srit-nba-2024" } });
                return;
            }
            if (path == "/api/auth/signup" && method == "POST") { ApiSignup(req, res, ip); return; }
            if (path == "/api/auth/verify-email" && method == "POST") { ApiVerifyEmail(req, res); return; }
            if (path == "/api/auth/login" && method == "POST") { ApiLogin(req, res, ip); return; }
            if (path == "/api/auth/switch-role" && method == "POST") { ApiSwitchRole(req, res, ip); return; }
            if (path == "/api/auth/logout" && method == "POST") { ApiLogout(req, res); return; }
            if (path == "/api/auth/forgot-password" && method == "POST") { ApiForgotPassword(req, res, ip); return; }
            if (path == "/api/auth/reset-password" && method == "POST") { ApiResetPassword(req, res, ip); return; }
            if (path == "/api/auth/me" && method == "GET") { ApiMe(req, res); return; }
            if (path == "/api/dev/outbox" && method == "GET") { ApiDevOutbox(req, res); return; }

            // Require authenticated session for all other API endpoints
            Dictionary<string, object> user = AuthenticateRequest(req);
            if (user == null)
            {
                SendJson(res, 401, new Dictionary<string, object> { { "error", "Authentication required" } });
                return;
            }
            if (!BoolVal(user["active"]))
            {
                SendJson(res, 403, new Dictionary<string, object> { { "error", "Account has been deactivated by Admin." } });
                return;
            }
            if (!BoolVal(user["approved"]))
            {
                SendJson(res, 403, new Dictionary<string, object> { { "error", "Account is awaiting Admin approval." } });
                return;
            }

            if (path == "/api/auth/change-password" && method == "POST")
            {
                ApiChangePassword(req, res, user);
                return;
            }

            // Enforce forced password change on first login
            if (BoolVal(user["must_change_password"]))
            {
                SendJson(res, 403, new Dictionary<string, object> {
                    { "error", "Password change required on first login." },
                    { "code", "MUST_CHANGE_PASSWORD" }
                });
                return;
            }

            string role = GetEffectiveRole(user);
            string userProgId = Str(user["program_id"]);

            if (path == "/api/context" && method == "GET") { ApiContext(res, user); return; }

            // Course submissions (Faculty, HOD, Admin)
            if (path == "/api/submissions" && method == "GET") { ApiGetSubmissions(req, res, user); return; }
            if (path == "/api/submissions" && method == "POST") { ApiCreateSubmission(req, res, user); return; }
            if (path.StartsWith("/api/submissions/") && method == "DELETE")
            {
                if (role != "Admin") { SendForbidden(res, "Only Admin can delete submissions."); return; }
                string subId = path.Substring("/api/submissions/".Length);
                ApiDeleteSubmission(res, user, subId);
                return;
            }

            // Batch status board & lock/unlock & reminders
            if (path.StartsWith("/api/batches/") && path.EndsWith("/status") && method == "GET")
            {
                string batchId = path.Substring("/api/batches/".Length, path.Length - "/api/batches/".Length - "/status".Length);
                ApiBatchStatus(res, user, batchId);
                return;
            }
            if (path.StartsWith("/api/batches/") && path.EndsWith("/remind") && method == "POST")
            {
                if (role != "Admin" && role != "HOD/Coordinator") { SendForbidden(res, "Only HOD/Coordinator or Admin can send reminders."); return; }
                string batchId = path.Substring("/api/batches/".Length, path.Length - "/api/batches/".Length - "/remind".Length);
                ApiBatchRemind(req, res, user, batchId);
                return;
            }
            if (path.StartsWith("/api/batches/") && path.EndsWith("/lock") && method == "POST")
            {
                if (role != "Admin" && role != "HOD/Coordinator") { SendForbidden(res, "Only HOD/Coordinator or Admin can lock batch data."); return; }
                string batchId = path.Substring("/api/batches/".Length, path.Length - "/api/batches/".Length - "/lock".Length);
                ApiBatchLock(res, user, batchId, true);
                return;
            }
            if (path.StartsWith("/api/batches/") && path.EndsWith("/unlock") && method == "POST")
            {
                if (role != "Admin") { SendForbidden(res, "Only Admin can unlock a locked batch."); return; }
                string batchId = path.Substring("/api/batches/".Length, path.Length - "/api/batches/".Length - "/unlock".Length);
                ApiBatchLock(res, user, batchId, false);
                return;
            }
            if (path == "/api/batches" && method == "POST")
            {
                if (role != "Admin" && role != "HOD/Coordinator") { SendForbidden(res, "Only Admin or HOD can create batches."); return; }
                ApiCreateBatch(req, res, user);
                return;
            }
            if (path == "/api/courses" && method == "POST")
            {
                if (role != "Admin" && role != "HOD/Coordinator") { SendForbidden(res, "Only Admin or HOD can add curriculum courses."); return; }
                ApiCreateCourse(req, res, user);
                return;
            }

            // Program Attainment & Settings & Surveys & Overrides & Criterion 8 (HOD scoped to own program, Admin all)
            if (path == "/api/program-attainment" && method == "GET")
            {
                if (role != "Admin" && role != "HOD/Coordinator") { SendForbidden(res, "Program roll-up is restricted to HOD/Coordinator and Admin."); return; }
                ApiGetProgramAttainment(req, res, user);
                return;
            }
            if (path == "/api/batch-settings" && method == "PUT")
            {
                if (role != "Admin" && role != "HOD/Coordinator") { SendForbidden(res, "Only HOD/Coordinator or Admin can update batch settings."); return; }
                ApiUpdateBatchSettings(req, res, user);
                return;
            }
            if (path == "/api/overrides" && method == "POST")
            {
                if (role != "Admin" && role != "HOD/Coordinator") { SendForbidden(res, "Only HOD/Coordinator or Admin can override table cells."); return; }
                ApiSaveOverride(req, res, user);
                return;
            }
            if (path == "/api/overrides/reset" && method == "POST")
            {
                if (role != "Admin" && role != "HOD/Coordinator") { SendForbidden(res, "Only HOD/Coordinator or Admin can reset overrides."); return; }
                ApiResetOverride(req, res, user);
                return;
            }
            if (path == "/api/cell-notes" && method == "PUT")
            {
                if (role != "Admin" && role != "HOD/Coordinator") { SendForbidden(res, "Only HOD/Coordinator or Admin can save cell notes."); return; }
                ApiSaveCellNote(req, res, user);
                return;
            }
            if (path == "/api/program-structure" && method == "POST")
            {
                if (role != "Admin" && role != "HOD/Coordinator") { SendForbidden(res, "Only HOD/Coordinator or Admin can modify rows/columns."); return; }
                ApiModifyProgramStructure(req, res, user);
                return;
            }
            if (path == "/api/surveys" && method == "POST")
            {
                if (role != "Admin" && role != "HOD/Coordinator") { SendForbidden(res, "Only HOD/Coordinator or Admin can manage surveys."); return; }
                ApiSaveSurvey(req, res, user);
                return;
            }
            if (path.StartsWith("/api/surveys/") && method == "DELETE")
            {
                if (role != "Admin" && role != "HOD/Coordinator") { SendForbidden(res, "Only HOD/Coordinator or Admin can delete surveys."); return; }
                string srvId = path.Substring("/api/surveys/".Length);
                ApiDeleteSurvey(res, user, srvId);
                return;
            }
            if (path == "/api/criterion8" && method == "GET")
            {
                if (role != "Admin" && role != "HOD/Coordinator") { SendForbidden(res, "Criterion 8 is restricted to HOD/Coordinator and Admin."); return; }
                ApiGetCriterion8(req, res, user);
                return;
            }
            if (path == "/api/criterion8" && method == "PUT")
            {
                if (role != "Admin" && role != "HOD/Coordinator") { SendForbidden(res, "Criterion 8 editing is restricted to HOD/Coordinator and Admin."); return; }
                ApiSaveCriterion8(req, res, user);
                return;
            }
            if (path == "/api/seed-sample" && method == "POST")
            {
                if (role != "Admin" && role != "HOD/Coordinator") { SendForbidden(res, "Only HOD/Coordinator or Admin can load sample batch data."); return; }
                ApiSeedSample(req, res, user);
                return;
            }

            // Admin-only routes
            if (path == "/api/admin/users" && method == "GET")
            {
                if (role != "Admin") { SendForbidden(res, "User Management is restricted to Admin."); return; }
                ApiAdminListUsers(res);
                return;
            }
            if (path == "/api/admin/users" && method == "POST")
            {
                if (role != "Admin") { SendForbidden(res, "Only Admin can create user accounts."); return; }
                ApiAdminCreateUser(req, res, user);
                return;
            }
            if (path.StartsWith("/api/admin/users/") && path.EndsWith("/password") && method == "POST")
            {
                if (role != "Admin") { SendForbidden(res, "Only Admin can set or reset user passwords."); return; }
                string targetUserId = path.Substring("/api/admin/users/".Length, path.Length - "/api/admin/users/".Length - "/password".Length);
                ApiAdminSetUserPassword(req, res, user, targetUserId);
                return;
            }
            if (path.StartsWith("/api/admin/users/") && method == "PATCH")
            {
                if (role != "Admin") { SendForbidden(res, "Only Admin can modify user roles or approvals."); return; }
                string targetUserId = path.Substring("/api/admin/users/".Length);
                ApiAdminUpdateUser(req, res, user, targetUserId);
                return;
            }
            if (path == "/api/admin/roles" && method == "GET")
            {
                if (role != "Admin") { SendForbidden(res, "Role Management is restricted to Admin."); return; }
                SendJson(res, 200, new Dictionary<string, object> { { "roles", GetList("roles") } });
                return;
            }
            if (path == "/api/admin/roles" && method == "POST")
            {
                if (role != "Admin") { SendForbidden(res, "Only Admin can create roles."); return; }
                ApiAdminCreateRole(req, res, user);
                return;
            }
            if (path == "/api/admin/roles/password" && method == "POST")
            {
                if (role != "Admin") { SendForbidden(res, "Only Admin can set passwords for roles."); return; }
                ApiAdminSetRolePassword(req, res, user);
                return;
            }
            if (path == "/api/admin/audit-log" && method == "GET")
            {
                if (role != "Admin") { SendForbidden(res, "Audit log is restricted to Admin."); return; }
                ApiAdminAuditLog(res);
                return;
            }
            if (path == "/api/admin/programs" && method == "POST")
            {
                if (role != "Admin") { SendForbidden(res, "Only Admin can manage global programs."); return; }
                ApiAdminCreateProgram(req, res, user);
                return;
            }

            SendJson(res, 404, new Dictionary<string, object> { { "error", "Endpoint not found" } });
        }

        // --------------------------------------------------------------------
        // Auth Endpoints
        // --------------------------------------------------------------------

        private static void ApiSignup(SimpleRequest req, SimpleResponse res, string ip)
        {
            if (IsRateLimited("signup:" + ip, 10, 15))
            {
                SendJson(res, 429, new Dictionary<string, object> { { "error", "Too many signup attempts. Try again later." } });
                return;
            }

            var body = ReadJsonBody(req);
            string email = Str(GetProp(body, "email")).Trim().ToLowerInvariant();
            string password = Str(GetProp(body, "password"));
            string name = Str(GetProp(body, "name")).Trim();
            string department = Str(GetProp(body, "department")).Trim();

            if (!IsValidSritEmail(email))
            {
                SendJson(res, 400, new Dictionary<string, object> { { "error", "Only @srit.ac.in email addresses are permitted." } });
                return;
            }
            if (string.IsNullOrEmpty(name) || name.Length < 2)
            {
                SendJson(res, 400, new Dictionary<string, object> { { "error", "Full name is required." } });
                return;
            }
            if (PasswordRequired && password.Length < 8)
            {
                SendJson(res, 400, new Dictionary<string, object> { { "error", "Password must be at least 8 characters." } });
                return;
            }
            if (!PasswordRequired && !string.IsNullOrEmpty(password) && password.Length < 8)
            {
                SendJson(res, 400, new Dictionary<string, object> { { "error", "Password (if provided) must be at least 8 characters." } });
                return;
            }

            string verifyToken = GenerateRandomHex(24);
            lock (DbLock)
            {
                var users = GetList("users");
                if (FindByField(users, "email", email) != null)
                {
                    SendJson(res, 409, new Dictionary<string, object> { { "error", "An account with this @srit.ac.in email already exists." } });
                    return;
                }

                var programs = GetList("programs");
                var matchedProg = FindByField(programs, "department", department);
                string progId = matchedProg != null ? Str(matchedProg["id"]) : null;

                var user = new Dictionary<string, object>();
                user["id"] = "usr-" + GenerateRandomHex(8);
                user["email"] = email;
                user["password_hash"] = string.IsNullOrEmpty(password) ? "" : HashPassword(password);
                user["name"] = name;
                user["role"] = "Faculty"; // Default role for every new sign-up
                user["department"] = string.IsNullOrEmpty(department) ? "Computer Science & Engineering" : department;
                user["program_id"] = progId;
                user["approved"] = false; // Must be approved by Admin
                user["active"] = true;
                user["email_verified"] = false;
                user["must_change_password"] = false;
                user["created_at"] = NowIso();
                user["updated_at"] = NowIso();
                users.Add(user);

                var tokens = GetList("auth_tokens");
                var tok = new Dictionary<string, object>();
                tok["id"] = "tok-" + GenerateRandomHex(8);
                tok["user_id"] = user["id"];
                tok["token_hash"] = Sha256Hex(verifyToken);
                tok["purpose"] = "verify_email";
                tok["expires_at"] = DateTime.UtcNow.AddHours(24).ToString("o");
                tok["used_at"] = null;
                tokens.Add(tok);

                AddAuditLog(Str(user["id"]), email, "Faculty", "USER_SIGNUP", "user", Str(user["id"]), new Dictionary<string, object> { { "department", user["department"] } });
                SaveDb();
            }

            string baseUrl = GetBaseUrl(req);
            string verifyUrl = baseUrl + "/?verify_token=" + verifyToken;
            DispatchEmail(email, "Verify your SRIT NBA Studio account",
                "Hello " + name + ",\n\nPlease verify your @srit.ac.in email before logging in:\nVerification Link: " + verifyUrl + "\nVerification Token: " + verifyToken + "\n\nAfter verification, an Admin will approve your Faculty account.");

            SendJson(res, 201, new Dictionary<string, object> {
                { "ok", true },
                { "message", "Account created with default role Faculty. Check your @srit.ac.in email to verify before first login (Admin approval is also required)." }
            });
        }

        private static void ApiVerifyEmail(SimpleRequest req, SimpleResponse res)
        {
            var body = ReadJsonBody(req);
            string token = Str(GetProp(body, "token")).Trim();
            if (string.IsNullOrEmpty(token))
            {
                SendJson(res, 400, new Dictionary<string, object> { { "error", "Verification token is required." } });
                return;
            }
            string hash = Sha256Hex(token);

            lock (DbLock)
            {
                var tokens = GetList("auth_tokens");
                Dictionary<string, object> matched = null;
                foreach (Dictionary<string, object> t in tokens)
                {
                    if (Str(t["purpose"]) == "verify_email" && Str(t["token_hash"]) == hash && t["used_at"] == null)
                    {
                        DateTime exp = DateTime.Parse(Str(t["expires_at"])).ToUniversalTime();
                        if (exp > DateTime.UtcNow)
                        {
                            matched = t;
                            break;
                        }
                    }
                }
                if (matched == null)
                {
                    SendJson(res, 400, new Dictionary<string, object> { { "error", "Invalid or expired verification token." } });
                    return;
                }

                matched["used_at"] = NowIso();
                var user = FindByField(GetList("users"), "id", Str(matched["user_id"]));
                if (user != null)
                {
                    user["email_verified"] = true;
                    user["updated_at"] = NowIso();
                    AddAuditLog(Str(user["id"]), Str(user["email"]), Str(user["role"]), "EMAIL_VERIFIED", "user", Str(user["id"]), new Dictionary<string, object>());
                }
                SaveDb();
            }

            SendJson(res, 200, new Dictionary<string, object> { { "ok", true }, { "message", "Email verified successfully. You may log in once approved by Admin." } });
        }

        private static void ApiLogin(SimpleRequest req, SimpleResponse res, string ip)
        {
            var body = ReadJsonBody(req);
            string email = Str(GetProp(body, "email")).Trim().ToLowerInvariant();
            string password = Str(GetProp(body, "password"));

            if (IsRateLimited("login:" + ip + ":" + email, 10, 15))
            {
                SendJson(res, 429, new Dictionary<string, object> { { "error", "Too many login attempts. Please wait 15 minutes." } });
                return;
            }

            if (!IsValidSritEmail(email))
            {
                SendJson(res, 400, new Dictionary<string, object> { { "error", "Only @srit.ac.in email addresses are permitted." } });
                return;
            }

            Dictionary<string, object> user = null;
            string sessionId = null;

            lock (DbLock)
            {
                user = FindByField(GetList("users"), "email", email);
                if (user == null)
                {
                    SendJson(res, 401, new Dictionary<string, object> { { "error", "Invalid email or password." } });
                    return;
                }
                string storedHash = Str(user["password_hash"]);
                if (PasswordRequired || !string.IsNullOrEmpty(storedHash))
                {
                    if (!VerifyPassword(password, storedHash))
                    {
                        SendJson(res, 401, new Dictionary<string, object> { { "error", "Invalid email or password." } });
                        return;
                    }
                }
                if (!BoolVal(user["email_verified"]))
                {
                    SendJson(res, 403, new Dictionary<string, object> { { "error", "Please verify your @srit.ac.in email before first login." } });
                    return;
                }
                if (!BoolVal(user["active"]))
                {
                    SendJson(res, 403, new Dictionary<string, object> { { "error", "This account is deactivated. Contact Admin." } });
                    return;
                }
                if (!BoolVal(user["approved"]))
                {
                    SendJson(res, 403, new Dictionary<string, object> { { "error", "Your Faculty account is pending Admin approval." } });
                    return;
                }

                sessionId = GenerateRandomHex(32);
                var sess = new Dictionary<string, object>();
                sess["id"] = Sha256Hex(sessionId);
                sess["user_id"] = user["id"];
                sess["expires_at"] = DateTime.UtcNow.AddHours(12).ToString("o");
                GetList("sessions").Add(sess);

                AddAuditLog(Str(user["id"]), email, Str(user["role"]), "USER_LOGIN", "session", Str(user["id"]), new Dictionary<string, object> { { "ip", ip } });
                SaveDb();
            }

            string signedCookie = SignSessionCookie(sessionId);
            res.AddHeader("Set-Cookie", "srit_nba_session=" + signedCookie + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200");
            SendJson(res, 200, new Dictionary<string, object> { { "ok", true }, { "user", SanitizeUser(user) } });
        }

        private static void ApiLogout(SimpleRequest req, SimpleResponse res)
        {
            string rawToken = ExtractSessionToken(req);
            if (!string.IsNullOrEmpty(rawToken))
            {
                string hash = Sha256Hex(rawToken);
                lock (DbLock)
                {
                    var sessions = GetList("sessions");
                    for (int i = sessions.Count - 1; i >= 0; i--)
                    {
                        var s = (Dictionary<string, object>)sessions[i];
                        if (Str(s["id"]) == hash) sessions.RemoveAt(i);
                    }
                    SaveDb();
                }
            }
            res.AddHeader("Set-Cookie", "srit_nba_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
            SendJson(res, 200, new Dictionary<string, object> { { "ok", true } });
        }

        private static void ApiForgotPassword(SimpleRequest req, SimpleResponse res, string ip)
        {
            var body = ReadJsonBody(req);
            string email = Str(GetProp(body, "email")).Trim().ToLowerInvariant();

            if (!IsValidSritEmail(email))
            {
                SendJson(res, 400, new Dictionary<string, object> { { "error", "Only @srit.ac.in email addresses are permitted." } });
                return;
            }

            if (IsRateLimited("forgot:" + ip, 5, 15) || IsRateLimited("forgot_email:" + email, 5, 15))
            {
                SendJson(res, 429, new Dictionary<string, object> { { "error", "Too many password reset requests. Please try again after 15 minutes." } });
                return;
            }

            string genericMessage = "If an @srit.ac.in account exists for that email, a password reset link and 6-digit OTP valid for 15 minutes have been sent.";
            string otp = null;
            string resetLink = null;
            string userName = null;

            lock (DbLock)
            {
                var user = FindByField(GetList("users"), "email", email);
                if (user != null && BoolVal(user["active"]))
                {
                    userName = Str(user["name"]);
                    var tokens = GetList("auth_tokens");
                    string uid = Str(user["id"]);
                    // Invalidate prior unused reset tokens for this user
                    foreach (Dictionary<string, object> t in tokens)
                    {
                        if (Str(t["user_id"]) == uid && Str(t["purpose"]) == "reset_password" && t["used_at"] == null)
                        {
                            t["used_at"] = NowIso();
                        }
                    }

                    otp = GenerateNumericOtp(6);
                    var tok = new Dictionary<string, object>();
                    tok["id"] = "tok-" + GenerateRandomHex(8);
                    tok["user_id"] = uid;
                    tok["token_hash"] = Sha256Hex(otp);
                    tok["purpose"] = "reset_password";
                    tok["expires_at"] = DateTime.UtcNow.AddMinutes(15).ToString("o");
                    tok["used_at"] = null;
                    tokens.Add(tok);

                    resetLink = GetBaseUrl(req) + "/?reset_email=" + Uri.EscapeDataString(email) + "&otp=" + otp;
                    AddAuditLog(uid, email, Str(user["role"]), "PASSWORD_RESET_REQUESTED", "user", uid, new Dictionary<string, object>());
                    SaveDb();
                }
            }

            if (otp != null)
            {
                DispatchEmail(email, "SRIT NBA Studio — Password Reset (Expires in 15 mins)",
                    "Hello " + userName + ",\n\nUse this single-use OTP or link within 15 minutes to reset your password:\nOTP: " + otp + "\nReset Link: " + resetLink);
            }

            SendJson(res, 200, new Dictionary<string, object> { { "ok", true }, { "message", genericMessage } });
        }

        private static void ApiResetPassword(SimpleRequest req, SimpleResponse res, string ip)
        {
            if (IsRateLimited("reset:" + ip, 10, 15))
            {
                SendJson(res, 429, new Dictionary<string, object> { { "error", "Too many reset attempts. Please wait 15 minutes." } });
                return;
            }

            var body = ReadJsonBody(req);
            string email = Str(GetProp(body, "email")).Trim().ToLowerInvariant();
            string otp = Str(GetProp(body, "otp")).Trim();
            string newPassword = Str(GetProp(body, "newPassword"));

            if (!IsValidSritEmail(email))
            {
                SendJson(res, 400, new Dictionary<string, object> { { "error", "Only @srit.ac.in email addresses are permitted." } });
                return;
            }
            if (string.IsNullOrEmpty(otp) || newPassword.Length < 8)
            {
                SendJson(res, 400, new Dictionary<string, object> { { "error", "Valid OTP and password (min 8 chars) are required." } });
                return;
            }

            string otpHash = Sha256Hex(otp);

            lock (DbLock)
            {
                var user = FindByField(GetList("users"), "email", email);
                if (user == null)
                {
                    SendJson(res, 400, new Dictionary<string, object> { { "error", "Invalid or expired OTP." } });
                    return;
                }

                string uid = Str(user["id"]);
                var tokens = GetList("auth_tokens");
                Dictionary<string, object> matched = null;
                foreach (Dictionary<string, object> t in tokens)
                {
                    if (Str(t["user_id"]) == uid && Str(t["purpose"]) == "reset_password" && Str(t["token_hash"]) == otpHash && t["used_at"] == null)
                    {
                        DateTime exp = DateTime.Parse(Str(t["expires_at"])).ToUniversalTime();
                        if (exp > DateTime.UtcNow)
                        {
                            matched = t;
                            break;
                        }
                    }
                }

                if (matched == null)
                {
                    SendJson(res, 400, new Dictionary<string, object> { { "error", "Invalid, already used, or expired OTP (15-min limit)." } });
                    return;
                }

                matched["used_at"] = NowIso(); // Single-use
                user["password_hash"] = HashPassword(newPassword);
                user["must_change_password"] = false;
                user["email_verified"] = true;
                user["updated_at"] = NowIso();

                // Revoke existing sessions
                var sessions = GetList("sessions");
                for (int i = sessions.Count - 1; i >= 0; i--)
                {
                    var s = (Dictionary<string, object>)sessions[i];
                    if (Str(s["user_id"]) == uid) sessions.RemoveAt(i);
                }

                AddAuditLog(uid, email, Str(user["role"]), "PASSWORD_RESET_COMPLETED", "user", uid, new Dictionary<string, object>());
                SaveDb();
            }

            SendJson(res, 200, new Dictionary<string, object> { { "ok", true }, { "message", "Password has been reset successfully. Please log in." } });
        }

        private static void ApiChangePassword(SimpleRequest req, SimpleResponse res, Dictionary<string, object> user)
        {
            var body = ReadJsonBody(req);
            string currentPwd = Str(GetProp(body, "currentPassword"));
            string newPwd = Str(GetProp(body, "newPassword"));

            if (newPwd.Length < 8)
            {
                SendJson(res, 400, new Dictionary<string, object> { { "error", "New password must be at least 8 characters." } });
                return;
            }
            if (currentPwd == newPwd)
            {
                SendJson(res, 400, new Dictionary<string, object> { { "error", "New password must be different from current password." } });
                return;
            }

            lock (DbLock)
            {
                string existingHash = Str(user["password_hash"]);
                if (!string.IsNullOrEmpty(existingHash) && !VerifyPassword(currentPwd, existingHash))
                {
                    SendJson(res, 401, new Dictionary<string, object> { { "error", "Current password is incorrect." } });
                    return;
                }
                user["password_hash"] = HashPassword(newPwd);
                user["must_change_password"] = false;
                user["updated_at"] = NowIso();
                AddAuditLog(Str(user["id"]), Str(user["email"]), Str(user["role"]), "PASSWORD_CHANGED", "user", Str(user["id"]), new Dictionary<string, object>());
                SaveDb();
            }

            SendJson(res, 200, new Dictionary<string, object> { { "ok", true }, { "user", SanitizeUser(user) } });
        }

        private static void ApiSwitchRole(SimpleRequest req, SimpleResponse res, string ip)
        {
            if (PasswordRequired)
            {
                SendForbidden(res, "Passwordless role switching is disabled when AUTH_PASSWORD_REQUIRED=true.");
                return;
            }
            var body = ReadJsonBody(req);
            string email = Str(GetProp(body, "email")).Trim().ToLowerInvariant();
            if (!IsValidSritEmail(email))
            {
                SendJson(res, 400, new Dictionary<string, object> { { "error", "Only @srit.ac.in accounts are permitted." } });
                return;
            }

            Dictionary<string, object> user = null;
            string sessionId = null;
            lock (DbLock)
            {
                user = FindByField(GetList("users"), "email", email);
                if (user == null || !BoolVal(user["active"]) || !BoolVal(user["approved"]) || !BoolVal(user["email_verified"]))
                {
                    SendJson(res, 403, new Dictionary<string, object> { { "error", "Account not available for role switch." } });
                    return;
                }
                sessionId = GenerateRandomHex(32);
                var sess = new Dictionary<string, object>
                {
                    { "id", Sha256Hex(sessionId) },
                    { "user_id", user["id"] },
                    { "expires_at", DateTime.UtcNow.AddHours(12).ToString("o") }
                };
                GetList("sessions").Add(sess);
                AddAuditLog(Str(user["id"]), email, Str(user["role"]), "ROLE_SWITCH_SESSION", "session", Str(user["id"]), new Dictionary<string, object> { { "ip", ip } });
                SaveDb();
            }
            string signedCookie = SignSessionCookie(sessionId);
            res.AddHeader("Set-Cookie", "srit_nba_session=" + signedCookie + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200");
            SendJson(res, 200, new Dictionary<string, object> { { "ok", true }, { "user", SanitizeUser(user) } });
        }

        private static void ApiMe(SimpleRequest req, SimpleResponse res)
        {
            Dictionary<string, object> user = AuthenticateRequest(req);
            var roleAccounts = new ArrayList();
            if (!PasswordRequired)
            {
                lock (DbLock)
                {
                    foreach (Dictionary<string, object> u in GetList("users"))
                    {
                        if (BoolVal(u["active"]) && BoolVal(u["approved"]) && BoolVal(u["email_verified"]))
                        {
                            roleAccounts.Add(SanitizeUser(u));
                        }
                    }
                }
            }
            if (user == null)
            {
                SendJson(res, 200, new Dictionary<string, object> {
                    { "authenticated", false },
                    { "passwordRequired", PasswordRequired },
                    { "devOutboxEnabled", AllowDevOutbox },
                    { "user", null },
                    { "roleAccounts", roleAccounts }
                });
                return;
            }
            SendJson(res, 200, new Dictionary<string, object> {
                { "authenticated", true },
                { "passwordRequired", PasswordRequired },
                { "devOutboxEnabled", AllowDevOutbox },
                { "user", SanitizeUser(user) },
                { "roleAccounts", roleAccounts }
            });
        }

        private static void ApiDevOutbox(SimpleRequest req, SimpleResponse res)
        {
            if (!AllowDevOutbox)
            {
                SendForbidden(res, "Dev outbox is disabled.");
                return;
            }
            string emailFilter = (req.Query.ContainsKey("email") ? req.Query["email"] : "").Trim().ToLowerInvariant();
            var list = ReadOutbox();
            if (!string.IsNullOrEmpty(emailFilter))
            {
                var filtered = new ArrayList();
                foreach (Dictionary<string, object> item in list)
                {
                    if (Str(item["to"]).ToLowerInvariant() == emailFilter) filtered.Add(item);
                }
                list = filtered;
            }
            SendJson(res, 200, new Dictionary<string, object> { { "emails", list } });
        }

        // --------------------------------------------------------------------
        // Context, Courses & Submissions
        // --------------------------------------------------------------------

        private static void ApiContext(SimpleResponse res, Dictionary<string, object> user)
        {
            string role = GetEffectiveRole(user);
            string userProgId = Str(user["program_id"]);

            lock (DbLock)
            {
                var programs = new ArrayList();
                foreach (Dictionary<string, object> p in GetList("programs"))
                {
                    if (role == "Admin" || Str(p["id"]) == userProgId) programs.Add(p);
                }

                var batches = new ArrayList();
                foreach (Dictionary<string, object> b in GetList("batches"))
                {
                    if (role == "Admin" || Str(b["program_id"]) == userProgId) batches.Add(b);
                }

                var settings = new ArrayList();
                foreach (Dictionary<string, object> bs in GetList("batch_settings"))
                {
                    string bId = Str(bs["batch_id"]);
                    var b = FindByField(batches, "id", bId);
                    if (b != null) settings.Add(bs);
                }

                var courses = new ArrayList();
                foreach (Dictionary<string, object> c in GetList("courses"))
                {
                    if (role == "Admin" || Str(c["program_id"]) == userProgId) courses.Add(c);
                }

                SendJson(res, 200, new Dictionary<string, object>
                {
                    { "user", SanitizeUser(user) },
                    { "programs", programs },
                    { "batches", batches },
                    { "batchSettings", settings },
                    { "courses", courses }
                });
            }
        }

        private static void ApiGetSubmissions(SimpleRequest req, SimpleResponse res, Dictionary<string, object> user)
        {
            string role = GetEffectiveRole(user);
            string uid = Str(user["id"]);
            string userProgId = Str(user["program_id"]);
            string batchFilter = req.Query.ContainsKey("batchId") ? req.Query["batchId"] : "";

            lock (DbLock)
            {
                var list = new ArrayList();
                foreach (Dictionary<string, object> sub in GetList("course_submissions"))
                {
                    if (!string.IsNullOrEmpty(batchFilter) && Str(sub["batch_id"]) != batchFilter) continue;
                    if (role == "Admin" ||
                        (role == "HOD/Coordinator" && Str(sub["program_id"]) == userProgId) ||
                        Str(sub["created_by"]) == uid)
                    {
                        list.Add(sub);
                    }
                }
                SendJson(res, 200, new Dictionary<string, object> { { "submissions", list } });
            }
        }

        private static void ApiCreateSubmission(SimpleRequest req, SimpleResponse res, Dictionary<string, object> user)
        {
            var body = ReadJsonBody(req);
            if (body == null)
            {
                SendJson(res, 400, new Dictionary<string, object> { { "error", "Invalid JSON payload" } });
                return;
            }

            // Strictly enforce NO student PII stored
            string[] forbiddenKeys = { "students", "studentNames", "rollNumbers", "usn", "rawMarks", "cieMarks", "seeMarks" };
            foreach (string fk in forbiddenKeys)
            {
                if (body.ContainsKey(fk) && body[fk] != null)
                {
                    SendJson(res, 400, new Dictionary<string, object> { { "error", "Privacy violation: Student names, roll numbers, or raw marks must never be submitted (" + fk + ")." } });
                    return;
                }
            }

            bool consent = BoolVal(GetProp(body, "consentGiven"));
            if (!consent)
            {
                SendJson(res, 400, new Dictionary<string, object> { { "error", "Consent checkbox must be ticked before submitting." } });
                return;
            }

            string batchId = Str(GetProp(body, "batchId"));
            string programId = Str(GetProp(body, "programId"));
            string semester = Str(GetProp(body, "semester")).Trim();
            string courseCode = Str(GetProp(body, "courseCode")).Trim().ToUpperInvariant();
            string courseTitle = Str(GetProp(body, "courseTitle")).Trim();
            double credits = NumVal(GetProp(body, "credits"), 3.0);

            if (string.IsNullOrEmpty(batchId) || string.IsNullOrEmpty(programId) || string.IsNullOrEmpty(courseCode) || string.IsNullOrEmpty(courseTitle))
            {
                SendJson(res, 400, new Dictionary<string, object> { { "error", "Batch, Program, Course Code, and Course Title are required." } });
                return;
            }

            string role = GetEffectiveRole(user);
            string userProgId = Str(user["program_id"]);
            if (role != "Admin" && programId != userProgId)
            {
                SendForbidden(res, "Cannot submit results to a different department/program.");
                return;
            }

            lock (DbLock)
            {
                var batch = FindByField(GetList("batches"), "id", batchId);
                if (batch == null || Str(batch["program_id"]) != programId)
                {
                    SendJson(res, 404, new Dictionary<string, object> { { "error", "Batch not found for selected program." } });
                    return;
                }
                if (BoolVal(batch["locked"]))
                {
                    SendJson(res, 423, new Dictionary<string, object> { { "error", "This batch is locked by HOD/Admin. Submissions and resubmissions are blocked." } });
                    return;
                }

                // Find or register course in batch curriculum
                var courses = GetList("courses");
                Dictionary<string, object> course = null;
                foreach (Dictionary<string, object> c in courses)
                {
                    if (Str(c["batch_id"]) == batchId && Str(c["code"]).ToUpperInvariant() == courseCode)
                    {
                        course = c;
                        break;
                    }
                }
                if (course == null)
                {
                    course = new Dictionary<string, object>();
                    course["id"] = batchId + "-" + courseCode;
                    course["program_id"] = programId;
                    course["batch_id"] = batchId;
                    course["semester"] = semester;
                    course["code"] = courseCode;
                    course["title"] = courseTitle;
                    course["credits"] = credits;
                    course["faculty_id"] = user["id"];
                    course["faculty_email"] = user["email"];
                    courses.Add(course);
                }
                else
                {
                    course["semester"] = string.IsNullOrEmpty(semester) ? course["semester"] : semester;
                    course["title"] = courseTitle;
                    course["credits"] = credits;
                    if (course["faculty_id"] == null)
                    {
                        course["faculty_id"] = user["id"];
                        course["faculty_email"] = user["email"];
                    }
                }

                string courseId = Str(course["id"]);
                var submissions = GetList("course_submissions");
                int maxVersion = 0;
                foreach (Dictionary<string, object> s in submissions)
                {
                    if (Str(s["batch_id"]) == batchId && Str(s["course_id"]) == courseId)
                    {
                        int v = Convert.ToInt32(s["version"]);
                        if (v > maxVersion) maxVersion = v;
                        s["is_active"] = false;
                    }
                }

                var sub = new Dictionary<string, object>();
                sub["id"] = "sub-" + GenerateRandomHex(8);
                sub["batch_id"] = batchId;
                sub["program_id"] = programId;
                sub["course_id"] = courseId;
                sub["semester"] = semester;
                sub["course_code"] = courseCode;
                sub["course_title"] = courseTitle;
                sub["credits"] = credits;
                sub["version"] = maxVersion + 1;
                sub["is_active"] = true;
                sub["consent_given"] = true;
                sub["consent_text"] = "I consent to storing the overall attainment results of this course for this batch in the program database.";
                sub["consent_timestamp"] = NowIso();
                sub["consent_user_id"] = user["id"];
                sub["created_by"] = user["id"];
                sub["faculty_name"] = user["name"];
                sub["faculty_email"] = user["email"];
                sub["submitted_at"] = NowIso();
                sub["formula_version"] = Str(GetProp(body, "formulaVersion"), "NBA-2024-UG-T1-v1");
                sub["settings_snapshot"] = GetProp(body, "settingsSnapshot") ?? new Dictionary<string, object>();
                sub["co_results"] = GetProp(body, "coResults") ?? new ArrayList();
                sub["po_pso_results"] = GetProp(body, "poPsoResults") ?? new ArrayList();
                submissions.Add(sub);

                AddAuditLog(Str(user["id"]), Str(user["email"]), role, "COURSE_SUBMITTED", "course_submission", Str(sub["id"]), new Dictionary<string, object>
                {
                    { "batch_id", batchId },
                    { "course_code", courseCode },
                    { "version", sub["version"] },
                    { "consent", true }
                });
                SaveDb();

                SendJson(res, 201, new Dictionary<string, object> { { "ok", true }, { "submission", sub } });
            }
        }

        private static void ApiDeleteSubmission(SimpleResponse res, Dictionary<string, object> user, string subId)
        {
            lock (DbLock)
            {
                var submissions = GetList("course_submissions");
                Dictionary<string, object> removed = null;
                for (int i = 0; i < submissions.Count; i++)
                {
                    var s = (Dictionary<string, object>)submissions[i];
                    if (Str(s["id"]) == subId)
                    {
                        removed = s;
                        submissions.RemoveAt(i);
                        break;
                    }
                }
                if (removed == null)
                {
                    SendJson(res, 404, new Dictionary<string, object> { { "error", "Submission not found" } });
                    return;
                }
                AddAuditLog(Str(user["id"]), Str(user["email"]), Str(user["role"]), "SUBMISSION_DELETED", "course_submission", subId, new Dictionary<string, object> { { "course_code", removed["course_code"] } });
                SaveDb();
                SendJson(res, 200, new Dictionary<string, object> { { "ok", true } });
            }
        }

        // --------------------------------------------------------------------
        // Batch Status Board, Lock/Unlock & Reminders
        // --------------------------------------------------------------------

        private static void ApiBatchStatus(SimpleResponse res, Dictionary<string, object> user, string batchId)
        {
            string role = GetEffectiveRole(user);
            string userProgId = Str(user["program_id"]);

            lock (DbLock)
            {
                var batch = FindByField(GetList("batches"), "id", batchId);
                if (batch == null) { SendJson(res, 404, new Dictionary<string, object> { { "error", "Batch not found" } }); return; }
                if (role != "Admin" && Str(batch["program_id"]) != userProgId)
                {
                    SendForbidden(res, "Access denied to other department's batch.");
                    return;
                }

                bool locked = BoolVal(batch["locked"]);
                var courses = GetList("courses");
                var submissions = GetList("course_submissions");
                var rows = new ArrayList();

                foreach (Dictionary<string, object> c in courses)
                {
                    if (Str(c["batch_id"]) != batchId) continue;
                    Dictionary<string, object> activeSub = null;
                    foreach (Dictionary<string, object> s in submissions)
                    {
                        if (Str(s["batch_id"]) == batchId && Str(s["course_id"]) == Str(c["id"]) && BoolVal(s["is_active"]))
                        {
                            activeSub = s;
                            break;
                        }
                    }

                    string status = locked ? (activeSub != null ? "Locked (Submitted)" : "Locked (Pending)") : (activeSub != null ? "Submitted" : "Pending");
                    rows.Add(new Dictionary<string, object>
                    {
                        { "courseId", c["id"] },
                        { "semester", c["semester"] },
                        { "code", c["code"] },
                        { "title", c["title"] },
                        { "credits", c["credits"] },
                        { "facultyName", activeSub != null ? activeSub["faculty_name"] : (c["faculty_email"] ?? "Unassigned") },
                        { "facultyEmail", activeSub != null ? activeSub["faculty_email"] : c["faculty_email"] },
                        { "status", status },
                        { "locked", locked },
                        { "version", activeSub != null ? activeSub["version"] : 0 },
                        { "submittedAt", activeSub != null ? activeSub["submitted_at"] : null }
                    });
                }

                SendJson(res, 200, new Dictionary<string, object> { { "batch", batch }, { "courses", rows } });
            }
        }

        private static void ApiBatchRemind(SimpleRequest req, SimpleResponse res, Dictionary<string, object> user, string batchId)
        {
            var body = ReadJsonBody(req);
            string courseCode = Str(GetProp(body, "courseCode"));
            string targetEmail = Str(GetProp(body, "facultyEmail")).Trim().ToLowerInvariant();
            string message = Str(GetProp(body, "message"), "Reminder: Please submit course CO-PO attainment results for NBA SAR batch compilation.");

            lock (DbLock)
            {
                var batch = FindByField(GetList("batches"), "id", batchId);
                if (batch == null) { SendJson(res, 404, new Dictionary<string, object> { { "error", "Batch not found" } }); return; }
                if (GetEffectiveRole(user) != "Admin" && Str(batch["program_id"]) != Str(user["program_id"]))
                {
                    SendForbidden(res, "Cannot send reminder for another department.");
                    return;
                }

                string recipient = IsValidSritEmail(targetEmail) ? targetEmail : Str(user["email"]);
                DispatchEmail(recipient, "NBA SAR Submission Reminder — " + courseCode + " (" + Str(batch["label"]) + ")", message);
                AddAuditLog(Str(user["id"]), Str(user["email"]), Str(user["role"]), "REMINDER_SENT", "batch", batchId, new Dictionary<string, object>
                {
                    { "courseCode", courseCode },
                    { "recipient", recipient }
                });
                SaveDb();
                SendJson(res, 200, new Dictionary<string, object> { { "ok", true }, { "recipient", recipient } });
            }
        }

        private static void ApiBatchLock(SimpleResponse res, Dictionary<string, object> user, string batchId, bool lockState)
        {
            lock (DbLock)
            {
                var batch = FindByField(GetList("batches"), "id", batchId);
                if (batch == null) { SendJson(res, 404, new Dictionary<string, object> { { "error", "Batch not found" } }); return; }
                if (GetEffectiveRole(user) != "Admin" && Str(batch["program_id"]) != Str(user["program_id"]))
                {
                    SendForbidden(res, "Cannot lock another department's batch.");
                    return;
                }
                batch["locked"] = lockState;
                batch["locked_by"] = lockState ? user["id"] : null;
                batch["locked_at"] = lockState ? NowIso() : null;
                AddAuditLog(Str(user["id"]), Str(user["email"]), Str(user["role"]), lockState ? "BATCH_LOCKED" : "BATCH_UNLOCKED", "batch", batchId, new Dictionary<string, object> { { "label", batch["label"] } });
                SaveDb();
                SendJson(res, 200, new Dictionary<string, object> { { "ok", true }, { "batch", batch } });
            }
        }

        private static void ApiCreateBatch(SimpleRequest req, SimpleResponse res, Dictionary<string, object> user)
        {
            var body = ReadJsonBody(req);
            string programId = Str(GetProp(body, "programId"));
            string label = Str(GetProp(body, "label")).Trim();
            string cay = Str(GetProp(body, "cay"), "2025-26").Trim();
            if (string.IsNullOrEmpty(programId) || string.IsNullOrEmpty(label))
            {
                SendJson(res, 400, new Dictionary<string, object> { { "error", "Program and Batch label are required." } });
                return;
            }
            if (GetEffectiveRole(user) != "Admin" && programId != Str(user["program_id"]))
            {
                SendForbidden(res, "Cannot create batch for another program.");
                return;
            }

            lock (DbLock)
            {
                var batches = GetList("batches");
                foreach (Dictionary<string, object> b in batches)
                {
                    if (Str(b["program_id"]) == programId && Str(b["label"]) == label)
                    {
                        SendJson(res, 409, new Dictionary<string, object> { { "error", "Batch already exists for this program." } });
                        return;
                    }
                }
                var prog = FindByField(GetList("programs"), "id", programId);
                if (prog == null) { SendJson(res, 404, new Dictionary<string, object> { { "error", "Program not found." } }); return; }

                string batchId = programId + "-" + label;
                var nb = new Dictionary<string, object>
                {
                    { "id", batchId }, { "program_id", programId }, { "label", label }, { "cay", cay },
                    { "locked", false }, { "locked_by", null }, { "locked_at", null }
                };
                batches.Add(nb);

                var bs = new Dictionary<string, object>
                {
                    { "batch_id", batchId }, { "cie_weight", 0.30 }, { "see_weight", 0.70 },
                    { "direct_weight", 0.80 }, { "indirect_weight", 0.20 },
                    { "co_level3_min_pct", 70.0 }, { "co_level2_min_pct", 60.0 }, { "co_level1_min_pct", 50.0 },
                    { "co_target", 2.0 }, { "po_target", 2.0 }, { "averaging_mode", "simple" }
                };
                GetList("batch_settings").Add(bs);
                SeedDefaultCoursesForBatch(GetList("courses"), programId, batchId, Str(prog["department"]));
                SeedDefaultSurveysForBatch(GetList("surveys"), programId, batchId);

                AddAuditLog(Str(user["id"]), Str(user["email"]), Str(user["role"]), "BATCH_CREATED", "batch", batchId, new Dictionary<string, object> { { "label", label } });
                SaveDb();
                SendJson(res, 201, new Dictionary<string, object> { { "ok", true }, { "batch", nb }, { "batchSettings", bs } });
            }
        }

        private static void ApiCreateCourse(SimpleRequest req, SimpleResponse res, Dictionary<string, object> user)
        {
            var body = ReadJsonBody(req);
            string batchId = Str(GetProp(body, "batchId"));
            string semester = Str(GetProp(body, "semester")).Trim();
            string code = Str(GetProp(body, "code")).Trim().ToUpperInvariant();
            string title = Str(GetProp(body, "title")).Trim();
            double credits = NumVal(GetProp(body, "credits"), 3.0);
            string facultyEmail = Str(GetProp(body, "facultyEmail")).Trim().ToLowerInvariant();

            lock (DbLock)
            {
                var batch = FindByField(GetList("batches"), "id", batchId);
                if (batch == null) { SendJson(res, 404, new Dictionary<string, object> { { "error", "Batch not found." } }); return; }
                string programId = Str(batch["program_id"]);
                if (GetEffectiveRole(user) != "Admin" && programId != Str(user["program_id"]))
                {
                    SendForbidden(res, "Cannot add course to another program.");
                    return;
                }
                if (string.IsNullOrEmpty(code) || string.IsNullOrEmpty(title))
                {
                    SendJson(res, 400, new Dictionary<string, object> { { "error", "Course code and title are required." } });
                    return;
                }

                var courses = GetList("courses");
                foreach (Dictionary<string, object> existing in courses)
                {
                    if (Str(existing["batch_id"]) == batchId && Str(existing["code"]).ToUpperInvariant() == code)
                    {
                        SendJson(res, 409, new Dictionary<string, object> { { "error", "Course code already exists in this batch." } });
                        return;
                    }
                }

                var facUser = !string.IsNullOrEmpty(facultyEmail) ? FindByField(GetList("users"), "email", facultyEmail) : null;
                var nc = new Dictionary<string, object>
                {
                    { "id", batchId + "-" + code },
                    { "program_id", programId },
                    { "batch_id", batchId },
                    { "semester", string.IsNullOrEmpty(semester) ? "V" : semester },
                    { "code", code },
                    { "title", title },
                    { "credits", credits },
                    { "faculty_id", facUser != null ? facUser["id"] : null },
                    { "faculty_email", string.IsNullOrEmpty(facultyEmail) ? null : facultyEmail }
                };
                courses.Add(nc);
                AddAuditLog(Str(user["id"]), Str(user["email"]), Str(user["role"]), "COURSE_ADDED", "course", Str(nc["id"]), nc);
                SaveDb();
                SendJson(res, 201, new Dictionary<string, object> { { "ok", true }, { "course", nc } });
            }
        }

        // --------------------------------------------------------------------
        // Program Attainment (Criterion 3 Tables 3.8.1 - 3.8.3)
        // --------------------------------------------------------------------

        private static void ApiGetProgramAttainment(SimpleRequest req, SimpleResponse res, Dictionary<string, object> user)
        {
            string batchId = req.Query.ContainsKey("batchId") ? req.Query["batchId"] : "";
            string programId = req.Query.ContainsKey("programId") ? req.Query["programId"] : "";
            string role = GetEffectiveRole(user);
            string userProgId = Str(user["program_id"]);

            lock (DbLock)
            {
                var batch = FindByField(GetList("batches"), "id", batchId);
                if (batch == null) { SendJson(res, 404, new Dictionary<string, object> { { "error", "Batch not found." } }); return; }
                string resolvedProgId = string.IsNullOrEmpty(programId) ? Str(batch["program_id"]) : programId;
                if (Str(batch["program_id"]) != resolvedProgId)
                {
                    SendJson(res, 400, new Dictionary<string, object> { { "error", "Batch does not belong to selected program." } });
                    return;
                }
                if (role != "Admin" && resolvedProgId != userProgId)
                {
                    SendForbidden(res, "Cannot access another department's Program Attainment.");
                    return;
                }

                var program = FindByField(GetList("programs"), "id", resolvedProgId);
                var settings = FindByField(GetList("batch_settings"), "batch_id", batchId);

                var activeSubs = new ArrayList();
                foreach (Dictionary<string, object> s in GetList("course_submissions"))
                {
                    if (Str(s["batch_id"]) == batchId && BoolVal(s["is_active"])) activeSubs.Add(s);
                }

                var surveys = new ArrayList();
                foreach (Dictionary<string, object> sv in GetList("surveys"))
                {
                    if (Str(sv["batch_id"]) == batchId) surveys.Add(sv);
                }

                var overrides = new ArrayList();
                foreach (Dictionary<string, object> ov in GetList("overrides"))
                {
                    if (Str(ov["batch_id"]) == batchId) overrides.Add(ov);
                }

                var notes = new ArrayList();
                foreach (Dictionary<string, object> nt in GetList("cell_notes"))
                {
                    if (Str(nt["batch_id"]) == batchId) notes.Add(nt);
                }

                var customRows = new ArrayList();
                foreach (Dictionary<string, object> cr in GetList("program_custom_rows"))
                {
                    if (Str(cr["batch_id"]) == batchId) customRows.Add(cr);
                }

                var customCols = new ArrayList();
                foreach (Dictionary<string, object> cc in GetList("program_custom_cols"))
                {
                    if (Str(cc["batch_id"]) == batchId) customCols.Add(cc);
                }

                SendJson(res, 200, new Dictionary<string, object>
                {
                    { "program", program },
                    { "batch", batch },
                    { "settings", settings },
                    { "submissions", activeSubs },
                    { "surveys", surveys },
                    { "overrides", overrides },
                    { "notes", notes },
                    { "customRows", customRows },
                    { "customCols", customCols }
                });
            }
        }

        private static void ApiUpdateBatchSettings(SimpleRequest req, SimpleResponse res, Dictionary<string, object> user)
        {
            var body = ReadJsonBody(req);
            string batchId = Str(GetProp(body, "batchId"));
            double cieW = NumVal(GetProp(body, "cieWeight"), 0.30);
            double seeW = NumVal(GetProp(body, "seeWeight"), 0.70);
            double dirW = NumVal(GetProp(body, "directWeight"), 0.80);
            double indW = NumVal(GetProp(body, "indirectWeight"), 0.20);
            double l3 = NumVal(GetProp(body, "coLevel3MinPct"), 70.0);
            double l2 = NumVal(GetProp(body, "coLevel2MinPct"), 60.0);
            double l1 = NumVal(GetProp(body, "coLevel1MinPct"), 50.0);
            double coTarget = NumVal(GetProp(body, "coTarget"), 2.0);
            double poTarget = NumVal(GetProp(body, "poTarget"), 2.0);
            string avgMode = Str(GetProp(body, "averagingMode"), "simple");

            if (Math.Abs((cieW + seeW) - 1.0) > 0.01)
            {
                SendJson(res, 400, new Dictionary<string, object> { { "error", "CIE weight and SEE weight must sum to 1.0." } });
                return;
            }
            if (Math.Abs((dirW + indW) - 1.0) > 0.01)
            {
                SendJson(res, 400, new Dictionary<string, object> { { "error", "Direct weight and Indirect weight must sum to 1.0." } });
                return;
            }
            if (!(l3 >= l2 && l2 >= l1 && l1 >= 0 && l3 <= 100))
            {
                SendJson(res, 400, new Dictionary<string, object> { { "error", "Thresholds must satisfy 100 >= L3 >= L2 >= L1 >= 0." } });
                return;
            }
            if (avgMode != "simple" && avgMode != "credit_weighted")
            {
                SendJson(res, 400, new Dictionary<string, object> { { "error", "Invalid averagingMode." } });
                return;
            }

            lock (DbLock)
            {
                var batch = FindByField(GetList("batches"), "id", batchId);
                if (batch == null) { SendJson(res, 404, new Dictionary<string, object> { { "error", "Batch not found." } }); return; }
                if (GetEffectiveRole(user) != "Admin" && Str(batch["program_id"]) != Str(user["program_id"]))
                {
                    SendForbidden(res, "Cannot modify settings of another department.");
                    return;
                }

                var bs = FindByField(GetList("batch_settings"), "batch_id", batchId);
                if (bs == null)
                {
                    bs = new Dictionary<string, object> { { "batch_id", batchId } };
                    GetList("batch_settings").Add(bs);
                }
                bs["cie_weight"] = Math.Round(cieW, 4);
                bs["see_weight"] = Math.Round(seeW, 4);
                bs["direct_weight"] = Math.Round(dirW, 4);
                bs["indirect_weight"] = Math.Round(indW, 4);
                bs["co_level3_min_pct"] = l3;
                bs["co_level2_min_pct"] = l2;
                bs["co_level1_min_pct"] = l1;
                bs["co_target"] = coTarget;
                bs["po_target"] = poTarget;
                bs["averaging_mode"] = avgMode;
                bs["updated_by"] = user["id"];
                bs["updated_at"] = NowIso();

                AddAuditLog(Str(user["id"]), Str(user["email"]), Str(user["role"]), "BATCH_SETTINGS_UPDATED", "batch_settings", batchId, bs);
                SaveDb();
                SendJson(res, 200, new Dictionary<string, object> { { "ok", true }, { "settings", bs } });
            }
        }

        private static void ApiSaveOverride(SimpleRequest req, SimpleResponse res, Dictionary<string, object> user)
        {
            var body = ReadJsonBody(req);
            string batchId = Str(GetProp(body, "batchId"));
            string tableName = Str(GetProp(body, "tableName"));
            string cellKey = Str(GetProp(body, "cellKey"));
            string oldVal = Str(GetProp(body, "oldVal"));
            string newVal = Str(GetProp(body, "newVal"));
            string reason = Str(GetProp(body, "reason")).Trim();

            if (string.IsNullOrEmpty(batchId) || string.IsNullOrEmpty(tableName) || string.IsNullOrEmpty(cellKey) || string.IsNullOrEmpty(reason))
            {
                SendJson(res, 400, new Dictionary<string, object> { { "error", "Override requires tableName, cellKey, and a mandatory reason." } });
                return;
            }

            lock (DbLock)
            {
                var batch = FindByField(GetList("batches"), "id", batchId);
                if (batch == null) { SendJson(res, 404, new Dictionary<string, object> { { "error", "Batch not found." } }); return; }
                string progId = Str(batch["program_id"]);
                if (GetEffectiveRole(user) != "Admin" && progId != Str(user["program_id"]))
                {
                    SendForbidden(res, "Cannot override another department's table.");
                    return;
                }

                var overrides = GetList("overrides");
                Dictionary<string, object> existing = null;
                foreach (Dictionary<string, object> ov in overrides)
                {
                    if (Str(ov["batch_id"]) == batchId && Str(ov["table_name"]) == tableName && Str(ov["cell_key"]) == cellKey)
                    {
                        existing = ov;
                        break;
                    }
                }
                if (existing == null)
                {
                    existing = new Dictionary<string, object>
                    {
                        { "id", "ov-" + GenerateRandomHex(8) },
                        { "batch_id", batchId },
                        { "program_id", progId },
                        { "table_name", tableName },
                        { "cell_key", cellKey }
                    };
                    overrides.Add(existing);
                }
                existing["old_val"] = oldVal;
                existing["new_val"] = newVal;
                existing["reason"] = reason;
                existing["user_id"] = user["id"];
                existing["user_email"] = user["email"];
                existing["created_at"] = NowIso();

                AddAuditLog(Str(user["id"]), Str(user["email"]), Str(user["role"]), "CELL_OVERRIDDEN", "table_" + tableName, cellKey, new Dictionary<string, object>
                {
                    { "batch_id", batchId }, { "old_val", oldVal }, { "new_val", newVal }, { "reason", reason }
                });
                SaveDb();
                SendJson(res, 200, new Dictionary<string, object> { { "ok", true }, { "override", existing } });
            }
        }

        private static void ApiResetOverride(SimpleRequest req, SimpleResponse res, Dictionary<string, object> user)
        {
            var body = ReadJsonBody(req);
            string batchId = Str(GetProp(body, "batchId"));
            string tableName = Str(GetProp(body, "tableName"));
            string cellKey = Str(GetProp(body, "cellKey"));

            lock (DbLock)
            {
                var batch = FindByField(GetList("batches"), "id", batchId);
                if (batch == null) { SendJson(res, 404, new Dictionary<string, object> { { "error", "Batch not found." } }); return; }
                if (GetEffectiveRole(user) != "Admin" && Str(batch["program_id"]) != Str(user["program_id"]))
                {
                    SendForbidden(res, "Cannot reset another department's override.");
                    return;
                }

                var overrides = GetList("overrides");
                for (int i = overrides.Count - 1; i >= 0; i--)
                {
                    var ov = (Dictionary<string, object>)overrides[i];
                    if (Str(ov["batch_id"]) == batchId && (string.IsNullOrEmpty(tableName) || Str(ov["table_name"]) == tableName) && (string.IsNullOrEmpty(cellKey) || Str(ov["cell_key"]) == cellKey))
                    {
                        overrides.RemoveAt(i);
                    }
                }
                AddAuditLog(Str(user["id"]), Str(user["email"]), Str(user["role"]), "OVERRIDE_RESET", "batch", batchId, new Dictionary<string, object> { { "tableName", tableName }, { "cellKey", cellKey } });
                SaveDb();
                SendJson(res, 200, new Dictionary<string, object> { { "ok", true } });
            }
        }

        private static void ApiSaveCellNote(SimpleRequest req, SimpleResponse res, Dictionary<string, object> user)
        {
            var body = ReadJsonBody(req);
            string batchId = Str(GetProp(body, "batchId"));
            string tableName = Str(GetProp(body, "tableName"));
            string cellKey = Str(GetProp(body, "cellKey"));
            string note = Str(GetProp(body, "note")).Trim();

            lock (DbLock)
            {
                var batch = FindByField(GetList("batches"), "id", batchId);
                if (batch == null) { SendJson(res, 404, new Dictionary<string, object> { { "error", "Batch not found." } }); return; }
                if (GetEffectiveRole(user) != "Admin" && Str(batch["program_id"]) != Str(user["program_id"]))
                {
                    SendForbidden(res, "Access denied.");
                    return;
                }

                var notes = GetList("cell_notes");
                for (int i = notes.Count - 1; i >= 0; i--)
                {
                    var n = (Dictionary<string, object>)notes[i];
                    if (Str(n["batch_id"]) == batchId && Str(n["table_name"]) == tableName && Str(n["cell_key"]) == cellKey)
                        notes.RemoveAt(i);
                }
                if (!string.IsNullOrEmpty(note))
                {
                    notes.Add(new Dictionary<string, object>
                    {
                        { "batch_id", batchId }, { "table_name", tableName }, { "cell_key", cellKey },
                        { "note", note }, { "updated_by", user["email"] }, { "updated_at", NowIso() }
                    });
                }
                SaveDb();
                SendJson(res, 200, new Dictionary<string, object> { { "ok", true } });
            }
        }

        private static void ApiModifyProgramStructure(SimpleRequest req, SimpleResponse res, Dictionary<string, object> user)
        {
            var body = ReadJsonBody(req);
            string batchId = Str(GetProp(body, "batchId"));
            string action = Str(GetProp(body, "action"));
            lock (DbLock)
            {
                var batch = FindByField(GetList("batches"), "id", batchId);
                if (batch == null) { SendJson(res, 404, new Dictionary<string, object> { { "error", "Batch not found." } }); return; }
                if (GetEffectiveRole(user) != "Admin" && Str(batch["program_id"]) != Str(user["program_id"]))
                {
                    SendForbidden(res, "Access denied.");
                    return;
                }

                if (action == "add_row")
                {
                    var row = new Dictionary<string, object>
                    {
                        { "id", "crow-" + GenerateRandomHex(6) },
                        { "batch_id", batchId },
                        { "table_name", Str(GetProp(body, "tableName"), "3.8.1") },
                        { "semester", Str(GetProp(body, "semester"), "Extra") },
                        { "code", Str(GetProp(body, "code")) },
                        { "title", Str(GetProp(body, "title")) },
                        { "credits", NumVal(GetProp(body, "credits"), 3.0) },
                        { "values", new Dictionary<string, object>() }
                    };
                    GetList("program_custom_rows").Add(row);
                    AddAuditLog(Str(user["id"]), Str(user["email"]), Str(user["role"]), "PROGRAM_ROW_ADDED", "program_table", batchId, row);
                }
                else if (action == "remove_row")
                {
                    string rowId = Str(GetProp(body, "rowId"));
                    var list = GetList("program_custom_rows");
                    for (int i = list.Count - 1; i >= 0; i--)
                    {
                        var r = (Dictionary<string, object>)list[i];
                        if (Str(r["id"]) == rowId && Str(r["batch_id"]) == batchId) list.RemoveAt(i);
                    }
                }
                else if (action == "add_col")
                {
                    string colId = Str(GetProp(body, "colId")).Trim().ToUpperInvariant();
                    if (!string.IsNullOrEmpty(colId))
                    {
                        GetList("program_custom_cols").Add(new Dictionary<string, object>
                        {
                            { "id", colId },
                            { "batch_id", batchId },
                            { "title", Str(GetProp(body, "title"), colId) }
                        });
                    }
                }
                else if (action == "remove_col")
                {
                    string colId = Str(GetProp(body, "colId"));
                    var list = GetList("program_custom_cols");
                    for (int i = list.Count - 1; i >= 0; i--)
                    {
                        var c = (Dictionary<string, object>)list[i];
                        if (Str(c["id"]) == colId && Str(c["batch_id"]) == batchId) list.RemoveAt(i);
                    }
                }
                SaveDb();
                SendJson(res, 200, new Dictionary<string, object> { { "ok", true } });
            }
        }

        private static void ApiSaveSurvey(SimpleRequest req, SimpleResponse res, Dictionary<string, object> user)
        {
            var body = ReadJsonBody(req);
            string batchId = Str(GetProp(body, "batchId"));
            string surveyId = Str(GetProp(body, "id"));
            string name = Str(GetProp(body, "name")).Trim();
            string surveyType = Str(GetProp(body, "surveyType"), "other");
            int respondents = Convert.ToInt32(NumVal(GetProp(body, "respondents"), 0));
            int scaleMax = Convert.ToInt32(NumVal(GetProp(body, "scaleMax"), 3));
            var scores = GetProp(body, "scores") as Dictionary<string, object> ?? new Dictionary<string, object>();

            if (string.IsNullOrEmpty(batchId) || string.IsNullOrEmpty(name))
            {
                SendJson(res, 400, new Dictionary<string, object> { { "error", "Batch and Survey name are required." } });
                return;
            }

            lock (DbLock)
            {
                var batch = FindByField(GetList("batches"), "id", batchId);
                if (batch == null) { SendJson(res, 404, new Dictionary<string, object> { { "error", "Batch not found." } }); return; }
                string progId = Str(batch["program_id"]);
                if (GetEffectiveRole(user) != "Admin" && progId != Str(user["program_id"]))
                {
                    SendForbidden(res, "Cannot modify surveys of another department.");
                    return;
                }

                var surveys = GetList("surveys");
                Dictionary<string, object> sv = !string.IsNullOrEmpty(surveyId) ? FindByField(surveys, "id", surveyId) : null;
                if (sv == null)
                {
                    sv = new Dictionary<string, object>
                    {
                        { "id", "srv-" + GenerateRandomHex(6) },
                        { "batch_id", batchId },
                        { "program_id", progId }
                    };
                    surveys.Add(sv);
                }
                sv["name"] = name;
                sv["survey_type"] = surveyType;
                sv["respondents"] = respondents;
                sv["scale_max"] = scaleMax;
                sv["scores"] = scores;
                sv["updated_by"] = user["email"];
                sv["updated_at"] = NowIso();

                AddAuditLog(Str(user["id"]), Str(user["email"]), Str(user["role"]), "SURVEY_SAVED", "survey", Str(sv["id"]), new Dictionary<string, object> { { "name", name }, { "respondents", respondents } });
                SaveDb();
                SendJson(res, 200, new Dictionary<string, object> { { "ok", true }, { "survey", sv } });
            }
        }

        private static void ApiDeleteSurvey(SimpleResponse res, Dictionary<string, object> user, string srvId)
        {
            lock (DbLock)
            {
                var surveys = GetList("surveys");
                for (int i = surveys.Count - 1; i >= 0; i--)
                {
                    var sv = (Dictionary<string, object>)surveys[i];
                    if (Str(sv["id"]) == srvId)
                    {
                        if (GetEffectiveRole(user) != "Admin" && Str(sv["program_id"]) != Str(user["program_id"]))
                        {
                            SendForbidden(res, "Access denied.");
                            return;
                        }
                        surveys.RemoveAt(i);
                        SaveDb();
                        SendJson(res, 200, new Dictionary<string, object> { { "ok", true } });
                        return;
                    }
                }
                SendJson(res, 404, new Dictionary<string, object> { { "error", "Survey not found" } });
            }
        }

        // --------------------------------------------------------------------
        // Criterion 8 Endpoints
        // --------------------------------------------------------------------

        private static void ApiGetCriterion8(SimpleRequest req, SimpleResponse res, Dictionary<string, object> user)
        {
            string batchId = req.Query.ContainsKey("batchId") ? req.Query["batchId"] : "";
            lock (DbLock)
            {
                var batch = FindByField(GetList("batches"), "id", batchId);
                if (batch == null) { SendJson(res, 404, new Dictionary<string, object> { { "error", "Batch not found." } }); return; }
                if (GetEffectiveRole(user) != "Admin" && Str(batch["program_id"]) != Str(user["program_id"]))
                {
                    SendForbidden(res, "Cannot view another department's Criterion 8.");
                    return;
                }

                var items = GetList("criterion8_items");
                Dictionary<string, object> doc = null;
                foreach (Dictionary<string, object> it in items)
                {
                    if (Str(it["batch_id"]) == batchId) { doc = it; break; }
                }
                SendJson(res, 200, new Dictionary<string, object> { { "criterion8", doc } });
            }
        }

        private static void ApiSaveCriterion8(SimpleRequest req, SimpleResponse res, Dictionary<string, object> user)
        {
            var body = ReadJsonBody(req);
            string batchId = Str(GetProp(body, "batchId"));
            lock (DbLock)
            {
                var batch = FindByField(GetList("batches"), "id", batchId);
                if (batch == null) { SendJson(res, 404, new Dictionary<string, object> { { "error", "Batch not found." } }); return; }
                string progId = Str(batch["program_id"]);
                if (GetEffectiveRole(user) != "Admin" && progId != Str(user["program_id"]))
                {
                    SendForbidden(res, "Cannot edit another department's Criterion 8.");
                    return;
                }

                var items = GetList("criterion8_items");
                Dictionary<string, object> doc = null;
                foreach (Dictionary<string, object> it in items)
                {
                    if (Str(it["batch_id"]) == batchId) { doc = it; break; }
                }
                if (doc == null)
                {
                    doc = new Dictionary<string, object> { { "id", "c8-" + batchId }, { "batch_id", batchId }, { "program_id", progId } };
                    items.Add(doc);
                }
                doc["data"] = GetProp(body, "data") ?? new Dictionary<string, object>();
                doc["updated_by"] = user["email"];
                doc["updated_at"] = NowIso();

                AddAuditLog(Str(user["id"]), Str(user["email"]), Str(user["role"]), "CRITERION8_SAVED", "criterion8", batchId, new Dictionary<string, object>());
                SaveDb();
                SendJson(res, 200, new Dictionary<string, object> { { "ok", true }, { "criterion8", doc } });
            }
        }

        private static void ApiSeedSample(SimpleRequest req, SimpleResponse res, Dictionary<string, object> user)
        {
            var body = ReadJsonBody(req);
            string batchId = Str(GetProp(body, "batchId"));
            lock (DbLock)
            {
                var batch = FindByField(GetList("batches"), "id", batchId);
                if (batch == null) { SendJson(res, 404, new Dictionary<string, object> { { "error", "Batch not found." } }); return; }
                string progId = Str(batch["program_id"]);
                if (GetEffectiveRole(user) != "Admin" && progId != Str(user["program_id"]))
                {
                    SendForbidden(res, "Access denied.");
                    return;
                }
                var prog = FindByField(GetList("programs"), "id", progId);
                string dept = prog != null ? Str(prog["department"]) : "Engineering";

                // Ensure courses and surveys exist for this batch
                bool hasCourses = false;
                foreach (Dictionary<string, object> c in GetList("courses")) { if (Str(c["batch_id"]) == batchId) { hasCourses = true; break; } }
                if (!hasCourses) SeedDefaultCoursesForBatch(GetList("courses"), progId, batchId, dept);

                bool hasSurveys = false;
                foreach (Dictionary<string, object> sv in GetList("surveys")) { if (Str(sv["batch_id"]) == batchId) { hasSurveys = true; break; } }
                if (!hasSurveys) SeedDefaultSurveysForBatch(GetList("surveys"), progId, batchId);

                SeedSampleBatchWalkthrough(progId, batchId, Str(user["email"]), Str(user["name"]));
                AddAuditLog(Str(user["id"]), Str(user["email"]), Str(user["role"]), "SAMPLE_DATA_LOADED", "batch", batchId, new Dictionary<string, object>());
                SaveDb();
                SendJson(res, 200, new Dictionary<string, object> { { "ok", true } });
            }
        }

        // --------------------------------------------------------------------
        // Admin Endpoints (User Management & Audit Log)
        // --------------------------------------------------------------------

        private static void ApiAdminListUsers(SimpleResponse res)
        {
            lock (DbLock)
            {
                var list = new ArrayList();
                foreach (Dictionary<string, object> u in GetList("users"))
                {
                    list.Add(SanitizeUser(u));
                }
                SendJson(res, 200, new Dictionary<string, object> { { "users", list }, { "programs", GetList("programs") }, { "roles", GetList("roles") } });
            }
        }

        private static bool IsValidRoleName(string roleName)
        {
            if (string.IsNullOrEmpty(roleName)) return false;
            return FindByField(GetList("roles"), "name", roleName) != null;
        }

        private static void ApiAdminCreateRole(SimpleRequest req, SimpleResponse res, Dictionary<string, object> admin)
        {
            var body = ReadJsonBody(req);
            string name = Str(GetProp(body, "name")).Trim();
            string permLevel = Str(GetProp(body, "permissionLevel"), "Faculty").Trim();
            string desc = Str(GetProp(body, "description")).Trim();

            if (string.IsNullOrEmpty(name) || name.Length < 2)
            {
                SendJson(res, 400, new Dictionary<string, object> { { "error", "Role name must be at least 2 characters." } });
                return;
            }
            if (permLevel != "Faculty" && permLevel != "HOD/Coordinator" && permLevel != "Admin")
            {
                SendJson(res, 400, new Dictionary<string, object> { { "error", "Base permission level must be Faculty, HOD/Coordinator, or Admin." } });
                return;
            }

            lock (DbLock)
            {
                var roles = GetList("roles");
                foreach (Dictionary<string, object> r in roles)
                {
                    if (string.Equals(Str(r["name"]), name, StringComparison.OrdinalIgnoreCase))
                    {
                        SendJson(res, 409, new Dictionary<string, object> { { "error", "A role with this name already exists." } });
                        return;
                    }
                }
                var nr = new Dictionary<string, object>
                {
                    { "id", "role-" + GenerateRandomHex(6) },
                    { "name", name },
                    { "permission_level", permLevel },
                    { "description", desc },
                    { "is_system", false },
                    { "created_by", admin["email"] },
                    { "created_at", NowIso() }
                };
                roles.Add(nr);
                AddAuditLog(Str(admin["id"]), Str(admin["email"]), Str(admin["role"]), "ROLE_CREATED", "role", Str(nr["id"]), nr);
                SaveDb();
                SendJson(res, 201, new Dictionary<string, object> { { "ok", true }, { "role", nr } });
            }
        }

        private static void ApiAdminCreateUser(SimpleRequest req, SimpleResponse res, Dictionary<string, object> admin)
        {
            var body = ReadJsonBody(req);
            string name = Str(GetProp(body, "name")).Trim();
            string email = Str(GetProp(body, "email")).Trim().ToLowerInvariant();
            string roleName = Str(GetProp(body, "role"), "Faculty").Trim();
            string progId = Str(GetProp(body, "programId")).Trim();
            string dept = Str(GetProp(body, "department")).Trim();
            string password = Str(GetProp(body, "password"));
            bool mustChange = BoolVal(GetProp(body, "mustChangePassword"));

            if (!IsValidSritEmail(email))
            {
                SendJson(res, 400, new Dictionary<string, object> { { "error", "Only @srit.ac.in email addresses are permitted." } });
                return;
            }
            if (string.IsNullOrEmpty(name) || name.Length < 2)
            {
                SendJson(res, 400, new Dictionary<string, object> { { "error", "Full name is required." } });
                return;
            }
            if (password.Length < 8)
            {
                SendJson(res, 400, new Dictionary<string, object> { { "error", "Password must be at least 8 characters." } });
                return;
            }

            lock (DbLock)
            {
                if (!IsValidRoleName(roleName))
                {
                    SendJson(res, 400, new Dictionary<string, object> { { "error", "Invalid role selected." } });
                    return;
                }
                var users = GetList("users");
                if (FindByField(users, "email", email) != null)
                {
                    SendJson(res, 409, new Dictionary<string, object> { { "error", "An account with this @srit.ac.in email already exists." } });
                    return;
                }
                var programs = GetList("programs");
                if (!string.IsNullOrEmpty(progId))
                {
                    var mp = FindByField(programs, "id", progId);
                    if (mp != null) dept = Str(mp["department"]);
                }
                else if (!string.IsNullOrEmpty(dept))
                {
                    var mp = FindByField(programs, "department", dept);
                    if (mp != null) progId = Str(mp["id"]);
                }

                var nu = new Dictionary<string, object>
                {
                    { "id", "usr-" + GenerateRandomHex(8) },
                    { "email", email },
                    { "password_hash", HashPassword(password) },
                    { "name", name },
                    { "role", roleName },
                    { "department", string.IsNullOrEmpty(dept) ? "All Departments" : dept },
                    { "program_id", string.IsNullOrEmpty(progId) ? null : progId },
                    { "approved", true },
                    { "active", true },
                    { "email_verified", true },
                    { "must_change_password", mustChange },
                    { "created_at", NowIso() },
                    { "updated_at", NowIso() }
                };
                users.Add(nu);
                AddAuditLog(Str(admin["id"]), Str(admin["email"]), Str(admin["role"]), "ADMIN_USER_CREATED", "user", Str(nu["id"]), new Dictionary<string, object> { { "email", email }, { "role", roleName }, { "department", nu["department"] } });
                SaveDb();
                SendJson(res, 201, new Dictionary<string, object> { { "ok", true }, { "user", SanitizeUser(nu) } });
            }
        }

        private static void ApiAdminSetUserPassword(SimpleRequest req, SimpleResponse res, Dictionary<string, object> admin, string targetId)
        {
            var body = ReadJsonBody(req);
            string newPwd = Str(GetProp(body, "newPassword"));
            bool mustChange = BoolVal(GetProp(body, "mustChangePassword"));
            if (newPwd.Length < 8)
            {
                SendJson(res, 400, new Dictionary<string, object> { { "error", "New password must be at least 8 characters." } });
                return;
            }
            lock (DbLock)
            {
                var target = FindByField(GetList("users"), "id", targetId);
                if (target == null) { SendJson(res, 404, new Dictionary<string, object> { { "error", "User not found." } }); return; }

                target["password_hash"] = HashPassword(newPwd);
                target["must_change_password"] = mustChange;
                target["email_verified"] = true;
                target["updated_at"] = NowIso();

                if (targetId != Str(admin["id"]))
                {
                    var sessions = GetList("sessions");
                    for (int i = sessions.Count - 1; i >= 0; i--)
                    {
                        var s = (Dictionary<string, object>)sessions[i];
                        if (Str(s["user_id"]) == targetId) sessions.RemoveAt(i);
                    }
                }

                AddAuditLog(Str(admin["id"]), Str(admin["email"]), Str(admin["role"]), "ADMIN_USER_PASSWORD_UPDATED", "user", targetId, new Dictionary<string, object>
                {
                    { "target_email", target["email"] },
                    { "target_role", target["role"] },
                    { "must_change_password", mustChange }
                });
                SaveDb();
                SendJson(res, 200, new Dictionary<string, object> { { "ok", true }, { "user", SanitizeUser(target) } });
            }
        }

        private static void ApiAdminSetRolePassword(SimpleRequest req, SimpleResponse res, Dictionary<string, object> admin)
        {
            var body = ReadJsonBody(req);
            string roleName = Str(GetProp(body, "role")).Trim();
            string newPwd = Str(GetProp(body, "newPassword"));
            bool mustChange = BoolVal(GetProp(body, "mustChangePassword"));

            if (string.IsNullOrEmpty(roleName) || newPwd.Length < 8)
            {
                SendJson(res, 400, new Dictionary<string, object> { { "error", "Role and a password of at least 8 characters are required." } });
                return;
            }

            lock (DbLock)
            {
                if (!IsValidRoleName(roleName))
                {
                    SendJson(res, 400, new Dictionary<string, object> { { "error", "Selected role was not found." } });
                    return;
                }
                int updatedCount = 0;
                var updatedIds = new List<string>();
                foreach (Dictionary<string, object> u in GetList("users"))
                {
                    if (Str(u["role"]) == roleName)
                    {
                        u["password_hash"] = HashPassword(newPwd);
                        u["must_change_password"] = mustChange;
                        u["email_verified"] = true;
                        u["updated_at"] = NowIso();
                        updatedIds.Add(Str(u["id"]));
                        updatedCount++;
                    }
                }
                if (updatedCount == 0)
                {
                    SendJson(res, 404, new Dictionary<string, object> { { "error", "No users currently hold the role '" + roleName + "'. Assign or create a user with this role first." } });
                    return;
                }
                var sessions = GetList("sessions");
                string adminId = Str(admin["id"]);
                for (int i = sessions.Count - 1; i >= 0; i--)
                {
                    var s = (Dictionary<string, object>)sessions[i];
                    string suid = Str(s["user_id"]);
                    if (suid != adminId && updatedIds.Contains(suid)) sessions.RemoveAt(i);
                }

                AddAuditLog(adminId, Str(admin["email"]), Str(admin["role"]), "ADMIN_ROLE_PASSWORD_UPDATED", "role", roleName, new Dictionary<string, object>
                {
                    { "updated_users", updatedCount },
                    { "must_change_password", mustChange }
                });
                SaveDb();
                SendJson(res, 200, new Dictionary<string, object> { { "ok", true }, { "updatedCount", updatedCount } });
            }
        }

        private static void ApiAdminUpdateUser(SimpleRequest req, SimpleResponse res, Dictionary<string, object> admin, string targetId)
        {
            var body = ReadJsonBody(req);
            string newRole = Str(GetProp(body, "role"));
            string newDept = Str(GetProp(body, "department"));
            string newProgId = Str(GetProp(body, "programId"));
            bool approved = BoolVal(GetProp(body, "approved"));
            bool active = BoolVal(GetProp(body, "active"));

            lock (DbLock)
            {
                if (!IsValidRoleName(newRole))
                {
                    SendJson(res, 400, new Dictionary<string, object> { { "error", "Invalid role." } });
                    return;
                }

                var target = FindByField(GetList("users"), "id", targetId);
                if (target == null) { SendJson(res, 404, new Dictionary<string, object> { { "error", "User not found." } }); return; }

                var roleDef = FindByField(GetList("roles"), "name", newRole);
                string newPerm = roleDef != null ? Str(roleDef["permission_level"]) : "Faculty";

                // Prevent Admin from deactivating or demoting themselves
                if (Str(target["id"]) == Str(admin["id"]) && (!active || newPerm != "Admin"))
                {
                    SendJson(res, 400, new Dictionary<string, object> { { "error", "Admin cannot demote or deactivate themselves." } });
                    return;
                }

                var oldSnapshot = new Dictionary<string, object>
                {
                    { "role", target["role"] }, { "department", target["department"] },
                    { "program_id", target["program_id"] }, { "approved", target["approved"] }, { "active", target["active"] }
                };

                var programs = GetList("programs");
                if (string.IsNullOrEmpty(newProgId) && !string.IsNullOrEmpty(newDept))
                {
                    var mp = FindByField(programs, "department", newDept);
                    if (mp != null) newProgId = Str(mp["id"]);
                }
                else if (!string.IsNullOrEmpty(newProgId))
                {
                    var mp = FindByField(programs, "id", newProgId);
                    if (mp != null) newDept = Str(mp["department"]);
                }

                target["role"] = newRole;
                target["department"] = newDept;
                target["program_id"] = string.IsNullOrEmpty(newProgId) ? null : newProgId;
                target["approved"] = approved;
                target["active"] = active;
                target["updated_at"] = NowIso();

                AddAuditLog(Str(admin["id"]), Str(admin["email"]), "Admin", "USER_ROLE_UPDATED", "user", targetId, new Dictionary<string, object>
                {
                    { "target_email", target["email"] },
                    { "before", oldSnapshot },
                    { "after", new Dictionary<string, object> { { "role", newRole }, { "department", newDept }, { "approved", approved }, { "active", active } } }
                });
                SaveDb();
                SendJson(res, 200, new Dictionary<string, object> { { "ok", true }, { "user", SanitizeUser(target) } });
            }
        }

        private static void ApiAdminAuditLog(SimpleResponse res)
        {
            lock (DbLock)
            {
                var logs = GetList("audit_log");
                var rev = new ArrayList();
                for (int i = logs.Count - 1; i >= 0 && rev.Count < 300; i--)
                {
                    rev.Add(logs[i]);
                }
                SendJson(res, 200, new Dictionary<string, object> { { "logs", rev } });
            }
        }

        private static void ApiAdminCreateProgram(SimpleRequest req, SimpleResponse res, Dictionary<string, object> admin)
        {
            var body = ReadJsonBody(req);
            string code = Str(GetProp(body, "code")).Trim().ToUpperInvariant();
            string name = Str(GetProp(body, "name")).Trim();
            string dept = Str(GetProp(body, "department")).Trim();
            if (string.IsNullOrEmpty(code) || string.IsNullOrEmpty(name) || string.IsNullOrEmpty(dept))
            {
                SendJson(res, 400, new Dictionary<string, object> { { "error", "Code, name, and department are required." } });
                return;
            }
            lock (DbLock)
            {
                var programs = GetList("programs");
                if (FindByField(programs, "department", dept) != null)
                {
                    SendJson(res, 409, new Dictionary<string, object> { { "error", "Program for this department already exists." } });
                    return;
                }
                var np = new Dictionary<string, object>
                {
                    { "id", "prog-" + code.ToLower() }, { "code", code }, { "name", name }, { "department", dept }, { "degree", "B.Tech" },
                    { "psos", new ArrayList {
                        new Dictionary<string, object> { { "id", "PSO1" }, { "title", "Core Engineering in " + dept } },
                        new Dictionary<string, object> { { "id", "PSO2" }, { "title", "Design & Practice in " + dept } }
                    } }
                };
                programs.Add(np);
                AddAuditLog(Str(admin["id"]), Str(admin["email"]), "Admin", "PROGRAM_CREATED", "program", Str(np["id"]), np);
                SaveDb();
                SendJson(res, 201, new Dictionary<string, object> { { "ok", true }, { "program", np } });
            }
        }

        // --------------------------------------------------------------------
        // Auth, Crypto, Email & Static Helpers
        // --------------------------------------------------------------------

        private static Dictionary<string, object> AuthenticateRequest(SimpleRequest req)
        {
            string rawToken = ExtractSessionToken(req);
            if (string.IsNullOrEmpty(rawToken)) return null;
            string hash = Sha256Hex(rawToken);

            lock (DbLock)
            {
                var sessions = GetList("sessions");
                foreach (Dictionary<string, object> s in sessions)
                {
                    if (Str(s["id"]) == hash)
                    {
                        DateTime exp = DateTime.Parse(Str(s["expires_at"])).ToUniversalTime();
                        if (exp < DateTime.UtcNow) return null;
                        return FindByField(GetList("users"), "id", Str(s["user_id"]));
                    }
                }
            }
            return null;
        }

        private static string ExtractSessionToken(SimpleRequest req)
        {
            string val;
            if (!req.Cookies.TryGetValue("srit_nba_session", out val) || string.IsNullOrEmpty(val)) return null;
            string[] parts = val.Split('.');
            if (parts.Length != 2) return null;
            string expectedSig = HmacSha256Hex(parts[0], SessionSecret);
            if (!ConstantTimeEquals(parts[1], expectedSig)) return null;
            return parts[0];
        }

        private static string SignSessionCookie(string token)
        {
            return token + "." + HmacSha256Hex(token, SessionSecret);
        }

        private static bool IsValidSritEmail(string email)
        {
            if (string.IsNullOrEmpty(email)) return false;
            return Regex.IsMatch(email, @"^[^@\s]+@srit\.ac\.in$", RegexOptions.IgnoreCase);
        }

        private static string HashPassword(string password)
        {
            byte[] salt = new byte[16];
            using (var rng = new RNGCryptoServiceProvider())
            {
                rng.GetBytes(salt);
            }
            byte[] hash = Pbkdf2Sha256(password, salt, 60000, 32);
            return "pbkdf2_sha256$60000$" + Convert.ToBase64String(salt) + "$" + Convert.ToBase64String(hash);
        }

        private static bool VerifyPassword(string password, string stored)
        {
            if (string.IsNullOrEmpty(password) || string.IsNullOrEmpty(stored)) return false;
            string[] parts = stored.Split('$');
            if (parts.Length != 4 || parts[0] != "pbkdf2_sha256") return false;
            int iterations = int.Parse(parts[1]);
            byte[] salt = Convert.FromBase64String(parts[2]);
            byte[] expected = Convert.FromBase64String(parts[3]);
            byte[] actual = Pbkdf2Sha256(password, salt, iterations, expected.Length);
            return ConstantTimeEqualsBytes(actual, expected);
        }

        private static byte[] Pbkdf2Sha256(string password, byte[] salt, int iterations, int length)
        {
            byte[] pwdBytes = Encoding.UTF8.GetBytes(password);
            using (var hmac = new HMACSHA256(pwdBytes))
            {
                int hashLen = hmac.HashSize / 8;
                int blocks = (length + hashLen - 1) / hashLen;
                byte[] output = new byte[blocks * hashLen];
                for (int block = 1; block <= blocks; block++)
                {
                    byte[] input = new byte[salt.Length + 4];
                    Buffer.BlockCopy(salt, 0, input, 0, salt.Length);
                    input[salt.Length] = (byte)(block >> 24);
                    input[salt.Length + 1] = (byte)(block >> 16);
                    input[salt.Length + 2] = (byte)(block >> 8);
                    input[salt.Length + 3] = (byte)block;

                    byte[] u = hmac.ComputeHash(input);
                    byte[] t = new byte[u.Length];
                    Buffer.BlockCopy(u, 0, t, 0, u.Length);
                    for (int i = 2; i <= iterations; i++)
                    {
                        u = hmac.ComputeHash(u);
                        for (int j = 0; j < t.Length; j++) t[j] ^= u[j];
                    }
                    Buffer.BlockCopy(t, 0, output, (block - 1) * hashLen, hashLen);
                }
                byte[] res = new byte[length];
                Buffer.BlockCopy(output, 0, res, 0, length);
                return res;
            }
        }

        private static string Sha256Hex(string input)
        {
            using (var sha = SHA256.Create())
            {
                byte[] bytes = sha.ComputeHash(Encoding.UTF8.GetBytes(input));
                return BytesToHex(bytes);
            }
        }

        private static string HmacSha256Hex(string input, string secret)
        {
            using (var hmac = new HMACSHA256(Encoding.UTF8.GetBytes(secret)))
            {
                return BytesToHex(hmac.ComputeHash(Encoding.UTF8.GetBytes(input)));
            }
        }

        private static string GenerateRandomHex(int byteCount)
        {
            byte[] buf = new byte[byteCount];
            using (var rng = new RNGCryptoServiceProvider()) rng.GetBytes(buf);
            return BytesToHex(buf);
        }

        private static string GenerateNumericOtp(int digits)
        {
            byte[] buf = new byte[4];
            using (var rng = new RNGCryptoServiceProvider()) rng.GetBytes(buf);
            uint val = BitConverter.ToUInt32(buf, 0) % 1000000;
            return val.ToString("D" + digits);
        }

        private static string BytesToHex(byte[] bytes)
        {
            var sb = new StringBuilder(bytes.Length * 2);
            foreach (byte b in bytes) sb.Append(b.ToString("x2"));
            return sb.ToString();
        }

        private static bool ConstantTimeEquals(string a, string b)
        {
            if (a == null || b == null || a.Length != b.Length) return false;
            int diff = 0;
            for (int i = 0; i < a.Length; i++) diff |= a[i] ^ b[i];
            return diff == 0;
        }

        private static bool ConstantTimeEqualsBytes(byte[] a, byte[] b)
        {
            if (a == null || b == null || a.Length != b.Length) return false;
            int diff = 0;
            for (int i = 0; i < a.Length; i++) diff |= a[i] ^ b[i];
            return diff == 0;
        }

        private static bool IsRateLimited(string bucketKey, int maxRequests, int windowMinutes)
        {
            lock (RateLock)
            {
                DateTime cutoff = DateTime.UtcNow.AddMinutes(-windowMinutes);
                List<DateTime> list;
                if (!RateBuckets.TryGetValue(bucketKey, out list))
                {
                    list = new List<DateTime>();
                    RateBuckets[bucketKey] = list;
                }
                list.RemoveAll(delegate(DateTime t) { return t < cutoff; });
                if (list.Count >= maxRequests) return true;
                list.Add(DateTime.UtcNow);
                return false;
            }
        }

        private static void DispatchEmail(string to, string subject, string body)
        {
            string smtpHost = Environment.GetEnvironmentVariable("SMTP_HOST");
            if (!string.IsNullOrEmpty(smtpHost))
            {
                try
                {
                    int smtpPort = 587;
                    int.TryParse(Environment.GetEnvironmentVariable("SMTP_PORT"), out smtpPort);
                    if (smtpPort <= 0) smtpPort = 587;
                    string smtpUser = Environment.GetEnvironmentVariable("SMTP_USER");
                    string smtpPass = Environment.GetEnvironmentVariable("SMTP_PASS");
                    string smtpFrom = Environment.GetEnvironmentVariable("SMTP_FROM");
                    if (string.IsNullOrEmpty(smtpFrom)) smtpFrom = "nba-noreply@srit.ac.in";

                    using (var client = new SmtpClient(smtpHost, smtpPort))
                    {
                        client.EnableSsl = string.Equals(Environment.GetEnvironmentVariable("SMTP_SECURE"), "true", StringComparison.OrdinalIgnoreCase);
                        if (!string.IsNullOrEmpty(smtpUser)) client.Credentials = new NetworkCredential(smtpUser, smtpPass);
                        var mail = new MailMessage(smtpFrom, to, subject, body);
                        client.Send(mail);
                    }
                    return;
                }
                catch (Exception ex)
                {
                    Console.Error.WriteLine("SMTP send failed: " + ex.Message);
                }
            }

            if (AllowDevOutbox)
            {
                lock (DbLock)
                {
                    var list = ReadOutbox();
                    list.Add(new Dictionary<string, object>
                    {
                        { "to", to },
                        { "subject", subject },
                        { "body", body },
                        { "sent_at", NowIso() }
                    });
                    File.WriteAllText(OutboxPath, Json.Serialize(list), Encoding.UTF8);
                }
            }
            Console.WriteLine("[EMAIL -> " + to + "] " + subject);
        }

        private static ArrayList ReadOutbox()
        {
            if (!File.Exists(OutboxPath)) return new ArrayList();
            try
            {
                var list = Json.Deserialize<ArrayList>(File.ReadAllText(OutboxPath, Encoding.UTF8));
                return list ?? new ArrayList();
            }
            catch { return new ArrayList(); }
        }

        private static void AddAuditLog(string actorId, string actorEmail, string actorRole, string action, string entityType, string entityId, object details)
        {
            var entry = new Dictionary<string, object>
            {
                { "id", "aud-" + GenerateRandomHex(6) },
                { "actor_id", actorId },
                { "actor_email", actorEmail },
                { "actor_role", actorRole },
                { "action", action },
                { "entity_type", entityType },
                { "entity_id", entityId },
                { "details", details },
                { "created_at", NowIso() }
            };
            GetList("audit_log").Add(entry);
        }

        private static Dictionary<string, object> SanitizeUser(Dictionary<string, object> u)
        {
            if (u == null) return null;
            return new Dictionary<string, object>
            {
                { "id", u["id"] },
                { "email", u["email"] },
                { "name", u["name"] },
                { "role", u["role"] },
                { "permission_level", GetEffectiveRole(u) },
                { "department", u["department"] },
                { "program_id", u["program_id"] },
                { "approved", BoolVal(u["approved"]) },
                { "active", BoolVal(u["active"]) },
                { "email_verified", BoolVal(u["email_verified"]) },
                { "must_change_password", BoolVal(u["must_change_password"]) },
                { "created_at", u["created_at"] }
            };
        }

        private static Dictionary<string, object> FindByField(ArrayList list, string field, string value)
        {
            if (list == null) return null;
            foreach (object obj in list)
            {
                var d = obj as Dictionary<string, object>;
                if (d != null && d.ContainsKey(field) && Str(d[field]) == value) return d;
            }
            return null;
        }

        private static Dictionary<string, object> ReadJsonBody(SimpleRequest req)
        {
            string raw = req.BodyText ?? "";
            if (string.IsNullOrEmpty(raw)) return new Dictionary<string, object>();
            return Json.Deserialize<Dictionary<string, object>>(raw);
        }

        private static object GetProp(Dictionary<string, object> d, string key)
        {
            if (d == null || !d.ContainsKey(key)) return null;
            return d[key];
        }

        private static string Str(object o, string fallback = "")
        {
            return o == null ? fallback : Convert.ToString(o);
        }

        private static bool BoolVal(object o)
        {
            if (o == null) return false;
            if (o is bool) return (bool)o;
            bool res;
            return bool.TryParse(Convert.ToString(o), out res) && res;
        }

        private static double NumVal(object o, double fallback)
        {
            if (o == null) return fallback;
            double v;
            return double.TryParse(Convert.ToString(o), out v) ? v : fallback;
        }

        private static string NowIso()
        {
            return DateTime.UtcNow.ToString("o");
        }

        private static string GetBaseUrl(SimpleRequest req)
        {
            string envUrl = Environment.GetEnvironmentVariable("APP_BASE_URL");
            if (!string.IsNullOrEmpty(envUrl)) return envUrl.TrimEnd('/');
            return "http://" + (req.Authority ?? "localhost");
        }

        private static void SendForbidden(SimpleResponse res, string msg)
        {
            SendJson(res, 403, new Dictionary<string, object> { { "error", msg } });
        }

        private static void SendJson(SimpleResponse res, int statusCode, object payload)
        {
            byte[] buf = Encoding.UTF8.GetBytes(Json.Serialize(payload));
            res.StatusCode = statusCode;
            res.ContentType = "application/json; charset=utf-8";
            res.Send(buf);
        }

        private static void ServeStaticFile(SimpleContext ctx, string urlPath)
        {
            string rel = urlPath.TrimStart('/').Replace('/', Path.DirectorySeparatorChar);
            if (string.IsNullOrEmpty(rel)) rel = "index.html";
            string fullPath = Path.GetFullPath(Path.Combine(RootDir, rel));

            // Prevent directory traversal & block server data directory from static serving
            if (!fullPath.StartsWith(RootDir, StringComparison.OrdinalIgnoreCase) ||
                fullPath.IndexOf(Path.Combine(RootDir, "server"), StringComparison.OrdinalIgnoreCase) == 0 ||
                Path.GetFileName(fullPath).StartsWith(".env", StringComparison.OrdinalIgnoreCase))
            {
                ctx.Response.StatusCode = 403;
                ctx.Response.Send(new byte[0]);
                return;
            }

            if (!File.Exists(fullPath))
            {
                ctx.Response.StatusCode = 404;
                ctx.Response.Send(new byte[0]);
                return;
            }

            byte[] bytes = File.ReadAllBytes(fullPath);
            ctx.Response.StatusCode = 200;
            ctx.Response.ContentType = GetMimeType(fullPath);
            ctx.Response.AddHeader("Cache-Control", "no-store, max-age=0");
            ctx.Response.Send(bytes);
        }

        private static string GetMimeType(string path)
        {
            string ext = Path.GetExtension(path).ToLowerInvariant();
            if (ext == ".html") return "text/html; charset=utf-8";
            if (ext == ".js") return "application/javascript; charset=utf-8";
            if (ext == ".css") return "text/css; charset=utf-8";
            if (ext == ".json") return "application/json; charset=utf-8";
            if (ext == ".png") return "image/png";
            if (ext == ".jpg" || ext == ".jpeg") return "image/jpeg";
            if (ext == ".svg") return "image/svg+xml";
            if (ext == ".csv") return "text/csv; charset=utf-8";
            return "application/octet-stream";
        }
    }
}
