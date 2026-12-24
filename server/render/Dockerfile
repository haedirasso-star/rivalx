# RivalX game server image: official Nakama + RivalX logic baked in.
FROM heroiclabs/nakama:3.25.0
# start.sh visits the server's own address with it, so the free server stays awake
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY server/modules/build/index.js /nakama/data/modules/index.js
COPY server/rivalx.yml /nakama/data/rivalx.yml
COPY server/render/start.sh /nakama/start.sh
EXPOSE 7350
ENTRYPOINT ["/bin/sh", "/nakama/start.sh"]
