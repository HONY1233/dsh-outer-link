#!/usr/bin/env bash
# 安装链路自测 —— 全程在临时 HOME 里跑，**绝不碰 ~/.dsh**。
#
#   bash test/install.test.sh
#
# 覆盖的是「装了不生效」这一类静默失败：
#   - bundles 条目有没有真写进去（只写 dependencies 时 dsh 不加载插件且不报错）
#   - --dump-config 是否命中（有 dsh 才做；没有就跳过）
#   - 幂等（重复安装 package.json 字节不变）
#   - 校验失败必须回滚并非 0 退出（不留半装状态）
#   - 开发软链必须被拒绝（除非 --force）
#   - tailcat 下载失败只降级，不阻断安装
#   - --dry-run 真的不写
#   - uninstall 必须同时清掉 bundles 条目（只删 dependencies 会留下悬空条目）
#
# 不依赖真 tailcat 二进制、不依赖网络成功（下载失败的那条正好要测降级）。

set -uo pipefail

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REAL_HOME="${REAL_HOME:-$HOME}"
REAL_NM="$REAL_HOME/.dsh/profiles/web/node_modules"

# 找一个带 dsh 的 node 目录（nvm 那套；PATH 里没有就退回 PATH 原样）
NODE_DIR=""
for c in "$REAL_HOME"/.agent/tools/nvm/versions/node/*/bin "$REAL_HOME"/.local/opt/node*/bin; do
  [ -x "$c/node" ] && { NODE_DIR="$c"; break; }
done
export PATH="${NODE_DIR:+$NODE_DIR:}$PATH"

HAS_DSH=0
command -v dsh >/dev/null 2>&1 && HAS_DSH=1

# 收尾要拿它跟真 HOME 比对：测试改到现网，就靠这一条抓出来。
REAL_PKG="$REAL_HOME/.dsh/profiles/web/package.json"
REAL_PKG_HASH=""
[ -f "$REAL_PKG" ] && REAL_PKG_HASH="$(sha256sum "$REAL_PKG" | awk '{print $1}')"

pass=0
fail=0
skip=0
ok()   { echo "  ok    $*"; pass=$((pass + 1)); }
ng()   { echo "  FAIL  $*"; fail=$((fail + 1)); }
skp()  { echo "  skip  $*"; skip=$((skip + 1)); }
head_() { echo; echo "── $* ──"; }

TH=""
PKG=""
DEST=""
setup() {
  [ -n "$TH" ] && rm -rf "$TH"
  TH="$(mktemp -d "${TMPDIR:-/tmp}/flab-install-test-XXXXXX")"
  # 护栏：临时 HOME 必须真的是临时的。这一步防的是「测试把现网配置改了」这类事故
  # ——它真实发生过一次（uninstall.sh 没带 HOME，跑到了真 ~/.dsh 上）。
  case "$TH" in
    "$REAL_HOME"|"") echo "FATAL: 临时 HOME 不可用（$TH）" >&2; exit 9 ;;
  esac
  [ "${#TH}" -gt 20 ] || { echo "FATAL: 临时 HOME 路径太短（$TH）" >&2; exit 9; }
  export TH
  PKG="$TH/.dsh/profiles/web/package.json"
  DEST="$TH/.dsh/bundles/dsh-outer-link"
  mkdir -p "$TH/.dsh/profiles/web/node_modules" "$TH/.local/bin"

  # 故意**不**软链真实的上百个 node_modules 包：
  # 官方 `dsh plugin add` 会跑 pnpm，面对「没有 lock、却有上百个包」的树
  # 它会当成不一致去重解析整棵树 —— 隔离环境里又慢又测不到我们自己的逻辑。
  # 这里只放最小的 profile：bundles 里仅本插件，pnpm 只处理这一个 link 包（~60ms）。
  cat > "$PKG" <<'JSON'
{
  "name": "dsh-profile-web",
  "private": true,
  "dependencies": {},
  "dsh": {
    "profile": {
      "bundles": []
    }
  }
}
JSON
}

run_install() {
  # 默认 --no-tailcat：测试不该依赖网络。tailcat 的下载/校验/降级由 ③ 单独覆盖。
  HOME="$TH" DSH_HOME="$TH/.dsh" bash "$SRC/install.sh" --no-tailcat "$@" 2>&1
}

# ── ① 空 profile 安装 ─────────────────────────────────────────────
head_ "① 空 profile 安装"
setup
out="$(run_install)"
rc=$?
[ "$rc" -eq 0 ] && ok "退出码 0" || ng "退出码 $rc"

