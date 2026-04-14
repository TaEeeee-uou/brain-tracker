/*
 * Version: 1.0.1
 * Update: #loading要素のnullエラー修正 - renderList安全化
 * Date: 2026-04-12
 */

(async function () {
  'use strict';

  let allArticles = {};
  let currentTab = 'all';
  let searchQuery = '';

  // ===== Init =====
  async function init() {
    allArticles = await getAllArticles();
    renderStats();
    renderList();

    // タブ
    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.tab-btn').forEach(b => {
          b.classList.remove('active');
          b.setAttribute('aria-selected', 'false');
        });
        btn.classList.add('active');
        btn.setAttribute('aria-selected', 'true');
        currentTab = btn.dataset.tab;
        renderList();
      });
    });

    // 検索
    document.getElementById('search-input').addEventListener('input', e => {
      searchQuery = e.target.value.toLowerCase();
      renderList();
    });

    // 設定ページ
    document.getElementById('options-btn').addEventListener('click', () => {
      chrome.runtime.openOptionsPage();
    });
  }

  // ===== データ取得 =====
  function getAllArticles() {
    return new Promise(resolve => {
      chrome.runtime.sendMessage({ type: 'GET_ALL_ARTICLES' }, response => {
        resolve(response?.data || {});
      });
    });
  }

  // ===== 統計 =====
  function renderStats() {
    const articles = Object.values(allArticles);
    const total = articles.length;
    const completed = articles.filter(a => a.completed).length;
    const pinned = articles.filter(a => a.pinned).length;
    const avgProgress = total > 0
      ? Math.round(articles.reduce((sum, a) => sum + (a.progress || 0), 0) / total)
      : 0;

    document.getElementById('stat-total').textContent = total;
    document.getElementById('stat-completed').textContent = completed;
    document.getElementById('stat-avg').textContent = `${avgProgress}%`;
    document.getElementById('stat-pinned').textContent = pinned;
  }

  // ===== リスト描画 =====
  function renderList() {
    const list = document.getElementById('article-list');
    const emptyState = document.getElementById('empty-state');

    // #loading は初回のみ存在するためnullチェックが必要
    const loadingEl = document.getElementById('loading');
    if (loadingEl) loadingEl.style.display = 'none';

    let articles = Object.entries(allArticles).map(([url, data]) => ({ url, ...data }));

    // タブフィルタ
    if (currentTab === 'pinned') articles = articles.filter(a => a.pinned);
    if (currentTab === 'completed') articles = articles.filter(a => a.completed);
    if (currentTab === 'reading') articles = articles.filter(a => !a.completed && a.progress > 0);

    // 検索フィルタ
    if (searchQuery) {
      articles = articles.filter(a =>
        (a.title || '').toLowerCase().includes(searchQuery) ||
        (a.memo || '').toLowerCase().includes(searchQuery)
      );
    }

    // ソート: ピン留め → 最終訪問順
    articles.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return new Date(b.lastVisited || 0) - new Date(a.lastVisited || 0);
    });

    if (articles.length === 0) {
      list.innerHTML = '';
      emptyState.style.display = 'flex';
      return;
    }

    emptyState.style.display = 'none';
    list.innerHTML = articles.map(a => buildCard(a)).join('');

    // カードクリック → 記事を開く
    list.querySelectorAll('.article-card').forEach(card => {
      card.addEventListener('click', () => {
        const url = card.dataset.url;
        chrome.tabs.create({ url });
      });
    });
  }

  function buildCard(article) {
    const prog = article.progress || 0;
    const hlCount = (article.highlights || []).length;
    const isCompleted = article.completed;
    const isPinned = article.pinned;
    const fillClass = isCompleted ? 'completed' : '';
    const cardClass = [
      'article-card',
      isCompleted ? 'is-completed' : '',
      isPinned ? 'is-pinned' : '',
    ].filter(Boolean).join(' ');

    const badges = [
      isPinned ? '<span class="badge badge-pinned">📌 ピン</span>' : '',
      isCompleted ? '<span class="badge badge-completed">✅ 完了</span>' : '',
    ].filter(Boolean).join('');

    const memo = article.memo
      ? `<div class="card-memo">📝 ${escapeHtml(article.memo)}</div>`
      : '';

    const hlInfo = hlCount > 0
      ? `<div class="card-hl-count">🖊️ ハイライト ${hlCount}件</div>`
      : '';

    return `
      <div class="${cardClass}" data-url="${escapeHtml(article.url)}" role="listitem" tabindex="0" aria-label="${escapeHtml(article.title || '')}">
        <div class="card-header">
          <div class="card-title">${escapeHtml(article.title || article.url)}</div>
          <div class="card-badges">${badges}</div>
        </div>
        <div class="card-progress">
          <div class="card-progress-bar">
            <div class="card-progress-fill ${fillClass}" style="width:${prog}%"></div>
          </div>
          <div class="card-progress-info">
            <span class="card-progress-pct">${prog}%</span>
            <span class="card-last-visited">${formatDate(article.lastVisited)}</span>
          </div>
        </div>
        ${memo}
        ${hlInfo}
      </div>
    `;
  }

  // ===== Utils =====
  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function formatDate(isoStr) {
    if (!isoStr) return '—';
    try {
      const d = new Date(isoStr);
      const now = new Date();
      const diffMs = now - d;
      const diffDays = Math.floor(diffMs / 86400000);
      if (diffDays === 0) return '今日 ' + d.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
      if (diffDays === 1) return '昨日';
      if (diffDays < 7) return `${diffDays}日前`;
      return d.toLocaleDateString('ja-JP', { month: 'short', day: 'numeric' });
    } catch {
      return '';
    }
  }

  // Start
  await init();
})();
