// Adapted from Context Manager (MIT). See third-party/Context-Manager-LICENSE.txt.
using System;
using System.IO;
using System.IO.Compression;
using System.Diagnostics;
using System.Windows.Forms;
using System.Drawing;
using System.Reflection;
using System.Security.Cryptography;
using System.Threading.Tasks;
using System.Text;
internal static partial class Installer {
  const string ArchiveResource = "CourseDesk.Payload.zip";
  const string HashResource = "CourseDesk.Payload.sha256";
  const string TempPrefix = "CourseDesk-setup-";

  sealed class Payload : IDisposable {
    public string Directory;
    public string TemporaryRoot;
    public void Dispose() {
      if (TemporaryRoot == null || !System.IO.Directory.Exists(TemporaryRoot)) return;
      var temp = Path.GetFullPath(Path.GetTempPath()).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
      var full = Path.GetFullPath(TemporaryRoot);
      if (!full.StartsWith(temp + TempPrefix, StringComparison.OrdinalIgnoreCase) ||
          !String.Equals(Path.GetDirectoryName(full), temp.TrimEnd(Path.DirectorySeparatorChar), StringComparison.OrdinalIgnoreCase))
        throw new IOException("Refusing to clean a path outside the installer temporary directory.");
      CheckNoLinks(full);
      for (var attempt = 0; ; attempt++) {
        try { System.IO.Directory.Delete(full, true); break; }
        catch (IOException) { if (attempt >= 4) throw; System.Threading.Thread.Sleep(200); }
        catch (UnauthorizedAccessException) { if (attempt >= 4) throw; System.Threading.Thread.Sleep(200); }
      }
    }
  }

  static void CheckNoLinks(string directory) {
    if ((File.GetAttributes(directory) & FileAttributes.ReparsePoint) != 0)
      throw new IOException("Installer temporary files contain a link.");
    foreach (var child in System.IO.Directory.GetFileSystemEntries(directory)) {
      var attributes = File.GetAttributes(child);
      if ((attributes & FileAttributes.ReparsePoint) != 0) throw new IOException("Installer temporary files contain a link.");
      if ((attributes & FileAttributes.Directory) != 0) CheckNoLinks(child);
    }
  }

