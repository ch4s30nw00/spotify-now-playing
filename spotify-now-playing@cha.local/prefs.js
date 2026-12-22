import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const POSITIONS = ['left', 'center', 'right'];

export default class SpotifyNowPlayingPrefs extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();

        const page = new Adw.PreferencesPage();
        const group = new Adw.PreferencesGroup({title: '표시'});
        page.add(group);

        const spotifyOnly = new Adw.SwitchRow({
            title: 'Spotify만 표시',
            subtitle: '끄면 브라우저 등 다른 플레이어의 재생 정보도 표시합니다',
        });
        settings.bind('spotify-only', spotifyOnly, 'active',
            Gio.SettingsBindFlags.DEFAULT);
        group.add(spotifyOnly);

        const position = new Adw.ComboRow({
            title: '상단바 위치',
            model: Gtk.StringList.new(['왼쪽', '가운데', '오른쪽']),
        });
        // Set after construction: `selected` is ignored until the model exists.
        position.selected = Math.max(0,
            POSITIONS.indexOf(settings.get_string('panel-position')));
        position.connect('notify::selected', () => {
            settings.set_string('panel-position', POSITIONS[position.selected]);
        });
        group.add(position);

        const width = new Adw.SpinRow({
            title: '곡 제목 최대 너비',
            subtitle: '이 너비(px)를 넘는 제목은 …으로 줄입니다',
            adjustment: new Gtk.Adjustment({
                lower: 80,
                upper: 800,
                step_increment: 20,
                page_increment: 100,
            }),
        });
        settings.bind('max-label-width', width, 'value',
            Gio.SettingsBindFlags.DEFAULT);
        group.add(width);

        const panelCover = new Adw.SwitchRow({
            title: '상단바에 앨범 아트 표시',
            subtitle: '음표 아이콘 대신 작은 앨범 아트를 보여줍니다',
        });
        settings.bind('show-panel-cover', panelCover, 'active',
            Gio.SettingsBindFlags.DEFAULT);
        group.add(panelCover);

        const desktopGroup = new Adw.PreferencesGroup({
            title: '바탕화면 위젯',
            description: '위젯을 끌어서 원하는 곳에 둘 수 있습니다',
        });
        page.add(desktopGroup);

        const desktopWidget = new Adw.SwitchRow({title: '바탕화면에 위젯 표시'});
        settings.bind('show-desktop-widget', desktopWidget, 'active',
            Gio.SettingsBindFlags.DEFAULT);
        desktopGroup.add(desktopWidget);

        const resetButton = new Gtk.Button({
            label: '초기화',
            valign: Gtk.Align.CENTER,
        });
        resetButton.connect('clicked', () => {
            settings.reset('desktop-widget-x');
            settings.reset('desktop-widget-y');
        });
        const resetRow = new Adw.ActionRow({
            title: '위젯 위치',
            subtitle: '기본 위치(오른쪽 위)로 되돌립니다',
        });
        resetRow.add_suffix(resetButton);
        desktopGroup.add(resetRow);

        window.add(page);
    }
}
