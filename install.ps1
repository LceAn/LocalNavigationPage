#若这一行报错，说明脚本开头的BOM没有被去掉，请改用README里的写法；安装会照常进行
# install.ps1 — Local Navigation Page 一键安装脚本（Windows PowerShell 5.1+ / PowerShell 7+）
#
# 第一行必须紧挨文件开头的 BOM，且 # 后面不能有空格（原因见文件末尾「关于编码和参数解析」）：
#   以文件方式运行时它就是一条普通注释；以字符串方式运行且 BOM 没被去掉时，PowerShell 会把它
#   当成一个找不到的命令——报错里引用的正是这句话，用户看到的就是提示而不是乱码，后续安装照常进行。
#
# 用法：
#   iex ((irm https://raw.githubusercontent.com/LceAn/LocalNavigationPage/main/install.ps1).TrimStart([char]0xFEFF))
#   或下载后: powershell -ExecutionPolicy Bypass -File install.ps1 -Port 9000
#
# 选项（参数，或同名的环境变量）：
#   -Port 8080              $env:INSTALL_PORT          端口
#   -InstallDir ...         $env:INSTALL_DIR           安装目录（默认 "$env:USERPROFILE\.lnp"）
#   -Mode online            $env:INSTALL_MODE          online（git clone）| offline（本地包）
#   -OfflinePackage ...     $env:OFFLINE_PACKAGE       离线包路径。不指定时在当前目录找 lnp.zip 等
#   -RepoUrl ...            $env:LNP_REPO_URL          仓库地址（走镜像时用）
#
# 通过 irm | iex 运行时没法直接传参数，有两种办法：
#   $env:INSTALL_PORT = 9000; iex ((irm <上面的地址>).TrimStart([char]0xFEFF))
#   & ([scriptblock]::Create((irm <上面的地址>).TrimStart([char]0xFEFF))) -Port 9000
#
# 离线包可以是「Download ZIP」下载的压缩包，或自己对项目目录打的 zip / tar 包：
#   有没有顶层目录都能识别，以同时包含 package.json 与 HTML\index.html 的那一层为项目根目录。
#   重复安装时 HTML\data 下已有的数据文件会保留，不会被包里的示例数据覆盖。
#
# 关于编码和参数解析（改动前请先读）：
#   本文件必须以「UTF-8 带 BOM」保存。Windows PowerShell 5.1 用 -File 运行时，会把没有 BOM 的文件
#   按系统 ANSI 代码页读取，中文变成乱码，甚至让整个脚本解析失败。
#   但 irm 取回的内容不会去掉这个 BOM。所以 README 里的写法用 TrimStart([char]0xFEFF) 把它去掉；
#   万一没去掉，BOM 会粘在第一行上被当成一个找不到的命令——报错里引用的就是第一行那句提示，
#   而且只影响这一条语句，后面的安装照常进行。也正因为如此不能用 param()（它必须是第一条语句），
#   这里改为手工解析 $args（scripts/validate.mjs 会检查 BOM 与第一行）。

$ErrorActionPreference = 'Stop'
$appName = 'Local Navigation Page'
# 默认值：先看环境变量（与 install.sh 的 INSTALL_PORT 等同名），命令行参数优先
$Port = if ($env:INSTALL_PORT) { $env:INSTALL_PORT } else { 8080 }
$InstallDir = if ($env:INSTALL_DIR) { $env:INSTALL_DIR } else { "$env:USERPROFILE\.lnp" }
$Mode = if ($env:INSTALL_MODE) { $env:INSTALL_MODE } else { 'online' }
$OfflinePackage = if ($env:OFFLINE_PACKAGE) { $env:OFFLINE_PACKAGE } else { '' }
$RepoUrl = if ($env:LNP_REPO_URL) { $env:LNP_REPO_URL } else { 'https://github.com/LceAn/LocalNavigationPage.git' }
$script:failed = $false

function Show-Ok($text)   { Write-Host "  $text" -ForegroundColor Green }
function Show-Warn($text) { Write-Host "  $text" -ForegroundColor Yellow }
function Show-Info($text) { Write-Host "  $text" -ForegroundColor Cyan }

