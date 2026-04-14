/*
 * Version: 1.0.0
 * Update: 設定ページのロジック - エクスポート・インポート・データリセット
 * Date: 2026-04-12
 */

(async function () {
  'use strict';

  // ===== Init =====
  const result = await chrome.storage.local.get('articles');
  const articles = result.articles || {};
  const articleList = Object.values(articles);

  renderStats(articleList);
  bindEvents(articles);

  // ===== 統計表示 =====
  function renderStats(list) {
    document.getElementById('opt-total').textContent = list.length;
    document.getElementById('opt-completed').textContent = list.filter(a => a.completed).length;
    document.getElementById('opt-highlights').textContent =
      list.reduce((sum, a) => sum + ((a.highlights || []).length), 0);

    // 容量計算（概算）
    const bytes = new Blob([JSON.stringify(articles)]).size;
    const kb = (bytes / 1024).toFixed(1);
    document.getElementById('opt-storage').textContent = `${kb} KB`;
  }

  // ===== イベントバインド =====
  function bindEvents(articles) {
    // エクスポート
    document.getElementById('export-btn').addEventListener('click', () => {
      const json = JSON.stringify({ version: '1.0.0', exportedAt: new Date().toISOString(), articles }, null, 2);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const dateStr = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `brain-tracker-backup_${dateStr}.json`;
      a.click();
      URL.revokeObjectURL(url);
    });

    // インポート
    document.getElementById('import-file').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const resultEl = document.getElementById('import-result');

      try {
        const text = await file.text();
        const parsed = JSON.parse(text);

        let importArticles = {};
        if (parsed.articles) {
          importArticles = parsed.articles;
        } else if (typeof parsed === 'object') {
          // 旧形式の場合
          importArticles = parsed;
        } else {
          throw new Error('不正なファイル形式');
        }

        // 既存データとマージ
        const existing = (await chrome.storage.local.get('articles')).articles || {};
        const merged = { ...existing, ...importArticles };
        await chrome.storage.local.set({ articles: merged });

        const count = Object.keys(importArticles).length;
        resultEl.className = 'success';
        resultEl.textContent = `✅ ${count} 件の教材データをインポートしました`;
        resultEl.style.display = 'block';

        // 統計を再描画
        renderStats(Object.values(merged));
      } catch (err) {
        resultEl.className = 'error';
        resultEl.textContent = `❌ インポートエラー: ${err.message}`;
        resultEl.style.display = 'block';
      }
    });

    // データリセット
    document.getElementById('reset-btn').addEventListener('click', async () => {
      const confirmed = confirm('⚠️ すべての学習記録（進捗・メモ・ハイライト）を削除します。\nこの操作は取り消せません。本当によろしいですか？');
      if (!confirmed) return;

      const confirmed2 = confirm('最終確認です。本当にすべてのデータを削除しますか？');
      if (!confirmed2) return;

      await chrome.storage.local.remove('articles');
      renderStats([]);
      alert('✅ すべてのデータを削除しました。');
    });
  }
})();
