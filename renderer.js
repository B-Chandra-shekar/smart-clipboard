const itemsContainer = document.getElementById('items');
const emptyState = document.getElementById('emptyState');
const searchInput = document.getElementById('search');
const clearAllBtn = document.getElementById('clearAll');
const tabs = document.querySelectorAll('.tab');

let currentFilter = 'all';
let history = [];
let pasteQueue = [];
let queueActive = false;

// Format relative time
function timeAgo(isoString) {
  const diff = Date.now() - new Date(isoString).getTime();
  const seconds = Math.floor(diff / 1000);
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function truncate(text, maxLen = 200) {
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen) + '…';
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function isInQueue(id) {
  return pasteQueue.some(q => q.id === id);
}

// Get quick actions based on content type
function getQuickActions(item) {
  const actions = [];
  if (item.type === 'link') {
    actions.push({ icon: '🌐', label: 'Open', action: () => clipboardAPI.openUrl(item.content) });
  }
  if (item.language === 'json') {
    actions.push({ icon: '✨', label: 'Format', action: async () => { history = await clipboardAPI.formatJson(item.id); render(); } });
    actions.push({ icon: '🗜️', label: 'Minify', action: async () => { history = await clipboardAPI.minifyJson(item.id); render(); } });
  }
  if (item.type === 'text' || item.type === 'snippet') {
    actions.push({ icon: 'Aa', label: 'UPPER', action: async () => { history = await clipboardAPI.uppercaseText(item.id); render(); } });
    actions.push({ icon: 'aa', label: 'lower', action: async () => { history = await clipboardAPI.lowercaseText(item.id); render(); } });
  }
  // Queue action for all text-based items
  if (item.type !== 'image') {
    const inQueue = isInQueue(item.id);
    actions.push({
      icon: inQueue ? '✓' : '+',
      label: inQueue ? 'In Queue' : 'Queue',
      cls: inQueue ? 'in-queue' : '',
      action: async () => {
        let result;
        if (inQueue) {
          result = await clipboardAPI.queueRemove(item.id);
        } else {
          result = await clipboardAPI.queueAdd(item.id);
        }
        pasteQueue = result.queue;
        queueActive = result.active;
        renderQueueBar();
        render();
      }
    });
  }
  return actions;
}

// Render a single clipboard item
function renderItem(item) {
  const card = document.createElement('div');
  const inQueue = isInQueue(item.id);
  card.className = `clip-item${item.pinned ? ' pinned' : ''}${inQueue ? ' queued' : ''}`;
  card.setAttribute('role', 'listitem');
  card.setAttribute('tabindex', '0');

  let contentHtml = '';
  if (item.type === 'image') {
    contentHtml = `<div class="clip-content"><img src="${item.content}" alt="Clipboard image"></div>`;
  } else if (item.type === 'color') {
    contentHtml = `
      <div class="clip-content color-content">
        <div class="color-preview">
          <div class="color-swatch" style="background:${item.content}"></div>
          <span class="color-value">${escapeHtml(item.content)}</span>
        </div>
      </div>`;
  } else if (item.type === 'code') {
    contentHtml = `<div class="clip-content code-content">${escapeHtml(truncate(item.content, 300))}</div>`;
  } else if (item.type === 'link') {
    contentHtml = `<div class="clip-content link-content">${escapeHtml(truncate(item.content))}</div>`;
  } else if (item.type === 'sensitive') {
    contentHtml = `<div class="clip-content sensitive-content">${escapeHtml(truncate(item.content))}</div>`;
  } else {
    contentHtml = `<div class="clip-content">${escapeHtml(truncate(item.content))}</div>`;
  }

  const quickActions = getQuickActions(item);
  let quickActionsHtml = '';
  if (quickActions.length > 0) {
    quickActionsHtml = `<div class="quick-actions">${quickActions.map((a, i) =>
      `<button class="quick-action-btn ${a.cls || ''}" data-quick="${i}" title="${a.label}" aria-label="${a.label}"><span class="quick-icon">${a.icon}</span><span class="quick-label">${a.label}</span></button>`
    ).join('')}</div>`;
  }

  // Queue position badge
  const queueIdx = pasteQueue.findIndex(q => q.id === item.id);
  const queueBadge = queueIdx >= 0 ? `<span class="queue-badge">${queueIdx + 1}</span>` : '';

  card.innerHTML = `
    <div class="clip-header">
      <div class="clip-header-left">
        ${queueBadge}
        <span class="clip-type ${item.type}">${item.label}</span>
      </div>
      <div class="clip-actions">
        <button class="clip-action-btn pin" title="${item.pinned ? 'Unpin' : 'Pin'}" aria-label="${item.pinned ? 'Unpin' : 'Pin'}">${item.pinned ? '📌' : '📍'}</button>
        <button class="clip-action-btn delete" title="Delete" aria-label="Delete">✕</button>
      </div>
    </div>
    ${contentHtml}
    ${quickActionsHtml}
    <div class="clip-time">${timeAgo(item.timestamp)}</div>
  `;

  // Quick action click handlers
  quickActions.forEach((a, i) => {
    const btn = card.querySelector(`[data-quick="${i}"]`);
    if (btn) btn.addEventListener('click', (e) => { e.stopPropagation(); a.action(); });
  });

  // Copy on click
  card.addEventListener('click', async (e) => {
    if (e.target.closest('.clip-action-btn') || e.target.closest('.quick-action-btn')) return;
    if (item.type === 'image') return;
    await clipboardAPI.copyAndPaste(item.content);
  });

  card.querySelector('.pin').addEventListener('click', async () => {
    history = await clipboardAPI.togglePin(item.id);
    render();
  });

  card.querySelector('.delete').addEventListener('click', async () => {
    history = await clipboardAPI.deleteEntry(item.id);
    render();
  });

  card.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); card.click(); }
  });

  return card;
}

