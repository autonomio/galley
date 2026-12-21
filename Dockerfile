# Galley as it is hosted: the whole application, paper engine included,
# served by `vite preview` (vite.config.ts mounts every route there).
FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# The engine the paper routes start, and the page.
RUN npm run build && npm run build:demo

FROM node:24-bookworm-slim
# What a paper's run uses beside node: pandoc and typst typeset it, pdftotext
# reads the PDFs it cites, zip packs its files, git fetches Canary and the
# software a paper evaluates, python3 runs a software evaluation, bubblewrap
# seals off the code a model writes (sandbox.ts), and ps and lsof find a run
# to stop.
RUN apt-get update \
 && apt-get install -y --no-install-recommends bubblewrap ca-certificates curl git lsof poppler-utils procps python3 unzip xz-utils zip \
 && rm -rf /var/lib/apt/lists/*
# The typesetters at the versions CI checks, verified the same way.
RUN cd /tmp \
 && curl --fail --silent --show-error --location --retry 3 -o pandoc.tar.gz https://github.com/jgm/pandoc/releases/download/3.14/pandoc-3.14-linux-amd64.tar.gz \
 && curl --fail --silent --show-error --location --retry 3 -o typst.tar.xz https://github.com/typst/typst/releases/download/v0.15.1/typst-x86_64-unknown-linux-musl.tar.xz \
 && echo 'c5f4720cdefb3f7bdc5d07202ef579feef0d1370773c873804dd8fdaa8c4f1b8  pandoc.tar.gz' | sha256sum --check \
 && echo 'a6d077d0a95eed5a2eba715b2dae06be954f624ccbf85758a03f389ded33118c  typst.tar.xz' | sha256sum --check \
 && tar -xzf pandoc.tar.gz && tar -xJf typst.tar.xz \
 && install -m 755 pandoc-3.14/bin/pandoc typst-x86_64-unknown-linux-musl/typst /usr/local/bin/ \
 && rm -rf /tmp/*
# uv makes Canary's, Astetik's and the analyses' Python environments on first use.
RUN curl --fail --silent --show-error --location https://astral.sh/uv/install.sh | env UV_INSTALL_DIR=/usr/local/bin UV_NO_MODIFY_PATH=1 sh
# The three families' CLIs. Each is signed in once inside the container, and
# its session is kept in the home volume below.
RUN npm install -g @anthropic-ai/claude-code @openai/codex && npm cache clean --force
# Antigravity's installer checks the binary against its release manifest's
# SHA-512. What it writes to the shell's profile stays in the throwaway home.
RUN curl --fail --silent --show-error --location https://antigravity.google/cli/install.sh | HOME=/tmp/agy bash -s -- --dir /usr/local/bin \
 && HOME=/tmp/agy agy --version \
 && rm -rf /tmp/agy
WORKDIR /app
COPY --from=build --chown=node:node /app /app
# Documents stay in /data. The papers, and the home the model sessions,
# Canary and the Python environments live in, are node's own volume: the
# documents volume's root belongs to root. A new image brings new CLIs, so
# they do not update themselves.
ENV GALLEY_DIR=/data/documents GALLEY_PAPERS=/home/node/papers PORT=5174 DISABLE_AUTOUPDATER=1
RUN install -d -o node -g node /data/documents /home/node/papers
USER node
VOLUME ["/data", "/home/node"]
EXPOSE 5174
CMD ["node", "node_modules/vite/bin/vite.js", "preview", "--host", "0.0.0.0"]
