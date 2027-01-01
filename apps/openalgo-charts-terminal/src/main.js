import './styles.css';

const API_HOSTS = [
  'https://data-api.binance.vision',
  'https://api.binance.com',
];

const POPULAR = [
  { symbol: 'BTCUSDT', name: 'Bitcoin', base: 'BTC' },
  { symbol: 'ETHUSDT', name: 'Ethereum', base: 'ETH' },
  { symbol: 'BNBUSDT', name: 'BNB', base: 'BNB' },
  { symbol: 'SOLUSDT', name: 'Solana', base: 'SOL' },
  { symbol: 'XRPUSDT', name: 'XRP', base: 'XRP' },
  { symbol: 'DOGEUSDT', name: 'Dogecoin', base: 'DOGE' },
  { symbol: 'ADAUSDT', name: 'Cardano', base: 'ADA' },
  { symbol: 'LINKUSDT', name: 'Chainlink', base: 'LINK' },
  { symbol: 'AVAXUSDT', name: 'Avalanche', base: 'AVAX' },
  { symbol: 'LTCUSDT', name: 'Litecoin', base: 'LTC' },
  { symbol: 'TRXUSDT', name: 'TRON', base: 'TRX' },
  { symbol: 'SUIUSDT', name: 'Sui', base: 'SUI' },
  { symbol: 'DOTUSDT', name: 'Polkadot', base: 'DOT' },
  { symbol: 'BCHUSDT', name: 'Bitcoin Cash', base: 'BCH' },
];

const DEFAULT_WATCHLIST = ['BTCUSDT', 'ETHUSDT', 'BNBUSDT', 'SOLUSDT', 'XRPUSDT'];
const DEFAULT_CELLS = ['BTCUSDT', 'ETHUSDT', 'BNBUSDT', 'SOLUSDT'];
const DEFAULT_THEME = storageGet('oac-theme') === 'light' ? 'light' : 'dark';
const isTouchOrCompactViewport = () =>
  window.innerWidth <= 1024 || (window.matchMedia?.('(pointer: coarse)').matches ?? false);
const $ = (id) => document.getElementById(id);

let grid = null;
let createChartGrid = null;
let parseWorkspacePayload = null;
let installPrompt = null;
let theme = DEFAULT_THEME;
let watchlist = readWatchlist();
let toastTimer = 0;
let quoteTimer = 0;
let clockTimer = 0;