function showCopiedFeedback(card) {
  const feedback = document.createElement('div');
  feedback.className = 'clip-copied';
  feedback.textContent = 'Copied!';
  card.appendChild(feedback);
  setTimeout(() => feedback.remove(), 800);
}

// ── Queue Bar ──
function renderQueueBar() {
  let bar = document.getElementById('queueBar');
  if (pasteQueue.length === 0 && !queueActive) {
    if (bar) bar.classList.remove('visible');
    return;
  }
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'queueBar';
    bar.className = 'queue-bar';
    document.body.insertBefore(bar, itemsContainer);
  }

  const statusText = queueActive
    ? `▶ Pasting ${pasteQueue.length} remaining — just Ctrl+V`
    : `${pasteQueue.length} in queue`;

  const startStopBtn = queueActive
    ? `<button class="queue-btn stop-queue" id="queueToggle">⏹ Stop</button>`
    : `<button class="queue-btn start-queue" id="queueToggle">▶ Start Pasting</button>`;

  bar.innerHTML = `
    <div class="queue-info">
      <span class="queue-count ${queueActive ? 'active' : ''}">${statusText}</span>
    </div>
    <div class="queue-actions">
      ${startStopBtn}
      <button class="queue-btn clear-queue" id="queueClear">Clear</button>
    </div>
  `;
  bar.classList.add('visible');

  document.getElementById('queueToggle').addEventListener('click', async () => {
    let result;
    if (queueActive) {
      result = await clipboardAPI.queueStop();
    } else {
      result = await clipboardAPI.queueStart();
    }
    pasteQueue = result.queue;
    queueActive = result.active;
    renderQueueBar();
    render();
  });

  document.getElementById('queueClear').addEventListener('click', async () => {
    const result = await clipboardAPI.queueClear();
    pasteQueue = result.queue;
    queueActive = result.active;
    renderQueueBar();
    render();
  });
}

function render() {
  const query = searchInput.value.toLowerCase();
  let filtered = history;

  if (currentFilter !== 'all') {
    filtered = filtered.filter(item => item.type === currentFilter);
  }

  if (query) {
    filtered = filtered.filter(item =>
      item.type !== 'image' && item.content.toLowerCase().includes(query)
    );
  }

  filtered.sort((a, b) => {
    if (a.pinned && !b.pinned) return -1;
    if (!a.pinned && b.pinned) return 1;
    return 0;
  });

  itemsContainer.innerHTML = '';

  if (filtered.length === 0) {
    itemsContainer.style.display = 'none';
    emptyState.classList.add('visible');
  } else {
    itemsContainer.style.display = 'block';
    emptyState.classList.remove('visible');
    filtered.forEach(item => itemsContainer.appendChild(renderItem(item)));
  }
}

// Tab switching
tabs.forEach(tab => {
  tab.addEventListener('click', () => {
    tabs.forEach(t => { t.classList.remove('active'); t.setAttribute('aria-selected', 'false'); });
    tab.classList.add('active');
    tab.setAttribute('aria-selected', 'true');
    currentFilter = tab.dataset.filter;
    render();
  });
});

searchInput.addEventListener('input', render);

clearAllBtn.addEventListener('click', async () => {
  history = await clipboardAPI.clearHistory();
  render();
});

clipboardAPI.onClipboardUpdate((data) => {
  history = data;
  render();
});

// ── Theme Toggle ──
const themeToggle = document.getElementById('themeToggle');

async function initTheme() {
  const saved = await clipboardAPI.getTheme();
  document.documentElement.setAttribute('data-theme', saved);
}

themeToggle.addEventListener('click', async () => {
  const current = document.documentElement.getAttribute('data-theme') || 'light';
  const next = current === 'light' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', next);
  await clipboardAPI.setTheme(next);
});

// Initial load
(async () => {
  await initTheme();
  const qState = await clipboardAPI.queueGet();
  pasteQueue = qState.queue;
  queueActive = qState.active;
  history = await clipboardAPI.getHistory();
  renderQueueBar();
  render();

  // Show which shortcut is active
  const shortcut = await clipboardAPI.getShortcut();
  const sub = document.querySelector('.empty-sub');
  if (sub) sub.textContent = `Press ${shortcut.replace('CommandOrControl', 'Ctrl')} to toggle`;
})();

// Listen for queue updates from main process
clipboardAPI.onQueueUpdate((data) => {
  pasteQueue = data.queue;
  queueActive = data.active;
  renderQueueBar();
  render();
});
