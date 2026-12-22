#!/usr/bin/env bash
# Spotify Now Playing GNOME Shell 확장을 현재 사용자에게 설치합니다.
# 소스 폴더를 심볼릭 링크로 연결하므로, 코드를 고치면 다시 로그인만 하면 반영됩니다.
set -euo pipefail

UUID="spotify-now-playing@cha.local"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$UUID"
DEST="$HOME/.local/share/gnome-shell/extensions/$UUID"

glib-compile-schemas "$SRC/schemas"

mkdir -p "$(dirname "$DEST")"
if [ -e "$DEST" ] && [ ! -L "$DEST" ]; then
    echo "이미 $DEST 가 존재합니다 (심볼릭 링크 아님). 직접 확인 후 지워주세요." >&2
    exit 1
fi
ln -sfn "$SRC" "$DEST"
echo "설치됨: $DEST -> $SRC"

if gnome-extensions enable "$UUID" 2>/dev/null; then
    echo "확장을 켰습니다."
else
    # Wayland에서는 실행 중인 셸이 새 확장을 다시 로그인하기 전까지 알지 못합니다.
    # 켜질 확장 목록에 미리 넣어 두면 다음 로그인 때 자동으로 켜집니다.
    current="$(gsettings get org.gnome.shell enabled-extensions)"
    if [[ "$current" != *"'$UUID'"* ]]; then
        if [[ "$current" == "@as []" ]]; then
            gsettings set org.gnome.shell enabled-extensions "['$UUID']"
        else
            gsettings set org.gnome.shell enabled-extensions "${current%]}, '$UUID']"
        fi
    fi
    echo "로그아웃 후 다시 로그인하면 상단바에 표시됩니다."
fi