grep -q '"dsh-outer-link": "link:'"$DEST"'"' "$PKG" && ok "dependencies 已登记" || ng "dependencies 没写"
python3 -c "
import json,sys
d=json.load(open(sys.argv[1],encoding='utf-8'))
b=(d.get('dsh') or {}).get('profile',{}).get('bundles') or []
sys.exit(0 if 'dsh-outer-link' in b else 1)
" "$PKG" && ok "★ dsh.profile.bundles 已登记（静默失败点）" || ng "★ bundles 没写 —— 这就是「装了不生效」"

[ -f "$DEST/lib/index.js" ] && ok "插件代码已复制" || ng "lib/index.js 缺失"
[ -f "$DEST/scripts/doctor.mjs" ] && ok "doctor 已随装" || ng "doctor.mjs 缺失"
[ -f "$DEST/locale/en.json" ] && [ -f "$DEST/locale/zh.json" ] \
  && ok "展示元信息（locale）已随装" || ng "locale 缺失（插件页会退回裸包名）"
python3 -c "
import json,sys
d=json.load(open(sys.argv[1],encoding='utf-8'))
sys.exit(0 if d.get('engines',{}).get('dsh') else 1)
" "$DEST/package.json" && ok "engines.dsh 已随装" || ng "manifest 里没有 engines.dsh"
[ -f "$DEST/DEVELOPMENT.md" ] && ok "开发文档已随装" || ng "DEVELOPMENT.md 缺失"
[ -L "$TH/.dsh/profiles/web/node_modules/dsh-outer-link" ] && ok "node_modules 软链已建" || ng "软链没建"
[ -x "$TH/.local/bin/dsh-outer-link-pair" ] && ok "pair 命令包装已建" || ng "pair wrapper 缺失"
[ -x "$TH/.local/bin/dsh-outer-link-doctor" ] && ok "doctor 命令包装已建" || ng "doctor wrapper 缺失"

if [ "$HAS_DSH" -eq 1 ]; then
  printf '%s' "$out" | grep -q '合成树已包含 dsh-outer-link' \
    && ok "★ --dump-config 命中插件（插件真会加载）" \
    || ng "★ --dump-config 未命中：$out"
else
  skp "--dump-config（本机 PATH 里没有 dsh）"
fi

# ── ② 幂等 ────────────────────────────────────────────────────────
head_ "② 幂等：重复安装字节不变"
cp -a "$PKG" /tmp/flab-pkg-before.json
run_install >/dev/null
cmp -s /tmp/flab-pkg-before.json "$PKG" && ok "package.json 字节不变" || ng "package.json 被改写（不幂等）"
rm -f /tmp/flab-pkg-before.json

# ── ③ tailcat 下载失败只降级 ───────────────────────────────────────
head_ "③ tailcat 拉不到时安装仍成功"
setup
out="$(HOME="$TH" DSH_HOME="$TH/.dsh" TAILCAT_VER=9.9.9 bash "$SRC/install.sh" 2>&1)"
rc=$?
[ "$rc" -eq 0 ] && ok "退出码 0（不阻断安装）" || ng "退出码 $rc：$out"
printf '%s' "$out" | grep -q 'tailcat 下载失败' && ok "有明确的降级告警" || ng "没有降级告警"
[ -f "$TH/.dsh/bundles/dsh-outer-link/lib/index.js" ] && ok "插件本体仍然装好" || ng "插件本体缺失"

# ── ④ 官方 add 失败必须回滚 ────────────────────────────────────────
# 注入方式：PATH 最前面放一个「什么都失败」的假 dsh。
# 这模拟的是官方登记失败（pnpm 挂了、spec 无效、兼容性拒绝），
# 脚本必须回滚到安装前、并且**非 0 退出**，不能留下半装状态。
head_ "④ dsh plugin add 失败 → 回滚 + 非 0 退出"
setup
FAKEBIN="$TH/fakebin"
mkdir -p "$FAKEBIN"
printf '#!/bin/sh\nexit 1\n' > "$FAKEBIN/dsh"
chmod +x "$FAKEBIN/dsh"
cp -a "$PKG" /tmp/flab-broken-before.json
out="$(HOME="$TH" PATH="$FAKEBIN:$PATH" bash "$SRC/install.sh" 2>&1)"
rc=$?
[ "$rc" -ne 0 ] && ok "退出码非 0（$rc）" || ng "居然成功了"
cmp -s /tmp/flab-broken-before.json "$PKG" \
  && ok "package.json 已回滚" || ng "package.json 没回滚"
