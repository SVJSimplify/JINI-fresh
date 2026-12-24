import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PermissionBroker } from './permissions.js';

export type DesktopCommand =
  | { cmd: 'apps' }
  | { cmd: 'launch'; name?: string; path?: string }
  | { cmd: 'windows' }
  | { cmd: 'tree'; handle: number; depth?: number }
  | { cmd: 'invoke'; handle: number; name?: string; automationId?: string }
  | { cmd: 'setText'; handle: number; name?: string; automationId?: string; text: string }
  | { cmd: 'keys'; handle: number; keys: string }
  | { cmd: 'focus'; handle: number }
  | { cmd: 'close'; handle: number }
  | { cmd: 'screenshot'; handle?: number; /** No side longer than this. It is then a smaller file, for looking at. */ max?: number };

export type DesktopErrorCode =
  | 'UNSUPPORTED_PLATFORM'
  | 'BAD_REQUEST'
  | 'DENIED'
  | 'TIMEOUT'
  | 'SPAWN_FAILED'
  | 'SCRIPT_ERROR'
  | 'BAD_OUTPUT'
  | 'NOT_FOUND'
  | 'FAILED';

export interface DesktopError {
  code: DesktopErrorCode | string;
  message: string;
}

export type DesktopResult = { ok: true; result: unknown } | { ok: false; error: DesktopError };

export interface DesktopApp {
  name: string;
  path: string;
  /** What to start to open it: a Start menu shortcut, or a store app's address. */
  launch?: string;
}

export interface DesktopWindow {
  handle: number;
  title: string;
  process: string;
  pid: number;
}

export type SpawnFn = (command: string, args: string[], options: SpawnOptions) => ChildProcess;

export interface DesktopOptions {
  spawn?: SpawnFn;
  platform?: NodeJS.Platform;
  timeoutMs?: number;
  powershell?: string;
  scriptPath?: string;
}

type Broker = Pick<PermissionBroker, 'request' | 'audit'>;

const MAX_OUTPUT = 64 * 1024 * 1024;

