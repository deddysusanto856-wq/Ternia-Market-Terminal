# OpenAlgo Charts Terminal

Aplikasi charting mandiri berbahasa Indonesia yang menggunakan engine resmi [OpenAlgo Charts](https://github.com/marketcalls/openalgo-charts).

## Komponen

- OpenAlgo Charts 2.7.5, lisensi Apache-2.0.
- 113 indikator teknikal dan 90 drawing tools melalui tier resmi OpenAlgo.
- Chart grid dengan layout 1–16 panel dari engine widget.
- Data candle historis dari Binance Spot REST publik dan update candle melalui WebSocket publik.
- Workspace chart tersimpan lokal melalui IndexedDB; ekspor/impor memakai parser workspace resmi.
- Tema gelap/terang, layout responsif, mode sentuh, dan PWA installable. Pada perangkat sentuh, panel Data dock yang dapat berubah menjadi modal dinonaktifkan agar tidak menutupi chart; popup Objects dan drawing tools tetap tersedia.
- Tanpa API key, tanpa database eksternal, tanpa pengiriman order sungguhan.

## Menjalankan

```bash
npm install
npm test
npm run build
npm run dev
```

## Sumber data

Endpoint publik Binance Spot:
- Histori: `https://data-api.binance.vision/api/v3/klines` dengan fallback ke `https://api.binance.com/api/v3/klines`.
- Live: stream kline Binance Spot via WebSocket.

Status feed ditampilkan apa adanya. Jika endpoint mengembalikan 403/451, rate limit, atau koneksi gagal, chart tidak mengganti data dengan candle sintetis. Pair yang dapat dicari melalui watchlist awal adalah daftar pasangan populer yang tertanam pada aplikasi; simbol lain dapat diketik langsung ke chart.

## Batas data

Volume Profile berbasis volume candle dapat dihitung dari OHLCV yang diterima. Footprint, bid/ask delta, dan depth/order-flow yang memerlukan data transaksi atau order book tidak diaktifkan sebagai data terverifikasi dari candle OHLCV. Order entry juga tidak dikonfigurasi.

## Lisensi

Kode aplikasi ini merupakan karya integrasi tersendiri. Engine chart `openalgo-charts` digunakan sebagai dependensi versi tetap `2.7.5` dengan lisensi Apache-2.0. Hak cipta dan lisensi upstream tetap milik pemilik proyek aslinya.
