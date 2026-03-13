#!/bin/sh
set -e

# On first run, seed the data volume with the template database (has schema, no data)
if [ ! -f /app/data/grepy.db ]; then
  echo "Initialising database..."
  cp /app/template.db /app/data/grepy.db
fi

# Ensure database has correct permissions (fixes issues when volume is mounted or restored)
# The container runs as nextjs (uid 1001), so ensure it can write to the database
chmod 644 /app/data/grepy.db 2>/dev/null || true
chown nextjs:nogroup /app/data/grepy.db 2>/dev/null || true

# Auto-generate NEXTAUTH_SECRET if not provided or still set to a placeholder
case "$NEXTAUTH_SECRET" in
  ""|"change-me"*|"replace-me"*|"your-secret"*|"secret"*)
    # Persist the secret so it stays the same across container restarts
    if [ ! -f /app/data/.secret ]; then
      head -c 32 /dev/urandom | base64 > /app/data/.secret
    fi
    export NEXTAUTH_SECRET=$(cat /app/data/.secret)
    ;;
esac

exec node docker-server.mjs
