import { DEFAULT_DRILLS, RPM_MIN, RPM_MAX, SPIN_LIMITS, CATEGORIES, KEYS, MAX_COLLECTIONS } from './constants.js';
import { showToast } from './utils.js';
import { migrateV2ToV3, makeDefaultCollections, NOVA_COLLECTIONS, BANKS } from './migration.js';

// v3 data: runs once, before anything reads the nova3_* keys below.
migrateV2ToV3(localStorage);

// Canonical v3 model: ordered list of collections {id, name, type: nova|imported|user, drills:[{key, name?}]}.
// userCustomDrills / drillOrder below are compatibility views the current UI still uses;
// they are written back into `collections` by saveCollections().
export let collections = [];

export let currentDrills = {};
export let userCustomDrills = { "custom-a": [], "custom-b": [], "custom-c": [] };
export let drillOrder = JSON.parse(JSON.stringify(CATEGORIES)); 
export let selectedLevel = 1;
export let runMode = "reps";
export let appStats = { balls: 0, drills: 0, seconds: 0 };

// --- NEW: Session Summary State ---
let sessionSnapshot = { balls: 0, drills: 0 };
let sessionStartTime = 0;

export function startSession() {
    sessionSnapshot.balls = appStats.balls;
    sessionSnapshot.drills = appStats.drills;
    sessionStartTime = Date.now();
}

export function getSessionSummary() {
    const durationMs = sessionStartTime > 0 ? (Date.now() - sessionStartTime) : 0;
    
    return {
        balls: appStats.balls - sessionSnapshot.balls,
        drills: appStats.drills - sessionSnapshot.drills,
        duration: durationMs
    };
}
// ----------------------------------

// --- NEW: Last Played State ---
export let lastPlayedDrill = localStorage.getItem(KEYS.lastPlayed);

export function setLastPlayed(key) {
    lastPlayedDrill = key;
    localStorage.setItem(KEYS.lastPlayed, key);
}
// ------------------------------

// --- Start Countdown Setting (0 - 5 s, 0 = start immediately) ---
export const COUNTDOWN_MIN = 0;
export const COUNTDOWN_MAX = 5;
export const COUNTDOWN_DEFAULT = 5;

function sanitizeCountdown(val) {
    val = Math.round(parseFloat(val));
    if (isNaN(val)) return COUNTDOWN_DEFAULT;
    return Math.max(COUNTDOWN_MIN, Math.min(COUNTDOWN_MAX, val));
}

export let countdownSeconds = sanitizeCountdown(
    localStorage.getItem(KEYS.countdown) ?? COUNTDOWN_DEFAULT
);

export function setCountdownSeconds(val) {
    countdownSeconds = sanitizeCountdown(val);
    localStorage.setItem(KEYS.countdown, countdownSeconds);
    return countdownSeconds;
}
// ------------------------------------------

export function initData() {
    const savedTheme = localStorage.getItem(KEYS.theme);
    if (savedTheme) document.documentElement.setAttribute('data-theme', savedTheme);
    const savedStats = localStorage.getItem(KEYS.stats);
    if (savedStats) { try { appStats = { balls: 0, drills: 0, seconds: 0, ...JSON.parse(savedStats) }; } catch(e){} }

    const savedDrills = localStorage.getItem(KEYS.drills);
    const userDefaults = localStorage.getItem(KEYS.defaults);
    currentDrills = savedDrills ? JSON.parse(savedDrills) :
                   (userDefaults ? JSON.parse(userDefaults) : JSON.parse(JSON.stringify(DEFAULT_DRILLS)));
    normalizeDrills();

    collections = loadCollections();

    // Compatibility views for the current (v2-style) UI
    drillOrder = JSON.parse(JSON.stringify(CATEGORIES));
    userCustomDrills = { "custom-a": [], "custom-b": [], "custom-c": [] };
    collections.forEach(col => {
        if (col.type === 'nova') drillOrder[col.id] = col.drills.map(d => d.key);
        else userCustomDrills[col.id] = col.drills.map(d => ({ name: d.name, key: d.key }));
    });
}