  static Payload PreparePayload(string zipPath, string digest) {
    var assembly = Assembly.GetExecutingAssembly();
    bool lzma2 = assembly.GetManifestResourceInfo("CourseDesk.Payload.7z") != null;
    using (var archive = zipPath == null
      ? assembly.GetManifestResourceStream(lzma2 ? "CourseDesk.Payload.7z" : ArchiveResource)
      : File.OpenRead(zipPath)) {
      if (archive == null) throw new IOException("安装文件不完整，请使用完整的 Setup.exe。");
      using (var hash = zipPath == null ? assembly.GetManifestResourceStream(HashResource)
        : new MemoryStream(Encoding.ASCII.GetBytes(digest))) {
        if (hash == null) throw new IOException("Installer checksum is missing.");
        string expected;
        using (var reader = new StreamReader(hash)) expected = reader.ReadToEnd().Trim();
        string actual;
        using (var sha = SHA256.Create()) actual = BitConverter.ToString(sha.ComputeHash(archive)).Replace("-", "").ToLowerInvariant();
        if (expected.Length != 64 || !String.Equals(expected, actual, StringComparison.OrdinalIgnoreCase))
          throw new IOException("安装包校验失败，请重新下载。 / Installer checksum verification failed.");
      }
      archive.Position = 0;
      var temporary = Path.Combine(Path.GetTempPath(), TempPrefix + Guid.NewGuid().ToString("N"));
      var payload = new Payload { TemporaryRoot = temporary, Directory = Path.Combine(temporary, "payload") };
      try {
        System.IO.Directory.CreateDirectory(payload.Directory);
        var prefix = Path.GetFullPath(payload.Directory) + Path.DirectorySeparatorChar;
        // The decoder only writes a ZIP to stdout. Our existing ZIP reader
        // continues to validate every destination before creating any file.
        using (var decoded = lzma2 ? DecodeLzma2(assembly, archive, temporary) : null)
        using (var zip = new ZipArchive(decoded ?? archive, ZipArchiveMode.Read, true)) {
          long remaining = 2L * 1024 * 1024 * 1024;
          if (zip.Entries.Count > 5000) throw new IOException("安装包文件数量异常。");
          foreach (var entry in zip.Entries) {
            remaining -= entry.Length;
            if (remaining < 0) throw new IOException("安装包解压大小异常。");
            var name = entry.FullName.Replace('/', Path.DirectorySeparatorChar);
            var destination = Path.GetFullPath(Path.Combine(payload.Directory, name));
            if (name.IndexOf(':') >= 0 || Path.IsPathRooted(name) ||
                !destination.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) ||
                ((entry.ExternalAttributes >> 16) & 0xF000) == 0xA000)
              throw new IOException("Installer archive contains an unsafe path.");
            if (entry.Name.Length == 0) { System.IO.Directory.CreateDirectory(destination); continue; }
            System.IO.Directory.CreateDirectory(Path.GetDirectoryName(destination));
            using (var input = entry.Open())
            using (var output = new FileStream(destination, FileMode.CreateNew, FileAccess.Write)) input.CopyTo(output);
          }
        }
        if (!File.Exists(Path.Combine(payload.Directory, "payload-manifest.json"))) throw new IOException("Installer manifest is missing.");
        return payload;
      } catch { payload.Dispose(); throw; }
    }
  }

  static FileStream DecodeLzma2(Assembly assembly, Stream archive, string temporary) {
    var decoder = Path.Combine(temporary, "7zr.exe");
    using (var resource = assembly.GetManifestResourceStream("CourseDesk.Decoder.exe")) {
      if (resource == null) throw new IOException("Installer decoder is missing.");
      using (var sha = SHA256.Create()) {
        var digest = BitConverter.ToString(sha.ComputeHash(resource)).Replace("-", "").ToLowerInvariant();
        if (!String.Equals(digest, DecoderIdentity.SHA256, StringComparison.Ordinal))
          throw new IOException("Installer decoder checksum verification failed.");
      }
      resource.Position = 0;
      using (var output = new FileStream(decoder, FileMode.CreateNew, FileAccess.Write)) resource.CopyTo(output);
    }
    var compressed = Path.Combine(temporary, "payload.7z");
    using (var output = new FileStream(compressed, FileMode.CreateNew, FileAccess.Write)) archive.CopyTo(output);
    var decoded = Path.Combine(temporary, "payload.zip");
    var info = new ProcessStartInfo(decoder) {
      Arguments = "e -so -bd -y " + Quote(compressed), WorkingDirectory = temporary,
      UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true
    };
    using (var process = Process.Start(info)) {
      var stderr = process.StandardError.ReadToEndAsync();
      var copy = Task.Run(() => {
        using (var output = new FileStream(decoded, FileMode.CreateNew, FileAccess.Write)) {
          var buffer = new byte[65536]; long total = 0; int count;
          while ((count = process.StandardOutput.BaseStream.Read(buffer, 0, buffer.Length)) > 0) {
            total += count;
            if (total > 2L * 1024 * 1024 * 1024) throw new IOException("Installer decoded archive exceeds its size limit.");
            output.Write(buffer, 0, count);
          }
        }
      });
      try {
        if (!copy.Wait(TimeSpan.FromMinutes(3))) throw new IOException("Installer decompression timed out.");
        if (!process.WaitForExit(30000)) throw new IOException("Installer decoder did not exit.");
        if (process.ExitCode != 0) throw new IOException("Installer decompression failed: " + stderr.GetAwaiter().GetResult());
      } finally {
        if (!process.HasExited) { process.Kill(); process.WaitForExit(); }
        // Let the reader close its file before Payload.Dispose removes the tree.
        try { copy.GetAwaiter().GetResult(); } catch { }
      }
    }
    File.Delete(compressed); File.Delete(decoder);
    return new FileStream(decoded, FileMode.Open, FileAccess.Read);
  }

}
