// Optional remote button (experimental), off by default:
// - a game controller (Gamepad API; paired in the phone's Bluetooth settings), or
// - a Bluetooth clicker such as an iTAG key finder (connected here with Web Bluetooth, next to the robot).
// 1 press: pause / resume (drill, Test drill, Test ball), skips the countdown.
// 2 quick presses on the clicker: stop.
import { KEYS } from './constants.js';
import { remoteButton, remoteStop, isRunActive } from './runner.js';
import { showToast, log } from './utils.js';

let on = false;
try { on = localStorage.getItem(KEYS.remote) === '1'; } catch (e) { on = false; }

let timer = null;
let lastAction = 0;
const wasDown = {};

export function remoteIsOn() { return on; }

function connectedPads() {
    try {
        return Array.from(navigator.getGamepads ? navigator.getGamepads() : []).filter(g => g && g.connected);
    } catch (e) { return []; }
}

function poll() {
    if (document.hidden) return;
    for (const g of connectedPads()) {
        const before = wasDown[g.index] || [];
        let pressed = false;
        g.buttons.forEach((b, i) => { if (b.pressed && !before[i]) pressed = true; });
        wasDown[g.index] = g.buttons.map(b => b.pressed);
        if (!pressed || Date.now() - lastAction < 350) continue;
        lastAction = Date.now();
        const what = remoteButton();
        if (what === 'paused') showToast('Paused by button');
        else if (what === 'resumed') showToast('Resumed by button');
    }
}

// Android also turns the A button into an Enter key press. While a drill is on screen
// that must not "click" a button behind it, so Enter and Space are blocked then.
function blockKeys(e) {
    if (on && isRunActive() && (e.key === 'Enter' || e.key === ' ')) e.preventDefault();
}

function startPolling() { if (!timer) timer = setInterval(poll, 60); }
function stopPolling() { clearInterval(timer); timer = null; }

export function setRemoteOn(val) {
    on = !!val;
    try { localStorage.setItem(KEYS.remote, on ? '1' : '0'); } catch (e) { /* not saved */ }
    if (on) startPolling(); else { stopPolling(); disconnectClicker(); }
    updateRemoteUI();
}

// ---------------- Bluetooth clicker (iTAG and similar key finders) ----------------
// The button reports a press as a notification on FFE0/FFE1 (some clones: FFF0/FFF1).
const CLICKER_SERVICES = [0xffe0, 0xfff0];
const LINK_LOSS = 0x1803, ALERT_LEVEL = 0x2a06;
const DOUBLE_MS = 600;      // second press within this time = STOP
const BOUNCE_MS = 120;      // one press can arrive twice
let clicker = null;         // BluetoothDevice
let clickerOk = false;
let lastClick = 0;
let reconnectTimer = null;
let reconnectTries = 0;

function onClick(e) {
    const v = e.target.value;
    const first = v && v.byteLength ? v.getUint8(0) : 1;
    log(`Clicker: ${first.toString(16).padStart(2, '0')}`);
    if (!on || first === 0) return;               // 00 = release on some clones
    const now = Date.now();
    if (now - lastClick < BOUNCE_MS) return;
    const quick = now - lastClick < DOUBLE_MS;
    lastClick = now;
    if (quick && isRunActive()) {
        lastClick = 0;                            // a third quick press starts again
        if (remoteStop()) showToast('Stopped by clicker');
        return;
    }
    const what = remoteButton();
    if (what === 'paused') showToast('Paused by clicker');
    else if (what === 'resumed') showToast('Resumed by clicker');
}

