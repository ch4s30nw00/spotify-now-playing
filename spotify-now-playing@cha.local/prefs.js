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

        window.add(page);
    }
}
