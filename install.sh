#!/usr/bin/env bash
# dsh-outer-link 安装（WSL / Linux）
#
# 目标：干净机器 → 三条命令可用。
#   ./install.sh                     # ① 装（含 tailcat，装完自校验）
#   dsh web                          # ② 重启（插件重载不了自己，这步自动化不了）
#   dsh-outer-link-pair --bundle     # ③ 出一条可粘贴的配对串
#
# 做三件事：
#   1) 复制插件到 ~/.dsh/bundles/dsh-outer-link
#   2) 用 **DSH 官方插件机制**登记：dsh plugin --profile <名> add link:<dest>
#      —— 它会跑 pnpm（profile 写锁 + 原子写），装完自动把包名追加进
#         dsh.profile.bundles（组合包默认启用），失败时自己恢复
#         package.json 与 pnpm-lock.yaml。**我们不自己改 manifest。**
#   3) 装 tailcat 原生二进制（sha256 校验）+ 建 pair/doctor 命令包装
#      —— 这两件官方不管，是本插件自带的能力
#
# 与 uninstall.sh 的默认值**故意不对称**：
#   安装幂等 + 自动备份 + 校验失败自动回滚，是可逆操作 → 默认真跑；
#   卸载会删文件、不可逆 → 默认 dry-run。
#
# 幂等：重复运行不产生 lib/lib。
# 不自动重启 dsh。

set -euo pipefail

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HOME_DIR="${HOME}"
# DSH_HOME 优先：dsh-desktop 把 HOME 固定到自己的安装目录，只有显式 DSH_HOME 才认
DSH_HOME="${DSH_HOME:-${HOME_DIR}/.dsh}"
DEST="${DSH_HOME}/bundles/dsh-outer-link"
BUNDLES_ROOT="${DSH_HOME}/bundles"
PROFILES="${DSH_HOME}/profiles"
BIN_DIR="${HOME_DIR}/.local/bin"
TAILCAT_VER="${TAILCAT_VER:-0.8.0}"
TAILCAT_OPT="${HOME_DIR}/.local/opt/tailcat"

DO_TAILCAT=1
FORCE=0
DRY_RUN=0
ONLY_PROFILE=""

usage() {
  cat <<'TXT'
用法: ./install.sh [选项]

  --dry-run          只列影响范围，不写任何文件
  --no-tailcat       不装 tailcat（P2P 通道不可用，HTTP 代理与门禁照常）
  --force            覆盖检测到的「开发软链」（node_modules/dsh-outer-link 指向别处）
  --profile <名>     只装到指定 profile（默认 ~/.dsh/profiles 下全部）
  -h, --help         显示本帮助

安装是可逆的（自动备份 package.json，校验失败自动回滚），所以默认真执行。
TXT
}

while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --no-tailcat) DO_TAILCAT=0 ;;
    --force) FORCE=1 ;;
    --profile)
      shift
      ONLY_PROFILE="${1:-}"
      [ -n "$ONLY_PROFILE" ] || { echo "[install] --profile 需要一个名字" >&2; exit 2; }
      ;;
    -h|--help) usage; exit 0 ;;
    *) echo "[install] 未知参数 $1" >&2; usage >&2; exit 2 ;;
  esac
  shift
done

say()  { echo "[install] $*"; }
warn() { echo "[install] 警告: $*" >&2; }
die()  { echo "[install] 错误: $*" >&2; exit 1; }

# ── 探测 node / dsh ────────────────────────────────────────────────
# dsh 装在 nvm 的 node 下，非交互 shell 的 PATH 里常常没有它。
find_node() {
  if command -v node >/dev/null 2>&1; then command -v node; return 0; fi
  local c
  for c in "$HOME_DIR"/.agent/tools/nvm/versions/node/*/bin/node \
           "$HOME_DIR"/.local/opt/node*/bin/node \
           /usr/local/bin/node /usr/bin/node; do
    [ -x "$c" ] && { echo "$c"; return 0; }
  done
  return 1
}

NODE_BIN="$(find_node || true)"
NODE_DIR=""
[ -n "$NODE_BIN" ] && NODE_DIR="$(dirname "$NODE_BIN")"

find_dsh() {
  if command -v dsh >/dev/null 2>&1; then command -v dsh; return 0; fi
  [ -n "$NODE_DIR" ] && [ -x "$NODE_DIR/dsh" ] && { echo "$NODE_DIR/dsh"; return 0; }
  return 1
}

