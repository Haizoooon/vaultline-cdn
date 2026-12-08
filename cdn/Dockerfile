# syntax=docker/dockerfile:1
ARG NGINX_VERSION=1.27.5

FROM nginx:${NGINX_VERSION}-alpine AS brotli

ARG NGINX_VERSION
RUN apk add --no-cache --virtual .build-deps \
      gcc musl-dev make openssl-dev pcre2-dev zlib-dev linux-headers git curl brotli-dev \
 && mkdir -p /build \
 && cd /build \
 && curl -fsSL "https://nginx.org/download/nginx-${NGINX_VERSION}.tar.gz" | tar -xz \
 && git clone --depth 1 --recurse-submodules https://github.com/google/ngx_brotli.git \
 && mkdir -p ngx_brotli/deps/brotli/out \
 && cp /usr/lib/libbrotli*.so* ngx_brotli/deps/brotli/out/ \
 && cd "nginx-${NGINX_VERSION}" \
 && ./configure --with-compat --add-dynamic-module=../ngx_brotli \
 && make -j"$(nproc)" modules

FROM nginx:${NGINX_VERSION}-alpine

RUN apk add --no-cache openssl curl tzdata brotli-libs

COPY --from=brotli /build/nginx-1.27.5/objs/ngx_http_brotli_filter_module.so /usr/lib/nginx/modules/
COPY --from=brotli /build/nginx-1.27.5/objs/ngx_http_brotli_static_module.so /usr/lib/nginx/modules/

COPY nginx.conf /etc/nginx/nginx.conf
COPY snippets/ /etc/nginx/snippets/
COPY errors/ /etc/nginx/errors/
COPY entrypoint.sh /usr/local/bin/cdn-entrypoint.sh
RUN chmod +x /usr/local/bin/cdn-entrypoint.sh \
 && mkdir -p /data/config /data/logs /data/certs /data/files /data/private /data/thumbs /data/tmp \
 && chown -R nginx:nginx /data/logs /data/tmp /data/thumbs

EXPOSE 8080 8443/tcp 8443/udp

ENTRYPOINT ["/usr/local/bin/cdn-entrypoint.sh"]
CMD ["nginx", "-g", "daemon off;"]
