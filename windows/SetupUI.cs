// Installation dialog adapted from Context Manager (MIT).
using System;
using System.Diagnostics;
using System.Linq;
using System.Drawing;
using System.Reflection;
using System.IO;
using System.Text;
using System.Windows.Forms;
using System.Threading.Tasks;

internal static partial class Installer {
  static string Quote(string s) {return "\""+s+"\"";}
  static bool ConfirmRemoval() {
    return MessageBox.Show("卸载福大课表？\n\n本机的账号、课表和投分草稿会保留。",Name,MessageBoxButtons.OKCancel,
      MessageBoxIcon.Question,MessageBoxDefaultButton.Button2)==DialogResult.OK;
  }
  static int DetachUninstaller(bool quiet) {
    var temp=Path.Combine(Path.GetTempPath(),TempPrefix+Guid.NewGuid().ToString("N"));
    Directory.CreateDirectory(temp);
    var program=Path.Combine(temp,Maintenance);
    File.Copy(Assembly.GetExecutingAssembly().Location,program);
    Process.Start(new ProcessStartInfo(program,quiet?"--uninstall":"--remove-confirmed"){WorkingDirectory=temp,UseShellExecute=false});
    return 0;
  }
  static Button ButtonAt(string text,int left, int width,bool primary) {
    var button = new Button {Left=left,Top=226,Height=42,Width=width,Text=text,Cursor=Cursors.Hand,FlatStyle=FlatStyle.Flat,
      BackColor=primary?Color.FromArgb(69,128,252):Color.FromArgb(50,50,50),ForeColor=Color.White};
    button.FlatAppearance.BorderSize=0;
    return button;
  }
  static void Display() {
    bool installed=File.Exists(Binary);
    var form=new Form {Text=Name+" · 安装程序",ClientSize=new Size(560,365),StartPosition=FormStartPosition.CenterScreen,
      AutoScaleMode=AutoScaleMode.Dpi,AutoScaleDimensions=new SizeF(96,96),MaximizeBox=false,FormBorderStyle=FormBorderStyle.FixedSingle,
      Font=new Font("Microsoft YaHei UI",10),BackColor=Color.FromArgb(24,24,24),ForeColor=Color.White};
    form.Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
    var glyph=new PictureBox {Left=26,Top=28,Width=44,Height=44,Image=new Icon(form.Icon,48,48).ToBitmap(),SizeMode=PictureBoxSizeMode.Zoom};
    var title=new Label {Text=Name,Left=82,Top=19,Width=380,Height=36,Font=new Font(form.Font.FontFamily,17,FontStyle.Bold)};
    var meta=new Label {Text="Windows x64   ·   "+VersionText,Left=85,Top=56,Width=350,Height=25,ForeColor=Color.Silver};
    var note=new Label {Left=26,Top=103,Width=505,Height=30,Text=installed?"覆盖安装将保留原有账号、课表和预选。":"安装到当前用户，无需管理员权限。"};
    var path=new Label {Left=26,Top=135,Height=26,Width=510,Text=AppDir,AutoEllipsis=true,ForeColor=Color.Silver};
    var shortcut=new CheckBox {Text="创建桌面快捷方式",Left=28,Top=178,Width=220,Checked=!installed||File.Exists(DesktopLink)};
    var launch=new CheckBox {Text="完成后启动",Left=284,Top=178,Width=205,Checked=true};
    var install=ButtonAt(installed?"覆盖安装":"安装福大课表",28,322,true);
    var uninstall=ButtonAt("卸载",364,166,false);
    uninstall.Enabled=installed;
    var output=new TextBox{Left=28,Top=288,Width=502,Height=64,Multiline=true,ReadOnly=true,BorderStyle=BorderStyle.None,
      BackColor=form.BackColor,ForeColor=Color.Silver,Text="以后可直接运行新安装包覆盖更新。在线更新默认关闭。"};
    bool busy=false;
    form.FormClosing+=(s,e)=>{if(busy)e.Cancel=true;};
    Action<bool> run=async remove=>{
      if (remove && !ConfirmRemoval()) return;
      busy=true;
      bool start=launch.Checked,link=shortcut.Checked;
      install.Enabled=uninstall.Enabled=shortcut.Enabled=launch.Enabled=false;
      try{
        output.Text="";
        string retained="";
        await Task.Run(()=>RunInstall(remove,start,link,null,null,message=>{
          if(message.StartsWith("原文件保留"))retained=message;
          form.BeginInvoke((Action)(()=>output.Text=message));
        }));
        output.ForeColor=Color.FromArgb(123,221,170);
        if(retained!="")output.AppendText(Environment.NewLine+retained);
        if(!remove && start && retained==""){busy=false;form.Close();return;}
      }catch(Exception e){output.ForeColor=Color.LightSalmon;output.Text=e.Message;}
      finally{busy=false;if(!form.IsDisposed){
        shortcut.Enabled=launch.Enabled=install.Enabled=true;
        uninstall.Enabled=File.Exists(Binary);
        install.Text=uninstall.Enabled?"覆盖安装":"安装福大课表";
      }}
    };
    install.Click+=(s,e)=>run(false);
    uninstall.Click+=(s,e)=>run(true);
    form.Controls.AddRange(new Control[]{glyph,title,meta,note,path,shortcut,launch,install,uninstall,output});
    Application.Run(form);
  }
  [STAThread] public static int Main(string[] args) {
    Application.EnableVisualStyles();
    if (args.Length==0){Display();return 0;}
    bool dialog=args[0]=="--remove-ui" || args[0]=="--remove-confirmed" || args[0]=="--apply";
    try {
      Console.SetOut(new StreamWriter(Console.OpenStandardOutput(),new UTF8Encoding(false)){AutoFlush=true});
      Console.SetError(new StreamWriter(Console.OpenStandardError(),new UTF8Encoding(false)){AutoFlush=true});
      if (args[0]=="--apply" && args.Length==3) {
        RunInstall(false,true,false,args[1],args[2],Console.WriteLine);
        return 0;
      }
      bool remove=args[0]=="--remove-ui"||args[0]=="--remove-confirmed"||args[0]=="--uninstall";
      if ((!remove && args[0]!="--install") || args.Skip(1).Any(s=>s!="--no-open"&&s!="--no-shortcut"))
        throw new ArgumentException("Setup.exe --install [--no-open] [--no-shortcut] | --uninstall");
      if (args[0]=="--remove-ui" && !ConfirmRemoval()) return 0;
      if (remove && Paths.Equals(Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location),AppDir))
        return DetachUninstaller(!dialog);
      RunInstall(remove,!args.Contains("--no-open"),!args.Contains("--no-shortcut"),null,null,Console.WriteLine);
      return 0;
    } catch(Exception e) {
      if(dialog)MessageBox.Show(e.Message,Name,MessageBoxButtons.OK,MessageBoxIcon.Error);
      Console.Error.WriteLine(e.Message);return 1;
    }
  }
}
