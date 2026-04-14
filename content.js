/*
 * Version: 1.0.8
 * Update: 自己修復機能追加（タイトル遅延同期とURL強制上書き）
 * Date: 2026-04-14
 */

(function () {
  'use strict';

  // ===== 定数 =====
  const STORAGE_KEY = 'articles';
  let PAGE_KEY;

  // ===== State =====
  const state = {};

  let panelVisible = true;
  let scrollDebounce = null;
  let saveDebounce = null;
  let ignoreScroll = false;
  let isInitialized = false;

  // ===== 初期化処理 =====
  function initApp() {
    // Brain の記事ページ以外ではパネルを消して終了
    if (!/brain-market\.com\/u\/[^/]+\/a\//.test(location.href)) {
      removeTrackerUI();
      return;
    }

    try {
      const u = new URL(location.href);
      PAGE_KEY = u.origin + u.pathname;
    } catch (_) { PAGE_KEY = location.href; }

    // State リセット
    Object.keys(state).forEach(function(k) { delete state[k]; });
    Object.assign(state, {
      progress: 0,
      pinned: false,
      pinnedScrollY: null,
      memo: '',
      completed: false,
      highlights: [],
      scrollY: 0,
      savedScrollHeight: 0,
      title: document.title || PAGE_KEY,
      url: PAGE_KEY,
      lastVisited: new Date().toISOString(),
    });

    removeTrackerUI(); // 念のため既存UIを消去
    
    console.log('[BrainTracker] Initializing on:', location.href);

    chrome.storage.local.get(STORAGE_KEY, function (result) {
      const stored = (result[STORAGE_KEY] || {})[PAGE_KEY];
      if (stored) {
        Object.assign(state, stored, {
          title: document.title || stored.title || PAGE_KEY,
          url: PAGE_KEY,
          lastVisited: new Date().toISOString(),
        });
      }

      buildPanel();
      
      if (!isInitialized) {
        setupScrollListener();
        setupSelectionListener();
        // サイドパネルからの更新を受信
        chrome.runtime.onMessage.addListener(function (msg, _s, reply) {
          if (msg.type === 'SP_DATA_UPDATED') {
            Object.assign(state, msg.data);
            refreshPanelUI();
            reply({ ok: true });
          }
        });
        isInitialized = true;
      }
      
      restoreHighlights();
      scheduleSave();

      // 前回の続きトースト（5%以上かつ未完了）
      if (stored && stored.scrollY > 100 && !stored.completed) {
        showJumpToast(stored.scrollY, stored.savedScrollHeight || 0, state.progress);
      }

      // ページ内マーカーライン
      if (stored && stored.scrollY > 0) {
        scheduleMarker('last', stored.scrollY, stored.savedScrollHeight || 0);
      }
      if (stored && stored.pinnedScrollY != null && stored.pinned) {
        scheduleMarker('pin', stored.pinnedScrollY, stored.savedScrollHeight || 0);
      }

      console.log('[BrainTracker] Initialized. progress=' + state.progress + '%');
    });
  }

  function removeTrackerUI() {
    const p = document.getElementById('bt-panel'); if (p) p.remove();
    const t = document.getElementById('bt-continue-toast'); if (t) t.remove();
    const m1 = document.getElementById('bt-pin-marker'); if (m1) m1.remove();
    const m2 = document.getElementById('bt-last-read-marker'); if (m2) m2.remove();
    const tt = document.getElementById('bt-sel-tooltip'); if (tt) tt.remove();
    document.querySelectorAll('.bt-mark').forEach(function(el) {
       const pNode = el.parentNode;
       if (pNode) {
         while(el.firstChild) pNode.insertBefore(el.firstChild, el);
         pNode.removeChild(el);
       }
    });
  }

  // SPA対応: URL・タイトルの変更監視
  let currentHref = location.href;
  setInterval(function () {
    if (location.href !== currentHref) {
      currentHref = location.href;
      initApp();
    } else if (isInitialized) {
      const t = document.title;
      // Reactによる遅延タイトル更新を検知して自己修復する
      if (t && t.length > 5 && t !== state.title && t !== "Brain") {
        state.title = t;
        scheduleSave();
      }
    }
  }, 500);

  // 初回起動
  initApp();

  // ===== ストレージ =====
  function scheduleSave() {
    clearTimeout(saveDebounce);
    saveDebounce = setTimeout(function () {
      chrome.storage.local.get(STORAGE_KEY, function (result) {
        const all = result[STORAGE_KEY] || {};
        all[PAGE_KEY] = Object.assign({}, state);
        chrome.storage.local.set({ [STORAGE_KEY]: all });
      });
    }, 500);
  }

  // ===== スクロール追跡 =====
  function setupScrollListener() {
    window.addEventListener('scroll', function () {
      clearTimeout(scrollDebounce);
      scrollDebounce = setTimeout(function () {
        updateProgress();
        if (!ignoreScroll) {
          state.scrollY = Math.round(window.scrollY);
          state.savedScrollHeight = document.documentElement.scrollHeight;
          scheduleSave();
        }
      }, 200);
    }, { passive: true });
    updateProgress();
  }

  function updateProgress() {
    const scrollTop = window.scrollY;
    const docH = document.documentElement.scrollHeight - window.innerHeight;
    const pct = docH > 0 ? Math.round((scrollTop / docH) * 100) : 0;
    const newPct = Math.max(pct, state.progress);
    if (newPct !== state.progress) {
      state.progress = newPct;
      refreshProgressUI();
      scheduleSave();
    }
  }

  // ===== ジャンプ =====
  function showJumpToast(savedY, savedH, progress) {
    var doShow = function () {
      setTimeout(function () {
        if (document.getElementById('bt-continue-toast')) return;
        var toast = document.createElement('div');
        toast.id = 'bt-continue-toast';
        toast.innerHTML =
          '<div id="bt-toast-inner">' +
          '<span id="bt-toast-msg">📖 前回 <strong>' + progress + '%</strong> まで読みました</span>' +
          '<button id="bt-jump-btn">続きへジャンプ ↓</button>' +
          '<button id="bt-toast-close">✕</button>' +
          '</div>';
        document.body.appendChild(toast);
        requestAnimationFrame(function () {
          requestAnimationFrame(function () { toast.classList.add('bt-toast-visible'); });
        });
        document.getElementById('bt-jump-btn').addEventListener('click', function () {
          doJump(savedY, savedH);
          dismissToast();
        });
        document.getElementById('bt-toast-close').addEventListener('click', dismissToast);
        setTimeout(dismissToast, 12000);
      }, 700);
    };
    if (document.readyState === 'complete') {
      doShow();
    } else {
      window.addEventListener('load', doShow, { once: true });
    }
  }

  function doJump(savedY, savedH) {
    var currentH = document.documentElement.scrollHeight;
    var targetY = savedY;
    if (savedH > 0 && currentH !== savedH) {
      targetY = Math.round(savedY * currentH / savedH);
    }
    targetY = Math.min(targetY, currentH - window.innerHeight);
    ignoreScroll = true;
    window.scrollTo({ top: targetY, behavior: 'smooth' });
    setTimeout(function () { ignoreScroll = false; }, 1500);
  }

  function dismissToast() {
    var t = document.getElementById('bt-continue-toast');
    if (!t) return;
    t.classList.remove('bt-toast-visible');
    setTimeout(function () { t.remove(); }, 350);
  }

  // ===== マーカーライン =====
  function scheduleMarker(type, savedY, savedH) {
    var doInject = function () {
      setTimeout(function () {
        injectMarkerLine(type, savedY, savedH);
      }, 900);
    };
    if (document.readyState === 'complete') {
      doInject();
    } else {
      window.addEventListener('load', doInject, { once: true });
    }
  }

  function injectMarkerLine(type, savedY, savedH) {
    var id = type === 'pin' ? 'bt-pin-marker' : 'bt-last-read-marker';
    var old = document.getElementById(id);
    if (old) old.remove();

    var currentH = document.documentElement.scrollHeight;
    var targetY = savedY;
    if (savedH > 0 && currentH !== savedH) {
      targetY = Math.round(savedY * currentH / savedH);
    }

    var el = document.createElement('div');
    el.id = id;
    var label = type === 'pin' ? '📌 ピン留め位置' : '📖 前回はここまで';
    el.innerHTML = '<span class="bt-marker-label">' + label + '</span>';
    document.body.appendChild(el);

    function updatePos() {
      var offset = targetY - window.scrollY;
      if (offset >= -4 && offset <= window.innerHeight + 4) {
        el.style.top = Math.max(0, offset) + 'px';
        el.style.opacity = '1';
      } else {
        el.style.opacity = '0';
      }
    }
    window.addEventListener('scroll', updatePos, { passive: true });
    updatePos();
  }

  // ===== パネル構築 =====
  function buildPanel() {
    var panel = document.createElement('div');
    panel.id = 'bt-panel';
    panel.innerHTML =
      '<div id="bt-header">' +
      '  <span id="bt-logo">🧠 Brain Tracker</span>' +
      '  <button id="bt-toggle-btn" title="折りたたむ">−</button>' +
      '</div>' +
      '<div id="bt-body">' +
      '  <div class="bt-section">' +
      '    <div class="bt-section-label">📊 読了進捗</div>' +
      '    <div id="bt-prog-row">' +
      '      <div id="bt-prog-bar"><div id="bt-prog-fill"></div></div>' +
      '      <span id="bt-prog-val">0%</span>' +
      '    </div>' +
      '    <input type="range" id="bt-slider" min="0" max="100" value="0">' +
      '  </div>' +
      '  <div class="bt-section bt-actions-row">' +
      '    <button class="bt-btn" id="bt-pin-btn">📍 <span>ピン留め</span></button>' +
      '    <button class="bt-btn" id="bt-done-btn">✅ <span>完了にする</span></button>' +
      '  </div>' +
      '  <div class="bt-section">' +
      '    <div class="bt-section-label">📝 一言メモ</div>' +
      '    <textarea id="bt-memo" placeholder="メモを入力..."></textarea>' +
      '    <div id="bt-memo-ok" style="display:none;color:#22c55e;font-size:10px;text-align:right">保存済み ✓</div>' +
      '  </div>' +
      '  <div class="bt-section">' +
      '    <div class="bt-section-label">🖊️ マーカー <span id="bt-hl-count">(0件)</span></div>' +
      '    <div id="bt-hl-list"><p style="color:#555568;font-size:11px;font-style:italic">テキストを選択してマーカーを追加</p></div>' +
      '  </div>' +
      '  <div id="bt-footer">最終訪問: ' + fmtDate(state.lastVisited) + '</div>' +
      '</div>';
    document.body.appendChild(panel);
    bindPanelEvents(panel);
    refreshProgressUI();
    refreshHighlightList();
    // メモの初期値
    panel.querySelector('#bt-memo').value = state.memo || '';
    // ピン・完了の初期状態
    syncPinBtn();
    syncDoneBtn();
  }

  function bindPanelEvents(panel) {
    // 折りたたみ
    panel.querySelector('#bt-toggle-btn').addEventListener('click', function () {
      panelVisible = !panelVisible;
      panel.querySelector('#bt-body').style.display = panelVisible ? '' : 'none';
      panel.querySelector('#bt-toggle-btn').textContent = panelVisible ? '−' : '+';
      panel.classList.toggle('collapsed', !panelVisible);
    });

    // スライダー
    panel.querySelector('#bt-slider').addEventListener('input', function (e) {
      state.progress = parseInt(e.target.value, 10);
      refreshProgressUI();
      scheduleSave();
    });

    // ピン留め
    panel.querySelector('#bt-pin-btn').addEventListener('click', function () {
      state.pinned = !state.pinned;
      if (state.pinned) {
        state.pinnedScrollY = Math.round(window.scrollY);
        state.savedScrollHeight = document.documentElement.scrollHeight;
        injectMarkerLine('pin', state.pinnedScrollY, state.savedScrollHeight);
      } else {
        state.pinnedScrollY = null;
        var pm = document.getElementById('bt-pin-marker');
        if (pm) pm.remove();
      }
      syncPinBtn();
      scheduleSave();
      console.log('[BrainTracker] Pin toggled:', state.pinned);
    });

    // 完了
    panel.querySelector('#bt-done-btn').addEventListener('click', function () {
      state.completed = !state.completed;
      if (state.completed && state.progress < 100) {
        state.progress = 100;
        refreshProgressUI();
      }
      syncDoneBtn();
      scheduleSave();
      console.log('[BrainTracker] Completed toggled:', state.completed);
    });

    // メモ
    var memoEl = panel.querySelector('#bt-memo');
    var memoOk = panel.querySelector('#bt-memo-ok');
    var memoTimer = null;
    memoEl.addEventListener('input', function () {
      state.memo = memoEl.value;
      memoOk.style.display = 'none';
      clearTimeout(memoTimer);
      memoTimer = setTimeout(function () {
        scheduleSave();
        memoOk.style.display = 'block';
        setTimeout(function () { memoOk.style.display = 'none'; }, 2000);
      }, 600);
    });
  }

  function refreshPanelUI() {
    refreshProgressUI();
    refreshHighlightList();
    var memo = document.getElementById('bt-memo');
    if (memo) memo.value = state.memo || '';
    syncPinBtn();
    syncDoneBtn();
  }

  function refreshProgressUI() {
    var fill = document.getElementById('bt-prog-fill');
    var val = document.getElementById('bt-prog-val');
    var slider = document.getElementById('bt-slider');
    var pct = state.progress;
    if (fill) {
      fill.style.width = pct + '%';
      fill.style.background = pct === 100
        ? 'linear-gradient(90deg,#22c55e,#16a34a)'
        : pct >= 50
          ? 'linear-gradient(90deg,#FFD166,#FF6B35)'
          : 'linear-gradient(90deg,#FF6B35,#ef4444)';
    }
    if (val) val.textContent = pct + '%';
    if (slider && document.activeElement !== slider) slider.value = pct;
  }

  function syncPinBtn() {
    var btn = document.getElementById('bt-pin-btn');
    if (!btn) return;
    btn.classList.toggle('active', !!state.pinned);
    btn.innerHTML = (state.pinned ? '📌' : '📍') + ' <span>' + (state.pinned ? 'ピン済み' : 'ピン留め') + '</span>';
  }

  function syncDoneBtn() {
    var btn = document.getElementById('bt-done-btn');
    if (!btn) return;
    btn.classList.toggle('completed', !!state.completed);
    btn.innerHTML = '✅ <span>' + (state.completed ? '完了済み' : '完了にする') + '</span>';
  }

  // ===== テキスト選択 =====
  function setupSelectionListener() {
    document.addEventListener('mouseup', function (e) {
      var panel = document.getElementById('bt-panel');
      var tooltip = document.getElementById('bt-sel-tooltip');
      if (panel && panel.contains(e.target)) return;
      if (tooltip && tooltip.contains(e.target)) return;

      var sel = window.getSelection();
      if (!sel || sel.isCollapsed) { removeTooltip(); return; }
      var text = sel.toString().trim();
      if (text.length < 2) { removeTooltip(); return; }

      var range = sel.getRangeAt(0);
      var savedRange = range.cloneRange(); // クリック前に保存
      var rect = range.getBoundingClientRect();
      showSelTooltip(rect, text, savedRange);
    });
  }

  function showSelTooltip(rect, text, savedRange) {
    removeTooltip();
    var tt = document.createElement('div');
    tt.id = 'bt-sel-tooltip';
    var x = Math.min(rect.left + rect.width / 2, window.innerWidth - 230);
    var y = Math.max(rect.top - 58 + window.scrollY, window.scrollY + 10);
    // fixed 位置で表示
    tt.style.left = Math.max(10, rect.left + rect.width / 2 - 115) + 'px';
    tt.style.top = Math.max(10, rect.top - 58) + 'px';
    tt.innerHTML =
      '<div class="bt-tt-btns">' +
      '  <button class="bt-sel-btn" id="bt-tt-hl">🖊️ ハイライト</button>' +
      '  <button class="bt-sel-btn" id="bt-tt-pin">📌 ピン</button>' +
      '  <button class="bt-sel-btn" id="bt-tt-memo">📝 メモ</button>' +
      '</div>' +
      '<div id="bt-tt-memo-area" style="display:none">' +
      '  <textarea id="bt-tt-memo-txt" placeholder="メモを入力... (Enterで保存)" rows="2"></textarea>' +
      '  <div class="bt-tt-memo-btns">' +
      '    <button id="bt-tt-memo-save">保存</button>' +
      '    <button id="bt-tt-memo-cancel">キャンセル</button>' +
      '  </div>' +
      '</div>';
    document.body.appendChild(tt);
    (void x); (void y); // suppress lint

    tt.querySelector('#bt-tt-hl').addEventListener('click', function () {
      insertMarker('highlight', text, '', savedRange);
      removeTooltip();
    });
    tt.querySelector('#bt-tt-pin').addEventListener('click', function () {
      insertMarker('pin', text, '', savedRange);
      removeTooltip();
    });
    tt.querySelector('#bt-tt-memo').addEventListener('click', function () {
      tt.querySelector('.bt-tt-btns').style.display = 'none';
      tt.querySelector('#bt-tt-memo-area').style.display = 'block';
      tt.querySelector('#bt-tt-memo-txt').focus();
    });
    tt.querySelector('#bt-tt-memo-save').addEventListener('click', function () {
      var note = tt.querySelector('#bt-tt-memo-txt').value.trim();
      insertMarker('memo', text, note, savedRange);
      removeTooltip();
    });
    tt.querySelector('#bt-tt-memo-cancel').addEventListener('click', removeTooltip);
    tt.querySelector('#bt-tt-memo-txt').addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        var note = e.target.value.trim();
        insertMarker('memo', text, note, savedRange);
        removeTooltip();
      }
    });

    setTimeout(function () {
      document.addEventListener('mousedown', function outsideClick(e) {
        var tt2 = document.getElementById('bt-sel-tooltip');
        if (tt2 && !tt2.contains(e.target)) {
          removeTooltip();
          document.removeEventListener('mousedown', outsideClick);
        }
      });
    }, 150);
  }

  function removeTooltip() {
    var tt = document.getElementById('bt-sel-tooltip');
    if (tt) tt.remove();
  }

  // ===== マーカー挿入 =====
  function makeUid() {
    return Math.random().toString(36).slice(2, 11);
  }

  function insertMarker(type, text, note, savedRange) {
    var id = makeUid();
    var mark = document.createElement('mark');
    mark.className = 'bt-mark bt-mark-' + type;
    mark.dataset.markId = id;
    var titleMap = { highlight: 'ダブルクリックで削除', pin: '📌 ピン (ダブルクリックで削除)', memo: '📝 ' + (note || 'メモ') };
    mark.title = titleMap[type] || '';
    mark.addEventListener('dblclick', function () { removeMarker(id); });
    if (type === 'memo') {
      mark.addEventListener('click', function (e) { showMemoPopup(e.currentTarget, id); });
    }

    var ok = false;
    // 方法1: surroundContents（単一ノード内選択）
    try {
      var clone = savedRange.cloneRange();
      clone.surroundContents(mark);
      ok = true;
    } catch (_) {}

    if (!ok) {
      // 方法2: extractContents（複数ノードまたぎ）
      try {
        var frag = savedRange.extractContents();
        mark.appendChild(frag);
        savedRange.insertNode(mark);
        ok = true;
      } catch (e2) {
        console.warn('[BrainTracker] マーカー挿入失敗:', e2);
        return;
      }
    }

    state.highlights = state.highlights || [];
    state.highlights.push({
      id: id, text: text, type: type, note: note || '',
      scrollY: Math.round(window.scrollY), createdAt: new Date().toISOString(),
    });
    window.getSelection() && window.getSelection().removeAllRanges();
    refreshHighlightList();
    scheduleSave();
    console.log('[BrainTracker] Marker added:', type, text.slice(0, 30));
  }

  function removeMarker(id) {
    var el = document.querySelector('mark.bt-mark[data-mark-id="' + id + '"]');
    if (el) {
      var p = el.parentNode;
      while (el.firstChild) p.insertBefore(el.firstChild, el);
      p.removeChild(el);
    }
    state.highlights = (state.highlights || []).filter(function (h) { return h.id !== id; });
    refreshHighlightList();
    scheduleSave();
  }

  function showMemoPopup(el, id) {
    var existing = document.getElementById('bt-memo-popup');
    if (existing) { existing.remove(); return; }
    var h = (state.highlights || []).find(function (x) { return x.id === id; });
    if (!h) return;
    var popup = document.createElement('div');
    popup.id = 'bt-memo-popup';
    popup.textContent = h.note || '（メモなし）';
    var rect = el.getBoundingClientRect();
    popup.style.top = (rect.bottom + 4) + 'px';
    popup.style.left = Math.min(rect.left, window.innerWidth - 250) + 'px';
    document.body.appendChild(popup);
    setTimeout(function () {
      document.addEventListener('click', function rm() {
        popup.remove();
        document.removeEventListener('click', rm);
      });
    }, 100);
  }

  function restoreHighlights() {
    var list = state.highlights || [];
    list.forEach(function (h) {
      if (!h.text) return;
      if (document.querySelector('mark.bt-mark[data-mark-id="' + h.id + '"]')) return;
      applyMarkToDOM(h);
    });
  }

  function applyMarkToDOM(h) {
    var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        var p = node.parentElement;
        if (!p) return NodeFilter.FILTER_REJECT;
        if (['SCRIPT', 'STYLE', 'MARK', 'NOSCRIPT'].indexOf(p.tagName) !== -1) return NodeFilter.FILTER_REJECT;
        if (p.closest('#bt-panel') || p.closest('#bt-sel-tooltip')) return NodeFilter.FILTER_REJECT;
        return node.textContent.indexOf(h.text) !== -1 ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      }
    });
    var node = walker.nextNode();
    if (!node) return;
    var idx = node.textContent.indexOf(h.text);
    if (idx === -1) return;
    var range = document.createRange();
    range.setStart(node, idx);
    range.setEnd(node, idx + h.text.length);
    try {
      var mark = document.createElement('mark');
      mark.className = 'bt-mark bt-mark-' + (h.type || 'highlight');
      mark.dataset.markId = h.id;
      if (h.type === 'memo' && h.note) mark.title = '📝 ' + h.note;
      if (h.type === 'pin') mark.title = '📌 ピン';
      if (h.type === 'highlight') mark.title = 'ダブルクリックで削除';
      mark.addEventListener('dblclick', function () { removeMarker(h.id); });
      if (h.type === 'memo') {
        mark.addEventListener('click', function (e) { showMemoPopup(e.currentTarget, h.id); });
      }
      range.surroundContents(mark);
    } catch (_) {}
  }

  function refreshHighlightList() {
    var list = document.getElementById('bt-hl-list');
    var count = document.getElementById('bt-hl-count');
    if (!list) return;
    var items = state.highlights || [];
    if (count) count.textContent = '(' + items.length + '件)';
    if (items.length === 0) {
      list.innerHTML = '<p style="color:#555568;font-size:11px;font-style:italic">テキストを選択してマーカーを追加</p>';
      return;
    }
    var icons = { highlight: '🖊️', pin: '📌', memo: '📝' };
    list.innerHTML = items.map(function (h) {
      return '<div class="bt-hl-item bt-hl-' + (h.type || 'highlight') + '" data-id="' + h.id + '">' +
        '<div class="bt-hl-type">' + (icons[h.type] || '🖊️') + '</div>' +
        '<div class="bt-hl-body">' +
        '  <div class="bt-hl-text">"' + esc(h.text.length > 55 ? h.text.slice(0, 55) + '…' : h.text) + '"</div>' +
        '  <input class="bt-hl-note" type="text" placeholder="メモ..." value="' + esc(h.note || '') + '" data-id="' + h.id + '">' +
        '</div>' +
        '<button class="bt-hl-del" data-id="' + h.id + '">✕</button>' +
        '</div>';
    }).join('');
    list.querySelectorAll('.bt-hl-note').forEach(function (inp) {
      inp.addEventListener('input', function () {
        var h = (state.highlights || []).find(function (x) { return x.id === inp.dataset.id; });
        if (h) { h.note = inp.value; scheduleSave(); }
      });
    });
    list.querySelectorAll('.bt-hl-del').forEach(function (btn) {
      btn.addEventListener('click', function () { removeMarker(btn.dataset.id); });
    });
  }

  // ===== ユーティリティ =====
  function esc(str) {
    return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function fmtDate(iso) {
    if (!iso) return '—';
    try {
      return new Date(iso).toLocaleString('ja-JP', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch (_) { return iso; }
  }

})();
