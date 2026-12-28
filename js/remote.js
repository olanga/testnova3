// Optional remote key (experimental), off by default.
// A Bluetooth remote (for example a cheap selfie remote) paired in the phone's Bluetooth settings
// sends a key press. The Android app Key Mapper turns the remote's button into the F9 key,
// or a media remote sends MediaPlayPause (keyCode 179) by itself. This file reacts to both:
// 1 press: pause / resume (drill, Test drill, Test ball), skips the countdown. 2 quick presses: stop.
// Option "Start last drill with one click": when no drill is running, 1 press starts the last played drill again.
import { KEYS } from './constants.js';
import { remoteButton, remoteStop, isRunActive, startDrillSequence, setStandby, endStandby } from './runner.js';
import { getLastRun } from './state.js';
import { bleState } from './bluetooth.js';
import { showToast } from './utils.js';

const REMOTE_KEYS = ['F9', 'MediaPlayPause'];
const REMOTE_KEYCODES = [120, 179];   // F9, MediaPlayPause (for browsers that leave e.key empty)

function isRemoteKey(e) {
    return REMOTE_KEYS.includes(e.key) || REMOTE_KEYCODES.includes(e.keyCode);
}
const DOUBLE_MS = 600;      // second press within this time = STOP
const BOUNCE_MS = 150;      // one press can arrive twice
const AFTER_RUN_MS = 1000;  // presses right after a drill ended do not start it again (one press too many)

let on = false;
try { on = localStorage.getItem(KEYS.remoteKey) === '1'; } catch (e) { on = false; }
let startOn = false;        // Start last drill with one click
try { startOn = localStorage.getItem(KEYS.remoteStart) === '1'; } catch (e) { startOn = false; }
let lastPress = 0;
let runEndedAt = 0;

export function remoteIsOn() { return on; }

export function setRemoteOn(val) {
    on = !!val;
    try { localStorage.setItem(KEYS.remoteKey, on ? '1' : '0'); } catch (e) { /* not saved */ }
    lastPress = 0;
    setStandby(on && startOn);
    updateRemoteUI();
}

export function remoteStartIsOn() { return startOn; }

export function setRemoteStart(val) {
    startOn = !!val;
    try { localStorage.setItem(KEYS.remoteStart, startOn ? '1' : '0'); } catch (e) { /* not saved */ }
    setStandby(on && startOn);
    updateRemoteUI();
}

// Only the home and collection screens, with no editor or dialog open
function drillScreenOpen() {
    const visible = (id) => !document.getElementById(id).classList.contains('hidden');
    return (visible('screen-home') || visible('screen-collection')) && !document.querySelector('.modal-overlay.open');
}

function startLastDrill() {
    if (!drillScreenOpen()) { showToast('Go back to the drills to start by remote'); return; }
    if (!bleState.isConnected) { showToast('Connect to Nova first'); return; }
    const last = getLastRun();
    if (last.error) {
        showToast(last.error === 'gone' ? 'Last played drill no longer exists' : 'No last played drill yet');
        return;
    }
    startDrillSequence(last.key, last);
}

function onKey(e) {
    if (!on || !isRemoteKey(e)) return;
    const active = isRunActive();
    if (!active && !startOn) return;   // no drill on screen: nothing to do
    // The key is used up here, the page does nothing else with it
    e.preventDefault();
    e.stopPropagation();
    if (e.type !== 'keydown' || e.repeat) return;
    const now = Date.now();
    if (now - lastPress < BOUNCE_MS) return;
    if (!active) {
        if (now - runEndedAt < AFTER_RUN_MS) return;
        lastPress = now;                          // a second quick press stops it again
        startLastDrill();
        return;
    }
    const quick = now - lastPress < DOUBLE_MS;
    lastPress = now;
    if (quick) {
        lastPress = 0;                            // a third quick press starts again
        if (remoteStop()) showToast('Stopped by remote');
        return;
    }
    const what = remoteButton();
    if (what === 'paused') showToast('Paused by remote');
    else if (what === 'resumed') showToast('Resumed by remote');
}

export function updateRemoteUI() {
    const sw = document.getElementById('switch-remote');
    if (sw) sw.classList.toggle('on', on);
    const row = document.getElementById('row-remote-start'), sw2 = document.getElementById('switch-remote-start');
    if (row) row.classList.toggle('hidden', !on);
    if (sw2) sw2.classList.toggle('on', startOn);
}

export function initRemote() {
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('keyup', onKey, true);
    document.addEventListener('run-ended', () => { runEndedAt = Date.now(); });
    document.addEventListener('connection-changed', () => { if (!bleState.isConnected) endStandby(); });
    setStandby(on && startOn);
    updateRemoteUI();
}
