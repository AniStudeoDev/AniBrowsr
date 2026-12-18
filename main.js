
const {
    app,
    BrowserWindow,
    WebContentsView,
    ipcMain,
    shell,
    session
} = require('electron');

const path = require('path');
const fs = require('fs');

let win;
let tabs = [];
let activeTabId = null;
let nextId = 1;

let bookmarks = [];
let history = [];
let downloads = [];
let settings = {};

const SETTINGS_DEFAULTS = {
    theme: 'light',
    accentColor: '#b7a3c8',
    fontSize: 14,
    animations: true,
    searchEngine: 'Google',
    homePage: 'https://www.google.com',
    startup: 'home',
    downloadPath: app.getPath('downloads'),
    trackerProtection: false,
    density: 'comfortable',
    shape: 'normal',
    wallpaper: '',
    showMascot: true,
    sounds: true,
    wallpaperPreset: 'none'
};

const searchEngines = {
    Google: 'https://www.google.com/search?q=',
    Bing: 'https://www.bing.com/search?q=',
    DuckDuckGo: 'https://duckduckgo.com/?q=',
    Yahoo: 'https://search.yahoo.com/search?p=',
    Ecosia: 'https://www.ecosia.org/search?q=',
    Yandex: 'https://yandex.com/search/?text=',
    Brave: 'https://search.brave.com/search?q=',
    Startpage: 'https://www.startpage.com/sp/search?query=',
    Qwant: 'https://www.qwant.com/?q=',
    Mojeek: 'https://www.mojeek.com/search?q=',
    Wikipedia: 'https://ru.wikipedia.org/w/index.php?search=',
    YouTube: 'https://www.youtube.com/results?search_query=',
    AniSearch: 'https://duckduckgo.com/?q='
};

const dataPath = () => app.getPath('userData');

const bookmarksPath = () => path.join(dataPath(), 'bookmarks.json');
const historyPath = () => path.join(dataPath(), 'history.json');
const settingsPath = () => path.join(dataPath(), 'settings.json');
const downloadsPath = () => path.join(dataPath(), 'downloads.json');
const sessionPath = () => path.join(dataPath(), 'browser-session.json');

function readJSON(file, fallback) {
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
        return fallback;
    }
}

function writeJSON(file, data) {
    try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify(data, null, 2));
    } catch (error) {
        console.error('Ошибка сохранения:', error.message);
    }
}

function loadData() {
    bookmarks = readJSON(bookmarksPath(), []);
    history = readJSON(historyPath(), []);
    downloads = readJSON(downloadsPath(), []);

    settings = {
        ...SETTINGS_DEFAULTS,
        ...readJSON(settingsPath(), {})
    };

    saveSettings();
}

function saveBookmarks() {
    writeJSON(bookmarksPath(), bookmarks);
}

function saveHistory() {
    writeJSON(historyPath(), history);
}

function saveSettings() {
    writeJSON(settingsPath(), settings);
}

function saveDownloads() {
    writeJSON(downloadsPath(), downloads);
}

// СОХРАНЕНИЕ СЕССИИ

function saveSession() {
    const savedTabs = tabs.map(tab => ({
        url: tab.isSettings ? 'ani://settings' : tab.view.webContents.getURL(),
        isHome: tab.isHome,
        isSettings: Boolean(tab.isSettings)
    }));

    writeJSON(sessionPath(), {
        tabs: savedTabs,
        activeIndex: Math.max(
            0,
            tabs.findIndex(tab => tab.id === activeTabId)
        )
    });
}

function restoreSession() {
    const saved = readJSON(sessionPath(), null);

    if (
        settings.startup !== 'last' ||
        !saved ||
        !Array.isArray(saved.tabs) ||
        saved.tabs.length === 0
    ) {
        const id = createTab();
        if (settings.startup === 'custom' && /^https?:\/\//i.test(settings.homePage || '')) {
            navigate(settings.homePage);
        }
        return;
    }

    const validTabs = saved.tabs.filter(item =>
        item &&
        typeof item === 'object' &&
        (item.isHome || item.isSettings || (
            typeof item.url === 'string' &&
            /^https?:\/\//i.test(item.url)
        ))
    );

    if (validTabs.length === 0) {
        createTab();
        return;
    }

    validTabs.forEach(item => {
        const id = item.isSettings ? createSettingsTab() : createTab();
        const tab = getTab(id);

        if (!tab) return;

        if (!item.isHome && !item.isSettings && item.url) {
            tab.isHome = false;
            tab.view.webContents.loadURL(item.url).catch(error => {
                console.error('Ошибка восстановления вкладки:', error.message);
            });
        }
    });

    const activeIndex = Math.min(
        Math.max(0, Number(saved.activeIndex) || 0),
        tabs.length - 1
    );

    switchTab(tabs[activeIndex].id);
    sendTabs();
}

