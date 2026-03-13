# Grepy

A self-hosted multi-agent coding platform powered by [OpenCode](https://opencode.ai) — a web app with built-in auth, git worktrees, PR management, Vercel integration, integrated terminal, and MCP support.

## Quick Start

### Mac / Linux (one command)

```bash
npx grepy
```

This will:
1. Start the Grepy server on `localhost:3000`
2. Ask if you want a public URL (custom domain) or local only
3. Show a QR code and link to set up your account
4. Open the setup wizard in your browser

### Docker (pre-built image)

Pre-built images for **linux/amd64** and **linux/arm64** are available on [GitHub Container Registry](https://github.com/ashavolian/Grepy/pkgs/container/grepy). Docker automatically pulls the right architecture for your system.

#### Basic setup

```bash
docker run -d \
  --name grepy \
  --restart unless-stopped \
  -p 3000:3000 \
  -v grepy-data:/app/data \
  ghcr.io/ashavolian/grepy:latest
```

Then open `http://localhost:3000` and complete the setup wizard.

> **Persistent data:** The `-v grepy-data:/app/data` flag stores the SQLite database in a Docker volume so your data survives container updates.

#### Updating

```bash
docker pull ghcr.io/ashavolian/grepy:latest
docker stop grepy && docker rm grepy
docker run -d \
  --name grepy \
  --restart unless-stopped \
  -p 3000:3000 \
  -v grepy-data:/app/data \
  ghcr.io/ashavolian/grepy:latest
```

Your data is preserved in the `grepy-data` volume.

#### With a custom domain (auto-HTTPS via Caddy)

Caddy automatically provisions a TLS certificate from Let's Encrypt.

1. **Point your DNS** — Add an **A record** for your domain pointing to your server's public IP:

   | Type | Name | Value |
   |------|------|-------|
   | A | grepy.example.com | `YOUR_SERVER_IP` |

   > Allow a few minutes for DNS to propagate before starting.

2. **Make sure ports 80 and 443 are open** on your server's firewall.

3. **Create a `Caddyfile`:**

   ```
   grepy.example.com {
       reverse_proxy grepy:3000
   }
   ```

4. **Create a `docker-compose.yml`:**

   ```yaml
   services:
     grepy:
       image: ghcr.io/ashavolian/grepy:latest
       container_name: grepy
       restart: unless-stopped
       volumes:
         - grepy-data:/app/data

     caddy:
       image: caddy:2-alpine
       restart: unless-stopped
       ports:
         - "80:80"
         - "443:443"
       volumes:
         - ./Caddyfile:/etc/caddy/Caddyfile
         - caddy-data:/data
         - caddy-config:/config
       depends_on:
         - grepy

   volumes:
     grepy-data:
     caddy-data:
     caddy-config:
   ```

5. **Start it:**

   ```bash
   docker compose up -d
   ```

6. Open **https://grepy.example.com** and complete the setup wizard.

### Docker Compose (build from source)

If you prefer to build from source instead of using the pre-built image:

```bash
git clone https://github.com/ashavolian/Grepy.git
cd Grepy
docker compose up -d --build
```

Then open `http://localhost:3000` and complete the setup wizard.

## Features

- **Multi-agent**: Each agent gets its own git branch and worktree — work on multiple features in parallel
- **Flexible providers**: Use any OpenAI-compatible provider — Ollama, OpenRouter, LM Studio, OpenAI, and more
- **Chat interface**: Streaming AI responses, tool call approval/rejection, side-by-side file diffs
- **Integrated terminal**: Full terminal (xterm.js) per agent, running in the agent's worktree
- **PR management**: Create, view, mark ready, and merge pull requests from the dashboard
- **Vercel integration**: "View Deployment" button links to Vercel preview deployments per branch
- **MCP support**: Add/remove MCP servers per agent with a template gallery
- **UI element reference**: Click on elements in the Vercel deployment to reference them in chat
- **Built-in auth**: Email/password authentication with encrypted settings
- **Web setup wizard**: No `.env` editing — configure everything through the browser
- **Docker ready**: Single `docker-compose.yml` with optional Caddy profile

## Architecture

```
Browser → Next.js Web App → OpenCode Engine → AI Provider (Ollama, OpenRouter, etc.)
                          → Git Worktree Manager
                          → GitHub API
                          → Vercel API
```

Each agent = one git worktree + one OpenCode engine process. The web app bridges the browser to the engine via HTTP.

## Tech Stack

- **Next.js 15** (App Router)
- **Tailwind CSS + shadcn/ui**
- **Prisma** (SQLite)
- **NextAuth.js v5** (credentials auth)
- **Socket.io** (real-time chat + terminal)
- **xterm.js + node-pty** (integrated terminal)
- **Docker Compose** (optional Caddy profile)

## Configuration

All configuration happens through the web setup wizard on first launch:

1. Create admin account
2. Connect git repository
3. Connect GitHub (for PR management)
4. Connect Vercel (for deployment links)
5. Configure AI provider
6. Set up public URL (optional)

Settings are stored encrypted in the database. The only `.env` values needed are:

```bash
DATABASE_URL="file:./grepy.db"   # SQLite for local
NEXTAUTH_SECRET="random-string"  # Auto-generated by CLI
```

## Development

```bash
git clone <repo>
cd grepy
npm install
npx prisma db push
npm run dev
```

