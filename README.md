# Spotify Now Playing

GNOME 상단바와 바탕화면 위젯에 Spotify에서 재생 중인 곡을 보여주는 GNOME Shell 확장입니다.
앨범 아트와 재생 컨트롤을 함께 제공합니다.

| 상단바와 팝업 | 바탕화면 위젯 |
| --- | --- |
| ![상단바와 팝업](preview.png) | ![바탕화면 위젯](preview-widget.png) |

## 기능

- 상단바에 작은 앨범 아트와 `아티스트 — 제목` 표시 (긴 제목은 …으로 줄임)
- 상단바 클릭 시 팝업: 앨범 아트, 곡 정보, 탐색 가능한 진행 바, 이전 / 재생·일시정지 / 다음
- 바탕화면 고정 위젯: 창들 아래, 바탕화면 위에 항상 떠 있으며 끌어서 원하는 곳에 둘 수 있음
- Spotify가 꺼져 있으면 메뉴에서 바로 실행
- 설정: 상단바 위치(왼쪽·가운데·오른쪽), 제목 최대 너비, 상단바 앨범 아트와 바탕화면 위젯 켜기/끄기,
  Spotify 외 플레이어 표시 여부

API 키나 Spotify 로그인은 필요 없습니다. Spotify 데스크톱 앱이 D-Bus(MPRIS)로
내보내는 재생 정보를 읽습니다.

## 요구 사항

- GNOME Shell 50 (Ubuntu 26.04에서 테스트)
- Spotify 데스크톱 앱 (snap, flatpak, deb 모두 가능)

## 설치

```bash
git clone https://github.com/ch4s30nw00/spotify-now-playing.git
cd spotify-now-playing
./install.sh
```

설치 후 **로그아웃했다가 다시 로그인**하면 상단바에 나타납니다.
(Wayland에서는 새 확장이 재로그인 뒤에 로드됩니다.)

## 휴대폰에서 재생 중인 곡 표시

이 확장은 PC에서 실행 중인 Spotify 앱의 정보를 읽습니다. PC의 Spotify 앱이
켜져 있으면 같은 계정의 휴대폰에서 재생 중인 곡도 상단바에 표시됩니다.
PC 앱이 꺼져 있으면 표시되지 않습니다.

로그인할 때 Spotify를 자동으로 실행하려면 "시작 프로그램"에 Spotify를 추가하세요.

## 설정

상단바 아이콘 클릭 → **설정**, 또는:

```bash
gnome-extensions prefs spotify-now-playing@cha.local
```

## 제거

```bash
gnome-extensions disable spotify-now-playing@cha.local
rm ~/.local/share/gnome-shell/extensions/spotify-now-playing@cha.local
```

## 라이선스

[MIT](LICENSE)
