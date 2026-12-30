#!/usr/bin/env bash
# Linux/macOS 版 Live2D 官方示例模型下载脚本（与 download-avatar-models.ps1 对应）。
# 模型文件不随仓库分发，仅放在被 .gitignore 的本地目录；使用时须遵守 Live2D Free Material License。
# 用法：bash download-avatar-models.sh [--force]
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
AVATAR_ROOT="$ROOT/frontend/public/avatar/live2d"
MODELS_DIR="$AVATAR_ROOT/models"
PREVIEWS_DIR="$AVATAR_ROOT/previews"
CACHE_DIR="$ROOT/.tmp/avatar-models-cache"
FORCE=0
[ "${1:-}" = "--force" ] && FORCE=1

mkdir -p "$MODELS_DIR" "$PREVIEWS_DIR" "$CACHE_DIR"

# id|zip url|runtime prefix|model file|preview url
MODELS=(
  "haru|https://cubism.live2d.com/sample-data/bin/haru_greeter/haru_greeter_ja.zip|runtime|haru_greeter_t05.model3.json|https://www.live2d.com/wp-content/uploads/2026/06/sample-img-haru-greeter.jpg"
  "hiyori|https://cubism.live2d.com/sample-data/bin/hiyori/hiyori_en.zip|hiyori_free/runtime|hiyori_free_t08.model3.json|https://www.live2d.com/wp-content/uploads/2026/06/sample-img-hiyori.jpg"
  "natori|https://cubism.live2d.com/sample-data/bin/natori/natori_en.zip|runtime|natori_pro_t06.model3.json|https://www.live2d.com/wp-content/uploads/2026/06/sample-img-jin.jpg"
  "mark|https://cubism.live2d.com/sample-data/bin/mark/mark_en.zip|runtime|mark_free_t04.model3.json|https://www.live2d.com/wp-content/uploads/2026/06/sample-img-mark.jpg"
)

for row in "${MODELS[@]}"; do
  IFS='|' read -r id url runtime model preview <<< "$row"
  target="$MODELS_DIR/$id"
  zip_path="$CACHE_DIR/$id.zip"
  if [ "$FORCE" -eq 0 ] && [ -f "$target/$model" ]; then
    echo "[SKIP] $id: runtime model already exists"
  else
    if [ "$FORCE" -eq 1 ] || [ ! -f "$zip_path" ]; then
      echo "[GET ] $id: downloading $url"
      curl -fL --retry 3 -o "$zip_path" "$url"
    fi
    rm -rf "$target"
    mkdir -p "$target"
    # 只用 unzip 提取运行时目录（python3 兜底）
    if command -v unzip >/dev/null 2>&1; then
      tmp="$(mktemp -d)"
      unzip -q "$zip_path" -d "$tmp"
      mkdir -p "$target"
      cp -R "$tmp/$runtime/." "$target/"
      rm -rf "$tmp"
    else
      python3 - "$zip_path" "$runtime" "$target" <<'PY'
import sys, zipfile, os
zip_path, prefix, target = sys.argv[1], sys.argv[2].rstrip('/') + '/', sys.argv[3]
with zipfile.ZipFile(zip_path) as zf:
    for info in zf.infolist():
        if not info.filename.lower().startswith(prefix.lower()) or info.is_dir():
            continue
        rel = info.filename[len(prefix):]
        dest = os.path.join(target, rel)
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        with zf.open(info) as src, open(dest, 'wb') as dst:
            dst.write(src.read())
PY
    fi
    [ -f "$target/$model" ] || { echo "提取后找不到模型文件：$target/$model" >&2; exit 1; }
    echo "[ OK ] $id: $model"
  fi
  if [ "$FORCE" -eq 1 ] || [ ! -f "$PREVIEWS_DIR/$id.jpg" ]; then
    echo "[GET ] $id: preview"
    curl -fL --retry 3 -o "$PREVIEWS_DIR/$id.jpg" "$preview"
  fi
done

echo "Done. Live2D 模型已下载到 $MODELS_DIR（不提交仓库）。"
