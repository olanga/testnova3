// Helpers for drag-to-reorder lists (collections on the home screen, drills in a collection).
// - the browser's drag picture (the copy that floats around the finger) is hidden, the row stays in the list
// - while dragging, the row moves live to where it would land and the other rows slide up / down
// - a coloured line (class "drop-up" / "drop-down") marks the spot

// Where in the row above (0 = top edge, 1 = bottom edge) the finger triggers the swap when moving up
const UP_SWAP_AT = 0.75;

const blank = new Image();
blank.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

export function startDrag(e, item, payload) {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', payload);
    try { e.dataTransfer.setDragImage(blank, 0, 0); } catch (err) { /* ignore */ }
    item.classList.add('dragging');
}

export function endDrag(item) {
    item.classList.remove('dragging', 'drop-up', 'drop-down');
}

// Move `dragging` next to `target` (before it when e.clientY is in its upper half), animating the other rows.
export function dragOverItem(e, list, dragging, target) {
    if (!dragging || dragging === target) return;
    const box = target.getBoundingClientRect();
    // Moving down, the row swaps when the finger reaches the middle of the row below (0.5).
    // Moving up it swaps earlier, once the finger has entered the lower part of the row above,
    // so both directions feel the same on a phone.
    const movingUp = !!(dragging.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_PRECEDING);
    const split = movingUp ? UP_SWAP_AT : 0.5;
    const before = e.clientY - box.top < box.height * split;
    const ref = before ? target : target.nextElementSibling;
    if (ref === dragging || dragging.nextElementSibling === ref) return; // already there

    const items = [...list.children].filter(c => c !== dragging);
    const first = new Map(items.map(c => [c, c.getBoundingClientRect().top]));

    list.insertBefore(dragging, ref);
    dragging.classList.toggle('drop-up', before);
    dragging.classList.toggle('drop-down', !before);

    items.forEach(c => {
        const dy = first.get(c) - c.getBoundingClientRect().top;
        if (!dy) return;
        c.style.transition = 'none';
        c.style.transform = `translateY(${dy}px)`;
        requestAnimationFrame(() => requestAnimationFrame(() => {
            c.style.transition = 'transform 0.18s ease';
            c.style.transform = '';
            setTimeout(() => { c.style.transition = ''; }, 220);
        }));
    });
}