function storageGet(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function storageSet(key, value) {
  try { localStorage.setItem(key, value); return true; } catch { return false; }
}

function readWatchlist() {
  try {
    const stored = JSON.parse(storageGet('oac-watchlist') || 'null');
    if (Array.isArray(stored)) {
      const valid = stored.map((item) => String(item).toUpperCase().replace(/[^A-Z0-9]/g, ''))
        .filter((item) => item.length >= 5 && item.length <= 20);
      return [...new Set(valid)].slice(0, 24);
    }
  } catch { /* A corrupt local preference is ignored, not treated as market data. */ }
  return [...DEFAULT_WATCHLIST];
}

function persistWatchlist() {
  storageSet('oac-watchlist', JSON.stringify(watchlist));
  $('watchlist-count').textContent = String(watchlist.length).padStart(2, '0');
}

function notify(message, kind = 'info') {
  const node = $('toast');
  node.textContent = message;
  node.dataset.kind = kind;
  node.classList.add('is-visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => node.classList.remove('is-visible'), 3200);
}

function setConnection(state, message) {
  const pill = $('connection-pill');
  pill.dataset.state = state;
  $('connection-label').textContent = message;
  $('feed-detail').textContent = message;
}

function safeSymbol(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
}

function intervalForBinance(interval) {
  const map = { D: '1d', W: '1w', M: '1M' };
  return map[interval] || interval;
}

async function binanceGet(path, params = {}, signal) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') query.set(key, String(value));
  }

  let lastError = null;
  for (const host of API_HOSTS) {
    if (signal?.aborted) throw new DOMException('Request dibatalkan', 'AbortError');
    try {
      const response = await fetch(`${host}${path}${query.size ? `?${query}` : ''}`, {
        method: 'GET',
        signal,
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new Error(`Binance HTTP ${response.status}${detail ? ` — ${detail.slice(0, 120)}` : ''}`);
      }
      return await response.json();
    } catch (error) {
      lastError = error;
      if (signal?.aborted || error?.name === 'AbortError') throw error;
    }
  }
  throw lastError || new Error('Endpoint Binance tidak dapat dijangkau.');
}

function mapKline(row) {
  return {
    time: Math.floor(Number(row[0]) / 1000),
    open: Number(row[1]),
    high: Number(row[2]),
    low: Number(row[3]),
    close: Number(row[4]),
    volume: Number(row[5]),
  };
}

function mapLiveKline(kline) {
  return {
    time: Math.floor(Number(kline.t) / 1000),
    open: Number(kline.o),
    high: Number(kline.h),
    low: Number(kline.l),
    close: Number(kline.c),
    volume: Number(kline.v),
  };
}

class BinanceSpotFeed {
  constructor(onStatus) {
    this.onStatus = onStatus;
    this.connections = new Map();
  }

  async getBars(request) {
    const symbol = safeSymbol(request.symbol);
    const interval = intervalForBinance(request.interval);
    if (!symbol || !interval) throw new Error('Simbol atau interval tidak valid.');

    const limit = Math.max(1, Math.min(Number(request.countBack) || 500, 1000));
    const params = { symbol, interval, limit };
    if (request.from) params.startTime = Math.floor(request.from * 1000);
    if (request.to) params.endTime = Math.floor(request.to * 1000);

    const rows = await binanceGet('/api/v3/klines', params, request.signal);
    if (!Array.isArray(rows)) throw new Error('Format respons candle Binance tidak valid.');
    return rows.map(mapKline).filter((bar) =>
      Number.isFinite(bar.time) && Number.isFinite(bar.open) &&
      Number.isFinite(bar.high) && Number.isFinite(bar.low) &&
      Number.isFinite(bar.close) && Number.isFinite(bar.volume)
    ).sort((a, b) => a.time - b.time);
  }

  async getBarsPage(request) {
    const countBack = Math.max(1, Math.min(Number(request.countBack) || 500, 1000));
    const bars = await this.getBars({
      ...request,
      to: Number.isFinite(request.before) ? Math.max(0, request.before - 1) : request.to,
      countBack,
    });
    return {
      bars,
      hasMore: bars.length === countBack,
      nextBefore: bars.length ? bars[0].time : undefined,
    };
  }

  searchSymbols({ query, signal }) {
    if (signal?.aborted) return Promise.resolve([]);
    const term = String(query || '').trim().toUpperCase();
    if (!term) return Promise.resolve(POPULAR.slice(0, 8).map((item) => ({
      symbol: item.symbol, exchange: 'BINANCE', name: item.name, assetClass: 'Crypto',
    })));
    return Promise.resolve(POPULAR
      .filter((item) => item.symbol.includes(term) || item.name.toUpperCase().includes(term) || item.base.includes(term))
      .slice(0, 20)
      .map((item) => ({
        symbol: item.symbol,
        exchange: 'BINANCE',
        name: item.name,
        assetClass: 'Crypto',
      })));
  }

  subscribeBars(request, onBar, options = {}) {
    const symbol = safeSymbol(request.symbol).toLowerCase();
    const interval = intervalForBinance(request.interval);
    const endpoints = [
      `wss://stream.binance.com:9443/ws/${symbol}@kline_${interval}`,
      `wss://stream.binance.com/ws/${symbol}@kline_${interval}`,
      `wss://data-stream.binance.vision/ws/${symbol}@kline_${interval}`,
    ];

    let stopped = false;
    let socket = null;
    let retryTimer = 0;
    let retryCount = 0;
    let connectedBefore = false;
    let endpointIndex = 0;
    const key = `${symbol}:${interval}:${Math.random().toString(36).slice(2)}`;

    const updateStatus = (state) => {
      this.connections.set(key, state);
      const values = [...this.connections.values()];
      if (values.some((value) => value === 'live')) {
        this.onStatus('live', 'Binance Spot • WebSocket aktif');
      } else if (values.some((value) => value === 'reconnecting')) {
        this.onStatus('reconnecting', 'Stream terputus • mencoba sambung ulang');
      } else if (values.some((value) => value === 'connecting')) {
        this.onStatus('connecting', 'Menghubungkan stream Binance');
      }
    };

    const connect = () => {
      if (stopped) return;
      updateStatus('connecting');
      const endpoint = endpoints[endpointIndex % endpoints.length];
      endpointIndex += 1;

      try {
        socket = new WebSocket(endpoint);
      } catch {
        scheduleReconnect();
        return;
      }

      socket.onopen = () => {
        retryCount = 0;
        updateStatus('live');
        if (connectedBefore) options.onResync?.();
        connectedBefore = true;
      };

      socket.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data);
          const kline = payload.k;
          if (!kline || !Number.isFinite(Number(kline.t))) return;
          onBar(mapLiveKline(kline), { provisional: !kline.x });
        } catch {
          this.onStatus('reconnecting', 'Pesan stream tidak dapat dibaca');
        }
      };

      socket.onerror = () => {
        updateStatus('reconnecting');
      };

      socket.onclose = () => {
        if (!stopped) scheduleReconnect();
      };
    };

    const scheduleReconnect = () => {
      if (stopped || retryTimer) return;
      updateStatus('reconnecting');
      const delay = Math.min(1000 * (2 ** Math.min(retryCount, 4)), 15000);
      retryCount += 1;
      retryTimer = window.setTimeout(() => {
        retryTimer = 0;
        connect();
      }, delay);
    };

    connect();

    return () => {
      stopped = true;
      window.clearTimeout(retryTimer);
      if (socket && socket.readyState < WebSocket.CLOSING) socket.close(1000, 'Chart dilepas');
      this.connections.delete(key);
      if (!this.connections.size) this.onStatus('offline', 'Tidak ada stream aktif');
    };
  }
}