async function setupClicker() {
    const server = await clicker.gatt.connect();
    let subs = 0;
    for (const uuid of CLICKER_SERVICES) {
        let svc;
        try { svc = await server.getPrimaryService(uuid); } catch (e) { continue; }
        for (const ch of await svc.getCharacteristics()) {
            if (!(ch.properties.notify || ch.properties.indicate)) continue;
            await ch.startNotifications();
            if (!ch.__novaClick) { ch.addEventListener('characteristicvaluechanged', onClick); ch.__novaClick = true; }
            subs++;
        }
    }
    if (!subs) throw new Error('no button found on this device');
    // No alarm beep when the connection drops (Link Loss alert level = 0)
    try {
        const ll = await server.getPrimaryService(LINK_LOSS);
        await (await ll.getCharacteristic(ALERT_LEVEL)).writeValue(new Uint8Array([0]));
    } catch (e) { /* not every clicker has it */ }
    clickerOk = true;
    reconnectTries = 0;
    log(`Clicker connected: ${clicker.name || 'no name'} (${subs} button channel${subs === 1 ? '' : 's'})`);
    updateRemoteUI();
}

function onClickerLost() {
    clickerOk = false;
    updateRemoteUI();
    if (!clicker || !on) return;
    log('Clicker disconnected');
    if (reconnectTries === 0) showToast('Clicker disconnected - reconnecting...');
    clearTimeout(reconnectTimer);
    if (reconnectTries++ < 15) {
        reconnectTimer = setTimeout(async () => {
            if (!clicker || !on || clickerOk) return;
            try { await setupClicker(); showToast('Clicker connected again'); }
            catch (e) { onClickerLost(); }
        }, 4000);
    }
}

function disconnectClicker() {
    clearTimeout(reconnectTimer);
    const d = clicker;
    clicker = null; clickerOk = false; reconnectTries = 0;
    try { if (d && d.gatt.connected) d.gatt.disconnect(); } catch (e) { /* ignore */ }
    updateRemoteUI();
}

window.clickerButton = async () => {
    if (clickerOk || clicker) { disconnectClicker(); showToast('Clicker disconnected'); return; }
    if (!navigator.bluetooth) { showToast('Bluetooth is not available in this browser'); return; }
    let dev;
    try {
        dev = await navigator.bluetooth.requestDevice({
            acceptAllDevices: true,
            optionalServices: [...CLICKER_SERVICES, LINK_LOSS]
        });
    } catch (e) { return; }                       // list closed
    clicker = dev;
    reconnectTries = 0;
    dev.addEventListener('gattserverdisconnected', () => { if (clicker === dev) onClickerLost(); });
    try { await setupClicker(); showToast('Clicker connected'); }
    catch (e) {
        showToast('Clicker: ' + e.message);
        clicker = null;
        try { dev.gatt.disconnect(); } catch (x) { /* ignore */ }
        updateRemoteUI();
    }
};

// Settings screen: switch, status card
export function updateRemoteUI() {
    const sw = document.getElementById('switch-remote');
    const card = document.getElementById('remote-card');
    if (!sw || !card) return;
    sw.classList.toggle('on', on);
    card.hidden = !on;
    if (!on) return;
    const cDot = document.getElementById('clicker-dot');
    if (cDot) {
        cDot.classList.toggle('on', clickerOk);
        document.getElementById('clicker-title').textContent = clickerOk ? 'Clicker connected'
            : (clicker ? 'Clicker reconnecting...' : 'No clicker connected');
        document.getElementById('clicker-name').textContent = clicker
            ? (clicker.name || 'Bluetooth clicker')
            : 'iTAG key finder or similar. Do not pair it in the phone\'s Bluetooth settings.';
        document.getElementById('clicker-btn').textContent = clicker ? 'Disconnect clicker' : 'Connect clicker';
    }
    const pad = connectedPads()[0];
    document.getElementById('remote-dot').classList.toggle('on', !!pad);
    document.getElementById('remote-title').textContent = pad ? 'Controller connected' : 'No controller found';
    document.getElementById('remote-name').textContent = pad
        ? (pad.id.replace(/\s*\(.*$/, '') || 'Game controller')
        : 'Pair it in Bluetooth settings, then press any button on it.';
}

export function initRemote() {
    window.addEventListener('gamepadconnected', updateRemoteUI);
    window.addEventListener('gamepaddisconnected', updateRemoteUI);
    document.addEventListener('keydown', blockKeys, true);
    document.addEventListener('keyup', blockKeys, true);
    if (on) startPolling();
    updateRemoteUI();
}
