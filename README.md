# modelBooru

Local-network app to download and keep AI models: Hugging Face, Civitai, direct links, torrents.

- **app**: SvelteKit on Bun. UI, API, SSE progress, SQLite.
- **aria2**: does every download (HTTP and BitTorrent), checks sha256.

## Run

```sh
cp .env.example .env   # set ARIA2_SECRET, optional HF_TOKEN / CIVITAI_TOKEN, MODELS_DIR
docker compose up -d --build
```

Open `http://<server>:3000`. No login: anyone on the network can add and delete models.

`MODELS_DIR` can be an NFS/SMB mount. Keep `DB_DIR` on a local disk (SQLite over NFS is unsafe).
Torrents need port 6881 (TCP and UDP) open.

## Develop

```sh
bun install
bun run dev      # needs aria2 with RPC on localhost:6800 (ARIA2_SECRET, ARIA2_URL)
bun run test
bun run check
```

## Layout

Models are stored as `MODELS_DIR/<owner>/<name>/`, Civitai as `<creator>/<name-version>/`,
direct links as `misc/<name>/`, torrents as `torrents/t<time>/`. Previews go to `.previews/` inside the model folder.
"Scan disk" adds existing `<a>/<b>/` folders that the database does not know.
