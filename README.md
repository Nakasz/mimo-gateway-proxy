# mimo-gateway-proxy

> Proxy lokal tanpa dependensi untuk mengakses model Xiaomi MiMo secara gratis
> melalui [Gitlawb OpenGateway](https://opengateway.gitlawb.com) dengan format
> API yang kompatibel OpenAI.

Cocok untuk **OpenAI SDK**, **Cline**, **Continue**, **Cursor**, atau klien
lain yang mendukung format OpenAI.

```bash
node proxy.mjs
# -> arahkan klien ke http://localhost:19911/v1
```

## Kenapa Perlu Proxy?

Gateway upstream di `https://opengateway.gitlawb.com/v1/xiaomi-mimo`:

- **Gratis**, tanpa registrasi, tanpa API key.
- Sudah kompatibel format OpenAI.
- Menyediakan model: `mimo-v2.5-pro`, `mimo-v2.5`, `mimo-v2-pro`, `mimo-v2-omni`, `mimo-v2-flash`.

Tapi kebanyakan klien AI:
- Memaksa isi API key (proxy ini terima string apapun).
- Tidak mengenali field `reasoning_content` dari MiMo (proxy bisa gabungkan ke `content`).
- Kadang error karena chunk keepalive kosong (proxy membuangnya secara default).

## Cara Pakai

### Jalankan Langsung

```bash
node proxy.mjs
```

### Tes Cepat

```bash
# Cek status
curl -s http://localhost:19911/status

# Daftar model
curl -s http://localhost:19911/v1/models

# Chat completion
curl -s http://localhost:19911/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{"model":"mimo-v2.5-pro","messages":[{"role":"user","content":"halo"}]}'
```

### Konfigurasi Klien

| Field | Nilai |
|-------|-------|
| Base URL | `http://localhost:19911/v1` |
| API Key | isi apapun (misal `none`) |
| Model | `mimo-v2.5-pro` |

## Endpoint

| Method + Path | Fungsi |
|---------------|--------|
| `GET /status` | Cek kesehatan proxy |
| `GET /v1/models` | Daftar model dari upstream (fallback ke daftar statis jika upstream mati) |
| `POST /v1/chat/completions` | Proxy ke upstream, mendukung `stream: true` |

## Variabel Lingkungan

| Variabel | Default | Keterangan |
|----------|---------|------------|
| `PORT` | `19911` | Port yang digunakan |
| `UPSTREAM_URL` | `https://opengateway.gitlawb.com/v1/xiaomi-mimo` | URL upstream gateway |
| `GABUNG_REASONING` | `0` | `1` = gabungkan `reasoning_content` ke `content` sebagai `<think>...</think>` |
| `BUANG_KEEPALIVE` | `1` | Buang chunk keepalive kosong dari upstream |
| `VERBOSE` | `0` | Log detail ke stderr |

## Mode Reasoning

Model MiMo mengembalikan proses berpikir di field `reasoning_content`. Secara
default proxy meneruskan field ini apa adanya. Jika klien tidak mendukung field
tersebut, jalankan dengan:

```bash
GABUNG_REASONING=1 node proxy.mjs
```

Reasoning akan muncul di dalam `content` sebagai blok `<think>...</think>`.

## Install sebagai Service (systemd)

```bash
sudo tee /etc/systemd/system/mimo-gateway-proxy.service >/dev/null <<'UNIT'
[Unit]
Description=Proxy lokal untuk Xiaomi MiMo (gratis, tanpa auth)
After=network-online.target

[Service]
Type=simple
ExecStart=/usr/bin/node /opt/mimo-gateway-proxy/proxy.mjs
Environment=PORT=19911
Restart=on-failure
User=nobody

[Install]
WantedBy=multi-user.target
UNIT

sudo mkdir -p /opt/mimo-gateway-proxy
sudo cp proxy.mjs /opt/mimo-gateway-proxy/
sudo systemctl daemon-reload
sudo systemctl enable --now mimo-gateway-proxy
```

## Contoh dengan OpenAI SDK

```js
import OpenAI from "openai";

const klien = new OpenAI({
  baseURL: "http://localhost:19911/v1",
  apiKey: "none",
});

const hasil = await klien.chat.completions.create({
  model: "mimo-v2.5-pro",
  messages: [{ role: "user", content: "Halo, apa kabar?" }],
});

console.log(hasil.choices[0].message.content);
```

## Troubleshooting

| Masalah | Solusi |
|---------|--------|
| `400 Param Incorrect` dari upstream | Route `/v1/xiaomi-mimo` hanya menerima model `mimo-*` |
| Klien crash karena chunk kosong | Pastikan `BUANG_KEEPALIVE` tidak di-set ke `0` |
| `EADDRINUSE` | Port sudah dipakai, ganti dengan `PORT=29911 node proxy.mjs` |
| Streaming hang di browser | Pastikan reverse proxy tidak buffer SSE |
| Reasoning tidak muncul | Set `GABUNG_REASONING=1` atau gunakan model `mimo-v2.5-pro` |

## Lisensi

MIT
