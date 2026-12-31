using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Diagnostics;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;
using System.Threading;
using Microsoft.Win32;

internal static partial class Installer {
  const string Key = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\FZU-CourseDesk";
  const string Name = "福大课表";
  const string Maintenance = "CourseDesk-Maintenance.exe";
  const string ManifestFile = "payload-manifest.json";
  static readonly string VersionText = Assembly.GetExecutingAssembly().GetName().Version.ToString(3);
  static readonly string Root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "FZU-CourseDesk");
  static readonly string AppDir = Path.Combine(Root, "app");
  static readonly string Binary = Path.Combine(AppDir, Name+".exe");
  static readonly string DesktopLink = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), Name+".lnk");
  static readonly string StartLink = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), Name+".lnk");
  static readonly StringComparer Paths = StringComparer.OrdinalIgnoreCase;

  public sealed class Manifest {
    public string product {get;set;}
    public string version {get;set;}
    public string arch {get;set;}
    public string runtime {get;set;}
    public Dictionary<string,string> files {get;set;}
  }
  static Manifest ReadManifest(string folder) {
    string file=Path.Combine(folder,ManifestFile);
    if (!File.Exists(file)) throw new IOException("此目录不属于福大课表安装版，已停止操作。");
    var data = new JavaScriptSerializer().Deserialize<Manifest>(File.ReadAllText(file));
    Version v;
    if (data == null || data.product!="fzu-coursedesk" || data.arch!="x64" ||
        !Version.TryParse(data.version, out v) || data.files==null ||
        !data.files.ContainsKey(Name+".exe") || !data.files.ContainsKey(Maintenance) ||
        (data.runtime=="webview2"
          ? (!data.files.ContainsKey("WebView2Loader.dll") || !data.files.ContainsKey("Rust-Licenses.txt"))
          : (data.runtime!=null || !data.files.ContainsKey("resources/app/native/course-engine.exe") ||
             !data.files.ContainsKey("resources/app/desktop/main.mjs"))))
      throw new IOException("安装清单无效，请重新下载安装包。");
    return data;
  }
  static string Hash(string file) {
    using (var input=File.OpenRead(file))
    using (var sha=SHA256.Create()) return BitConverter.ToString(sha.ComputeHash(input)).Replace("-","").ToLowerInvariant();
  }
  static void ValidatePayload(string folder, string expected) {
    CheckNoLinks(folder);
    Manifest data=ReadManifest(folder);
    if (data.version!=expected || FileVersionInfo.GetVersionInfo(Path.Combine(folder,Name+".exe")).ProductVersion!=expected ||
        new Version(FileVersionInfo.GetVersionInfo(Path.Combine(folder,Maintenance)).FileVersion).ToString(3)!=expected)
      throw new IOException("安装文件版本不匹配。");
    int count=0;
    foreach (var file in Directory.EnumerateFiles(folder,"*",SearchOption.AllDirectories)) {
      string name=file.Substring(folder.Length+1).Replace('\\','/');
      if (name==ManifestFile) continue;
      string digest;
      if (!data.files.TryGetValue(name,out digest) || digest!=Hash(file)) throw new IOException("文件校验失败 · "+name);
      count++;
    }
    if (count!=data.files.Count) throw new IOException("安装文件不完整。");
  }
  static void CheckRoot() {
    if (!Environment.Is64BitOperatingSystem) throw new IOException("本安装包适用于 64 位 Windows。");
    if (Directory.Exists(Root) && (File.GetAttributes(Root)&FileAttributes.ReparsePoint)!=0)
      throw new IOException("安装目录是链接，已停止操作。");
  }
  static bool HasExtraFiles(string folder, Manifest installed) {
    return Directory.GetFiles(folder,"*",SearchOption.AllDirectories).Any(file=>{
      string name=file.Substring(folder.Length+1).Replace('\\','/');
      return name!=ManifestFile && !installed.files.ContainsKey(name);
    });
  }
  static void RemoveTemporary(string directory) {
    if (!Directory.Exists(directory)) return;
    var full=Path.GetFullPath(directory);
    if (!Paths.Equals(Path.GetDirectoryName(full),Root) ||
        !System.Text.RegularExpressions.Regex.IsMatch(Path.GetFileName(full),@"^(stage|previous)-[0-9a-f]{32}$"))
       throw new IOException("临时目录校验失败。");
    CheckNoLinks(full);
    Directory.Delete(full,true);
  }
  static void CloseInstalled() {
    // Ask only this installation to flush its drafts. Never terminate Electron or other copies by name.
    foreach (var process in Process.GetProcessesByName(Name)) {
      using(process) {
        try {
          if (process.MainWindowHandle==IntPtr.Zero || !Paths.Equals(process.MainModule.FileName,Binary)) continue;
          if (!process.CloseMainWindow() || !process.WaitForExit(16000))
            throw new IOException("请先保存预选并退出正在运行的福大课表，再重试。");
        } catch (InvalidOperationException) { }
      }
    }
  }
  static void Shortcut(string link, bool remove) {
    if (remove && !File.Exists(link)) return;
    dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
    dynamic item=shell.CreateShortcut(link);
    if (File.Exists(link) && !Paths.Equals((string)item.TargetPath,Binary)) return;
    if (remove) { File.Delete(link); return; }
    item.TargetPath=Binary;
    item.WorkingDirectory=AppDir;
    item.Description="福大课表 · 课表与投分选课";
    item.IconLocation=Binary+",0";
    item.Save();
  }
  static void Register(string version,bool desktop) {
    using (var k=Registry.CurrentUser.CreateSubKey(Key)) {
      k.SetValue("DisplayName",Name);
      k.SetValue("DisplayIcon",Binary+",0");
      k.SetValue("Publisher","FZU CourseDesk");
      k.SetValue("DisplayVersion",version);
      k.SetValue("InstallLocation",AppDir);
      k.SetValue("UninstallString",Quote(Path.Combine(AppDir,Maintenance))+" --remove-ui");
      k.SetValue("QuietUninstallString",Quote(Path.Combine(AppDir,Maintenance))+" --uninstall");
      k.SetValue("NoModify",1,RegistryValueKind.DWord);
      k.SetValue("NoRepair",1,RegistryValueKind.DWord);
      k.SetValue("EstimatedSize",(int)(Directory.EnumerateFiles(AppDir,"*",SearchOption.AllDirectories).Sum(f=>new FileInfo(f).Length)/1024),RegistryValueKind.DWord);
    }
    Shortcut(StartLink,false);
    if (desktop) Shortcut(DesktopLink,false);
  }
  static void Unregister() {
    Shortcut(DesktopLink,true);
    Shortcut(StartLink,true);
    Registry.CurrentUser.DeleteSubKey(Key,false);
  }
  static void Retire(string folder, bool extra, Action<string> report) {
    if (!extra) {
      try { RemoveTemporary(folder); return; } catch(IOException) {} catch(UnauthorizedAccessException) {}
    }
    report("原文件保留在 "+folder);
  }
  static void RunInstall(bool remove,bool launch,bool desktop,string updateVersion,string digest,Action<string> report) {
    using (var guard=new Mutex(false,@"Local\FZU-CourseDesk-Install")) {
      try {
        if (!guard.WaitOne(0)) throw new IOException("已有安装程序正在运行。");
      } catch (AbandonedMutexException) {}
      try {
        CheckRoot();
        Manifest prior=null;
        bool extra=false;
        if (Directory.Exists(AppDir)) {
          CheckNoLinks(AppDir);
          prior=ReadManifest(AppDir);
          extra=HasExtraFiles(AppDir,prior);
        }
        string id=Guid.NewGuid().ToString("N"), backup=Path.Combine(Root,"previous-"+id);
        if (remove) {
          if (prior==null) {report("尚未安装。"); return;}
          report("正在卸载并保留账号与课表…");
          CloseInstalled();
          Directory.Move(AppDir,backup);
          try {Unregister();} catch {Directory.Move(backup,AppDir); Register(prior.version,desktop); throw;}
          Retire(backup,extra,report);
          if (!Directory.EnumerateFileSystemEntries(Root).Any()) Directory.Delete(Root);
          report("已卸载，账号、课表和预选均已保留。");
          return;
        }
        string version=updateVersion??VersionText, archive=null;
        if (updateVersion!=null) {
          if (prior==null || new Version(version)<=new Version(prior.version) || version!=new Version(version).ToString(3))
            throw new IOException("当前版本已变化，请重新检查更新。");
          archive=Path.Combine(Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location),"FZU-CourseDesk-"+version+"-windows-x64.zip");
          desktop=File.Exists(DesktopLink);
        } else if (prior!=null && new Version(version)<new Version(prior.version)) {
          throw new IOException("已安装更高版本，请使用最新安装包。");
        }
        report("正在验证安装包并解压…");
        string stage=Path.Combine(Root,"stage-"+id);
        try {
          using (var payload=PreparePayload(archive,digest)) {
            CheckNoLinks(payload.Directory);
            Directory.CreateDirectory(stage);
            foreach(string file in Directory.GetFiles(payload.Directory,"*",SearchOption.AllDirectories)) {
              var target=Path.Combine(stage,file.Substring(payload.Directory.Length+1));
              Directory.CreateDirectory(Path.GetDirectoryName(target));
              File.Copy(file,target);
            }
          }
          report("正在核对版本和程序文件…");
          ValidatePayload(stage,version);
          report("正在更新应用与快捷方式…");
          if (prior!=null) {CloseInstalled();Directory.Move(AppDir,backup);}
          bool swapped=false;
          try {
            Directory.Move(stage,AppDir);
            swapped=true;
            Register(version,desktop);
          } catch {
            if (swapped) Directory.Move(AppDir,stage);
            if (prior!=null) {Directory.Move(backup,AppDir); Register(prior.version,desktop);}
            else Unregister();
            throw;
          }
          if (prior!=null) Retire(backup,extra,report);
          report("已安装福大课表 "+version+"，所有账号和草稿均已保留。");
          if (archive!=null) try {File.Delete(archive);} catch(IOException) {}
          if (launch) Process.Start(new ProcessStartInfo(Binary) {WorkingDirectory=AppDir,UseShellExecute=false});
        } finally {RemoveTemporary(stage);}
      } finally {guard.ReleaseMutex();}
    }
  }
}
