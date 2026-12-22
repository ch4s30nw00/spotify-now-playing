import Clutter from 'gi://Clutter';
import St from 'gi://St';

import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';

import {PositionPoller} from './mpris.js';
import {formatTime} from './util.js';

/** "0:51 ──●──── 4:13": a seekable progress bar for the tracked player. */
export class ProgressRow {
    constructor(tracker) {
        this._tracker = tracker;
        this._length = 0;
        this._dragging = false;

        this.actor = new St.BoxLayout({style_class: 'snp-progress', x_expand: true});
        this._elapsed = new St.Label({
            style_class: 'snp-time',
            text: '0:00',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._total = new St.Label({
            style_class: 'snp-time',
            text: '0:00',
            y_align: Clutter.ActorAlign.CENTER,
            x_align: Clutter.ActorAlign.END,
        });
        this.slider = new Slider(0);
        this.slider.x_expand = true;
        this.slider.connect('drag-begin', () => {
            this._dragging = true;
        });
        this.slider.connect('drag-end', () => {
            this._dragging = false;
            if (this._tracker.player && this._length > 0)
                this._tracker.player.seekTo(this.slider.value * this._length);
        });
        this.slider.connect('notify::value', () => {
            if (this._dragging)
                this._elapsed.text = formatTime(this.slider.value * this._length);
        });
        this.actor.add_child(this._elapsed);
        this.actor.add_child(this.slider);
        this.actor.add_child(this._total);

        this._poller = new PositionPoller(tracker, position => {
            if (this._dragging || this._length <= 0)
                return;
            this.slider.value = Math.min(1, Math.max(0, position / this._length));
            this._elapsed.text = formatTime(position);
        });
    }

    /** Call when the tracked player or its state changed. */
    sync() {
        const player = this._tracker.player;
        this._length = player ? player.metadata.length : 0;
        this._total.text = formatTime(this._length);
        this.actor.visible = this._length > 0;
        this.slider.reactive = player?.canSeek ?? false;
        this._poller.refresh();
    }

    /** Position updates only run between start() and stop(). */
    start() {
        this._poller.start();
    }

    stop() {
        this._poller.stop();
    }
}

/** Previous / play-pause / next buttons for the tracked player. */
export class ControlsRow {
    constructor(tracker, iconSize) {
        this._tracker = tracker;

        this.actor = new St.BoxLayout({
            style_class: 'snp-controls',
            x_align: Clutter.ActorAlign.CENTER,
            x_expand: true,
        });
        this.previous = this._makeButton('media-skip-backward-symbolic', '이전 곡', 'Previous', iconSize);
        this.playPause = this._makeButton('media-playback-start-symbolic', '재생/일시정지', 'PlayPause', iconSize);
        this.playPause.add_style_class_name('snp-control-main');
        this.next = this._makeButton('media-skip-forward-symbolic', '다음 곡', 'Next', iconSize);
        this.actor.add_child(this.previous);
        this.actor.add_child(this.playPause);
        this.actor.add_child(this.next);
    }

    _makeButton(iconName, accessibleName, method, iconSize) {
        const button = new St.Button({
            style_class: 'snp-control',
            can_focus: true,
            accessible_name: accessibleName,
            y_align: Clutter.ActorAlign.CENTER,
            child: new St.Icon({icon_name: iconName, icon_size: iconSize}),
        });
        button.connect('clicked', () => this._tracker.player?.call(method));
        return button;
    }

    /** Call when the tracked player or its state changed. */
    sync() {
        const player = this._tracker.player;
        if (!player)
            return;
        this.playPause.child.icon_name = player.status === 'Playing'
            ? 'media-playback-pause-symbolic'
            : 'media-playback-start-symbolic';
        this.previous.reactive = player.canGoPrevious;
        this.previous.opacity = player.canGoPrevious ? 255 : 90;
        this.next.reactive = player.canGoNext;
        this.next.opacity = player.canGoNext ? 255 : 90;
    }
}