const translations = {
  'Chart settings': 'Pengaturan grafik',
  'Indicators': 'Indikator',
  'Indicator': 'Indikator',
  'Draw': 'Gambar',
  'Settings': 'Pengaturan',
  'Appearance': 'Tampilan',
  'Style': 'Gaya',
  'Inputs': 'Parameter',
  'Save': 'Simpan',
  'Load': 'Muat',
  'Cancel': 'Batal',
  'Close': 'Tutup',
  'Apply': 'Terapkan',
  'Reset': 'Atur ulang',
  'Reset view': 'Atur ulang tampilan',
  'Fit all bars': 'Tampilkan semua candle',
  'Undo': 'Urungkan',
  'Redo': 'Ulangi',
  'Search': 'Cari',
  'Symbol': 'Simbol',
  'Interval': 'Interval',
  'Chart type': 'Jenis grafik',
  'Theme': 'Tema',
  'Dark': 'Gelap',
  'Light': 'Terang',
  'Objects': 'Objek',
  'Data': 'Data',
  'Watchlist': 'Daftar pantauan',
  'More': 'Lainnya',
  'Capture': 'Ekspor',
  'Fullscreen': 'Layar penuh',
  'No data': 'Data tidak tersedia',
  'Loading': 'Memuat',
  'Volume': 'Volume',
  'Candles': 'Candlestick',
  'Line': 'Garis',
  'Area': 'Area',
  'Compare': 'Bandingkan',
  'Alerts': 'Alert',
  'Open': 'Buka',
  'Delete': 'Hapus',
  'Remove': 'Hapus',
  'Rename': 'Ubah nama',
  'Save as': 'Simpan sebagai',
  'Layouts': 'Layout',
  'Recent': 'Terbaru',
  'Default': 'Default',
};

function translate(key, fallback) {
  return translations[key] || fallback || key;
}

function applyTheme(nextTheme) {
  theme = nextTheme === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  storageSet('oac-theme', theme);
  $('theme-glyph').textContent = theme === 'dark' ? '☼' : '☾';
  if (grid) {
    for (const cell of grid.cells()) cell.widget.setTheme(theme);
  }
}

