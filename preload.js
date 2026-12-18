
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('aniBrowser', {
    // Браузер
    navigate: url => ipcRenderer.invoke('browser:navigate', url),
    back: () => ipcRenderer.invoke('browser:back'),
    forward: () => ipcRenderer.invoke('browser:forward'),
    reload: () => ipcRenderer.invoke('browser:reload'),
    home: () => ipcRenderer.invoke('browser:home'),
    getInfo: () => ipcRenderer.invoke('browser:info'),
    getPerformance: () => ipcRenderer.invoke('browser:performance'),

    // Вкладки
    newTab: () => ipcRenderer.invoke('tabs:new'),
    switchTab: id => ipcRenderer.invoke('tabs:switch', id),
    closeTab: id => ipcRenderer.invoke('tabs:close', id),

    // Новая вкладка настроек
    openSettingsTab: () => ipcRenderer.invoke('tabs:settings'),

    // Закладки
    getBookmarks: () => ipcRenderer.invoke('bookmarks:get'),
    addBookmark: item => ipcRenderer.invoke('bookmarks:add', item),
    removeBookmark: url => ipcRenderer.invoke('bookmarks:remove', url),

    // История
    getHistory: () => ipcRenderer.invoke('history:get'),
    clearHistory: () => ipcRenderer.invoke('history:clear'),

    // Настройки
    getSettings: () => ipcRenderer.invoke('settings:get'),
    saveSettings: settings => ipcRenderer.invoke('settings:save', settings),
    resetSettings: () => ipcRenderer.invoke('settings:reset'),

    // Загрузки
    getDownloads: () => ipcRenderer.invoke('downloads:get'),
    openDownload: id => ipcRenderer.invoke('downloads:open', id),
    showDownload: id => ipcRenderer.invoke('downloads:show', id),
    clearDownloads: () => ipcRenderer.invoke('downloads:clear'),

    // Приватность
    clearCache: () => ipcRenderer.invoke('privacy:clear-cache'),
    clearSiteData: () => ipcRenderer.invoke('privacy:clear-site-data'),

    // Обновление истории
    onHistoryUpdated: callback => {
        ipcRenderer.on('history:updated', (_, data) => callback(data));
    },

    // Обновление вкладок
    onTabsUpdated: callback => {
        ipcRenderer.on('tabs:updated', (_, data) => callback(data));
    },

    // Обновление загрузок
    onDownloadsUpdated: callback => {
        ipcRenderer.on('downloads:updated', (_, data) => callback(data));
    }
});
