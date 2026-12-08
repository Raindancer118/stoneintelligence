FROM eclipse-temurin:25-jdk@sha256:eb239215d8ac266fa3bee3a79b24274dcfb53ce7e762d24d2147685435b1aaec AS build
WORKDIR /workspace
COPY . .
RUN ./mvnw -q -pl mcp-adapter -am -DskipTests package

FROM eclipse-temurin:25-jre@sha256:9d77fb5aea608a432ba5d27f56955e785b8f7f2f646672f702d1c662d4de556c
RUN useradd --system --uid 10001 --no-create-home mcp
WORKDIR /app
COPY --from=build /workspace/mcp-adapter/target/mcp-adapter-*-exec.jar app.jar
USER mcp
# Kein MaxRAMPercentage: ohne mem_limit saehe die JVM den RAM der ganzen VM.
ENV JAVA_TOOL_OPTIONS="-XX:+ExitOnOutOfMemoryError"
COPY --chmod=755 ops/docker/healthcheck.sh /usr/local/bin/healthcheck
HEALTHCHECK --interval=30s --timeout=8s --start-period=90s --retries=3 CMD ["healthcheck", "8082", "/actuator/health"]
EXPOSE 8082
ENTRYPOINT ["java", "-jar", "/app/app.jar"]
