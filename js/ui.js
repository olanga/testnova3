import { 
    currentDrills, 
    userCustomDrills, 
    currentCollectionId,
    collectionDrills,
    getCollection,
    makeDrillKey,
    findUserDrill,
    deleteDrill,
    appStats, 
    drillOrder, 
    saveDrillOrder, 
    saveDrillsToStorage,
    saveCollections,
    selectedLevel,
    lastPlayedDrill,
    getSessionSummary 
} from './state.js';
import { KEYS } from './constants.js';
import { bleState } from './bluetooth.js';
import { showToast, formatDuration } from './utils.js'; 
import { openEditor } from './editor.js';
import { makeSwipeable } from './swipe.js';

// --- Create a new drill in a collection ---
window.handleCreateNewDrill = (collectionId) => {
    const list = userCustomDrills[collectionId];
    if (!list) return;
    if (list.length >= 100) {
        showToast("Collection is full (Max 100)");
        return;
    }

    const newName = prompt("Enter Name for New Drill:");
    if (!newName) return;

    if (newName.length > 25) { 
        showToast("Name too long (Max 25)"); 
        return; 
    }
    
    if (!/^[a-zA-Z0-9.\-#\[\]><\+\)\( ]+$/.test(newName)) { 
        showToast("Invalid characters"); 
        return; 
    }

    const newKey = makeDrillKey(newName);

    list.push({ name: newName, key: newKey });

    currentDrills[newKey] = { 
        1: [[[4123, 2233, 50, 0, 50, 1, 1, 5, 2, 'top']]], 
        2: [], 
        3: [],
        random: false 
    };

    saveCollections();
    saveDrillsToStorage();

    renderDrillButtons();
    showToast(`Created ${newName}`);
    openEditor(newKey);
};

// --- Drill list of the collection that is currently open ---

export function renderDrillButtons() {
    const container = document.getElementById('drill-list');
    if (!container) return;
    container.innerHTML = '';
    if (!currentCollectionId) return;
    const col = getCollection(currentCollectionId);
    if (!col) return;

    collectionDrills(col.id).forEach(item => {
        const label = col.type === 'nova' ? formatDrillName(item.key) : item.name;
        createButton(container, item.key, label, true, col.id);
    });

    if (col.type !== 'nova') {
        const addBtn = document.createElement('button');
        addBtn.className = 'collection-add';
        addBtn.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg> New drill';
        addBtn.onclick = () => window.handleCreateNewDrill(col.id);
        container.appendChild(addBtn);
    }

    updateLastPlayedHighlight();
}

export function updateLastPlayedHighlight() {
    document.querySelectorAll('.btn-drill').forEach(b => b.classList.remove('last-played'));
    
    if (lastPlayedDrill) {
        const btn = document.querySelector(`.btn-drill[data-key="${lastPlayedDrill}"]`);
        if (btn) btn.classList.add('last-played');
    }
}

function createButton(container, key, label, allowSort, category) {
    const btn = document.createElement('button');
    btn.className = 'btn-drill';
    btn.dataset.key = key;
    
    const iconDiv = document.createElement('div');
    iconDiv.className = 'drill-icon';
    for(let i=0; i<4; i++) {
        iconDiv.appendChild(document.createElement('div')).className = 'd-dot';
    }
    btn.appendChild(iconDiv);

    const span = document.createElement('span');
    span.textContent = label;
    btn.appendChild(span);

    if (currentDrills[key] && currentDrills[key].random) {
        const rMark = document.createElement('div');
        rMark.className = 'mark-random';
        rMark.textContent = 'R';
        btn.appendChild(rMark);
    }
    
    if (allowSort) {
        const grip = document.createElement('div');
        grip.className = 'drill-grab-handle';
        grip.innerHTML = '≡'; 
        grip.title = "Drag to reorder";
        
        btn.draggable = false; 

        const enableDrag = () => { btn.draggable = true; };
        const disableDrag = () => { btn.draggable = false; };

        grip.addEventListener('mousedown', enableDrag);
        grip.addEventListener('touchstart', enableDrag, {passive: true});
        grip.addEventListener('mouseup', disableDrag);
        grip.addEventListener('mouseleave', disableDrag);
        grip.addEventListener('touchend', disableDrag);

        btn.addEventListener('dragstart', (e) => {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', key); 
            btn.classList.add('dragging');
        });

        btn.addEventListener('dragend', () => {
            btn.classList.remove('dragging');
            btn.draggable = false; 
            handleReorder(container, category);
        });
        
        btn.addEventListener('dragover', (e) => {
            e.preventDefault(); 
            const draggingItem = container.querySelector('.dragging');
            if (draggingItem && draggingItem !== btn) {
                const box = btn.getBoundingClientRect();
                const offset = e.clientY - box.top - (box.height / 2);
                if (offset < 0) {
                    container.insertBefore(draggingItem, btn);
                } else {
                    container.insertBefore(draggingItem, btn.nextSibling);
                }
            }
        });

        grip.onclick = (e) => e.stopPropagation();
        btn.appendChild(grip);
    }
    
    let pressTimer;
    let startX = 0, startY = 0;
    let longPressFired = false;

    btn.onclick = (e) => {
        if(btn.classList.contains('dragging')) return;
        // Releasing after a long press (which opened the editor) must not also start the drill
        if (longPressFired) { longPressFired = false; return; }
        window.handleDrillClick(key, btn);
    };
    
    const start = (e) => {
        if (e.target.closest('.drill-grab-handle')) return;
        if(btn.classList.contains('running')) return;
        
        if (e.type === 'touchstart') {
            startX = e.touches[0].clientX;
            startY = e.touches[0].clientY;
        } else {
            startX = e.clientX;
            startY = e.clientY;
        }

        longPressFired = false;
        pressTimer = setTimeout(() => {
            longPressFired = true;
            if (navigator.vibrate) navigator.vibrate(50);
            openEditor(key);
        }, 600);
    };

    // The click event follows the release, so the flag is cleared a little later
    const cancel = () => {
        clearTimeout(pressTimer);
        setTimeout(() => { longPressFired = false; }, 400);
    };

    const move = (e) => {
        if (!pressTimer) return;

        let curX, curY;
        if (e.type === 'touchmove') {
            curX = e.touches[0].clientX;
            curY = e.touches[0].clientY;
        } else {
            curX = e.clientX;
            curY = e.clientY;
        }

        const diffX = Math.abs(curX - startX);
        const diffY = Math.abs(curY - startY);

        if (diffX > 10 || diffY > 10) {
            clearTimeout(pressTimer);
            pressTimer = null;
        }
    };
    
    btn.addEventListener('mousedown', start);
    btn.addEventListener('mousemove', move);
    btn.addEventListener('mouseup', cancel);
    btn.addEventListener('mouseleave', cancel);

    btn.addEventListener('touchstart', start, { passive: true });
    btn.addEventListener('touchmove', move, { passive: true });
    btn.addEventListener('touchend', cancel);
    btn.addEventListener('touchcancel', cancel);

    // Own drills can be deleted by swiping left (after a confirmation); Nova drills cannot
    if (key.startsWith('cust_')) makeSwipeable(btn, () => askDeleteDrill(key));

    container.appendChild(btn);
}

let pendingDeleteDrill = null;

function askDeleteDrill(key) {
    const owner = findUserDrill(key);
    if (!owner) return;
    pendingDeleteDrill = key;
    document.getElementById('delete-drill-name').textContent = owner.entry.name;
    document.getElementById('delete-drill-modal').classList.add('open');
}

window.closeDeleteDrill = () => {
    pendingDeleteDrill = null;
    document.getElementById('delete-drill-modal').classList.remove('open');
};

window.performDeleteDrill = () => {
    const key = pendingDeleteDrill;
    const owner = key ? findUserDrill(key) : null;
    window.closeDeleteDrill();
    if (!owner) return;
    const name = owner.entry.name;
    if (!deleteDrill(key)) return;
    renderDrillButtons();
    showToast(`Deleted ${name}`);
};

function handleReorder(container, collectionId) {
    const buttons = Array.from(container.querySelectorAll('.btn-drill'));
    const newKeys = buttons.map(b => b.dataset.key);
    const col = getCollection(collectionId);
    if (!col) return;

    if (col.type === 'nova') {
        if (newKeys.length === drillOrder[collectionId].length) {
            drillOrder[collectionId] = newKeys;
            saveDrillOrder();
        }
    } else {
        const oldList = userCustomDrills[collectionId];
        if (newKeys.length === oldList.length) {
            const newList = [];
            newKeys.forEach(k => {
                const item = oldList.find(d => d.key === k);
                if (item) newList.push(item);
            });
            userCustomDrills[collectionId] = newList;
            saveCollections();
        }
    }
}

export function updateDrillButtonStates() {
    const btns = document.querySelectorAll('.btn-drill');
    btns.forEach(b => {
         b.style.opacity = bleState.isConnected ? "1" : "0.6"; 
    });
    
    const btnConnect = document.getElementById('btn-connect');
    
    // The button text alone shows the connection state
    if (btnConnect) {
        if (bleState.isConnected) {
            btnConnect.textContent = "Disconnect Nova S Pro";
            btnConnect.classList.add('connected');
        } else {
            btnConnect.textContent = "Connect to Nova S Pro";
            btnConnect.classList.remove('connected');
        }
    }
}

// Total training time for the footer: "42 min" or "5h 20m"
function formatTrainingTime(totalSeconds) {
    const minutes = Math.floor((totalSeconds || 0) / 60);
    // \u00A0 = non-breaking space, so a line break can only happen between the three items
    if (minutes < 60) return `${minutes}\u00A0min`;
    return `${Math.floor(minutes / 60)}h\u00A0${String(minutes % 60).padStart(2, '0')}m`;
}

export function updateStatsUI() {
    const el = document.getElementById('stats-display');
    // toLocaleString() adds the thousands separator of the user's language (12,430 or 12.430)
    if(el) el.textContent = `Balls:\u00A0${appStats.balls.toLocaleString()} | Drills:\u00A0${appStats.drills.toLocaleString()} | Time:\u00A0${formatTrainingTime(appStats.seconds)}`;
}

export function toggleMenu() {
    const m = document.getElementById('theme-menu');
    if(m) m.classList.toggle('open');
}

export function setTheme(themeName) {
    document.documentElement.setAttribute('data-theme', themeName);
    localStorage.setItem(KEYS.theme, themeName);
    toggleMenu();
}

function formatDrillName(key) {
    if (key.startsWith('cust_')) return key; 
    return key.replace(/-/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
}

// --- NEW: About Modal Handlers ---
window.openAboutModal = () => {
    // Close menu first if open
    const menu = document.getElementById('theme-menu');
    if(menu) menu.classList.remove('open');
    
    const m = document.getElementById('about-modal');
    if(m) m.classList.add('open');
};

window.closeAboutModal = () => {
    const m = document.getElementById('about-modal');
    if(m) m.classList.remove('open');
};

// --- NEW: Session Summary UI ---
export function showSessionSummary() {
    const summary = getSessionSummary();
    
    const dVal = document.getElementById('sum-drills-val');
    const bVal = document.getElementById('sum-balls-val');
    const tVal = document.getElementById('sum-time-val'); // <--- NEW
    
    if(dVal) dVal.textContent = summary.drills.toLocaleString();
    if(bVal) bVal.textContent = summary.balls.toLocaleString();
    if(tVal) tVal.textContent = formatDuration(summary.duration); // <--- NEW
    
    const modal = document.getElementById('summary-modal');
    if(modal) modal.classList.add('open');
}

window.closeSummaryModal = () => {
    const modal = document.getElementById('summary-modal');
    if(modal) modal.classList.remove('open');
};