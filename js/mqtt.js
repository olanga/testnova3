// MQTT remote (experimental), off by default.
// Nova connects to a MQTT broker over a WebSocket (wss://) and listens to one topic.
// A message whose text equals one of the action texts pauses, resumes, stops or toggles the drill.
// Zigbee2MQTT style JSON like {"action":"single"} works too: the "action" value is used.
// Small built-in MQTT 3.1.1 client: connect, subscribe (QoS 0), receive, keep-alive. No library needed.
import { KEYS } from './constants.js';
import { remoteButton, remotePause, remoteResume, remoteStop } from './runner.js';
import { showToast, log } from './utils.js';

const DEFAULTS = {
    on: false, url: '', user: '', pass: '', topic: 'nova/remote',
    pause: 'pause', resume: 'resume', stop: 'stop', toggle: 'toggle'
};
const KEEPALIVE = 60;          // seconds, sent to the broker
const PING_MS = 30000;
const RETRY_MS = 5000;

let cfg = { ...DEFAULTS };
try { cfg = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEYS.mqtt) || '{}') }; } catch (e) { /* defaults */ }

let ws = null, pingTimer = null, retryTimer = null, buf = new Uint8Array(0);
let status = { state: 'off', text: '', sub: '' };   // off | connecting | connected | error
let lastMsg = '';

function save() { try { localStorage.setItem(KEYS.mqtt, JSON.stringify(cfg)); } catch (e) { /* not saved */ } }
function dbg(msg) { log('MQTT: ' + msg); }

// --- MQTT packets ---
const enc = new TextEncoder(), dec = new TextDecoder();
function str(s) { const b = enc.encode(s); return [b.length >> 8, b.length & 255, ...b]; }
function packet(type, body) {
    const len = []; let n = body.length;
    do { let d = n % 128; n = Math.floor(n / 128); if (n > 0) d |= 128; len.push(d); } while (n > 0);
    return new Uint8Array([type, ...len, ...body]);
}
function send(bytes) { if (ws && ws.readyState === 1) ws.send(bytes); }

function sendConnect() {
    let flags = 0x02;                              // clean session
    const payload = str('nova-' + Math.random().toString(36).slice(2, 10));
    if (cfg.user) { flags |= 0x80; payload.push(...str(cfg.user)); }
    if (cfg.user && cfg.pass) { flags |= 0x40; payload.push(...str(cfg.pass)); }
    send(packet(0x10, [...str('MQTT'), 4, flags, KEEPALIVE >> 8, KEEPALIVE & 255, ...payload]));
}
function sendSubscribe() { send(packet(0x82, [0, 1, ...str(cfg.topic.trim()), 0])); }

const CONNACK_ERR = { 1: 'protocol version refused', 2: 'client id refused', 3: 'broker unavailable',
    4: 'wrong username or password', 5: 'not allowed (login needed?)' };

function onData(ev) {
    const chunk = new Uint8Array(ev.data);
    const all = new Uint8Array(buf.length + chunk.length); all.set(buf); all.set(chunk, buf.length); buf = all;
    for (;;) {                                     // one WebSocket frame may hold several MQTT packets, or a part of one
        if (buf.length < 2) return;
        let len = 0, mult = 1, i = 1, b;
        do { if (i >= buf.length) return; b = buf[i++]; len += (b & 127) * mult; mult *= 128; } while (b & 128);
        if (buf.length < i + len) return;
        handle(buf[0], buf.subarray(i, i + len));
        buf = buf.slice(i + len);
    }
}

function handle(head, body) {
    const type = head >> 4;
    if (type === 2) {                              // CONNACK
        if (body[1] !== 0) { fail('Broker refused: ' + (CONNACK_ERR[body[1]] || 'code ' + body[1]) + '.'); return; }
        dbg('connected, subscribing to ' + cfg.topic);
        sendSubscribe();
        clearInterval(pingTimer); pingTimer = setInterval(() => send(new Uint8Array([0xc0, 0])), PING_MS);
    } else if (type === 9) {                       // SUBACK
        if (body[2] === 0x80) { fail('Broker refused the topic.'); return; }
        setStatus('connected', 'Connected', lastMsg || 'Listening to ' + cfg.topic);
    } else if (type === 3) {                       // PUBLISH
        const qos = (head >> 1) & 3, retained = head & 1;
        const tl = (body[0] << 8) | body[1];
        let p = 2 + tl;
        if (qos > 0) { send(new Uint8Array([0x40, 2, body[p], body[p + 1]])); p += 2; }   // PUBACK
        const text = dec.decode(body.subarray(p));
        if (retained) { dbg('old (retained) message ignored: ' + text); return; }
        onMessage(text);
    }
}

// --- What a message does ---
function actionOf(text) {
    let t = text.trim();
    if (t.startsWith('{')) { try { const j = JSON.parse(t); if (j && j.action != null) t = String(j.action); } catch (e) { /* plain text */ } }
    t = t.trim().toLowerCase();
    if (!t) return null;
    for (const a of ['pause', 'resume', 'stop', 'toggle']) {
        if ((cfg[a] || '').trim().toLowerCase() === t) return a;
    }
    return null;
}

