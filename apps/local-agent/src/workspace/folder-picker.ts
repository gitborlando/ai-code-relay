import { AppError } from '@code/contracts'
import { execFile } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'

// Windows 通用文件对话框支持文件夹模式、多选和完整路径返回。
const windowsPicker = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Collections.Generic;

[ComImport, Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")]
class FileOpenDialog {}

// COM 接口按 Windows SDK 的虚表顺序声明，未用的方法也保留槽位。
[ComImport, Guid("D57C7288-D4AD-4768-BE02-9D969532D960"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IFileOpenDialog {
    [PreserveSig] int Show(IntPtr owner);
    void SetFileTypes();
    void SetFileTypeIndex();
    void GetFileTypeIndex();
    void Advise();
    void Unadvise();
    void SetOptions(uint options);
    void GetOptions(out uint options);
    void SetDefaultFolder();
    void SetFolder();
    void GetFolder();
    void GetCurrentSelection();
    void SetFileName();
    void GetFileName();
    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
    void SetOkButtonLabel();
    void SetFileNameLabel();
    void GetResult();
    void AddPlace();
    void SetDefaultExtension();
    void Close();
    void SetClientGuid();
    void ClearClientData();
    void SetFilter();
    void GetResults(out IShellItemArray items);
}

[ComImport, Guid("B63EA76D-1F85-456F-A19C-48159EFA858B"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IShellItemArray {
    void BindToHandler();
    void GetPropertyStore();
    void GetPropertyDescriptionList();
    void GetAttributes();
    void GetCount(out uint count);
    void GetItemAt(uint index, out IShellItem item);
}

[ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IShellItem {
    void BindToHandler();
    void GetParent();
    void GetDisplayName(uint kind, [MarshalAs(UnmanagedType.LPWStr)] out string name);
}

public static class WorkspaceFolderPicker {
    public static string[] Show() {
        var dialog = (IFileOpenDialog)new FileOpenDialog();
        uint options;
        dialog.GetOptions(out options);
        // FOS_PICKFOLDERS、FOS_FORCEFILESYSTEM、FOS_ALLOWMULTISELECT。
        dialog.SetOptions(options | 0x20u | 0x40u | 0x200u);
        dialog.SetTitle("选择工作区文件夹（可多选）");
        int result = dialog.Show(IntPtr.Zero);
        if (result == unchecked((int)0x800704C7u)) return new string[0];
        Marshal.ThrowExceptionForHR(result);
        IShellItemArray items;
        dialog.GetResults(out items);
        uint count;
        items.GetCount(out count);
        var paths = new List<string>();
        for (uint index = 0; index < count; index++) {
            IShellItem item;
            items.GetItemAt(index, out item);
            string name;
            item.GetDisplayName(0x80058000u, out name); // SIGDN_FILESYSPATH
            paths.Add(name);
        }
        return paths.ToArray();
    }
}
'@
ConvertTo-Json -Compress -InputObject @([WorkspaceFolderPicker]::Show())
`

// 仅允许一个选择窗口，取消请求时终止对应的对话框进程。
let picking = false
const exec = promisify(execFile)

// 只执行固定的系统命令，选择结果经 JSON 返回，保留路径中的空格和中文。
export async function pickFolders(signal: AbortSignal): Promise<string[]> {
  if (process.platform !== 'win32')
    throw new AppError(
      'DIRECTORY_PICKER_UNAVAILABLE',
      '当前系统暂不支持文件夹选择弹窗',
    )
  if (picking) throw new AppError('CONFLICT', '文件夹选择窗口已打开')
  picking = true
  try {
    const windows = process.env.SystemRoot || 'C:\\Windows'
    const powershell = path.join(
      windows,
      'System32/WindowsPowerShell/v1.0/powershell.exe',
    )
    const { stdout } = await exec(
      powershell,
      [
        '-NoProfile',
        '-NonInteractive',
        '-STA',
        '-EncodedCommand',
        Buffer.from(windowsPicker, 'utf16le').toString('base64'),
      ],
      {
        cwd: windows,
        signal,
        windowsHide: true,
        timeout: 180_000,
        maxBuffer: 256 * 1024,
      },
    )
    return JSON.parse(stdout) as string[]
  } catch (error) {
    if (signal.aborted) throw new AppError('ABORTED', '已取消文件夹选择')
    if (error instanceof Error && 'killed' in error && error.killed)
      throw new AppError('ABORTED', '文件夹选择超时，请重试')
    throw new AppError('DIRECTORY_PICKER_UNAVAILABLE', '无法打开本机文件夹选择窗口')
  } finally {
    picking = false
  }
}
