import { 
    initData, 
    setLevel, 
    setMode, 
    resetStats, 
    saveAsDefault, 
    resetToDefault, 
    factoryReset,
    appStats,
    currentCollectionId,
    userCustomDrills,
    currentDrills,
    saveDrillsToStorage,
    saveCollections,
    makeDrillKey,
    selectedLevel,
    countdownSeconds,
    setCountdownSeconds
} from './state.js';

import { 
    connectDevice, 
    disconnectDevice, 
    bleState 
} from './bluetooth.js';

import { 
    openEditor, 
    closeEditor, 
    saveDrillChanges 
} from './editor.js';

import { 
    renderDrillButtons, 
    updateDrillButtonStates, 
    setTheme, 
    toggleMenu, 
    updateStatsUI,
    showSessionSummary 
} from './ui.js';

import { showToast } from './utils.js';
import { initScreens, renderAll, chooseLevel, chooseMode } from './screens.js';

import { 
    startDrillSequence, 
    stopRun, 
    togglePause,
    skipCountdown, // <--- ADDED IMPORT
    handleVisibilityChange
} from './runner.js';

import { downloadDrill } from './cloud.js';
import { importCollectionsCsv, exportCollectionsCsv } from './csv.js';
import { sanitizeSteps, cleanName } from './validate.js';

// --- Initialization ---

document.addEventListener('DOMContentLoaded', () => {
    initData();
    initScreens();
    updateStatsUI();
    setupEventListeners();
    console.log("Nova Drill Control: Modules Loaded");
});

// --- Event Listeners Setup ---

function setupEventListeners() {
    const btnConnect = document.getElementById('btn-connect');
    if (btnConnect) {
        btnConnect.onclick = () => {
            if (bleState.isConnected) {
                disconnectDevice();
                showSessionSummary(); 
            }
            else connectDevice();
        };
    }

    const inputPause = document.getElementById('input-pause');
    if (inputPause) {
        inputPause.onchange = (e) => {
            // Updated Logic: Seconds (0.0 - 5.0) with 0.1 step
            let val = parseFloat(e.target.value);
            if(isNaN(val)) val = 1.0;
            
            // Allow down to 0, max 5
            if(val < 0) val = 0; 
            if(val > 5.0) val = 5.0;
            
            e.target.value = val.toFixed(1);
        };
    }

    // --- Start countdown setting (0 - 5 s, saved to localStorage) ---
    const inputCountdown = document.getElementById('input-countdown');
    if (inputCountdown) {
        inputCountdown.value = countdownSeconds;
        inputCountdown.onchange = (e) => {
            e.target.value = setCountdownSeconds(e.target.value);
        };
    }

    // --- NEW: Tap to Skip Countdown ---
    const runDisplay = document.getElementById('run-display');
    if (runDisplay) {
        runDisplay.onclick = () => {
            skipCountdown();
        };
    }
    // ----------------------------------

    document.addEventListener('click', (e) => {
        const menu = document.getElementById('theme-menu');
        if (menu && menu.classList.contains('open') && 
            !menu.contains(e.target) && 
            !e.target.closest('.menu-btn')) {
            menu.classList.remove('open');
        }
    });

    document.addEventListener('drills-updated', () => {
        renderAll();
        updateDrillButtonStates();
    });
    
    // --- ADDED: Listen for stats reset ---
    document.addEventListener('stats-updated', () => {
        updateStatsUI();
    });
    
    // --- Screen Wake Lock: re-acquire when the tab becomes visible again ---
    document.addEventListener('visibilitychange', handleVisibilityChange);

    document.addEventListener('connection-changed', () => {
        updateDrillButtonStates();
        const editorModal = document.getElementById('editor-modal');
        if(editorModal && editorModal.classList.contains('open')) {
            const testBtns = document.querySelectorAll('.btn-act-test');
            testBtns.forEach(b => b.disabled = !bleState.isConnected);
        }
    });
}

// --- Window Binding for HTML Compatibility ---

window.toggleMenu = toggleMenu;

// Show or hide the on-page debug log (useful for Bluetooth problems on phones)
window.toggleDebugLog = () => {
    const box = document.getElementById('log');
    if (box) box.style.display = (box.style.display === 'block') ? 'none' : 'block';
    const menu = document.getElementById('theme-menu');
    if (menu) menu.classList.remove('open');
};
window.setTheme = setTheme;

