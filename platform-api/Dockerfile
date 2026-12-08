FROM eclipse-temurin:25-jdk@sha256:eb239215d8ac266fa3bee3a79b24274dcfb53ce7e762d24d2147685435b1aaec AS build
WORKDIR /workspace
COPY . .
RUN ./mvnw -q -pl platform-api -am -DskipTests package

FROM eclipse-temurin:25-jre@sha256:9d77fb5aea608a432ba5d27f56955e785b8f7f2f646672f702d1c662d4de556c
WORKDIR /app
COPY --from=build /workspace/platform-api/target/platform-api-*-exec.jar app.jar
# Dateispeicher (ADR 0009): gehostet die Storage Box (CIFS, gehoert uid 1000), lokal ein benanntes
# Volume, das Besitz und Rechte dieses Verzeichnisses uebernimmt. Die API laeuft nicht als root.
RUN mkdir -p /data/files && chown 1000:1000 /data/files
USER 1000:1000
# Kein MaxRAMPercentage: ohne mem_limit saehe die JVM den RAM der ganzen VM.
ENV JAVA_TOOL_OPTIONS="-XX:+ExitOnOutOfMemoryError"
COPY --chmod=755 ops/docker/healthcheck.sh /usr/local/bin/healthcheck
HEALTHCHECK --interval=30s --timeout=8s --start-period=90s --retries=3 CMD ["healthcheck", "8080", "/actuator/health"]
ENV STONEINTELLIGENCE_FILE_STORAGE_DIR=/data/files
EXPOSE 8080
ENTRYPOINT ["java", "-jar", "/app/app.jar"]