function loadCollections() {
    try {
        const raw = localStorage.getItem(KEYS.collections);
        if (raw) {
            const data = JSON.parse(raw);
            if (data && Array.isArray(data.collections)) return data.collections;
        }
    } catch (e) { console.error("Error loading collections", e); }
    return makeDefaultCollections();
}

// A drill that belongs to a Nova collection has 3 difficulty versions; every other drill has one (level 1).
export function levelFor(key) {
    return key.startsWith('cust_') ? 1 : selectedLevel;
}

// --- Collections: helpers used by the screens ---
export let currentCollectionId = null;
export function setCurrentCollectionId(id) { currentCollectionId = id; }
export function getCollection(id) { return collections.find(c => c.id === id); }

// Drills of a collection in display order: [{key, name?}] (Nova drills have no stored name)
export function collectionDrills(id) {
    const col = getCollection(id);
    if (!col) return [];
    if (col.type === 'nova') return (drillOrder[id] || []).filter(k => currentDrills[k]).map(key => ({ key }));
    return userCustomDrills[id] || [];
}

// Run settings are remembered per collection (level only matters in the 3 Nova collections)
export const DEFAULT_COLLECTION_SETTINGS = { mode: 'reps', reps: 10, time: 60, pause: 0, level: 1 };
export function getCollectionSettings(id) {
    const col = getCollection(id);
    return { ...DEFAULT_COLLECTION_SETTINGS, ...((col && col.settings) || {}) };
}
export function saveCollectionSettings(id, patch) {
    const col = getCollection(id);
    if (!col) return;
    col.settings = { ...getCollectionSettings(id), ...patch };
    saveCollections();
}

// Which user collection holds this drill?  -> { collectionId, entry } or null
export function findUserDrill(key) {
    for (const id in userCustomDrills) {
        const entry = userCustomDrills[id].find(d => d.key === key);
        if (entry) return { collectionId: id, entry };
    }
    return null;
}

export function makeDrillKey(name) {
    return `cust_${name.replace(/\s+/g, '_')}_${Date.now()}${Math.floor(Math.random() * 1000)}`;
}