window.setLevel = (lvl) => chooseLevel(lvl);
window.setMode = (mode) => chooseMode(mode);

window.resetStats = resetStats;
window.saveAsDefault = saveAsDefault;
window.resetToDefault = resetToDefault;
window.factoryReset = factoryReset;
window.exportCustomDrills = () => exportCollectionsCsv();
window.handleShareCollection = () => { if (currentCollectionId) exportCollectionsCsv(currentCollectionId); };

// Close the menu first, then open the file picker: on phones the page is paused while the picker is open,
// so closing the menu only after the import left it visible.
window.handleImportCsvClick = () => {
    const menu = document.getElementById('theme-menu');
    if (menu) menu.classList.remove('open');
    document.getElementById('csv-input').click();
};

window.handleCSVUpload = (event) => {
    const file = event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function(e) { 
        const success = importCollectionsCsv(e.target.result);
        if (success) renderAll();
        // always leave the menu closed (toggleMenu() here used to re-open it after the import had closed it)
        const menu = document.getElementById('theme-menu');
        if (menu) menu.classList.remove('open');
    };
    reader.readAsText(file);
    event.target.value = '';
};

window.openEditor = openEditor;
window.closeEditor = closeEditor;
window.saveDrillChanges = saveDrillChanges;
window.togglePause = togglePause;
window.stopRun = stopRun;

window.handleDrillClick = (key, btn) => {
    if (!bleState.isConnected) {
        showToast("Not connected - connect on the home screen");
        return;
    }
    document.querySelectorAll('.btn-drill').forEach(b => b.classList.remove('running'));
    btn.classList.add('running');
    startDrillSequence(key);
};

// --- DOWNLOAD MODAL LOGIC (New) ---

const IMPORT_TARGET = 'imported';   // drills imported with a share code always land here

// 1. Open the Modal
window.handleDownloadDialog = () => {
    // Close main menu if open
    const menu = document.getElementById('theme-menu');
    if(menu) menu.classList.remove('open');

    const codeInput = document.getElementById('dl-code');
    if (codeInput) codeInput.value = '';

    const modal = document.getElementById('download-modal');
    if(modal) {
        modal.classList.add('open');
        setTimeout(() => { if(codeInput) codeInput.focus(); }, 100);
    }
};

// 2. Close the Modal
window.closeDownloadModal = () => {
    const modal = document.getElementById('download-modal');
    if(modal) modal.classList.remove('open');
};

// 4. Perform Download
window.performDownload = async () => {
    const codeInput = document.getElementById('dl-code');
    if(!codeInput) return;
    
    const code = codeInput.value.trim().toUpperCase();

    if (code.length !== 6) {
        showToast("Invalid code (Must be 6 chars)");
        return;
    }

    // Check capacity before calling server
    // UPDATED LIMIT: 100
    if (userCustomDrills[IMPORT_TARGET].length >= 100) {
        showToast("Imported drills is full (Max 100) - delete some first");
        return;
    }

    showToast("Searching...");

    try {
        const data = await downloadDrill(code);
        if (!data) {
            showToast("Code not found");
            return;
        }

        // Shared data can be incomplete or come from older app versions: check and repair it
        const steps = sanitizeSteps(data.params);
        if (!steps) {
            showToast("This shared drill is empty or invalid");
            return;
        }

        let name = cleanName(data.name, 40) || 'Shared drill';
        // Check for duplicates in the specific target category
        const existingNames = userCustomDrills[IMPORT_TARGET].map(d => d.name);
        if (existingNames.includes(name)) {
            name = `${name} (Imp)`;
        }

        const newKey = makeDrillKey(name);

        // Save Data
        userCustomDrills[IMPORT_TARGET].push({ name: name, key: newKey });
        
        const newDrillObj = { 1: [], 2: [], 3: [], random: !!data.random };
        newDrillObj[1] = steps; 
        currentDrills[newKey] = newDrillObj;

        saveCollections();
        saveDrillsToStorage();

        // UI Refresh
        renderAll();
        window.closeDownloadModal();

        showToast("Imported to Imported drills");
        toggleMenu(); // Close main menu if it was open behind modal

    } catch (e) {
        console.error(e);
        showToast("Download Error");
    }
};