function getTab(id) {
    return tabs.find(tab => tab.id === id);
}

function getActiveTab() {
    return getTab(activeTabId);
}

function sendTabs() {
    if (!win || win.isDestroyed()) return;

    win.webContents.send('tabs:updated', {
        tabs: tabs.map(tab => ({
            id: tab.id,
            url: tab.isSettings ? 'ani://settings' : tab.view.webContents.getURL(),
            title: tab.isSettings
                ? 'Настройки'
                : (tab.view.webContents.getTitle() || 'Новая вкладка'),
            isHome: tab.isHome,
            isSettings: Boolean(tab.isSettings)
        })),
        activeTabId
    });
}

function updateBounds() {
    const tab = getActiveTab();
    if (!win || !tab) return;

    const [width, height] = win.getContentSize();

    tab.view.setBounds({
        x: 0,
        y: 185,
        width,
        height: (tab.isHome || tab.isSettings)
            ? 0
            : Math.max(0, height - 185)
    });
}

function sendDownloads() {
    if (!win || win.isDestroyed()) return;

    win.webContents.send('downloads:updated', downloads);
}

function setupDownloads() {
    const browserSession = session.fromPartition('persist:anibrowsr');

    if (browserSession.__aniDownloadsReady) return;
    browserSession.__aniDownloadsReady = true;

    browserSession.on('will-download', (_, item) => {
        const id = Date.now() + Math.random();

        const record = {
            id,
            filename: item.getFilename(),
            url: item.getURL(),
            path: '',
            state: 'progressing',
            receivedBytes: 0,
            totalBytes: item.getTotalBytes(),
            date: new Date().toISOString()
        };

        const downloadDirectory = settings.downloadPath ||
            app.getPath('downloads');

        try {
            fs.mkdirSync(downloadDirectory, { recursive: true });
            item.setSavePath(path.join(downloadDirectory, item.getFilename()));
        } catch (error) {
            console.error('Ошибка выбора папки:', error.message);
        }

        downloads.unshift(record);
        saveDownloads();
        sendDownloads();

        item.on('updated', () => {
            record.receivedBytes = item.getReceivedBytes();
            record.totalBytes = item.getTotalBytes();

            if (item.isPaused()) {
                record.state = 'paused';
            }

            saveDownloads();
            sendDownloads();
        });

        item.once('done', (_, state) => {
            record.state = state;
            record.path = item.getSavePath();
            record.receivedBytes = item.getReceivedBytes();
            record.totalBytes = item.getTotalBytes();

            saveDownloads();
            sendDownloads();
        });
    });
}


function setupTrackerProtection() {
    const browserSession = session.fromPartition('persist:anibrowsr');
    const blockedHosts = [
        'doubleclick.net', 'googlesyndication.com', 'adservice.google.com',
        'ads-twitter.com', 'adsafeprotected.com', 'adnxs.com',
        'scorecardresearch.com', 'hotjar.com', 'segment.io',
        'connect.facebook.net'
    ];

    browserSession.webRequest.onBeforeRequest((details, callback) => {
        if (!settings.trackerProtection) {
            callback({ cancel: false });
            return;
        }
        let hostname = '';
        try { hostname = new URL(details.url).hostname.toLowerCase(); } catch {}
        const blocked = blockedHosts.some(host => hostname === host || hostname.endsWith('.' + host));
        callback({ cancel: blocked });
    });
}

// ГОРЯЧИЕ КЛАВИШИ

