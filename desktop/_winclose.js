// 测试辅助模块（仅冒烟测试使用）：枚举指定进程窗口并向匹配标题的窗口投递 WM_CLOSE，模拟点击标题栏关闭按钮
const { execFileSync } = require('child_process');

const PS = `
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -Namespace W -Name N -MemberDefinition @'
public delegate bool EnumProc(IntPtr h, IntPtr l);
[DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, System.Text.StringBuilder sb, int n);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
'@
$target = __PID__
$match = '__TITLE__'
$hits = New-Object System.Collections.ArrayList
$cb = [W.N+EnumProc]{
  param($h, $l)
  $p = 0
  [W.N]::GetWindowThreadProcessId($h, [ref]$p) | Out-Null
  if ($p -eq $target) {
    $sb = New-Object System.Text.StringBuilder 512
    [W.N]::GetWindowText($h, $sb, 512) | Out-Null
    $t = $sb.ToString()
    if ($t) { [void]$hits.Add("$h|$([W.N]::IsWindowVisible($h))|$t") }
  }
  return $true
}
[W.N]::EnumWindows($cb, [IntPtr]::Zero) | Out-Null
$sent = $false
foreach ($it in $hits) {
  $parts = $it.Split('|', 3)
  Write-Output ("WIN " + $it)
  if ($parts[2] -eq $match) {
    [W.N]::PostMessage([IntPtr][long]$parts[0], 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
    $sent = $true
  }
}
Write-Output ("SENT=" + $sent)
`;

function closeByTitle(pid, title) {
  const script = PS.replace('__PID__', String(pid)).replace('__TITLE__', String(title).replace(/'/g, "''"));
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { encoding: 'utf8', timeout: 20000 }).trim();
}

module.exports = { closeByTitle };