export const COLLECTION_NAME_MAX = 30;
export function validateCollectionName(name, exceptId = null) {
    name = (name || '').trim();
    if (!name) return "Enter a name";
    if (name.length > COLLECTION_NAME_MAX) return `Name too long (Max ${COLLECTION_NAME_MAX})`;
    if (!/^[a-zA-Z0-9.\-#\[\]><\+\)\( ]+$/.test(name)) return "Invalid characters";
    if (collections.some(c => c.id !== exceptId && c.name.toLowerCase() === name.toLowerCase())) return "Name already exists";
    return null;
}

// Own collections only (Nova collections and Imported drills keep their names)
export function renameCollection(id, name) {
    const col = getCollection(id);
    if (!col || col.type !== 'user') return { error: "This collection cannot be renamed" };
    name = (name || '').trim();
    const err = validateCollectionName(name, id);
    if (err) return { error: err };
    col.name = name;
    saveCollections();
    return { collection: col };
}

// Deletes an own collection together with all its drills
export function deleteCollection(id) {
    const col = getCollection(id);
    if (!col || col.type !== 'user') return false;
    (userCustomDrills[id] || []).forEach(d => { delete currentDrills[d.key]; });
    delete userCustomDrills[id];
    collections.splice(collections.indexOf(col), 1);
    saveDrillsToStorage();
    saveCollections();
    return true;
}

// Returns { collection } or { error }
export function createCollection(name) {
    name = (name || '').trim();
    if (collections.length >= MAX_COLLECTIONS) return { error: `Maximum ${MAX_COLLECTIONS} collections reached` };
    const err = validateCollectionName(name);
    if (err) return { error: err };
    const col = { id: 'c' + Date.now().toString(36) + Math.floor(Math.random() * 1000), name, type: 'user', drills: [] };
    collections.push(col);
    userCustomDrills[col.id] = [];
    saveCollections();
    return { collection: col };
}

export function saveCollections() {
    NOVA_COLLECTIONS.forEach(n => {
        const col = collections.find(c => c.id === n.id);
        if (col && drillOrder[n.id]) col.drills = drillOrder[n.id].map(key => ({ key }));
    });
    // CSV import (until it is reworked) can still fill the old Custom A/B/C banks
    BANKS.forEach(b => {
        const list = userCustomDrills[b.id] || [];
        if (!collections.find(c => c.id === b.id) && list.length > 0) {
            collections.push({ id: b.id, name: b.name, type: 'user', drills: [] });
        }
    });
    collections.forEach(col => {
        if (col.type === 'nova') return;
        const list = userCustomDrills[col.id];
        if (list) col.drills = list.map(d => ({ key: d.key, name: d.name }));
    });
    localStorage.setItem(KEYS.collections, JSON.stringify({ v: 1, collections }));
}

function normalizeDrills() {
    for (let key in currentDrills) {
        if(key === 'random') continue; 
        for (let lvl = 1; lvl <= 3; lvl++) {
            if (currentDrills[key] && currentDrills[key][lvl]) {
                const steps = currentDrills[key][lvl];
                currentDrills[key][lvl] = steps.map(step => {
                    if (step.length > 0 && typeof step[0] === 'number') return [step];
                    return step;
                });
            }
        }
    }
}

export function setLevel(lvl) { selectedLevel = lvl; }
export function setMode(mode) { runMode = mode; }
export function saveDrillsToStorage() { localStorage.setItem(KEYS.drills, JSON.stringify(currentDrills)); }

export function saveDrillOrder() {
    saveCollections();
}

export function saveAsDefault() {
    if(confirm("Save current settings as your new personal default?")) {
        localStorage.setItem(KEYS.defaults, JSON.stringify(currentDrills));
        showToast("Saved as Default");
    }
}
export function resetToDefault() {
    const hasUserDefault = localStorage.getItem(KEYS.defaults);
    if(confirm(hasUserDefault ? "Restore saved defaults?" : "Restore factory settings?")) {
        currentDrills = hasUserDefault ? JSON.parse(hasUserDefault) : JSON.parse(JSON.stringify(DEFAULT_DRILLS));
        drillOrder = JSON.parse(JSON.stringify(CATEGORIES));
        normalizeDrills();
        saveCollections();
        saveDrillsToStorage();
        showToast("Restored");
        document.dispatchEvent(new CustomEvent('drills-updated'));
    }
}
export function factoryReset() {
    if(confirm("WARNING: Delete ALL saved data and return to original factory state?")) {
        // Only v3 data is removed (v2 keys on the same origin are not ours to touch).
        // The 'migrated' flag stays so v2 data is not imported again.
        Object.keys(localStorage).filter(k => k.startsWith('nova3_') && k !== KEYS.migrated)
            .forEach(k => localStorage.removeItem(k));
        location.reload();
    }
}
export function resetStats() {
    if(confirm("Reset stats?")) {
        appStats.balls = 0; appStats.drills = 0; appStats.seconds = 0;
        localStorage.setItem(KEYS.stats, JSON.stringify(appStats));
        showToast("Statistics Reset");
        document.dispatchEvent(new CustomEvent('stats-updated'));
    }
}

// --- Helper Functions ---

function calculateRPMs(speed, spin, type) {
    const baseSpeed = 970 + (630.5 * speed);
    const spinFactor = 342 * spin;
    let top, bot;
    if (type === 'top') { top = baseSpeed + spinFactor; bot = baseSpeed - spinFactor; } 
    else { top = baseSpeed - spinFactor; bot = baseSpeed + spinFactor; }
    return { top: Math.max(RPM_MIN, Math.min(RPM_MAX, Math.round(top))), bot: Math.max(RPM_MIN, Math.min(RPM_MAX, Math.round(bot))) };
}

function reverseCalculate(top, bot) {
    const type = top >= bot ? 'top' : 'back';
    const baseSpeed = (top + bot) / 2;
    const speedRaw = (baseSpeed - 970) / 630.5;
    const diff = Math.abs(top - bot) / 2;
    const spinRaw = diff / 342;
    return { speed: Math.round(speedRaw * 2) / 2, spin: Math.round(spinRaw * 2) / 2, type: type };
}

function formatNameForKey(key) {
    return key.replace(/-/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
}

// --- IMPORT FUNCTION (Closes Menu on Success) ---
export function importCustomDrills(csvText) {
    try {
        const lines = csvText.split(/\r?\n/);
        const newCustomData = { "custom-a": [], "custom-b": [], "custom-c": [] };
        
        // (CSV import is reworked later; for now it only replaces the old Custom A/B/C banks)
        BANKS.forEach(b => {
            (userCustomDrills[b.id] || []).forEach(drill => { if (currentDrills[drill.key]) delete currentDrills[drill.key]; });
        });

        const customBuilder = {}; 
        const factoryBuilder = {}; 

        const getCatKey = (val) => {
            val = val.trim().toUpperCase();
            if(val === 'A') return 'custom-a';
            if(val === 'B') return 'custom-b';
            if(val === 'C') return 'custom-c';
            if(val === 'BASIC') return 'basic';
            if(val === 'COMBINED') return 'combined';
            if(val === 'COMPLEX') return 'complex';
            return null;
        };

        lines.forEach((line, index) => {
            if (!line.trim() || (index === 0 && line.toLowerCase().includes('speed;spin'))) return;
            const parts = line.split(line.includes(';') ? ';' : ',');
            if (parts.length < 10) return;

            const setVal = parts[0].trim();
            const category = getCatKey(setVal);
            if (!category) return;

            const ballNum = parseFloat(parts[1]); 
            let nameRaw = parts[2].trim();
            
            const speed = parseFloat(parts[3]);
            let spin = parseFloat(parts[4]);
            const type = parts[5].trim().toLowerCase(); 

            const maxAllowed = SPIN_LIMITS[speed.toString()] ?? 10;
            if (spin > maxAllowed) spin = maxAllowed;

            const height = parseInt(parts[6]);
            const drop = parseFloat(parts[7]);
            
            const bpm = parseInt(parts[8]);
            const freqPercent = (bpm - 30) / 0.6;
            
            const reps = parseInt(parts[9]);

            const motors = calculateRPMs(speed, spin, type);
            const params = [motors.top, motors.bot, height, drop, freqPercent, reps, 1, speed, spin, type];

            if (category.startsWith('custom')) {
                const name = nameRaw.substring(0, 40);
                const key = `cust_${category.split('-')[1].toUpperCase()}_${name.replace(/\s+/g, '_')}`;

                if (!customBuilder[key]) {
                    let exists = newCustomData[category].find(d => d.key === key);
                    
                    // UPDATED LIMIT: 100
                    if (!exists && newCustomData[category].length < 100) {
                        newCustomData[category].push({ name: name, key: key });
                    }
                    
                    customBuilder[key] = { 1: {}, 2: {}, 3: {} }; 
                }
                for(let lvl=1; lvl<=3; lvl++) {
                    if (!customBuilder[key][lvl]) customBuilder[key][lvl] = {};
                    if (!customBuilder[key][lvl][ballNum]) customBuilder[key][lvl][ballNum] = [];
                    customBuilder[key][lvl][ballNum].push(params);
                }
            } else {
                const lvlMatch = nameRaw.match(/\(Lvl (\d)\)$/i);
                let level = 1;
                let realName = nameRaw;
                
                if (lvlMatch) {
                    level = parseInt(lvlMatch[1]);
                    realName = nameRaw.replace(lvlMatch[0], '').trim();
                }
                const key = realName.toLowerCase().replace(/ /g, '-');
                
                if (!factoryBuilder[key]) factoryBuilder[key] = {};
                if (!factoryBuilder[key][level]) factoryBuilder[key][level] = {};
                
                if (!factoryBuilder[key][level][ballNum]) factoryBuilder[key][level][ballNum] = [];
                factoryBuilder[key][level][ballNum].push(params);
            }
        });

        for (let key in customBuilder) {
            currentDrills[key] = {};
            for(let lvl=1; lvl<=3; lvl++) {
                const sortedBalls = Object.keys(customBuilder[key][lvl]).sort((a,b) => parseFloat(a)-parseFloat(b));
                currentDrills[key][lvl] = sortedBalls.map(bKey => customBuilder[key][lvl][bKey]);
            }
        }
        Object.assign(userCustomDrills, newCustomData);

        for (let key in factoryBuilder) {
            if (!currentDrills[key]) currentDrills[key] = {};
            for (let lvl in factoryBuilder[key]) {
                const ballsObj = factoryBuilder[key][lvl];
                const sortedBalls = Object.keys(ballsObj).sort((a,b) => parseFloat(a)-parseFloat(b));
                currentDrills[key][lvl] = sortedBalls.map(bKey => ballsObj[bKey]);
            }
        }

        saveCollections();
        saveDrillsToStorage();
        showToast("Imported Successfully");
        
        // --- NEW: CLOSE MENU ON SUCCESS ---
        const menu = document.getElementById('theme-menu');
        if(menu) menu.classList.remove('open');
        
        return true;
    } catch(e) { console.error(e); showToast("Import Failed"); return false; }
}

// --- EXPORT FUNCTION (Closes Menu on Success) ---
export function exportCustomDrills() {
    let csvContent = "Set;Ball;Name;Speed;Spin;Type;Height;Drop;BPM;Reps\n";
    
    const appendDrillToCSV = (setLabel, name, sequence) => {
         sequence.forEach((stepOptions, stepIndex) => {
             const ballNum = stepIndex + 1;
             stepOptions.forEach(ball => {
                 let speed = ball[7], spin = ball[8], type = ball[9];
                 if (speed === undefined) {
                     const rev = reverseCalculate(ball[0], ball[1]);
                     speed = rev.speed; spin = rev.spin; type = rev.type;
                 }
                 const bpm = Math.round(30 + (ball[4] * 0.6));
                 const row = [setLabel, ballNum, name, speed, spin, type, ball[2], ball[3], bpm, ball[5]].join(";");
                 csvContent += row + "\n";
             });
         });
    };

    ['basic', 'combined', 'complex'].forEach(cat => {
        const catLabel = cat.charAt(0).toUpperCase() + cat.slice(1);
        if (drillOrder[cat]) {
            drillOrder[cat].forEach(key => {
                if (!currentDrills[key]) return;
                for(let lvl=1; lvl<=3; lvl++) {
                    if (currentDrills[key][lvl] && currentDrills[key][lvl].length > 0) {
                        const nameWithLevel = `${formatNameForKey(key)} (Lvl ${lvl})`;
                        appendDrillToCSV(catLabel, nameWithLevel, currentDrills[key][lvl]);
                    }
                }
            });
        }
    });

    const cats = { 'custom-a': 'A', 'custom-b': 'B', 'custom-c': 'C' };
    for (let catKey in cats) {
        const setLabel = cats[catKey];
        const drillList = userCustomDrills[catKey];
        if(drillList && drillList.length > 0) {
            drillList.forEach(drill => {
                const sequence = currentDrills[drill.key] ? currentDrills[drill.key][1] : null; 
                if (sequence) {
                    appendDrillToCSV(setLabel, drill.name, sequence);
                }
            });
        }
    }

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "nova_drills_full.csv";
    link.click();
    
    // --- NEW: CLOSE MENU ON SUCCESS ---
    const menu = document.getElementById('theme-menu');
    if(menu) menu.classList.remove('open');
}