function handleKeyboardInput(event, input) {
    const key = String(input.key || '').toLowerCase();
    const ctrl = input.control || input.meta;
    const shift = input.shift;
    const alt = input.alt;

    if (ctrl && !shift && key === 't') {
        event.preventDefault();
        createTab();
        return;
    }

    if (ctrl && !shift && key === 'w') {
        event.preventDefault();

        if (activeTabId !== null) {
            closeTab(activeTabId);
        }

        return;
    }

    if (ctrl && !shift && key === 'l') {
        event.preventDefault();

        if (win && !win.isDestroyed()) {
            win.webContents.focus();

            win.webContents.executeJavaScript(`
                (() => {
                    const address =
                        document.querySelector(
                            '#addressInput, #address, #urlInput, input[type="url"]'
                        ) ||
                        document.querySelector('input');

                    if (address) {
                        address.focus();
                        address.select();
                    }
                })();
            `).catch(() => {});
        }

        return;
    }

    if (
        (ctrl && key === 'r') ||
        key === 'f5'
    ) {
        event.preventDefault();
        getActiveTab()?.view.webContents.reload();
        return;
    }

    if (alt && key === 'arrowleft') {
        event.preventDefault();

        const tab = getActiveTab();

        if (tab?.view.webContents.canGoBack()) {
            tab.view.webContents.goBack();
        }

        return;
    }

    if (alt && key === 'arrowright') {
        event.preventDefault();

        const tab = getActiveTab();

        if (tab?.view.webContents.canGoForward()) {
            tab.view.webContents.goForward();
        }
    }
}

function setupKeyboardShortcuts(webContents) {
    webContents.on('before-input-event', handleKeyboardInput);
}

// СОЗДАНИЕ ВКЛАДОК

function createTab(options = {}) {
    const id = nextId++;

    const view = new WebContentsView({
        webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            partition: 'persist:anibrowsr'
        }
    });

    const tab = {
        id,
        view,
        isHome: options.isSettings ? false : true,
        isSettings: Boolean(options.isSettings)
    };

    tabs.push(tab);

    setupKeyboardShortcuts(view.webContents);

    view.webContents.setWindowOpenHandler(({ url }) => {
        createTab();
        navigate(url);
        return { action: 'deny' };
    });

    const update = () => {
        if (activeTabId === id) sendTabs();
    };

    view.webContents.on('page-title-updated', update);

    view.webContents.on('did-navigate', (_, url) => {
        const title = view.webContents.getTitle() || url;

        if (url.startsWith('http')) {
            history.unshift({
                title,
                url,
                date: new Date().toISOString()
            });

            history = history.slice(0, 1000);
            saveHistory();

            if (win && !win.isDestroyed()) {
                win.webContents.send('history:updated', history);
            }
        }

        update();
        saveSession();
    });

    view.webContents.on('did-navigate-in-page', () => {
        update();
        saveSession();
    });

    view.webContents.on('did-stop-loading', update);

    switchTab(id);
    saveSession();

    return id;
}

function createSettingsTab() {
    const existing = tabs.find(tab => tab.isSettings);

    if (existing) {
        switchTab(existing.id);
        return existing.id;
    }

    return createTab({ isSettings: true });
}

function switchTab(id) {
    const tab = getTab(id);
    if (!tab || !win) return;

    const previous = getActiveTab();

    if (previous) {
        win.contentView.removeChildView(previous.view);
    }

    activeTabId = id;
    win.contentView.addChildView(tab.view);

    updateBounds();
    sendTabs();
    saveSession();
}