# 不用 exit：以 irm | iex 方式运行时，exit 会把用户正在用的 PowerShell 窗口直接关掉，
# 错误信息一闪而过。这里只记下失败并抛出，由末尾统一收尾。
function Stop-Install($text) {
    Write-Host ""
    Write-Host "  X $text" -ForegroundColor Red
    $script:failed = $true
    throw 'LNP_INSTALL_FAILED'
}

# 调用原生命令（git / node / tar）并用退出码判断成败。
# PowerShell 5.1 不会因为原生命令返回非 0 而停止，必须自己检查 $LASTEXITCODE；
# 另外 5.1 会把原生命令写到 stderr 的进度信息当成错误，调用期间暂时放宽错误偏好。
function Invoke-External([string]$what, [scriptblock]$command) {
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try { & $command } finally { $ErrorActionPreference = $previous }
    if ($LASTEXITCODE -ne 0) { Stop-Install "$what 失败（退出码 $LASTEXITCODE）。请查看上面的输出后重试。" }
}

# ================= 前置检查 =================
function Test-InstallNode {
    if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Stop-Install "未找到 Node.js。请先安装: https://nodejs.org/" }
    $version = (node --version) -replace '^v', ''
    $major = [int]($version -split '\.')[0]
    if ($major -lt 18) { Stop-Install "Node.js 版本过低（v$version < 18）。请升级: https://nodejs.org/" }
    Show-Ok "Node.js v$version"
}

function Test-InstallGit {
    if ($Mode -eq 'offline') { return }
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) { Stop-Install "在线安装需要 Git。请先安装: https://git-scm.com/" }
}

# ================= 安装 =================
function Install-Online {
    Show-Info "在线安装（git clone）..."

    if (Test-Path (Join-Path $InstallDir '.git')) {
        Show-Warn "目录已存在，拉取最新代码..."
        $hint = 'git pull（目录里的文件可能与上游有冲突。如果冲突的是 HTML\data\links.json，请先备份再还原该文件）'
        Invoke-External $hint { git -C $InstallDir pull --ff-only origin main }
    } elseif (@(Get-ChildItem -Force $InstallDir -ErrorAction SilentlyContinue).Count -gt 0) {
        Stop-Install "目录 $InstallDir 不是 git 仓库，但里面有文件。为避免覆盖，已停止。`n  请换一个 -InstallDir，或清空该目录后重试。"
    } else {
        New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
        Invoke-External 'git clone' { git clone --depth 1 $RepoUrl $InstallDir }
    }
    Show-Ok "代码已就绪"
}