[ ! -d "$DEST" ] && ok "半装目录已清除" || ng "留下半装目录"
rm -f /tmp/flab-broken-before.json

# ── ⑤ 开发软链必须被拒绝 ──────────────────────────────────────────
head_ "⑤ 检测到开发软链 → 拒绝覆盖"
setup
mkdir -p "$TH/elsewhere/lib"
ln -s "$TH/elsewhere" "$TH/.dsh/profiles/web/node_modules/dsh-outer-link"
out="$(run_install)"
rc=$?
[ "$rc" -ne 0 ] && ok "拒绝覆盖（退出码 $rc）" || ng "静默覆盖了开发软链"
printf '%s' "$out" | grep -q -- '--force' && ok "提示了 --force" || ng "没提示 --force"
out="$(run_install --force)"
rc=$?
[ "$rc" -eq 0 ] && ok "--force 可以覆盖" || ng "--force 失败（$rc）：$out"
# pnpm 建的是相对软链（如 ../../bundles/dsh-outer-link），所以比解析后的绝对路径
[ "$(readlink -f "$TH/.dsh/profiles/web/node_modules/dsh-outer-link")" = "$(readlink -f "$DEST")" ] \
  && ok "软链已指向 bundles" || ng "软链没改对（$(readlink "$TH/.dsh/profiles/web/node_modules/dsh-outer-link" 2>/dev/null)）"

# ── ⑥ --dry-run 不写 ──────────────────────────────────────────────
head_ "⑥ --dry-run 不写任何文件"
setup
cp -a "$TH/.dsh/profiles/web/package.json" /tmp/flab-dry-before.json
run_install --dry-run >/dev/null
cmp -s /tmp/flab-dry-before.json "$TH/.dsh/profiles/web/package.json" && ok "package.json 未被修改" || ng "dry-run 写了文件"
[ ! -d "$TH/.dsh/bundles/dsh-outer-link" ] && ok "没有复制插件" || ng "dry-run 复制了插件"
rm -f /tmp/flab-dry-before.json

# ── ⑦ 卸载清干净（含 bundles 条目）───────────────────────────────
head_ "⑦ 卸载：bundles 条目也要清掉"
setup
run_install >/dev/null
OUT_UNINSTALL="$TH/.dsh/bundles/dsh-outer-link/uninstall.sh"
if [ -f "$OUT_UNINSTALL" ]; then
  # 必须带 HOME=$TH「否则跑到真 ~/.dsh 上把现网注册删了——这个事故真发生过
  HOME="$TH" bash "$OUT_UNINSTALL" --yes >/dev/null 2>&1
  python3 -c "
import json,sys
d=json.load(open(sys.argv[1],encoding='utf-8'))
b=(d.get('dsh') or {}).get('profile',{}).get('bundles') or []
sys.exit(0 if 'dsh-outer-link' not in b else 1)
" "$PKG" && ok "bundles 条目已移除" || ng "bundles 条目残留（dsh 启动会找不到）"
python3 -c "
import json,sys
d=json.load(open(sys.argv[1],encoding='utf-8'))
sys.exit(0 if 'dsh-outer-link' not in (d.get('dependencies') or {}) else 1)
" "$PKG" && ok "dependency 已移除" || ng "dependency 残留"
[ ! -d "$DEST" ] && ok "插件目录已删" || ng "插件目录残留"
[ ! -e "$TH/.local/bin/dsh-outer-link-pair" ] && ok "命令包装已删" || ng "wrapper 残留"
else
  ng "复制的包里没有 uninstall.sh"
fi

# ── 汇总 ──────────────────────────────────────────────────────────
rm -rf "$TH"

head_ "⑧ 护栏：真 HOME 未被改动"
if [ -n "$REAL_PKG_HASH" ]; then
  now_hash="$(sha256sum "$REAL_PKG" | awk '{print $1}')"
  if [ "$now_hash" = "$REAL_PKG_HASH" ]; then
    ok "$REAL_PKG 未变"
  else
    ng "★ 现网 profile 被测试改了！（$REAL_PKG）"
  fi
else
  skp "真 HOME 没有 web profile"
fi

echo
echo "────────────────────────────"
echo "  通过 $pass  失败 $fail  跳过 $skip"
echo "────────────────────────────"
[ "$fail" -eq 0 ] || exit 1