DSH_BIN="$(find_dsh || true)"

# ── 前置检查 ──────────────────────────────────────────────────────
[ -f "$SRC/package.json" ] || die "源目录不像插件包（缺 package.json）：$SRC"
[ -d "$PROFILES" ] || die "没有 $PROFILES，先确认 dsh 已初始化（跑一次 dsh web）"

if [ -L "$DEST" ]; then
  die "$DEST 是软链（开发模式）。复制安装会覆盖它——先手动删掉，或继续用开发软链不安装。"
fi

TARGET_PROFILES=()
for prof in "$PROFILES"/*/; do
  [ -f "${prof}package.json" ] || continue
  name="$(basename "$prof")"
  if [ -n "$ONLY_PROFILE" ] && [ "$name" != "$ONLY_PROFILE" ]; then continue; fi
  TARGET_PROFILES+=("$name")
done
[ "${#TARGET_PROFILES[@]}" -gt 0 ] || die "没找到可安装的 profile（$PROFILES 下没有 package.json）"

# ── 影响范围 ──────────────────────────────────────────────────────
say "源目录: $SRC"
say "目标:   $DEST"
say "profile: ${TARGET_PROFILES[*]}"
say "影响范围："
echo "  - $DEST（写入/覆盖插件文件）"
for name in "${TARGET_PROFILES[@]}"; do
  echo "  - $PROFILES/$name/（dsh plugin add：dependencies + dsh.profile.bundles + pnpm-lock.yaml）"
done
[ "$DO_TAILCAT" -eq 1 ] && echo "  - $TAILCAT_OPT/tailcat（P2P 二进制，已存在则跳过）"
echo "  - $BIN_DIR/dsh-outer-link-pair、$BIN_DIR/dsh-outer-link-doctor（命令包装）"

# 开发软链冲突：node_modules/dsh-outer-link 指向别处（如源码仓库）时不能静默覆盖
for name in "${TARGET_PROFILES[@]}"; do
  link="$PROFILES/$name/node_modules/dsh-outer-link"
  if [ -L "$link" ]; then
    cur="$(readlink "$link")"
    if [ "$cur" != "$DEST" ]; then
      if [ "$FORCE" -ne 1 ]; then
        die "$link 指向 $cur（不是 $DEST）。这看着像开发软链，拒绝覆盖。确认要换成复制安装就加 --force。"
      fi
      warn "将把开发软链（$cur）换成复制安装（--force）"
    fi
  elif [ -e "$link" ]; then
    die "$link 是实体目录，不是软链。先手动确认后删掉。"
  fi
done

if [ "$DRY_RUN" -eq 1 ]; then
  echo
  say "这是 dry-run，未写入任何文件。去掉 --dry-run 执行。"
  exit 0
fi

# ── 备份 ──────────────────────────────────────────────────────────
TS="$(date +%Y%m%d-%H%M%S)"
BACKUP="$BUNDLES_ROOT/.backup-$TS"
mkdir -p "$BACKUP"
for name in "${TARGET_PROFILES[@]}"; do
  cp -a "$PROFILES/$name/package.json" "$BACKUP/$name.package.json"
done
chmod 700 "$BACKUP"
say "已备份 package.json → $BACKUP"

# 回滚要能退回「安装前」，所以先记住 DEST 之前是否存在：
# 原本没有就删干净（否则留下装了一半的目录），原本有就保留（那是旧版本，不是本次产物）。
DEST_PREEXISTED=0
[ -d "$DEST" ] && DEST_PREEXISTED=1

rollback() {
  warn "回滚：用官方 remove 撤销登记，再恢复备份"
  for name in "${TARGET_PROFILES[@]}"; do
    if [ -n "$DSH_BIN" ]; then
      "$DSH_BIN" plugin --profile "$name" remove dsh-outer-link >/dev/null 2>&1 || true
    fi
    if [ -f "$BACKUP/$name.package.json" ]; then
      cp -a "$BACKUP/$name.package.json" "$PROFILES/$name/package.json"
    fi
    link="$PROFILES/$name/node_modules/dsh-outer-link"
    [ -L "$link" ] && rm -f "$link"
  done
  if [ "$DEST_PREEXISTED" -eq 0 ] && [ -d "$DEST" ]; then
    rm -rf "$DEST"
    warn "已删除本次复制出来的 $DEST"
  fi
  return 0
}

# ── 复制插件 ──────────────────────────────────────────────────────
mkdir -p "$DEST"
for part in package.json cordis.patch.yml README.md DEVELOPMENT.md NOTICE uninstall.sh config lib scripts locale; do
  [ -e "$SRC/$part" ] || continue
  if [ -d "$SRC/$part" ]; then
    mkdir -p "$DEST/$part"
    # 先清空目标子目录：避免 lib/lib 这类残留
    find "$DEST/$part" -mindepth 1 -maxdepth 1 -exec rm -rf {} +
    cp -a "$SRC/$part/." "$DEST/$part/"
  else
    cp -a "$SRC/$part" "$DEST/$part"
  fi
done
say "插件已复制到 $DEST"

# ── 运行时依赖 ────────────────────────────────────────────────────
# `link:` 只是软链，pnpm **不会**替被链接的包装它自己的 dependencies。
# 少了这一步，复制模式下 scripts/pair.mjs 一启动就 ERR_MODULE_NOT_FOUND: qrcode，
# 而症状是「扫码功能突然没了」，很难联想到安装方式。
if grep -q '"dependencies"' "$DEST/package.json" 2>/dev/null; then
  if command -v pnpm >/dev/null 2>&1; then
    if ( cd "$DEST" && timeout 300 pnpm install --prod --ignore-scripts </dev/null >/dev/null 2>&1 ); then
      say "运行时依赖已安装（qrcode）"
    else
      warn "依赖安装失败：二维码生成会不可用。手动补：cd $DEST && pnpm install --prod"
    fi
  else
    warn "找不到 pnpm，跳过依赖安装：二维码生成会不可用"
  fi
fi

# ── 登记到 profile：走 DSH 官方插件机制 ────────────────────────────
# 为什么不再自己改 package.json：
# `dsh plugin --profile <名> add <spec>` 会跑 pnpm（带 profile 写锁 + 原子写），
# 装完**自动把包名追加到 dsh.profile.bundles**（组合包默认启用），
# 失败的装会自己恢复 package.json 与 pnpm-lock.yaml。
# 手写版本少了锁、少了失败恢复，还得自己维护 bundles —— 重复且更脆。
#
# 能被识别成「组合包」的前提是 package.json 里有 dsh.bundle.patch（本插件有）；
# 没有这个声明的包，pnpm 装完会被 dsh 撤销并报 not-bundle。
if [ -z "$DSH_BIN" ]; then
  die "找不到 dsh 命令，无法用官方机制登记。把 dsh 加进 PATH 后重跑，或手动执行：
       dsh plugin --profile <名> add link:$DEST"
fi

# pnpm 是 dsh plugin 的必要条件（它把参数转发给 pnpm）
if ! command -v pnpm >/dev/null 2>&1; then
  if [ -n "$NODE_DIR" ] && [ -x "$NODE_DIR/pnpm" ]; then
    PATH="$NODE_DIR:$PATH"
    export PATH
  else
    die "找不到 pnpm。dsh plugin 依赖它（corepack enable pnpm，或 npm i -g pnpm）"
  fi
fi

for name in "${TARGET_PROFILES[@]}"; do
  say "登记 $name → dsh plugin add link:$DEST"
  # 两点讲究：
  # ① 加超时 —— pnpm 的解析会问 registry，网络不好时会长时间挂着（实测偶发）。
  #    装东西挂住比失败更糟：用户不知道该等还是该停。
  # ② 输出落**文件**而不是 $( ) —— 命令替换会读到 EOF 为止，而 pnpm 可能会留下
  #    持有继承 fd 的子进程，于是 `install.sh | tee`、`out=$(./install.sh)`
  #    这类调用方会永远等下去。重定向到文件切断了这条继承链。
  plugin_log="$(mktemp)"
  plugin_rc=0
  timeout 180 "$DSH_BIN" plugin --profile "$name" add "link:$DEST" >"$plugin_log" 2>&1 </dev/null || plugin_rc=$?

  if [ "$plugin_rc" -ne 0 ]; then
    sed 's/^/    /' "$plugin_log" >&2
    if [ "$plugin_rc" -eq 124 ]; then
      warn "$name: dsh plugin add 超过 180s 未返回（pnpm 多半卡在 registry 查询）"
    fi
    rm -f "$plugin_log"
    rollback
    die "$name: dsh plugin add 失败（以上是官方诊断输出）"
  fi

  grep -E '^\+|Already up to date|^dsh: initialized' "$plugin_log" | sed 's/^/    /' || true
  rm -f "$plugin_log"
done

# ── 校验：插件必须真的进入合成树 ──────────────────────────────────
# 这是对「装了不生效」的回归防线：dependencies 写了、health 也可能通，
# 但 bundles 里没有条目时 dsh 根本不加载——只能靠 dump-config 抓住。
STATIC_OK=1
for name in "${TARGET_PROFILES[@]}"; do
  if [ ! -f "$PROFILES/$name/node_modules/dsh-outer-link/lib/index.js" ]; then
    STATIC_OK=0
    warn "$name: node_modules/dsh-outer-link/lib/index.js 解析不到"
  fi
  if ! python3 -c "
import json, sys
d = json.load(open(sys.argv[1], encoding='utf-8'))
b = (d.get('dsh') or {}).get('profile', {}).get('bundles') or []
sys.exit(0 if 'dsh-outer-link' in b else 1)
" "$PROFILES/$name/package.json"; then
    STATIC_OK=0
    warn "$name: dsh.profile.bundles 里没有 dsh-outer-link"
  fi
done

if [ "$STATIC_OK" -ne 1 ]; then
  rollback
  die "静态校验失败：插件没有正确登记，已回滚"
fi

if [ -n "$DSH_BIN" ]; then
  TREE_FAIL=0
  for name in "${TARGET_PROFILES[@]}"; do
    out="$("$DSH_BIN" --profile "$name" --dump-config 2>&1)" || TREE_FAIL=1
    if printf '%s' "$out" | grep -q 'dsh-outer-link'; then
      say "$name: 合成树已包含 dsh-outer-link"
    else
      TREE_FAIL=1
      warn "$name: --dump-config 里找不到 dsh-outer-link"
    fi
  done
  if [ "$TREE_FAIL" -ne 0 ]; then
    rollback
    die "动态校验失败（插件不会生效），已回滚。跑 $DSH_BIN --profile <名> --dump-config 看细节。"
  fi
else
  warn "PATH 里没有 dsh，跳过 --dump-config 动态校验（静态校验已通过）"
fi

# ── tailcat ───────────────────────────────────────────────────────
# 内置校验和：上游 release 的 checksums.txt 会因网络抖动取不到（实测 timeout 10s 时好时坏）。
# 如果取不到就跳过校验，等于校验形同虚设——所以这里留一份兜底。
# 改 TAILCAT_VER 时要同步更新；不在表里的版本会退回「只信远程清单」。
known_sha() {
  case "$1" in
    0.8.0/amd64) echo '46a243659c28249f42702ecad4af136a388d5c8f7a77a7eaaa77f98495d5ba61' ;;
    0.8.0/arm64) echo '15146751ae42730c93fa13ebf609c462c8d167bcfda0b67f8f9c337eb4981e99' ;;
    0.8.0/armv7) echo '9800b51d054fca66aacf9d44ea48f42a7adb88707648fa2ace1260391f1bef26' ;;
    *) echo '' ;;
  esac
}

install_tailcat() {
  if [ -x "$TAILCAT_OPT/tailcat" ]; then
    say "tailcat 已存在：$("$TAILCAT_OPT/tailcat" --version 2>/dev/null | head -1)"
    return 0
  fi

  local arch asset tmp url sums expected actual src
  case "$(uname -m)" in
    x86_64|amd64) arch=amd64 ;;
    aarch64|arm64) arch=arm64 ;;
    armv7l|armv6l) arch=armv7 ;;
    *) warn "不认识的架构 $(uname -m)，跳过 tailcat"; return 1 ;;
  esac

  asset="tailcat_${TAILCAT_VER}_linux_${arch}.tar.gz"
  url="https://github.com/tailscale/tailcat/releases/download/v${TAILCAT_VER}/${asset}"
  sums="https://github.com/tailscale/tailcat/releases/download/v${TAILCAT_VER}/checksums.txt"
  tmp="$(mktemp -d)"

  say "下载 tailcat $TAILCAT_VER ($arch)…"
  # --max-time 必须有：只给 --connect-timeout 的话，服务器接受连接却不返回数据时
  # curl 会无限挂着（实测踩到过，表现为安装脚本莫名卡死）。
  if ! curl -fsSL --retry 3 --retry-delay 1 --connect-timeout 15 --max-time 300 \
      -o "$tmp/$asset" "$url"; then
    rm -rf "$tmp"
    warn "tailcat 下载失败（$url）。P2P 通道将不可用，HTTP 代理与门禁不受影响。"
    warn "后补：重跑 ./install.sh，或手动下载解压到 $TAILCAT_OPT"
    return 1
  fi

  # 期望校验和：远程清单优先，取不到用内置兜底
  expected=""
  src=""
  if curl -fsSL --retry 3 --retry-delay 1 --connect-timeout 15 --max-time 60 -o "$tmp/checksums.txt" "$sums"; then
    expected="$(awk -v a="$asset" '$2 == a { print $1 }' "$tmp/checksums.txt" | head -1)"
    [ -n "$expected" ] && src="远程清单"
  fi
  if [ -z "$expected" ]; then
    expected="$(known_sha "${TAILCAT_VER}/${arch}")"
    [ -n "$expected" ] && src="脚本内置"
  fi

  if [ -n "$expected" ]; then
    actual="$(sha256sum "$tmp/$asset" | awk '{print $1}')"
    if [ "$actual" != "$expected" ]; then
      rm -rf "$tmp"
      warn "tailcat 校验和不匹配（期望 ${expected:0:12}…，实际 ${actual:0:12}…，来源 $src），已丢弃"
      return 1
    fi
    say "tailcat sha256 校验通过（$src）"
  else
    warn "既取不到 checksums.txt，也没有 $TAILCAT_VER/$arch 的内置校验和——本次未校验来源（只在手动指定了别的版本时才会发生）"
  fi

  mkdir -p "$TAILCAT_OPT"
  if ! tar xzf "$tmp/$asset" -C "$TAILCAT_OPT"; then
    rm -rf "$tmp"
    warn "解压失败"
    return 1
  fi
  rm -rf "$tmp"
  chmod 755 "$TAILCAT_OPT/tailcat" 2>/dev/null || true
  say "tailcat 已就位：$TAILCAT_OPT/tailcat"
}

if [ "$DO_TAILCAT" -eq 1 ]; then
  install_tailcat || warn "tailcat 未完成安装（不影响代理与门禁）"
else
  say "按要求跳过 tailcat"
fi

# ── 命令包装 ──────────────────────────────────────────────────────
# 有了 wrapper，"要记一长串路径"变成"敲命令"。
# node 走「绝对路径优先、失效退回 PATH」：dsh 装在 nvm 下时 PATH 里未必有 node，
# 但 node 一旦升级，写死的旧路径就不存在了——两个都要照顾。
mkdir -p "$BIN_DIR"
NODE_FOR_WRAPPER="${NODE_BIN:-}"
for pair in "dsh-outer-link-pair:pair.mjs" "dsh-outer-link-doctor:doctor.mjs"; do
  cmd="${pair%%:*}"
  script="${pair##*:}"
  {
    echo '#!/bin/sh'
    echo '# 由 dsh-outer-link install.sh 生成'
    if [ -n "$NODE_FOR_WRAPPER" ]; then
      printf 'NODE="%s"\n' "$NODE_FOR_WRAPPER"
      echo '[ -x "$NODE" ] || NODE=node'
    else
      echo 'NODE=node'
    fi
    printf 'exec "$NODE" "%s/scripts/%s" "$@"\n' "$DEST" "$script"
  } > "$BIN_DIR/$cmd"
  chmod 755 "$BIN_DIR/$cmd"
done
say "命令已安装：$BIN_DIR/dsh-outer-link-pair、$BIN_DIR/dsh-outer-link-doctor"

echo
say "安装完成。接下来两步："
echo "  1) 重启 dsh（插件重载不了自己，这一步自动化不了）："
echo "       Ctrl+C 停掉当前 dsh，再起： dsh web"
echo "  2) 出一条配对串："
echo "       dsh-outer-link-pair --bundle"
case ":$PATH:" in
  *":$BIN_DIR:"*) : ;;
  *) echo
     warn "$BIN_DIR 不在 PATH 里，上面两条命令要用全路径，或把下面这行加进 ~/.bashrc："
     echo "         export PATH=\"\$HOME/.local/bin:\$PATH\"" ;;
esac
echo
echo "  体检：dsh-outer-link-doctor"
echo "  卸载：bash $DEST/uninstall.sh --yes"