function onMessage(text) {
    const a = actionOf(text);
    let done = '';
    if (a === 'pause' && remotePause()) done = 'Paused';
    else if (a === 'resume' && remoteResume()) done = 'Resumed';
    else if (a === 'stop' && remoteStop()) done = 'Stopped';
    else if (a === 'toggle') {
        const r = remoteButton();
        done = r === 'paused' ? 'Paused' : r === 'resumed' ? 'Resumed' : r === 'skipped' ? 'Countdown skipped' : '';
    }
    if (done) showToast(done + ' by MQTT');
    const time = new Date().toLocaleTimeString();
    const shown = text.length > 30 ? text.slice(0, 30) + '…' : text;
    lastMsg = 'Last message: ' + shown + ' at ' + time + (a ? (done ? '' : ' (nothing to do)') : ' (no action)');
    dbg('message "' + text + '" -> ' + (a || 'no action') + (done ? ', ' + done : ''));
    setStatus('connected', 'Connected', lastMsg);
}

// --- Connection ---
export function urlProblem(url) {
    const u = (url || '').trim();
    if (!u) return 'Enter the broker address, for example wss://test.mosquitto.org:8081';
    if (/^ws:\/\//i.test(u) && location.protocol === 'https:') return 'Use wss:// here. Plain ws:// is blocked by the browser on this https page.';
    if (!/^wss?:\/\/[^\s/]+/i.test(u)) return 'The address has to start with wss://';
    return '';
}

function setStatus(state, text, sub) { status = { state, text, sub }; updateMqttUI(); }
function fail(msg) { dbg(msg); close(); setStatus('error', 'Cannot connect', msg + ' Trying again every 5 seconds.'); retry(); }
function retry() { clearTimeout(retryTimer); if (cfg.on) retryTimer = setTimeout(connect, RETRY_MS); }

function close() {
    clearInterval(pingTimer); pingTimer = null;
    if (ws) {
        ws.onopen = ws.onclose = ws.onerror = ws.onmessage = null;
        try { if (ws.readyState === 1) ws.send(new Uint8Array([0xe0, 0])); ws.close(); } catch (e) { /* closed */ }
        ws = null;
    }
    buf = new Uint8Array(0);
}

function connect() {
    close(); clearTimeout(retryTimer);
    if (!cfg.on) { setStatus('off', '', ''); return; }
    const problem = urlProblem(cfg.url) || (!cfg.topic.trim() ? 'Enter a topic.' : '');
    if (problem) { setStatus('error', 'Not connected', problem); return; }
    setStatus('connecting', 'Connecting…', cfg.url.trim());
    dbg('connecting to ' + cfg.url.trim());
    try {
        ws = new WebSocket(cfg.url.trim(), ['mqtt']);
    } catch (e) { fail('Wrong address.'); return; }
    ws.binaryType = 'arraybuffer';
    ws.onopen = sendConnect;
    ws.onmessage = onData;
    ws.onerror = () => fail('The broker did not answer.');
    ws.onclose = () => fail('Connection closed.');
}

// --- Settings screen ---
export function mqttIsOn() { return cfg.on; }
export function setMqttOn(val) { cfg.on = !!val; save(); lastMsg = ''; connect(); }
export function mqttReconnect() { lastMsg = ''; connect(); }

export function setMqttField(name, value) {
    if (!(name in DEFAULTS) || name === 'on') return;
    if (cfg[name] === value) return;
    cfg[name] = value; save();
    if (['url', 'user', 'pass', 'topic'].includes(name) && cfg.on) connect();
}

export function updateMqttUI() {
    const sw = document.getElementById('switch-mqtt');
    if (sw) sw.classList.toggle('on', cfg.on);
    const box = document.getElementById('mqtt-settings');
    if (!box) return;
    box.hidden = !cfg.on;
    for (const f of ['url', 'user', 'pass', 'topic', 'pause', 'resume', 'stop', 'toggle']) {
        const el = document.getElementById('mqtt-' + f);
        if (el && document.activeElement !== el) el.value = cfg[f];
    }
    const dot = document.getElementById('mqtt-dot');
    dot.className = 'mqtt-dot ' + status.state;
    const title = document.getElementById('mqtt-title');
    title.textContent = status.text || 'Not connected';
    title.classList.toggle('bad', status.state === 'error');
    document.getElementById('mqtt-sub').textContent = status.sub;
    const problem = cfg.on ? urlProblem(cfg.url) : '';
    const url = document.getElementById('mqtt-url');
    url.classList.toggle('bad', !!problem && !!cfg.url.trim());
    const hint = document.getElementById('mqtt-url-hint');
    hint.textContent = problem && cfg.url.trim() ? problem : 'Secure WebSocket address of the broker, starting with wss://';
    hint.classList.toggle('bad', !!problem && !!cfg.url.trim());
}

export function initMqtt() {
    // Back online, or the page comes back to the front: reconnect if the line was lost
    window.addEventListener('online', () => { if (cfg.on && status.state !== 'connected') connect(); });
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && cfg.on && (!ws || ws.readyState > 1)) connect();
    });
    if (cfg.on) connect();
}
