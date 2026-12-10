FROM modelmirror-rpg-next:hall531-final AS patch
USER root
COPY build-reader.mjs /tmp/build-reader.mjs
RUN node /tmp/build-reader.mjs
FROM modelmirror-rpg-next:hall531-final
COPY --from=patch /app/studio/memory-assembly.mjs /app/studio/memory-assembly.mjs
