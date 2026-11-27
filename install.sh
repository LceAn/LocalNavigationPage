#!/usr/bin/env bash
# install.sh — Local Navigation Page 一键安装脚本（Linux / macOS / WSL）
#
# 用法：
#   curl -fsSL https://raw.githubusercontent.com/LceAn/LocalNavigationPage/main/install.sh | bash
#   或下载后: bash install.sh
#
# 选项（环境变量）：
#   INSTALL_PORT=8080            指定端口
#   INSTALL_DIR=~/.lnp            指定安装目录
#   INSTALL_MODE=online          online（git clone）| offline（本地包）
#   OFFLINE_PACKAGE=./lnp.tar.gz 离线包路径。不指定时在当前目录找：只有一个压缩包就直接用它，
#                                有多个时取名字像本项目的（lnp.* / LocalNavigationPage-*）
#   LNP_REPO_URL=<git 地址>       仓库地址（走镜像时用）
#
# 离线包可以是「Download ZIP」下载的压缩包，或自己对项目目录打的 tar 包：
#   有没有顶层目录都能识别，以同时包含 package.json 与 HTML/index.html 的那一层为项目根目录。
#   重复安装时 HTML/data 下已有的数据文件会保留，不会被包里的示例数据覆盖。

set -euo pipefail

# ================= 配置 =================
APP_NAME="Local Navigation Page"
REPO_URL="${LNP_REPO_URL:-https://github.com/LceAn/LocalNavigationPage.git}"
PORT="${INSTALL_PORT:-8080}"
MODE="${INSTALL_MODE:-online}"
OFFLINE_PKG="${OFFLINE_PACKAGE:-}"

# 颜色
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
CYAN='\033[0;36m'
DIM='\033[2m'
RESET='\033[0m'

msg()  { echo -e "${GREEN}✅ $1${RESET}"; }
warn() { echo -e "${YELLOW}⚠️  $1${RESET}"; }
err()  { echo -e "${RED}❌ $1${RESET}" >&2; exit 1; }
info() { echo -e "${CYAN}ℹ️  $1${RESET}"; }

# ================= 前置检查 =================
if ! [[ "$PORT" =~ ^[0-9]+$ ]] || [ "$PORT" -lt 1 ] || [ "$PORT" -gt 65535 ]; then
    err "端口无效：$PORT（应为 1–65535 的整数）"
fi
case "$MODE" in online|offline) ;; *) err "INSTALL_MODE 只能是 online 或 offline（当前：$MODE）" ;; esac

# 没指定离线包时在当前目录找：名字像本项目的优先；目录里只有一个压缩包就直接用它；有多个就请用户指定
find_package() {
    local f count=0 first=""
    for f in *.zip *.tar.gz *.tgz *.tar; do
        [ -f "$f" ] || continue
        count=$((count + 1))
        [ -n "$first" ] || first="$f"
        case "$f" in *lnp*|*[Ll]ocal-[Nn]avigation*|*[Ll]ocalNavigation*) OFFLINE_PKG="$f"; return ;; esac
    done
    [ "$count" -eq 1 ] && { OFFLINE_PKG="$first"; return; }
    [ "$count" -gt 1 ] && err "当前目录有多个压缩包，无法判断哪个是离线包。请设置 OFFLINE_PACKAGE=路径 指定。"
    return 0   # 一个都没有：交给 install_offline 报错
}
if [ "$MODE" = "offline" ] && [ -z "$OFFLINE_PKG" ]; then find_package; fi
# 安装目录转成绝对路径：后面会 cd，相对路径会让提示信息里的命令对不上
INSTALL_DIR="${INSTALL_DIR:-$HOME/.lnp}"
mkdir -p "$INSTALL_DIR"
INSTALL_DIR="$(cd "$INSTALL_DIR" && pwd)"

OS="$(uname -s)"
ARCH="$(uname -m)"

echo ""
echo -e "${CYAN}📦 $APP_NAME 一键安装${RESET}"
echo -e "   系统: $OS ($ARCH)"
echo -e "   模式: $MODE"
echo -e "   端口: $PORT"
echo -e "   目录: $INSTALL_DIR"
echo ""

check_node() {
    if ! command -v node >/dev/null 2>&1; then
        err "未找到 Node.js。请先安装 Node.js 18+：
  https://nodejs.org/
  或: brew install node / sudo apt install nodejs"
    fi
    local version
    version="$(node --version | sed 's/^v//' | cut -d. -f1)"
    if ! [[ "$version" =~ ^[0-9]+$ ]] || [ "$version" -lt 18 ]; then
        err "Node.js 版本过低（$(node --version) < 18）。请升级。"
    fi
    msg "Node.js $(node --version)"
}

check_git() {
    if [ "$MODE" = "online" ] && ! command -v git >/dev/null 2>&1; then
        err "在线安装需要 git。请先安装：
  sudo apt install git / brew install git"
    fi
}

