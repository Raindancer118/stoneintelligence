package de.tstieh.stoneintelligence.platform;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.stream.IntStream;
import de.tstieh.stoneintelligence.platform.security.TestJwtSupport;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import static org.assertj.core.api.Assertions.assertThat;

/** Oeffentlich erreichbar hinter einem Proxy: {@code X-Forwarded-*} wird ausgewertet (faellt das weg, startet die Anwendung trotzdem klaglos), Anonyme sind begrenzt. */
@Testcontainers
@Import(TestJwtSupport.class)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
    "STONEINTELLIGENCE_SCIM_TOKEN=scim-test-token-0123456789-abcdefghijklmnop",
    "stoneintelligence.ratelimit.capacity=3", "stoneintelligence.ratelimit.refill-per-second=0.001"})
class BehindReverseProxyIT {

    @Container
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>(TestImages.POSTGRES)
        .withDatabaseName("stoneintelligence").withUsername("stoneintelligence").withPassword("test");

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
    }

    @LocalServerPort
    private int port;

    private final HttpClient http = HttpClient.newHttpClient();

    private HttpResponse<String> get(String path, String... headers) throws Exception {
        return http.send(HttpRequest.newBuilder(URI.create("http://localhost:" + port + path)).headers(headers).build(),
            HttpResponse.BodyHandlers.ofString());
    }

    @Test
    void should_nameThePublicHttpsAddress_inScimLocations() throws Exception {
        var config = get("/scim/v2/ServiceProviderConfig", "Authorization", "Bearer scim-test-token-0123456789-abcdefghijklmnop",
            "X-Forwarded-Proto", "https", "X-Forwarded-Host", "si.example.org");

        assertThat(config.body()).contains("\"https://si.example.org/scim/v2/ServiceProviderConfig\"");
    }

    @Test
    void should_limitAnonymousRequests_perVisitorBehindTheProxy() throws Exception {
        var statuses = IntStream.range(0, 5).map(i -> invitation("203.0.113.7")).toArray();

        assertThat(statuses).containsExactly(422, 422, 422, 429, 429);
        assertThat(invitation("203.0.113.8")).as("another visitor is not held back").isEqualTo(422);
    }

    @Test
    void should_keepNoSession_forAnonymousRequests() throws Exception {
        var refused = get("/api/v1/vaults", "Accept", "*/*");

        assertThat(refused.statusCode()).isEqualTo(401);
        assertThat(refused.headers().allValues("Set-Cookie")).as("a session per refused request would fill the memory").isEmpty();
    }

    private int invitation(String visitor) {
        try {
            return get("/api/v1/invitations/unknown", "X-Forwarded-For", visitor).statusCode();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }
}
