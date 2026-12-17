# RivalX game server image: official Nakama + RivalX logic baked in.
FROM heroiclabs/nakama:3.25.0
COPY server/modules/build/index.js /nakama/data/modules/index.js
COPY server/rivalx.yml /nakama/data/rivalx.yml
COPY server/render/start.sh /nakama/start.sh
EXPOSE 7350
ENTRYPOINT ["/bin/sh", "/nakama/start.sh"]