# ================= 安装 =================
install_online() {
    info "在线安装（git clone）..."

    if [ -d "$INSTALL_DIR/.git" ]; then
        warn "目录已存在，拉取最新代码..."
        cd "$INSTALL_DIR"
        if ! git pull --ff-only origin main; then
            err "git pull 失败，目录里的文件与上游有冲突。
  如果冲突的是 HTML/data/links.json（本地改过的数据）：先备份，再执行
      git -C \"$INSTALL_DIR\" checkout -- HTML/data/links.json
  然后重新运行本脚本。"
        fi
    elif [ -n "$(ls -A "$INSTALL_DIR" 2>/dev/null)" ]; then
        err "目录 $INSTALL_DIR 不是 git 仓库，但里面有文件。为避免覆盖，已停止。
  请换一个 INSTALL_DIR，或清空该目录后重试。"
    else
        git clone --depth 1 "$REPO_URL" "$INSTALL_DIR"
    fi
    msg "代码已就绪"
}

# 备份已有的数据文件，程序文件就位后再放回去
preserve_data() {
    DATA_BACKUP=""
    if [ -d "$INSTALL_DIR/HTML/data" ]; then
        DATA_BACKUP="$(mktemp -d)"
        cp -R "$INSTALL_DIR/HTML/data/." "$DATA_BACKUP/"
    fi
}
restore_data() {
    if [ -n "$DATA_BACKUP" ]; then
        mkdir -p "$INSTALL_DIR/HTML/data"
        cp -R "$DATA_BACKUP/." "$INSTALL_DIR/HTML/data/"
        rm -rf "$DATA_BACKUP"
    fi
}

install_offline() {
    info "离线安装（本地包：$OFFLINE_PKG）..."
    [ -n "$OFFLINE_PKG" ] || err "未找到离线包。请设置 OFFLINE_PACKAGE=路径 指定离线包位置。"
    [ -f "$OFFLINE_PKG" ] || err "离线包不存在：$OFFLINE_PKG"

    local staging
    staging="$(mktemp -d)"
    # 解压失败统一按「离线包无效」报错退出，不把 unzip / tar 自己的退出码漏给调用方
    case "$OFFLINE_PKG" in
        *.tar.gz|*.tgz|*.tar)
            if ! tar -xf "$OFFLINE_PKG" -C "$staging" 2>/dev/null; then
                rm -rf "$staging"
                err "解压失败：$OFFLINE_PKG 不是有效的 tar 包。请重新打包，或改用 .zip 格式。"
            fi
            ;;
        *.zip)
            if ! command -v unzip >/dev/null 2>&1; then
                rm -rf "$staging"
                err "解压 .zip 需要 unzip：sudo apt install unzip / brew install unzip
  也可以改用 .tar.gz 格式的离线包。"
            fi
            if ! unzip -qq "$OFFLINE_PKG" -d "$staging" 2>/dev/null; then
                rm -rf "$staging"
                err "解压失败：$OFFLINE_PKG 不是有效的 zip 包。请重新下载或重新打包。"
            fi
            ;;
        *)
            rm -rf "$staging"
            err "不支持的离线包格式（$OFFLINE_PKG）。请使用 .tar.gz / .tgz / .tar / .zip。"
            ;;
    esac

    # 找项目根目录：同时有 package.json 与 HTML/index.html 的那一层，最多往下看两层
    local found=""
    local candidate
    for candidate in "$staging" "$staging"/*/ "$staging"/*/*/; do
        if [ -f "$candidate/package.json" ] && [ -f "$candidate/HTML/index.html" ]; then
            found="${candidate%/}"
            break
        fi
    done
    if [ -z "$found" ]; then
        rm -rf "$staging"
        err "离线包里找不到项目文件（需要同时包含 package.json 与 HTML/index.html）。"
    fi

    preserve_data
    mkdir -p "$INSTALL_DIR"
    cp -R "$found"/. "$INSTALL_DIR"/
    restore_data
    rm -rf "$staging"
    msg "离线包已解压"
}

# ================= 注册服务 =================
register_service() {
    cd "$INSTALL_DIR"
    # 先确认代码完整，再调用管理器：否则用户看到的是一段 Node 的模块找不到堆栈
    if [ ! -f scripts/manage.mjs ] || [ ! -f HTML/index.html ]; then
        err "安装目录里缺少 scripts/manage.mjs 或 HTML/index.html，代码不完整：
  $INSTALL_DIR
  离线包请对项目根目录（含 package.json 的那一层）重新打包；在线安装请检查仓库地址。"
    fi
    if ! node scripts/manage.mjs install --port "$PORT"; then
        err "服务注册失败，原因见上面的输出。修正后可单独重试：
  node \"$INSTALL_DIR/scripts/manage.mjs\" install --port $PORT"
    fi
}

# ================= 主流程 =================
# 放在函数里、最后统一调用：curl | bash 时即使下载不完整，也不会执行半截脚本
main() {
    check_node
    check_git

    if [ "$MODE" = "online" ]; then
        install_online
    else
        install_offline
    fi
    register_service

    echo ""
    msg "安装完成！"
    echo -e "   访问: ${CYAN}http://127.0.0.1:$PORT${RESET}"
    echo -e "   目录: $INSTALL_DIR"
    echo ""
    echo -e "${DIM}管理命令:${RESET}"
    echo -e "  node \"$INSTALL_DIR/scripts/manage.mjs\" status    # 状态"
    echo -e "  node \"$INSTALL_DIR/scripts/manage.mjs\" stop      # 停止"
    echo -e "  node \"$INSTALL_DIR/scripts/manage.mjs\" update    # 更新"
    echo -e "  node \"$INSTALL_DIR/scripts/manage.mjs\" uninstall # 卸载"
    echo ""
}

main "$@"
