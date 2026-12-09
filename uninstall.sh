#!/usr/bin/env bash
# dsh-outer-link 卸载（WSL / Linux）
#
# 默认 **dry-run**：只列会删什么，不动手。加 --yes 才真删。
#   ./uninstall.sh          # 列影响范围
#   ./uninstall.sh --yes    # 执行
#
# 删除内容：
#   1) 走官方卸载：dsh plugin --profile <名> remove dsh-outer-link
#      —— 它会一并清掉 dependencies、**dsh.profile.bundles 条目**、node_modules 与 pnpm-lock
#   2) 兜底（dsh 不可用或卸到一半时）：把残留的 dependency / bundles 条目 / 软链清掉
#   3) ~/.dsh/bundles/dsh-outer-link 目录
#   4) ~/.local/bin 里的两个命令包装
#
# 只删 dependencies 不删 bundles 条目，会留下「名字在、包没了」的悬空状态，
# dsh 下次启动找不到它——所以两处必须一起清。
#
# **保留** ~/.dsh/dsh-outer-link（令牌 / 密钥 / 配对状态）与 tailcat 二进制：
# 重装后凭据还能用。要彻底清干净，卸载后手动删那两个目录（命令会打印出来）。

set -euo pipefail

YES=0
for arg in "$@"; do
  case "$arg" in
    --yes) YES=1 ;;
    -h|--help)
      echo "用法: ./uninstall.sh [--yes]"
      echo "  默认 dry-run，只列影响范围；--yes 才真删。"
      exit 0
      ;;
    *) echo "[uninstall] 未知参数 $arg" >&2; exit 2 ;;
  esac
done

HOME_DIR="${HOME}"
DSH_HOME="${DSH_HOME:-${HOME_DIR}/.dsh}"
DEST="${DSH_HOME}/bundles/dsh-outer-link"
PROFILES="${DSH_HOME}/profiles"
BIN_DIR="${HOME_DIR}/.local/bin"

echo "[uninstall] 将处理："
for prof in "$PROFILES"/*/; do
  [ -f "${prof}package.json" ] || continue
  echo "  - ${prof}package.json → 删 dependencies + dsh.profile.bundles 里的条目"
  echo "  - ${prof}node_modules/dsh-outer-link（软链）"
done
echo "  - $DEST（整个目录）"
echo "  - $BIN_DIR/dsh-outer-link-pair、$BIN_DIR/dsh-outer-link-doctor"
echo
echo "[uninstall] 会保留（重装后仍可用）："
echo "  - ${DSH_HOME}/dsh-outer-link（令牌 / 密钥 / 配对状态）"
echo "  - ${HOME_DIR}/.local/opt/tailcat（P2P 二进制）"

if [ "$YES" -ne 1 ]; then
  echo
  echo "[uninstall] 这是 dry-run。确认无误后加 --yes 执行。"
  exit 0
fi

# ── 先走官方卸载 ──────────────────────────────────────────────────
# `dsh plugin remove` 会跑 pnpm，把 dependencies、dsh.profile.bundles 条目、
# node_modules 和 pnpm-lock.yaml 一起收拾干净（实测：连空的 dependencies 字段都会去掉）。
# 下面那段 python 只做兜底：dsh 不可用 / 卸到一半时，把残留幂等地清掉。
NODE_DIR=""
for c in "$HOME_DIR"/.agent/tools/nvm/versions/node/*/bin "$HOME_DIR"/.local/opt/node*/bin; do
  [ -x "$c/node" ] && { NODE_DIR="$c"; break; }
done
[ -n "$NODE_DIR" ] && PATH="$NODE_DIR:$PATH" && export PATH

DSH_BIN=""
if command -v dsh >/dev/null 2>&1; then
  DSH_BIN="$(command -v dsh)"
elif [ -n "$NODE_DIR" ] && [ -x "$NODE_DIR/dsh" ]; then
  DSH_BIN="$NODE_DIR/dsh"
fi

if [ -n "$DSH_BIN" ] && command -v pnpm >/dev/null 2>&1; then
  for prof in "$PROFILES"/*/; do
    [ -f "${prof}package.json" ] || continue
    name="$(basename "$prof")"
    if timeout 120 "$DSH_BIN" plugin --profile "$name" remove dsh-outer-link >/dev/null 2>&1; then
      echo "  $name: 已用 dsh plugin remove 卸载"
    else
      echo "  $name: 官方 remove 未成功（可能本来没装），交由下面兜底清理"
    fi
  done
else
  echo "  （没有 dsh 或 pnpm，跳过官方 remove，直接兜底清理）"
fi

# ── 兜底清理 ──────────────────────────────────────────────────────
if ! python3 - "$DEST" <<'PY'
import json
import pathlib
import shutil
import sys

dest = pathlib.Path(sys.argv[1])
profiles = pathlib.Path.home() / '.dsh' / 'profiles'
if not profiles.is_dir():
    raise SystemExit('没有 ~/.dsh/profiles')

for prof in sorted(profiles.iterdir()):
    pkg = prof / 'package.json'
    if pkg.is_file():
        data = json.loads(pkg.read_text(encoding='utf-8'))
        changed = []

        deps = data.get('dependencies') or {}
        if 'dsh-outer-link' in deps:
            del deps['dsh-outer-link']
            data['dependencies'] = deps
            changed.append('dependency')

        bundles = (data.get('dsh') or {}).get('profile', {}).get('bundles')
        if isinstance(bundles, list) and 'dsh-outer-link' in bundles:
            data['dsh']['profile']['bundles'] = [b for b in bundles if b != 'dsh-outer-link']
            changed.append('bundle 条目')

        if changed:
            pkg.write_text(json.dumps(data, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
            print(f'  {prof.name}: 已移除 {"、".join(changed)}')

    link = prof / 'node_modules' / 'dsh-outer-link'
    if link.is_symlink():
        link.unlink()
        print(f'  {prof.name}: 已删软链')
    elif link.exists():
        print(f'  {prof.name}: node_modules/dsh-outer-link 是实体目录，请手动确认后处理')

if dest.is_symlink():
    dest.unlink()
    print(f'  已删软链目录: {dest}')
elif dest.is_dir():
    shutil.rmtree(dest)
    print(f'  已删目录: {dest}')
else:
    print('  bundles 目录不存在，跳过')
PY
then
  echo "[uninstall] 错误：清理 manifest 失败" >&2
  exit 1
fi

for cmd in dsh-outer-link-pair dsh-outer-link-doctor; do
  if [ -f "$BIN_DIR/$cmd" ]; then
    rm -f "$BIN_DIR/$cmd"
    echo "  已删命令: $BIN_DIR/$cmd"
  fi
done

echo
echo "[uninstall] 完成。重启 dsh 生效。"
echo "  想连凭据一起清掉，再执行："
echo "    rm -rf ${DSH_HOME}/dsh-outer-link ${HOME_DIR}/.local/opt/tailcat"