export const DESKTOP_SCRIPT = String.raw`$ErrorActionPreference = 'Stop'
$script:cnt = 0

function Fail($c, $m) { throw ('{0}|{1}' -f $c, $m) }

function Prop($o, $n) {
  $p = $o.PSObject.Properties[$n]
  if ($p -and $null -ne $p.Value -and ([string]$p.Value) -ne '') { return $p.Value }
  return $null
}

function Emit($o) {
  [Console]::Out.Write(($o | ConvertTo-Json -Depth 30 -Compress))
}

function Load-Native {
  Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Drawing, System.Windows.Forms
  Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class JiniNative {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)] public struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public INPUTUNION u; }

  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint c);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);
  [DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] i, int size);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();

  public static long[] TopLevel() {
    var l = new List<long>();
    EnumWindows(delegate (IntPtr h, IntPtr p) {
      if (!IsWindowVisible(h)) return true;
      if (GetWindow(h, 4) != IntPtr.Zero) return true;
      int ex = GetWindowLong(h, -20);
      if ((ex & 0x80) != 0 && (ex & 0x40000) == 0) return true;
      if (GetWindowTextLength(h) == 0) return true;
      l.Add(h.ToInt64());
      return true;
    }, IntPtr.Zero);
    return l.ToArray();
  }

  public static int[] Rect(IntPtr h) {
    RECT r;
    if (!GetWindowRect(h, out r)) return null;
    return new int[] { r.Left, r.Top, r.Right, r.Bottom };
  }

  public static void TypeText(string s) {
    var inputs = new List<INPUT>();
    foreach (char c in s) {
      var d = new INPUT(); d.type = 1; d.u.ki.wScan = c; d.u.ki.dwFlags = 4;
      var u = new INPUT(); u.type = 1; u.u.ki.wScan = c; u.u.ki.dwFlags = 6;
      inputs.Add(d); inputs.Add(u);
    }
    if (inputs.Count == 0) return;
    uint n = SendInput((uint)inputs.Count, inputs.ToArray(), Marshal.SizeOf(typeof(INPUT)));
    if (n != (uint)inputs.Count) throw new InvalidOperationException("SendInput injected " + n + " of " + inputs.Count);
  }
}
'@
  [void][JiniNative]::SetProcessDPIAware()
}

function Win-Info([IntPtr]$h) {
  $sb = New-Object System.Text.StringBuilder 512
  [void][JiniNative]::GetWindowText($h, $sb, 512)
  $wpid = [uint32]0
  [void][JiniNative]::GetWindowThreadProcessId($h, [ref]$wpid)
  $pn = ''
  try { $pn = (Get-Process -Id $wpid -ErrorAction Stop).ProcessName } catch { $pn = '' }
  return @{ handle = $h.ToInt64(); title = $sb.ToString(); process = $pn; pid = [int]$wpid }
}

function List-Windows {
  $out = New-Object System.Collections.Generic.List[object]
  foreach ($h in [JiniNative]::TopLevel()) { $out.Add((Win-Info ([IntPtr][int64]$h))) }
  return , $out.ToArray()
}

function Get-Hwnd($r) {
  $h = Prop $r 'handle'
  if ($null -eq $h) { Fail 'BAD_REQUEST' 'handle required' }
  $p = [IntPtr][int64]$h
  if (-not [JiniNative]::IsWindow($p)) { Fail 'NOT_FOUND' 'window not found' }
  # Windows reuses handles. The one the user said yes to must still belong to the same program.
  $want = Prop $r 'pid'
  if ($null -ne $want -and [int](Win-Info $p).pid -ne [int]$want) { Fail 'CHANGED' 'that window was closed and another one took its place; nothing was done' }
  return $p
}

function Find-El($root, $aid, $name) {
  $scope = [System.Windows.Automation.TreeScope]::Descendants
  if ($aid) {
    $e = $root.FindFirst($scope, (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::AutomationIdProperty, [string]$aid)))
    if ($e) { return $e }
  }
  if ($name) {
    $e = $root.FindFirst($scope, (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, [string]$name)))
    if ($e) { return $e }
    $all = $root.FindAll($scope, [System.Windows.Automation.Condition]::TrueCondition)
    $lo = ([string]$name).ToLowerInvariant()
    $i = 0
    foreach ($x in $all) {
      $i++
      if ($i -gt 3000) { break }
      $n = $x.Current.Name
      if ($n -and $n.ToLowerInvariant().Contains($lo)) { return $x }
    }
  }
  return $null
}

function Bring-Front([IntPtr]$h) {
  if ([JiniNative]::IsIconic($h)) { [void][JiniNative]::ShowWindow($h, 9) }
  [void][JiniNative]::SetForegroundWindow($h)
  Start-Sleep -Milliseconds 120
  if (Is-Front $h) { return }
  # Windows only lets the program with the latest input take the front. A tap on Alt counts as input.
  [JiniNative]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)
  [JiniNative]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
  [void][JiniNative]::SetForegroundWindow($h)
  Start-Sleep -Milliseconds 150
}

# True when the window, or a dialog of the same program, has the keyboard.
function Is-Front([IntPtr]$h) {
  $f = [JiniNative]::GetForegroundWindow()
  if ($f -eq $h) { return $true }
  if ($f -eq [IntPtr]::Zero) { return $false }
  return ((Win-Info $f).pid -eq (Win-Info $h).pid)
}

function Need-Front([IntPtr]$h) {
  Bring-Front $h
  if (-not (Is-Front $h)) { Fail 'FAILED' 'Windows would not bring that window to the front, so nothing was sent' }
}

function Click-Center($e, [IntPtr]$h) {
  $r = $e.Current.BoundingRectangle
  if ($r.IsEmpty) { Fail 'FAILED' 'element has no bounds' }
  Need-Front $h
  $x = [int]($r.X + $r.Width / 2)
  $y = [int]($r.Y + $r.Height / 2)
  [void][JiniNative]::SetCursorPos($x, $y)
  [JiniNative]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
  [JiniNative]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
}

function Node-Of($e, $d, $max) {
  $script:cnt++
  $c = $e.Current
  $r = $c.BoundingRectangle
  $b = $null
  if (-not $r.IsEmpty) { $b = @{ x = [int]$r.X; y = [int]$r.Y; width = [int]$r.Width; height = [int]$r.Height } }
  $kids = New-Object System.Collections.Generic.List[object]
  if ($d -lt $max -and $script:cnt -lt 2000) {
    $w = [System.Windows.Automation.TreeWalker]::ControlViewWalker
    $k = $w.GetFirstChild($e)
    $n = 0
    while ($null -ne $k -and $n -lt 200 -and $script:cnt -lt 2000) {
      $kids.Add((Node-Of $k ($d + 1) $max))
      $n++
      $k = $w.GetNextSibling($k)
    }
  }
  $ct = ([string]$c.ControlType.ProgrammaticName) -replace '^ControlType\.', ''
  return @{ controlType = $ct; name = $c.Name; automationId = $c.AutomationId; bounds = $b; isEnabled = $c.IsEnabled; children = $kids.ToArray() }
}

function Get-Apps {
  $apps = New-Object System.Collections.Generic.List[object]
  $seen = @{}
  $ws = New-Object -ComObject WScript.Shell
  foreach ($dir in @([Environment]::GetFolderPath('CommonPrograms'), [Environment]::GetFolderPath('Programs'))) {
    if (-not $dir -or -not (Test-Path -LiteralPath $dir)) { continue }
    foreach ($f in (Get-ChildItem -LiteralPath $dir -Filter *.lnk -Recurse -ErrorAction SilentlyContinue)) {
      $k = $f.BaseName.ToLowerInvariant()
      if ($seen.ContainsKey($k)) { continue }
      $t = ''
      try { $t = $ws.CreateShortcut($f.FullName).TargetPath } catch { $t = '' }
      if (-not $t) { $t = $f.FullName }
      $seen[$k] = 1
      $apps.Add(@{ name = $f.BaseName; path = $t; launch = $f.FullName })
    }
  }
  try {
    foreach ($a in (Get-StartApps)) {
      $k = ([string]$a.Name).ToLowerInvariant()
      if ($seen.ContainsKey($k)) { continue }
      $seen[$k] = 1
      $l = 'shell:AppsFolder\' + $a.AppID
      $apps.Add(@{ name = [string]$a.Name; path = $l; launch = $l })
    }
  } catch { }
  return , $apps.ToArray()
}

function Cmd-Apps {
  $out = New-Object System.Collections.Generic.List[object]
  foreach ($a in (Get-Apps)) { $out.Add(@{ name = $a.name; path = $a.path; launch = $a.launch }) }
  return @{ apps = $out.ToArray() }
}

function Cmd-Windows {
  return @{ windows = (List-Windows) }
}

function Cmd-Launch($r) {
  $path = Prop $r 'path'
  $name = Prop $r 'name'
  if (-not $path -and -not $name) { Fail 'BAD_REQUEST' 'name or path required' }
  $target = $null
  if ($path) {
    $target = [string]$path
  } else {
    $q = ([string]$name).ToLowerInvariant()
    $apps = Get-Apps
    $hit = $null
    foreach ($a in $apps) { if ($a.name.ToLowerInvariant() -eq $q) { $hit = $a; break } }
    if (-not $hit) { foreach ($a in $apps) { if ($a.name.ToLowerInvariant().StartsWith($q)) { $hit = $a; break } } }
    if (-not $hit) { foreach ($a in $apps) { if ($a.name.ToLowerInvariant().Contains($q)) { $hit = $a; break } } }
    if ($hit) {
      $target = [string]$hit.launch
    } else {
      # Programs without a Start menu entry: on the PATH, or registered under App Paths.
      $c = Get-Command -Name ([string]$name) -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
      if ($c) { $target = [string]$c.Source }
      foreach ($root in @('HKCU:', 'HKLM:')) {
        if ($target) { break }
        $k = Get-Item -LiteralPath ($root + '\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\' + ([string]$name -replace '\.exe$', '') + '.exe') -ErrorAction SilentlyContinue
        if ($k) { $target = [string]$k.GetValue('') }
      }
      if (-not $target) { Fail 'NOT_FOUND' ('no app matches ' + $name) }
    }
  }
  $before = @{}
  foreach ($w in (List-Windows)) { $before[[string]$w.handle] = 1 }
  $proc = Start-Process -FilePath $target -PassThru
  $procId = 0
  if ($proc) { $procId = [int]$proc.Id }
  $found = $null
  $sure = $false
  $stem = [IO.Path]::GetFileNameWithoutExtension($target).ToLowerInvariant()
  $sw = [Diagnostics.Stopwatch]::StartNew()
  while ($sw.ElapsedMilliseconds -lt 6000 -and -not $found) {
    Start-Sleep -Milliseconds 250
    $ws = List-Windows
    foreach ($w in $ws) { if ($procId -gt 0 -and $w.pid -eq $procId) { $found = $w; $sure = $true; break } }
    if (-not $found) { foreach ($w in $ws) { if (-not $before.ContainsKey([string]$w.handle)) { $found = $w; $sure = ($stem -and $w.process.ToLowerInvariant() -eq $stem); break } } }
  }
  $res = @{ pid = $procId; handle = $null; title = $null; process = $null; matched = $sure }
  if ($found) { $res.handle = $found.handle; $res.title = $found.title; $res.process = $found.process; if ($procId -eq 0) { $res.pid = $found.pid } }
  return $res
}

function Cmd-Tree($r) {
  $h = Get-Hwnd $r
  $d = 2
  $dv = Prop $r 'depth'
  if ($null -ne $dv) { $d = [int]$dv }
  if ($d -lt 1) { $d = 1 }
  if ($d -gt 4) { $d = 4 }
  $script:cnt = 0
  $root = [System.Windows.Automation.AutomationElement]::FromHandle($h)
  return @{ tree = (Node-Of $root 0 $d) }
}

function Cmd-Invoke($r) {
  $h = Get-Hwnd $r
  $aid = Prop $r 'automationId'
  $name = Prop $r 'name'
  if (-not $aid -and -not $name) { Fail 'BAD_REQUEST' 'name or automationId required' }
  $root = [System.Windows.Automation.AutomationElement]::FromHandle($h)
  $e = Find-El $root $aid $name
  if (-not $e) { Fail 'NOT_FOUND' 'element not found' }
  $p = $null
  if ($e.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$p)) { $p.Invoke(); return @{ method = 'invoke' } }
  $p = $null
  if ($e.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$p)) { $p.Toggle(); return @{ method = 'toggle' } }
  $p = $null
  if ($e.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$p)) { $p.Select(); return @{ method = 'select' } }
  Click-Center $e $h
  return @{ method = 'click' }
}

function Cmd-SetText($r) {
  $h = Get-Hwnd $r
  $aid = Prop $r 'automationId'
  $name = Prop $r 'name'
  if (-not $aid -and -not $name) { Fail 'BAD_REQUEST' 'name or automationId required' }
  if (-not $r.PSObject.Properties['text']) { Fail 'BAD_REQUEST' 'text required' }
  $text = [string]$r.text
  $root = [System.Windows.Automation.AutomationElement]::FromHandle($h)
  $e = Find-El $root $aid $name
  if (-not $e) { Fail 'NOT_FOUND' 'element not found' }
  $p = $null
  if ($e.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$p)) {
    if (-not $p.Current.IsReadOnly) { $p.SetValue($text); return @{ method = 'value' } }
  }
  Need-Front $h
  try { $e.SetFocus() } catch { Click-Center $e $h }
  Start-Sleep -Milliseconds 100
  [System.Windows.Forms.SendKeys]::SendWait('^a')
  [JiniNative]::TypeText($text)
  return @{ method = 'sendinput' }
}

function Cmd-Keys($r) {
  $h = Get-Hwnd $r
  $k = Prop $r 'keys'
  if (-not $k) { Fail 'BAD_REQUEST' 'keys required' }
  Need-Front $h
  [System.Windows.Forms.SendKeys]::SendWait([string]$k)
  return @{ sent = $true }
}

function Cmd-Focus($r) {
  $h = Get-Hwnd $r
  Bring-Front $h
  return @{ focused = (Is-Front $h) }
}

function Cmd-Close($r) {
  $h = Get-Hwnd $r
  $e = [System.Windows.Automation.AutomationElement]::FromHandle($h)
  $p = $null
  if ($e.TryGetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern, [ref]$p)) {
    $p.Close()
    return @{ method = 'window' }
  }
  [void][JiniNative]::PostMessage($h, 16, [IntPtr]::Zero, [IntPtr]::Zero)
  return @{ method = 'wm_close' }
}

function Cmd-Screenshot($r) {
  $hv = Prop $r 'handle'
  if ($null -ne $hv) {
    $h = Get-Hwnd $r
    if ([JiniNative]::IsIconic($h)) { Fail 'FAILED' 'window is minimized' }
    $rc = [JiniNative]::Rect($h)
    if ($null -eq $rc) { Fail 'FAILED' 'cannot read window bounds' }
    $x = $rc[0]; $y = $rc[1]; $w = $rc[2] - $rc[0]; $ht = $rc[3] - $rc[1]
  } else {
    $vs = [System.Windows.Forms.SystemInformation]::VirtualScreen
    $x = $vs.X; $y = $vs.Y; $w = $vs.Width; $ht = $vs.Height
  }
  if ($w -le 0 -or $ht -le 0) { Fail 'FAILED' 'empty capture area' }
  $bmp = New-Object System.Drawing.Bitmap($w, $ht)
  try {
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    try { $g.CopyFromScreen($x, $y, 0, 0, $bmp.Size) } finally { $g.Dispose() }
    $mime = 'image/png'
    $mx = Prop $r 'max'
    if ($null -ne $mx) {
      $mime = 'image/jpeg'
      $k = [Math]::Min(1.0, [double]$mx / [Math]::Max($w, $ht))
      if ($k -lt 1) {
        $w = [int]($w * $k); $ht = [int]($ht * $k)
        $small = New-Object System.Drawing.Bitmap($w, $ht)
        $g = [System.Drawing.Graphics]::FromImage($small)
        try { $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic; $g.DrawImage($bmp, 0, 0, $w, $ht) } finally { $g.Dispose() }
        $bmp.Dispose(); $bmp = $small
      }
    }
    $ms = New-Object System.IO.MemoryStream
    try {
      if ($mime -eq 'image/jpeg') {
        $enc = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
        $ep = New-Object System.Drawing.Imaging.EncoderParameters(1)
        $ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]84)
        $bmp.Save($ms, $enc, $ep)
      } else { $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png) }
      $b64 = [Convert]::ToBase64String($ms.ToArray())
    } finally { $ms.Dispose() }
  } finally { $bmp.Dispose() }
  return @{ mime = $mime; base64 = $b64; width = $w; height = $ht }
}

try {
  [Console]::InputEncoding = [System.Text.Encoding]::UTF8
  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
  $raw = [Console]::In.ReadToEnd()
  if (-not $raw -or -not $raw.Trim()) { Fail 'BAD_REQUEST' 'empty request' }
  $req = $raw | ConvertFrom-Json
  Load-Native
  $res = $null
  switch ([string]$req.cmd) {
    'apps' { $res = Cmd-Apps }
    'windows' { $res = Cmd-Windows }
    'launch' { $res = Cmd-Launch $req }
    'tree' { $res = Cmd-Tree $req }
    'invoke' { $res = Cmd-Invoke $req }
    'setText' { $res = Cmd-SetText $req }
    'keys' { $res = Cmd-Keys $req }
    'focus' { $res = Cmd-Focus $req }
    'close' { $res = Cmd-Close $req }
    'screenshot' { $res = Cmd-Screenshot $req }
    default { Fail 'BAD_REQUEST' ('unknown command ' + $req.cmd) }
  }
  if ($res -is [array]) { $res = $res[$res.Count - 1] }
  Emit @{ ok = $true; result = $res }
} catch {
  $m = [string]$_.Exception.Message
  $code = 'FAILED'
  if ($m -match '^([A-Z_]+)\|(.*)$') { $code = $Matches[1]; $m = $Matches[2] }
  Emit @{ ok = $false; error = @{ code = $code; message = $m } }
}
`;

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}... (${s.length} characters)` : s);

const fail = (code: DesktopError['code'], message: string): DesktopResult => ({ ok: false, error: { code, message } });

const isHandle = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

function validate(c: DesktopCommand): string | undefined {
  const o = c as unknown as Record<string, unknown>;
  switch (c.cmd) {
    case 'apps':
    case 'windows':
      return undefined;
    case 'launch':
      return isStr(o.name) || isStr(o.path) ? undefined : 'launch requires name or path';
    case 'tree':
      if (!isHandle(o.handle)) return 'handle must be a positive integer';
      if (o.depth !== undefined && (typeof o.depth !== 'number' || !Number.isFinite(o.depth))) return 'depth must be a number';
      return undefined;
    case 'invoke':
      if (!isHandle(o.handle)) return 'handle must be a positive integer';
      return isStr(o.name) || isStr(o.automationId) ? undefined : 'invoke requires name or automationId';
    case 'setText':
      if (!isHandle(o.handle)) return 'handle must be a positive integer';
      if (typeof o.text !== 'string') return 'text must be a string';
      return isStr(o.name) || isStr(o.automationId) ? undefined : 'setText requires name or automationId';
    case 'keys':
      if (!isHandle(o.handle)) return 'handle must be a positive integer';
      return isStr(o.keys) ? undefined : 'keys must be a non-empty string';
    case 'focus':
    case 'close':
      return isHandle(o.handle) ? undefined : 'handle must be a positive integer';
    case 'screenshot':
      if (o.max !== undefined && !(typeof o.max === 'number' && o.max >= 200 && o.max <= 8000)) return 'max must be 200 to 8000';
      return o.handle === undefined || isHandle(o.handle) ? undefined : 'handle must be a positive integer';
    default:
      return 'unknown command';
  }
}

function normalize(c: DesktopCommand): DesktopCommand {
  if (c.cmd === 'tree') return { ...c, depth: Math.min(4, Math.max(1, Math.trunc(c.depth ?? 2))) };
  return c;
}

const AUTOMATIC = new Set(['apps', 'windows', 'tree', 'screenshot', 'launch']);
const ALWAYS_ASK = new Set(['close']);
/** Shortcuts such as %{F4} or ^w can close, delete or send things. Plain text cannot. */
const SPECIAL_KEYS = /[%^{}~]|\+[^\s]/;
/** These act once. If the helper is stopped part-way they may already have happened. */
const ACTS_ONCE = new Set(['launch', 'invoke', 'setText', 'keys', 'close']);
const LAUNCH_TIMEOUT_MS = 30000;

export class DesktopController {
  private readonly spawnFn: SpawnFn;
  private readonly platform: NodeJS.Platform;
  private readonly timeoutMs: number;
  private readonly powershell: string;
  private scriptPath?: string;
  private scriptReady?: Promise<string>;
  private readonly launchedPids = new Set<number>();
  private readonly launchedHandles = new Set<number>();

  constructor(
    private readonly broker: Broker,
    opts: DesktopOptions = {}
  ) {
    this.spawnFn = opts.spawn ?? ((c, a, o) => spawn(c, a, o));
    this.platform = opts.platform ?? process.platform;
    this.timeoutMs = opts.timeoutMs ?? 15000;
    this.powershell = opts.powershell ?? 'powershell.exe';
    this.scriptPath = opts.scriptPath;
  }

  isLaunchedByJini(w: { handle: number; pid: number }): boolean {
    return this.launchedHandles.has(w.handle) || this.launchedPids.has(w.pid);
  }

  async apps(actor = 'jini'): Promise<DesktopApp[]> {
    const r = await this.run({ cmd: 'apps' }, actor);
    return r.ok ? ((r.result as DesktopApp[] | null) ?? []) : [];
  }

  async windows(actor = 'jini'): Promise<DesktopWindow[]> {
    const r = await this.run({ cmd: 'windows' }, actor);
    return r.ok ? ((r.result as DesktopWindow[] | null) ?? []) : [];
  }

  async run(command: DesktopCommand, actor = 'jini'): Promise<DesktopResult> {
    if (this.platform !== 'win32') return fail('UNSUPPORTED_PLATFORM', 'desktop automation is only supported on Windows');
    if (typeof command !== 'object' || command === null) return fail('BAD_REQUEST', 'command must be an object');
    const bad = validate(command);
    if (bad) return fail('BAD_REQUEST', bad);
    const cmd = normalize(command);
    const type = `desktop.${cmd.cmd}`;

    if (AUTOMATIC.has(cmd.cmd)) {
      const gate = await this.broker.request(
        { type: cmd.cmd === 'launch' ? 'app.open' : 'info', description: `${type} ${this.describeTarget(cmd)}`.trim(), params: { ...cmd } },
        actor
      );
      if (!gate.approved) return fail('DENIED', gate.reason);
      const r = await this.exec(cmd);
      this.broker.audit(actor, type, 'automatic', r.ok ? 'executed' : 'failed', r.ok ? 'ok' : r.error.message);
      if (r.ok && cmd.cmd === 'launch') this.trackLaunch(r.result);
      return r.ok ? { ok: true, result: this.unwrap(cmd, r.result) } : r;
    }

    const handle = (cmd as { handle: number }).handle;
    const lookup = await this.exec({ cmd: 'windows' });
    if (!lookup.ok) return lookup;
    const list = ((lookup.result as { windows?: DesktopWindow[] }).windows ?? []).filter((w) => w && typeof w.handle === 'number');
    const win = list.find((w) => w.handle === handle);
    if (!win) return fail('NOT_FOUND', `window ${handle} not found`);

    const target = { ...cmd, pid: win.pid };
    const own = !ALWAYS_ASK.has(cmd.cmd) && !(cmd.cmd === 'keys' && SPECIAL_KEYS.test(cmd.keys)) && this.isLaunchedByJini(win);
    if (own) {
      const r = await this.exec(target);
      this.broker.audit(actor, type, 'automatic', r.ok ? 'executed' : 'failed', `${this.describeTarget(cmd, win)} (launched by jini)`);
      return r.ok ? { ok: true, result: this.unwrap(cmd, r.result) } : r;
    }

    const decision = await this.broker.request(
      {
        type,
        description: `Desktop ${cmd.cmd} ${this.describeTarget(cmd, win)}`,
        params: { handle, title: win.title, process: win.process, pid: win.pid, cmd: cmd.cmd, ...(cmd.cmd === 'keys' ? { keys: cmd.keys } : {}), ...(cmd.cmd === 'setText' ? { text: cmd.text } : {}) }
      },
      actor
    );
    if (!decision.approved) return fail('DENIED', decision.reason);
    const r = await this.exec(target);
    this.broker.audit(actor, type, decision.risk, r.ok ? 'executed' : 'failed', r.ok ? this.describeTarget(cmd, win) : r.error.message);
    if (r.ok && cmd.cmd === 'close') {
      this.launchedHandles.delete(handle);
    }
    return r.ok ? { ok: true, result: this.unwrap(cmd, r.result) } : r;
  }

  private unwrap(cmd: DesktopCommand, result: unknown): unknown {
    if (cmd.cmd === 'apps') return (result as { apps?: unknown[] } | null)?.apps ?? [];
    if (cmd.cmd === 'windows') return (result as { windows?: unknown[] } | null)?.windows ?? [];
    if (cmd.cmd === 'tree') return (result as { tree?: unknown } | null)?.tree ?? null;
    return result;
  }

  private trackLaunch(result: unknown): void {
    const r = result as { pid?: unknown; handle?: unknown; matched?: unknown } | null;
    if (!r) return;
    if (typeof r.pid === 'number' && r.pid > 0) this.launchedPids.add(r.pid);
    // A window that merely appeared around the same time is not one Jini opened.
    if (r.matched !== false && typeof r.handle === 'number' && r.handle > 0) this.launchedHandles.add(r.handle);
  }

  private describeTarget(cmd: DesktopCommand, win?: DesktopWindow): string {
    const parts: string[] = [];
    if (cmd.cmd === 'launch') parts.push(cmd.name ?? cmd.path ?? '');
    if (cmd.cmd === 'invoke' || cmd.cmd === 'setText') parts.push(`element "${cmd.name ?? cmd.automationId ?? ''}"`);
    if (cmd.cmd === 'keys') parts.push(`press ${clip(cmd.keys, 120)}`);
    if (cmd.cmd === 'setText') parts.push(`to "${clip(cmd.text, 200)}"`);
    if (win) parts.push(`in window "${win.title}" (${win.process})`);
    return parts.join(' ');
  }

  private async ensureScript(): Promise<string> {
    if (this.scriptPath) return this.scriptPath;
    if (!this.scriptReady) {
      this.scriptReady = (async () => {
        const dir = join(tmpdir(), 'jini-desktop');
        await mkdir(dir, { recursive: true });
        const file = join(dir, `uia-${createHash('sha256').update(DESKTOP_SCRIPT).digest('hex').slice(0, 16)}.ps1`);
        await writeFile(file, `﻿${DESKTOP_SCRIPT}`, 'utf8');
        return file;
      })();
      this.scriptReady.catch(() => {
        this.scriptReady = undefined;
      });
    }
    return this.scriptReady;
  }

  private async exec(payload: Record<string, unknown>): Promise<DesktopResult> {
    let script: string;
    try {
      script = await this.ensureScript();
    } catch (e) {
      return fail('SPAWN_FAILED', `cannot write helper script: ${(e as Error).message}`);
    }
    // The first look at the Start menu after a restart reads hundreds of shortcuts from a cold disk.
    const limit = payload.cmd === 'launch' ? Math.max(this.timeoutMs, LAUNCH_TIMEOUT_MS) : payload.cmd === 'apps' ? Math.max(this.timeoutMs, 60000) : this.timeoutMs;
    return new Promise<DesktopResult>((resolve) => {
      let done = false;
      let timer: NodeJS.Timeout | undefined;
      const out: Buffer[] = [];
      const err: Buffer[] = [];
      let size = 0;
      let child: ChildProcess;
      const finish = (r: DesktopResult): void => {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        resolve(r);
      };
      try {
        child = this.spawnFn(
          this.powershell,
          ['-NoProfile', '-NonInteractive', '-Sta', '-ExecutionPolicy', 'Bypass', '-File', script],
          { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }
        );
      } catch (e) {
        finish(fail('SPAWN_FAILED', (e as Error).message));
        return;
      }
      timer = setTimeout(() => {
        try {
          child.kill();
        } catch {
          void 0;
        }
        finish(fail('TIMEOUT', `desktop command "${String(payload.cmd)}" timed out after ${limit}ms${ACTS_ONCE.has(String(payload.cmd)) ? '. It may already have happened, so check before trying again' : ''}`));
      }, limit);
      timer.unref?.();
      child.on('error', (e) => finish(fail('SPAWN_FAILED', e.message)));
      child.stdout?.on('data', (d: Buffer | string) => {
        const b = typeof d === 'string' ? Buffer.from(d) : d;
        size += b.length;
        if (size > MAX_OUTPUT) {
          try {
            child.kill();
          } catch {
            void 0;
          }
          finish(fail('BAD_OUTPUT', 'desktop output exceeded size limit'));
          return;
        }
        out.push(b);
      });
      child.stderr?.on('data', (d: Buffer | string) => {
        if (err.length < 64) err.push(typeof d === 'string' ? Buffer.from(d) : d);
      });
      child.on('close', (code: number | null) => {
        const text = Buffer.concat(out).toString('utf8').replace(/^﻿/, '').trim();
        const stderr = Buffer.concat(err).toString('utf8').trim().slice(0, 500);
        if (!text) {
          finish(fail('SCRIPT_ERROR', `no output from helper (exit ${String(code)})${stderr ? `: ${stderr}` : ''}`));
          return;
        }
        const line = text.split(/\r?\n/).reverse().find((l) => l.trim().startsWith('{')) ?? text;
        let parsed: unknown;
        try {
          parsed = JSON.parse(line);
        } catch {
          finish(fail('BAD_OUTPUT', `helper returned invalid JSON${stderr ? `: ${stderr}` : ''}`));
          return;
        }
        const p = parsed as { ok?: unknown; result?: unknown; error?: { code?: unknown; message?: unknown } };
        if (p && p.ok === true) {
          finish({ ok: true, result: p.result });
        } else if (p && p.ok === false) {
          finish(fail(typeof p.error?.code === 'string' ? p.error.code : 'FAILED', typeof p.error?.message === 'string' ? p.error.message : 'unknown error'));
        } else {
          finish(fail('BAD_OUTPUT', 'helper returned unexpected shape'));
        }
      });
      const stdin = child.stdin;
      if (!stdin) {
        finish(fail('SPAWN_FAILED', 'helper stdin unavailable'));
        return;
      }
      stdin.on('error', () => undefined);
      stdin.end(JSON.stringify(payload));
    });
  }
}
