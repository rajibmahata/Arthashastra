FROM postgres:16-alpine
RUN apk add --no-cache age tzdata \
    && mkdir -p /backups && chown postgres:postgres /backups
COPY backup.sh restore.sh entrypoint.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/*.sh
ENV TZ=Asia/Kolkata
USER postgres
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
