/*
 * Version: 1.0.8
 * Update: SPA画面遷移対応（URL変更のみでのバッジ・連携最適化）
 * Date: 2026-04-14
 */

// インストール時にサイドパネルの動作を設定
chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);
});

// アイコンクリック → サイドパネルを開く
chrome.action.onClicked.addListener((tab) => {
  chrome.sidePanel.open({ windowId: tab.windowId }).catch(console.error);
});

// Brain記事ページを開いたとき、またはSPAでURLが変わったときにバッジ更新
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if ((changeInfo.status === 'complete' || changeInfo.url) && tab.url) {
    if (isBrainArticleUrl(tab.url)) {
      await updateBadge(tabId, tab.url);
    } else {
      chrome.action.setBadgeText({ text: '', tabId });
    }
  }
});

function isBrainArticleUrl(url) {
  return /brain-market\.com\/u\/[^/]+\/a\//.test(url);
}

function normalizeUrl(url) {
  try {
    const u = new URL(url);
    return u.origin + u.pathname;
  } catch {
    return url;
  }
}

async function updateBadge(tabId, url) {
  const key = normalizeUrl(url);
  const result = await chrome.storage.local.get('articles');
  const articles = result.articles || {};
  const article = articles[key];

  if (article) {
    if (article.completed) {
      chrome.action.setBadgeText({ text: '✓', tabId });
      chrome.action.setBadgeBackgroundColor({ color: '#22c55e', tabId });
    } else if (article.progress > 0) {
      chrome.action.setBadgeText({ text: `${article.progress}%`, tabId });
      chrome.action.setBadgeBackgroundColor({ color: '#FF6B35', tabId });
    } else {
      chrome.action.setBadgeText({ text: '', tabId });
    }
  } else {
    chrome.action.setBadgeText({ text: '', tabId });
  }
}