function normalizeAddress(value) {
    value = String(value).trim();

    if (/^https?:\/\//i.test(value)) return value;

    if (/^[\w.-]+\.[a-z]{2,}(:\d+)?(\/.*)?$/i.test(value)) {
        return 'https://' + value;
    }

    const engine = searchEngines[settings.searchEngine] ||
        searchEngines.Google;

    return engine + encodeURIComponent(value);
}

async function navigate(value) {
    const tab = getActiveTab();
    if (!tab) return;

    const url = normalizeAddress(value);

    tab.isHome = false;
    tab.isSettings = false;

    updateBounds();
    sendTabs();
    saveSession();

    try {
        await tab.view.webContents.loadURL(url);
    } catch (error) {
        console.error('Ошибка загрузки:', error.message);
    }

    sendTabs();
}

function closeTab(id) {
    const index = tabs.findIndex(tab => tab.id === id);
    if (index === -1) return;

    const tab = tabs[index];

    if (tabs.length === 1) {
        tab.view.webContents.stop();
        tab.view.webContents.loadURL('about:blank').catch(() => {});
        tab.isHome = true;
        tab.isSettings = false;

        switchTab(id);
        sendTabs();
        saveSession();
        return;
    }

    const wasActive = activeTabId === id;

    if (wasActive) {
        win.contentView.removeChildView(tab.view);
    }

    tabs.splice(index, 1);
    tab.view.webContents.destroy();

    if (wasActive) {
        const nextTab = tabs[Math.min(index, tabs.length - 1)];
        switchTab(nextTab.id);
    } else {
        sendTabs();
        saveSession();
    }
}

// ВКЛАДКИ И БРАУЗЕР

ipcMain.handle('tabs:new', () => createTab());
ipcMain.handle('tabs:switch', (_, id) => switchTab(id));
ipcMain.handle('tabs:close', (_, id) => closeTab(id));
ipcMain.handle('tabs:settings', () => createSettingsTab());

ipcMain.handle('browser:navigate', (_, value) => navigate(value));

ipcMain.handle('browser:back', () => {
    const tab = getActiveTab();

    if (tab?.view.webContents.canGoBack()) {
        tab.view.webContents.goBack();
    }
});

ipcMain.handle('browser:forward', () => {
    const tab = getActiveTab();

    if (tab?.view.webContents.canGoForward()) {
        tab.view.webContents.goForward();
    }
});

ipcMain.handle('browser:reload', () => {
    getActiveTab()?.view.webContents.reload();
});

ipcMain.handle('browser:home', async () => {
    const tab = getActiveTab();
    if (!tab) return;

    const homeUrl = settings.homePage || 'https://www.google.com';
    tab.isHome = false;
    tab.isSettings = false;
    updateBounds();
    sendTabs();
    try {
        await tab.view.webContents.loadURL(homeUrl);
    } catch (error) {
        console.error('Ошибка открытия домашней страницы:', error.message);
    }
    saveSession();
});

// ЗАКЛАДКИ

ipcMain.handle('bookmarks:get', () => bookmarks);

ipcMain.handle('bookmarks:add', (_, item) => {
    if (
        !item ||
        typeof item.url !== 'string' ||
        !/^https?:\/\//i.test(item.url)
    ) {
        return bookmarks;
    }

    if (!bookmarks.some(bookmark => bookmark.url === item.url)) {
        bookmarks.push({
            title: String(item.title || item.url).slice(0, 200),
            url: item.url
        });

        saveBookmarks();
    }

    return bookmarks;
});

ipcMain.handle('bookmarks:remove', (_, url) => {
    bookmarks = bookmarks.filter(item => item.url !== url);
    saveBookmarks();
    return bookmarks;
});

// ИСТОРИЯ

ipcMain.handle('history:get', () => history);

ipcMain.handle('history:clear', () => {
    history = [];
    saveHistory();
    return history;
});

// НАСТРОЙКИ

ipcMain.handle('settings:get', () => settings);

ipcMain.handle('settings:save', (_, newSettings) => {
    if (!newSettings || typeof newSettings !== 'object') {
        return settings;
    }

    const allowedKeys = [
        'theme',
        'accentColor',
        'fontSize',
        'animations',
        'searchEngine',
        'homePage',
        'startup',
        'downloadPath',
        'trackerProtection',
        'density',
        'shape',
        'wallpaper',
        'showMascot',
        'sounds',
        'wallpaperPreset'
    ];

    for (const key of allowedKeys) {
        if (newSettings[key] === undefined) continue;

        const value = newSettings[key];

        if (
            key === 'theme' &&
            ["light", "dark", "pink", "sakura", "midnight", "ocean", "mint", "lavender", "amoled", "coffee", "cyber", "peach", "forest", "rose", "sunset", "aurora", "neon", "ice", "cherry", "sky", "plum", "sand", "sakura2", "hologram", "mono"].includes(value)
        ) {
            settings.theme = value;
        }

        if (
            key === 'accentColor' &&
            typeof value === 'string' &&
            /^#[0-9a-f]{6}$/i.test(value)
        ) {
            settings.accentColor = value;
        }

        if (
            key === 'fontSize' &&
            Number.isInteger(value) &&
            value >= 10 &&
            value <= 24
        ) {
            settings.fontSize = value;
        }

        if (key === 'animations' && typeof value === 'boolean') {
            settings.animations = value;
        }

        if (key === 'trackerProtection' && typeof value === 'boolean') { settings.trackerProtection = value; }
        if (key === 'density' && ['comfortable','compact'].includes(value)) settings.density = value;
        if (key === 'shape' && ['normal','rounded','square'].includes(value)) settings.shape = value;
        if (key === 'wallpaper' && typeof value === 'string' && value.length <= 2000 && (!value || /^https:\/\//i.test(value))) settings.wallpaper = value;
        if (key === 'showMascot' && typeof value === 'boolean') settings.showMascot = value;
        if (key === 'sounds' && typeof value === 'boolean') settings.sounds = value;
        if (key === 'wallpaperPreset' && ['none','rose','mono','sand','ice','sakura','sunset','cyber','coffee','forest','pink','peach','cosmos','coral','amoled','sky','night','plum','cherry','mint','hologram','aurora','ocean','lavender','midnight'].includes(value)) settings.wallpaperPreset = value;

        if (key === 'searchEngine' && searchEngines[value]) {
            settings.searchEngine = value;
        }

        if (
            key === 'homePage' &&
            typeof value === 'string' &&
            value.length <= 500 &&
            /^https?:\/\//i.test(value)
        ) {
            settings.homePage = value;
        }

        if (
            key === 'startup' &&
            ['home', 'last', 'custom'].includes(value)
        ) {
            settings.startup = value;
        }

        if (
            key === 'downloadPath' &&
            typeof value === 'string' &&
            path.isAbsolute(value) &&
            value.length <= 1000
        ) {
            settings.downloadPath = value;
        }
    }

    saveSettings();
    return settings;
});

ipcMain.handle('settings:reset', () => {
    settings = { ...SETTINGS_DEFAULTS };
    saveSettings();
    return settings;
});

// ЗАГРУЗКИ

ipcMain.handle('downloads:get', () => downloads);

ipcMain.handle('downloads:open', async (_, id) => {
    const item = downloads.find(download => download.id === id);

    if (!item || !item.path || !fs.existsSync(item.path)) {
        return false;
    }

    const error = await shell.openPath(item.path);
    return error === '';
});

ipcMain.handle('downloads:show', (_, id) => {
    const item = downloads.find(download => download.id === id);

    if (!item || !item.path || !fs.existsSync(item.path)) {
        return false;
    }

    shell.showItemInFolder(item.path);
    return true;
});

ipcMain.handle('downloads:clear', () => {
    downloads = downloads.filter(item => item.state === 'progressing');
    saveDownloads();
    sendDownloads();
    return downloads;
});

// ПРИВАТНОСТЬ

ipcMain.handle('privacy:clear-cache', async () => {
    try {
        await session.fromPartition('persist:anibrowsr').clearCache();
        return { success: true };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle('privacy:clear-site-data', async () => {
    try {
        await session.fromPartition('persist:anibrowsr').clearStorageData();
        return { success: true };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

// ИНФОРМАЦИЯ О БРАУЗЕРЕ

ipcMain.handle('browser:performance', () => {
    const metrics = app.getAppMetrics();
    const memoryBytes = metrics.reduce((sum, item) => sum + (item.memory ? item.memory.workingSetSize : 0), 0);
    return {
        processCount: metrics.length,
        memoryMB: Math.round(memoryBytes / 1024),
        platform: process.platform,
        electron: process.versions.electron
    };
});

ipcMain.handle('browser:info', () => ({
    name: 'AniBrowsr',
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    platform: process.platform
}));

// ЗАПУСК

app.whenReady().then(() => {
    loadData();
    setupDownloads();
    setupTrackerProtection();

    win = new BrowserWindow({
        width: 1250,
        height: 850,
        minWidth: 900,
        minHeight: 600,
        title: 'AniBrowsr',
        icon: path.join(__dirname, 'assets', 'anibrowsr.ico'),
        backgroundColor: '#f4eff7',
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false
        }
    });

    setupKeyboardShortcuts(win.webContents);

    win.loadFile('index.html');

    win.on('resize', updateBounds);

    win.webContents.on('did-finish-load', () => {
        restoreSession();
    });
});

// СОХРАНЕНИЕ ПРИ ЗАКРЫТИИ

app.on('before-quit', () => {
    saveSession();
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
        app.quit();
    }
});
