/*
 * Version: 1.0.9
 * Update: ライブラリリストから個別の教材記録を削除する機能の追加
 * Date: 2026-04-14
 */

(async function () {
  'use strict';

  // ===== State =====
  let currentTabId = null;
  let currentTabUrl = null;
  let currentArticleKey = null;
  let currentData = null;
  let allArticles = {};
  let libTab = 'all';
  let memoSaveTimeout = null;
  let storeSaveTimeout = null;
  let currentCollapsed = false;
  let libraryCollapsed = false;

  // ===== Init =====
  async function init() {
    allArticles = await loadAllArticles();
    await detectCurrentTab();
    renderCurrentSection();
    renderLibrarySection();
    bindEvents();

    // タブ変更を監視
    chrome.tabs.onActivated.addListener(async () => {
      await detectCurrentTab();
      renderCurrentSection();
      renderLibrarySection();
    });

    chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
      if (tabId === currentTabId && (changeInfo.status === 'complete' || changeInfo.url)) {
        await detectCurrentTab();
        renderCurrentSection();
        renderLibrarySection();
      }
    });

    // ストレージ変更を監視（content.jsが保存したら即反映）
    chrome.storage.onChanged.addListener((changes) => {
      if (changes.articles) {
        allArticles = changes.articles.newValue || {};
        if (currentArticleKey) {
          const updated = allArticles[currentArticleKey];
          if (updated) {
            currentData = updated;
            updateCurrentUI();
          }
        }
        updateLibraryStats();
        renderLibraryList();
      }
    });
  }

  // ===== Storage =====
  function loadAllArticles() {
    return new Promise(resolve => {
      chrome.storage.local.get('articles', result => resolve(result.articles || {}));
    });
  }

  function saveCurrentData() {
    clearTimeout(storeSaveTimeout);
    storeSaveTimeout = setTimeout(() => {
      chrome.storage.local.get('articles', result => {
        const articles = result.articles || {};
        if (currentArticleKey && currentData) {
          articles[currentArticleKey] = { ...currentData };
          chrome.storage.local.set({ articles });
          // content.jsに更新を通知
          notifyContentScript();
        }
      });
    }, 400);
  }

  function notifyContentScript() {
    if (!currentTabId || !currentData) return;
    chrome.tabs.sendMessage(currentTabId, {
      type: 'SP_DATA_UPDATED',
      data: { ...currentData },
    }).catch(() => { /* content scriptがない場合は無視 */ });
  }

  // ===== Tab Detection =====
  async function detectCurrentTab() {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab || !tab.url) {
        currentTabId = null;
        currentTabUrl = null;
        currentArticleKey = null;
        currentData = null;
        return;
      }
      currentTabId = tab.id;
      currentTabUrl = tab.url;
      if (isBrainArticleUrl(tab.url)) {
        currentArticleKey = normalizeUrl(tab.url);
        currentData = allArticles[currentArticleKey] || {
          url: currentArticleKey,
          title: tab.title || tab.url,
          progress: 0,
          pinned: false,
          memo: '',
          completed: false,
          highlights: [],
          lastVisited: new Date().toISOString(),
        };
      } else {
        currentArticleKey = null;
        currentData = null;
      }
    } catch (e) {
      currentTabId = null;
      currentArticleKey = null;
      currentData = null;
    }
  }

  function isBrainArticleUrl(url) {
    return /brain-market\.com\/u\/[^/]+\/a\//.test(url);
  }

  function normalizeUrl(url) {
    try {
      const u = new URL(url);
      return u.origin + u.pathname;
    } catch { return url; }
  }

  // ===== Section 1: Current Article =====
  function renderCurrentSection() {
    const dot = document.getElementById('current-status-dot');
    const notBrain = document.getElementById('not-brain-msg');
    const controls = document.getElementById('article-controls');

    if (!currentData) {
      dot.className = 'status-dot offline';
      notBrain.style.display = 'block';
      controls.style.display = 'none';
      return;
    }

    dot.className = 'status-dot online';
    notBrain.style.display = 'none';
    controls.style.display = 'block';
    updateCurrentUI();
  }

  function updateCurrentUI() {
    if (!currentData) return;

    // タイトル
    const titleEl = document.getElementById('cur-article-title');
    if (titleEl) titleEl.textContent = currentData.title || currentData.url;

    // 進捗
    const fill = document.getElementById('cur-prog-fill');
    const value = document.getElementById('cur-prog-value');
    const slider = document.getElementById('cur-prog-slider');
    const prog = currentData.progress || 0;
    if (fill) {
      fill.style.width = `${prog}%`;
      fill.style.background = prog === 100
        ? 'linear-gradient(90deg,#22c55e,#16a34a)'
        : prog >= 50
          ? 'linear-gradient(90deg,#FFD166,#FF6B35)'
          : 'linear-gradient(90deg,#FF6B35,#ef4444)';
    }
    if (value) value.textContent = `${prog}%`;
    if (slider && document.activeElement !== slider) slider.value = prog;

    // ピン留めボタン
    const pinBtn = document.getElementById('sp-pin-btn');
    if (pinBtn) {
      pinBtn.classList.toggle('active', !!currentData.pinned);
      pinBtn.innerHTML = `${currentData.pinned ? '📌' : '📍'} <span>${currentData.pinned ? 'ピン済み' : 'ピン留め'}</span>`;
    }

    // 完了ボタン
    const completeBtn = document.getElementById('sp-complete-btn');
    if (completeBtn) {
      completeBtn.classList.toggle('completed', !!currentData.completed);
      completeBtn.innerHTML = `✅ <span>${currentData.completed ? '完了済み' : '完了にする'}</span>`;
    }

    // メモ
    const memo = document.getElementById('sp-memo');
    if (memo && document.activeElement !== memo) memo.value = currentData.memo || '';

    // ハイライト
    renderHighlightList();
  }

  function renderHighlightList() {
    const list = document.getElementById('sp-highlight-list');
    const count = document.getElementById('sp-hl-count');
    if (!list || !currentData) return;

    const highlights = currentData.highlights || [];
    if (count) count.textContent = `(${highlights.length}件)`;

    if (highlights.length === 0) {
      list.innerHTML = '';
      return;
    }

    list.innerHTML = highlights.map(h => `
      <div class="sp-hl-item" data-id="${h.id}">
        <div class="sp-hl-text">"${escapeHtml(h.text.length > 70 ? h.text.slice(0, 70) + '…' : h.text)}"</div>
        <input class="sp-hl-note" type="text" placeholder="メモを追加..." value="${escapeHtml(h.note || '')}" data-id="${h.id}" aria-label="ハイライトメモ">
        <button class="sp-hl-delete" data-id="${h.id}" title="削除" aria-label="削除">✕</button>
      </div>
    `).join('');

    list.querySelectorAll('.sp-hl-note').forEach(input => {
      input.addEventListener('input', () => {
        const hl = currentData.highlights.find(h => h.id === input.dataset.id);
        if (hl) { hl.note = input.value; saveCurrentData(); }
      });
    });

    list.querySelectorAll('.sp-hl-delete').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.id;
        currentData.highlights = (currentData.highlights || []).filter(h => h.id !== id);
        saveCurrentData();
        renderHighlightList();
      });
    });
  }

  // ===== Section 2: Library =====
  function renderLibrarySection() {
    updateLibraryStats();
    renderLibraryList();
  }

  function updateLibraryStats() {
    const articles = Object.values(allArticles);
    const total = articles.length;
    const completed = articles.filter(a => a.completed).length;
    const pinned = articles.filter(a => a.pinned).length;
    const avg = total > 0
      ? Math.round(articles.reduce((s, a) => s + (a.progress || 0), 0) / total)
      : 0;

    const countBadge = document.getElementById('library-count');
    if (countBadge) countBadge.textContent = total;
    document.getElementById('ls-total').textContent = total;
    document.getElementById('ls-completed').textContent = completed;
    document.getElementById('ls-avg').textContent = `${avg}%`;
    document.getElementById('ls-pinned').textContent = pinned;
  }

  function renderLibraryList() {
    const list = document.getElementById('lib-list');
    const empty = document.getElementById('lib-empty');
    const loading = document.getElementById('lib-loading');
    if (loading) loading.style.display = 'none';

    let articles = Object.entries(allArticles).map(([url, data]) => ({ ...data, url }));

    // タブフィルタ
    if (libTab === 'pinned') articles = articles.filter(a => a.pinned);
    if (libTab === 'reading') articles = articles.filter(a => !a.completed && a.progress > 0);
    if (libTab === 'completed') articles = articles.filter(a => a.completed);

    // ソート: ピン→最終訪問
    articles.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return new Date(b.lastVisited || 0) - new Date(a.lastVisited || 0);
    });

    if (articles.length === 0) {
      list.innerHTML = '';
      empty.style.display = 'block';
      return;
    }
    empty.style.display = 'none';

    list.innerHTML = articles.map(a => buildLibCard(a)).join('');

    // カードクリック → タブを開く
    list.querySelectorAll('.lib-card').forEach(card => {
      card.addEventListener('click', () => {
        chrome.tabs.create({ url: card.dataset.url });
      });
    });

    // 削除ボタン
    list.querySelectorAll('.lib-card-delete').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (confirm('この教材の学習記録を完全に削除しますか？\n（進捗、メモ、マーカーがすべて消去されます）')) {
          const targetUrl = btn.dataset.url;
          delete allArticles[targetUrl];
          chrome.storage.local.set({ articles: allArticles });
          // content.jsが存在する場合、削除されたことを同期するにはリロードが必要だが、
          // とりあえずストレージから削除してリストからも消す挙動とする
        }
      });
    });
  }

  function buildLibCard(article) {
    const prog = article.progress || 0;
    const isActive = currentArticleKey && normalizeUrl(article.url) === currentArticleKey;
    const hlCount = (article.highlights || []).length;
    const fillClass = article.completed ? 'completed' : '';
    const cardClass = [
      'lib-card',
      isActive ? 'is-active-tab' : '',
      article.completed ? 'is-completed' : '',
    ].filter(Boolean).join(' ');

    const badges = [
      article.pinned ? '<span class="lib-badge lib-badge-pin">📌 ピン</span>' : '',
      article.completed ? '<span class="lib-badge lib-badge-done">✅ 完了</span>' : '',
      hlCount > 0 ? `<span class="lib-badge lib-badge-hl">🖊️ ${hlCount}</span>` : '',
    ].filter(Boolean).join('');

    return `
      <div class="${cardClass}" data-url="${escapeHtml(article.url)}" role="listitem" tabindex="0">
        <button class="lib-card-delete" data-url="${escapeHtml(article.url)}" title="学習記録を完全に削除">🗑️</button>
        <div class="lib-card-title">${isActive ? '▶ ' : ''}${escapeHtml(article.title || article.url)}</div>
        <div class="lib-card-prog-bar">
          <div class="lib-card-prog-fill ${fillClass}" style="width:${prog}%"></div>
        </div>
        <div class="lib-card-meta">
          <span class="lib-card-pct ${article.completed ? 'completed' : ''}">${prog}%</span>
          <span class="lib-card-date">${formatDate(article.lastVisited)}</span>
        </div>
        ${badges ? `<div class="lib-card-badges">${badges}</div>` : ''}
      </div>
    `;
  }

  // ===== Events =====
  function bindEvents() {
    // セクション1の折りたたみ
    document.getElementById('current-section-header').addEventListener('click', () => {
      currentCollapsed = !currentCollapsed;
      const content = document.getElementById('current-content');
      const btn = document.getElementById('current-collapse-btn');
      content.style.display = currentCollapsed ? 'none' : 'block';
      btn.classList.toggle('collapsed', currentCollapsed);
    });

    // セクション2の折りたたみ
    document.getElementById('library-section-header').addEventListener('click', () => {
      libraryCollapsed = !libraryCollapsed;
      const content = document.getElementById('library-content');
      const btn = document.getElementById('library-collapse-btn');
      content.style.display = libraryCollapsed ? 'none' : 'block';
      btn.classList.toggle('collapsed', libraryCollapsed);
    });

    // 進捗スライダー
    document.getElementById('cur-prog-slider').addEventListener('input', (e) => {
      if (!currentData) return;
      currentData.progress = parseInt(e.target.value, 10);
      updateCurrentUI();
      saveCurrentData();
    });

    // ピン留め
    document.getElementById('sp-pin-btn').addEventListener('click', () => {
      if (!currentData) return;
      currentData.pinned = !currentData.pinned;
      updateCurrentUI();
      saveCurrentData();
    });

    // 完了
    document.getElementById('sp-complete-btn').addEventListener('click', () => {
      if (!currentData) return;
      currentData.completed = !currentData.completed;
      if (currentData.completed && currentData.progress < 100) currentData.progress = 100;
      updateCurrentUI();
      saveCurrentData();
    });

    // メモ（デバウンス）
    document.getElementById('sp-memo').addEventListener('input', (e) => {
      if (!currentData) return;
      currentData.memo = e.target.value;
      const status = document.getElementById('sp-memo-status');
      status.textContent = '';
      clearTimeout(memoSaveTimeout);
      memoSaveTimeout = setTimeout(() => {
        saveCurrentData();
        status.textContent = '✓ 保存済み';
        setTimeout(() => { status.textContent = ''; }, 2000);
      }, 700);
    });

    // ライブラリタブ
    document.querySelectorAll('.lib-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.lib-tab').forEach(b => {
          b.classList.remove('active');
          b.setAttribute('aria-selected', 'false');
        });
        btn.classList.add('active');
        btn.setAttribute('aria-selected', 'true');
        libTab = btn.dataset.tab;
        renderLibraryList();
      });
    });

    // 設定
    document.getElementById('sp-options-btn').addEventListener('click', () => {
      chrome.runtime.openOptionsPage();
    });
  }

  // ===== Utils =====
  function escapeHtml(str) {
    return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function formatDate(isoStr) {
    if (!isoStr) return '—';
    try {
      const d = new Date(isoStr);
      const diffDays = Math.floor((Date.now() - d) / 86400000);
      if (diffDays === 0) return '今日 ' + d.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
      if (diffDays === 1) return '昨日';
      if (diffDays < 7) return `${diffDays}日前`;
      return d.toLocaleDateString('ja-JP', { month: 'short', day: 'numeric' });
    } catch { return ''; }
  }

  // ===== Start =====
  await init();
})();