function Install-Offline {
    Show-Info "离线安装（本地包）..."

    if (-not $OfflinePackage) {
        # 当前目录只有一个压缩包时直接用它；有多个时优先选名字像本项目的
        $archives = @(Get-ChildItem -Path $PWD -File -ErrorAction SilentlyContinue |
            Where-Object { $_.Name -match '\.(zip|tar\.gz|tgz|tar)$' })
        $obvious = @($archives | Where-Object { $_.Name -match 'lnp|local.?navigation' })
        if ($obvious.Count -ge 1) { $OfflinePackage = $obvious[0].FullName }
        elseif ($archives.Count -eq 1) { $OfflinePackage = $archives[0].FullName }
        elseif ($archives.Count -gt 1) {
            Stop-Install "当前目录有多个压缩包，无法判断哪个是离线包：`n  $(($archives | ForEach-Object { $_.Name }) -join ', ')`n  请用 -OfflinePackage 指定。"
        } else {
            Stop-Install "未找到离线包。请把离线包放到当前目录，或用 -OfflinePackage 指定。"
        }
    }
    if (-not (Test-Path -LiteralPath $OfflinePackage -PathType Leaf)) { Stop-Install "离线包不存在：$OfflinePackage" }

    $tempRoot = [System.IO.Path]::GetTempPath()
    $staging = Join-Path $tempRoot ('lnp-install-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $staging -Force | Out-Null
    try {
        $name = [System.IO.Path]::GetFileName($OfflinePackage)
        if ($name -match '\.(tar\.gz|tgz|tar)$') {
            # 优先用系统自带的 tar（Windows 10 1803 起）。从 Git Bash 启动的 PowerShell 里，PATH 上的 tar 是 GNU tar，
            # 它会把路径里的 C: 当成远程主机名（"Cannot connect to C: resolve failed"）。
            $tar = Join-Path $env:SystemRoot 'System32\tar.exe'
            if (-not (Test-Path $tar)) { $tar = (Get-Command tar -ErrorAction SilentlyContinue).Source }
            if (-not $tar) { Stop-Install "解压 $name 需要 tar（Windows 10 1803 及以上自带）。也可以改用 .zip 格式的离线包。" }
            Invoke-External '解压离线包' { & $tar -xf $OfflinePackage -C $staging }
        } elseif ($name -match '\.zip$') {
            Expand-Archive -LiteralPath $OfflinePackage -DestinationPath $staging -Force
        } else {
            Stop-Install "不支持的离线包格式（$name）。请使用 .zip / .tar.gz / .tgz / .tar。"
        }

        # 找项目根目录：同时有 package.json 与 HTML\index.html 的那一层，最多往下看两层
        $level1 = @(Get-ChildItem $staging -Directory)
        $level2 = @($level1 | ForEach-Object { Get-ChildItem $_.FullName -Directory })
        $candidates = @($staging) + @($level1 | ForEach-Object { $_.FullName }) + @($level2 | ForEach-Object { $_.FullName })
        $found = $candidates |
            Where-Object { (Test-Path (Join-Path $_ 'package.json')) -and (Test-Path (Join-Path $_ 'HTML\index.html')) } |
            Select-Object -First 1
        if (-not $found) { Stop-Install "离线包里找不到项目文件（需要同时包含 package.json 与 HTML\index.html）。" }
        Show-Info "项目目录：$found"

        # 重复安装：先备份已有的数据文件，程序文件就位后再放回去
        New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
        $dataDir = Join-Path $InstallDir 'HTML\data'
        $backup = $null
        if (Test-Path $dataDir) {
            $backup = Join-Path $tempRoot ('lnp-data-' + [guid]::NewGuid().ToString('N'))
            Copy-Item -LiteralPath $dataDir -Destination $backup -Recurse
        }
        try {
            # robocopy 负责合并目录；它的退出码 0–7 都表示成功
            & robocopy $found $InstallDir /E /NFL /NDL /NJH /NJS /NP | Out-Null
            if ($LASTEXITCODE -ge 8) { Stop-Install "复制文件失败（robocopy 退出码 $LASTEXITCODE）。" }
        } finally {
            if ($backup) {
                New-Item -ItemType Directory -Path $dataDir -Force | Out-Null
                Copy-Item -Path (Join-Path $backup '*') -Destination $dataDir -Recurse -Force
                Remove-Item -LiteralPath $backup -Recurse -Force -ErrorAction SilentlyContinue
            }
        }
        Show-Ok "离线包已解压"
    } finally {
        Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue
    }
}

# ================= 防火墙 =================
function Add-InstallFirewallRule {
    # 添加入站规则需要管理员权限；不是管理员就只给出命令
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $elevated = (New-Object Security.Principal.WindowsPrincipal($identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    if (-not $elevated) {
        Show-Warn "当前不是管理员，未添加防火墙规则。如需局域网访问，请在管理员 PowerShell 里执行："
        Write-Host "    netsh advfirewall firewall add rule name=`"$appName`" dir=in action=allow protocol=TCP localport=$Port"
        return
    }
    if (Get-NetFirewallRule -DisplayName $appName -ErrorAction SilentlyContinue) {
        Show-Info "防火墙规则已存在（$appName）"
        return
    }
    try {
        New-NetFirewallRule -DisplayName $appName -Direction Inbound -Action Allow -Protocol TCP -LocalPort $Port | Out-Null
        Show-Ok "防火墙规则已添加（端口 $Port）"
    } catch {
        Show-Warn "无法添加防火墙规则。如需局域网访问，请手动放行端口 $Port"
    }
}

# ================= 注册服务 =================
function Register-InstallService {
    $manage = Join-Path $InstallDir 'scripts\manage.mjs'
    if (-not (Test-Path $manage)) { Stop-Install "安装目录里没有 scripts\manage.mjs，文件不完整。" }
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try { node $manage install --port $Port } finally { $ErrorActionPreference = $previous }
    if ($LASTEXITCODE -ne 0) {
        Stop-Install "服务注册失败，原因见上面的输出。修正后可单独重试：`n  node `"$manage`" install --port $Port"
    }
    Add-InstallFirewallRule
}

# ================= 主流程 =================
try {
    # 手工解析参数：支持 -Port 9000 与 -Port:9000 两种写法（见文件头部的说明）
    $optionNames = @{ port = 'Port'; installdir = 'InstallDir'; mode = 'Mode'; offlinepackage = 'OfflinePackage'; repourl = 'RepoUrl' }
    $arguments = @($args)
    for ($i = 0; $i -lt $arguments.Count; $i++) {
        $item = [string]$arguments[$i]
        if ($item -notmatch '^[-/]([-A-Za-z]+)([:=](.*))?$') {
            Stop-Install "无法识别的参数：$item`n  可用参数：-Port -InstallDir -Mode -OfflinePackage -RepoUrl"
        }
        $key = $Matches[1].ToLowerInvariant()
        if (-not $optionNames.ContainsKey($key)) {
            Stop-Install "未知参数：$item`n  可用参数：-Port -InstallDir -Mode -OfflinePackage -RepoUrl"
        }
        $value = $Matches[3]
        if ($null -eq $value) {
            $i++
            $value = if ($i -lt $arguments.Count) { [string]$arguments[$i] } else { $null }
        }
        if ([string]::IsNullOrWhiteSpace($value)) { Stop-Install "参数 -$key 缺少值。" }
        Set-Variable -Name $optionNames[$key] -Value $value
    }
    if ($Port -notmatch '^\d+$' -or [int]$Port -lt 1 -or [int]$Port -gt 65535) {
        Stop-Install "端口无效：$Port（应为 1–65535 的整数）"
    }
    if ($Mode -ne 'online' -and $Mode -ne 'offline') {
        Stop-Install "-Mode 只能是 online 或 offline（当前：$Mode）"
    }

    Write-Host ""
    Write-Host "  $appName 一键安装" -ForegroundColor Cyan
    Write-Host "  系统: Windows ($env:PROCESSOR_ARCHITECTURE)"
    Write-Host "  模式: $Mode"
    Write-Host "  端口: $Port"
    Write-Host "  目录: $InstallDir"
    Write-Host ""

    Test-InstallNode
    Test-InstallGit

    if ($Mode -eq 'online') { Install-Online } else { Install-Offline }

    Register-InstallService

    Write-Host ""
    Show-Ok "安装完成！"
    Show-Info "访问: http://127.0.0.1:$Port"
    Write-Host "  目录: $InstallDir" -ForegroundColor DarkGray
    Write-Host ""
    Write-Host "  管理命令:" -ForegroundColor DarkGray
    Write-Host "    node $InstallDir\scripts\manage.mjs status    # 状态" -ForegroundColor DarkGray
    Write-Host "    node $InstallDir\scripts\manage.mjs stop      # 停止" -ForegroundColor DarkGray
    Write-Host "    node $InstallDir\scripts\manage.mjs update    # 更新" -ForegroundColor DarkGray
    Write-Host "    node $InstallDir\scripts\manage.mjs uninstall # 卸载" -ForegroundColor DarkGray
    Write-Host ""
} catch {
    if ($_.Exception.Message -ne 'LNP_INSTALL_FAILED') {
        Write-Host ""
        Write-Host "  X 安装中断：$($_.Exception.Message)" -ForegroundColor Red
        $script:failed = $true
    }
}

if ($script:failed) {
    Write-Host "  修正上面的问题后重新运行本脚本即可。" -ForegroundColor Yellow
    if ($PSCommandPath) {
        # 以 -File 方式运行：用退出码告诉调用方
        exit 1
    }
    # irm | iex / ScriptBlock 方式：不能 exit，否则会关掉用户正在用的窗口
    $global:LASTEXITCODE = 1
}