function renderWatchlist(quotes = new Map()) {
  const target = $('watchlist-items');
  target.replaceChildren();
  $('watchlist-count').textContent = String(watchlist.length).padStart(2, '0');

  for (const symbol of watchlist) {
    const item = POPULAR.find((entry) => entry.symbol === symbol);
    const quote = quotes.get(symbol);
    const row = document.createElement('div');
    row.className = 'watch-row';

    const pick = document.createElement('button');
    pick.type = 'button';
    pick.className = 'watch-pick';
    pick.dataset.symbol = symbol;
    pick.setAttribute('aria-label', `Buka ${symbol} pada grafik utama`);

    const name = document.createElement('span');
    name.className = 'watch-symbol';
    const strong = document.createElement('strong');
    strong.textContent = symbol.replace(/USDT$/, '');
    const small = document.createElement('small');
    small.textContent = item?.name || 'Binance Spot';
    name.append(strong, small);

    const value = document.createElement('span');
    value.className = 'watch-quote';
    const price = document.createElement('strong');
    price.textContent = quote ? formatPrice(Number(quote.lastPrice)) : '—';
    const change = document.createElement('small');
    if (quote) {
      const percentage = Number(quote.priceChangePercent);
      change.textContent = `${percentage >= 0 ? '+' : ''}${percentage.toFixed(2)}%`;
      change.className = percentage >= 0 ? 'positive' : 'negative';
    } else {
      change.textContent = 'Menunggu';
    }
    value.append(price, change);
    pick.append(name, value);

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'watch-remove';
    remove.setAttribute('aria-label', `Hapus ${symbol} dari watchlist`);
    remove.textContent = '×';
    remove.addEventListener('click', () => {
      watchlist = watchlist.filter((entry) => entry !== symbol);
      persistWatchlist();
      renderWatchlist(quotes);
    });
    row.append(pick, remove);
    target.append(row);
  }

  target.querySelectorAll('[data-symbol]').forEach((button) => {
    button.addEventListener('click', () => loadSymbol(button.dataset.symbol));
  });
}

function formatPrice(value) {
  if (!Number.isFinite(value)) return '—';
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: value >= 100 ? 2 : value >= 1 ? 3 : 5,
    maximumFractionDigits: value >= 100 ? 2 : value >= 1 ? 4 : 7,
  }).format(value);
}

async function refreshQuotes() {
  if (!watchlist.length) {
    renderWatchlist();
    return;
  }
  try {
    const symbols = encodeURIComponent(JSON.stringify(watchlist));
    const response = await binanceGet('/api/v3/ticker/24hr', { symbols });
    const quoteMap = new Map(response.map((quote) => [quote.symbol, quote]));
    renderWatchlist(quoteMap);
    renderTickerStrip(quoteMap);
  } catch (error) {
    if (navigator.onLine) {
      $('ticker-strip').textContent = 'Ringkasan ticker sementara tidak tersedia';
    }
  }
}

function renderTickerStrip(quotes) {
  const target = $('ticker-strip');
  target.replaceChildren();
  for (const symbol of DEFAULT_WATCHLIST.slice(0, 4)) {
    const quote = quotes.get(symbol);
    const node = document.createElement('div');
    node.className = 'ticker-item';
    const label = document.createElement('span');
    label.textContent = symbol;
    const price = document.createElement('strong');
    price.textContent = quote ? formatPrice(Number(quote.lastPrice)) : '—';
    const move = document.createElement('small');
    const percentage = quote ? Number(quote.priceChangePercent) : NaN;
    move.textContent = Number.isFinite(percentage) ? `${percentage >= 0 ? '+' : ''}${percentage.toFixed(2)}%` : '—';
    move.className = Number.isFinite(percentage) && percentage < 0 ? 'negative' : 'positive';
    node.append(label, price, move);
    target.append(node);
  }
  const tag = document.createElement('span');
  tag.className = 'ticker-source';
  tag.textContent = '24J • BINANCE SPOT';
  target.append(tag);
}

function loadSymbol(symbol) {
  const clean = safeSymbol(symbol);
  if (!clean) return;
  const first = grid?.cells()?.[0];
  if (!first) return;
  first.widget.setSymbol(clean, 'BINANCE');
  grid.setActive(first.id, { focus: true });
  $('symbol-input').value = '';
  notify(`Grafik utama memuat ${clean}`);
}

function addWatchlistSymbol(value) {
  const symbol = safeSymbol(value);
  if (!symbol) return;
  if (watchlist.includes(symbol)) {
    loadSymbol(symbol);
    return;
  }
  if (watchlist.length >= 24) {
    notify('Watchlist dibatasi maksimal 24 simbol.', 'warning');
    return;
  }
  watchlist = [...watchlist, symbol];
  persistWatchlist();
  renderWatchlist();
  refreshQuotes();
  loadSymbol(symbol);
}

function downloadJson(name, value) {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
}

