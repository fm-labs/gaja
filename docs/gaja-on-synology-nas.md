# Run Gaja on Synology NAS

Run Gaja directly on Synology NAS using built-in Container Service

## Installation

- Create new Project
- Create new docker-compose.yaml


```yaml
services:
  gaja:
    image: fmlabs/gaja:latest
    container_name: gaja
    restart: unless-stopped
    ports:
      - "127.0.0.1:8088:8088"  # no authentication: keep it on localhost
    environment:
      TIKA_URL: http://tika:9998
    volumes:
      - /volume1/GAJA/data:/data # Gaja internal storage
      - /volume1/GAJA/documents:/documents:ro # User documents
    depends_on:
      - tika
    mem_limit: 2g
    cpus: 2.0

  tika:
    image: apache/tika:latest
    container_name: tika
    restart: unless-stopped
    ports:
      - "127.0.0.1:9998:9998"
    mem_limit: 2g
    cpus: 2.0
```