function bindControls() {
  $('theme-toggle').addEventListener('click', () => applyTheme(theme === 'dark' ? 'light' : 'dark'));
  $('symbol-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const symbol = safeSymbol($('symbol-input').value);
    if (symbol.length < 5) {
      notify('Masukkan simbol Binance Spot yang valid.', 'warning');
      return;
    }
    addWatchlistSymbol(symbol);
  });

  $('export-button').addEventListener('click', () => {
    if (!grid) return;
    downloadJson('openalgo-workspace.json', grid.getWorkspace());
    notify('Workspace berhasil diekspor.');
  });

  $('import-button').addEventListener('click', () => $('import-file').click());
  $('import-file').addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !grid) return;
    try {
      const payload = parseWorkspacePayload(await file.text());
      const report = grid.applyWorkspace(payload);
      if (!report.applied) throw new Error(report.reason || 'Workspace tidak dapat diterapkan.');
      notify('Workspace berhasil diimpor.');
    } catch (error) {
      notify(`Impor gagal: ${error.message}`, 'error');
    }
  });

  $('fullscreen-button').addEventListener('click', async () => {
    try {
      if (!document.fullscreenElement) await $('terminal-shell').requestFullscreen();
      else await document.exitFullscreen();
    } catch {
      notify('Mode layar penuh tidak didukung oleh browser ini.', 'warning');
    }
  });

  $('sidebar-toggle').addEventListener('click', () => {
    $('watchlist-panel').classList.toggle('is-open');
  });

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    installPrompt = event;
    $('install-button').hidden = false;
  });

  $('install-button').addEventListener('click', async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    await installPrompt.userChoice;
    installPrompt = null;
    $('install-button').hidden = true;
  });
}

function updateClock() {
  const now = new Date();
  $('clock').textContent = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Makassar',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).format(now) + ' WITA';
}

async function startTerminal() {
  applyTheme(theme);
  persistWatchlist();
  renderWatchlist();
  bindControls();
  updateClock();
  clockTimer = window.setInterval(updateClock, 1000);

  refreshQuotes();
  const feed = new BinanceSpotFeed(setConnection);
  try {
    const [widgetModule, workspaceModule] = await Promise.all([
      import('openalgo-charts/widget'),
      import('openalgo-charts/workspace'),
    ]);
    createChartGrid = widgetModule.createChartGrid;
    parseWorkspacePayload = workspaceModule.parseWorkspacePayload;
    $('chart-loader').textContent = 'Memuat grafik dan koneksi data…';
    grid = createChartGrid('#chart-grid', {
      feed,
      symbol: 'BTCUSDT',
      exchange: 'BINANCE',
      interval: '15m',
      preset: '2x2',
      links: { crosshair: true, viewport: true },
      persist: 'openalgo-charts-terminal-v1',
      toolbar: true,
      bottombar: true,
      mobile: isTouchOrCompactViewport() ? 'always' : 'auto',
      panels: !isTouchOrCompactViewport(),
      theme,
      locale: 'id-ID',
      navigation: { defaultVisibleBars: 100, mousePan: 'both' },
      translate,
    });

    const indicatorsReady = import('openalgo-charts/indicators');
    await grid.ready;
    const cells = grid.cells();
    for (let index = 0; index < Math.min(cells.length, DEFAULT_CELLS.length); index += 1) {
      cells[index].widget.setSymbol(DEFAULT_CELLS[index], 'BINANCE');
    }
    if (cells[0]) grid.setActive(cells[0].id, { focus: false });
    await indicatorsReady;
    $('chart-loader').hidden = true;
    $('chart-error').hidden = true;
    if ($('connection-pill').dataset.state === 'connecting') {
      setConnection('connecting', 'Chart siap • menunggu koneksi Binance');
    }
  } catch (error) {
    $('chart-loader').hidden = true;
    $('chart-error').hidden = false;
    $('chart-error').textContent = `Terminal gagal diinisialisasi: ${error.message}`;
    setConnection('offline', 'Inisialisasi chart gagal');
    console.error('OpenAlgo Charts initialization failed:', error);
  }

  quoteTimer = window.setInterval(refreshQuotes, 60000);
}

window.addEventListener('online', () => {
  setConnection('connecting', 'Koneksi internet pulih • menyambungkan data');
  refreshQuotes();
});
window.addEventListener('offline', () => setConnection('offline', 'Perangkat sedang offline'));

window.addEventListener('pagehide', () => {
  window.clearInterval(quoteTimer);
  window.clearInterval(clockTimer);
  grid?.destroy();
});

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((error) => {
      console.warn('Service worker tidak dapat didaftarkan:', error);
    });
  });
}

startTerminal();