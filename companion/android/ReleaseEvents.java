package local.dsh.korea;

import java.io.*;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.function.IntConsumer;
import javax.net.ssl.HttpsURLConnection;

/** Foreground-only SSE. Reconnect only on connection loss, never poll the manifest. */
final class ReleaseEvents implements AutoCloseable {
    private final Thread worker;
    private volatile HttpsURLConnection connection;
    private volatile boolean closed;

    ReleaseEvents(String endpoint, IntConsumer receive) {
        worker = new Thread(() -> listen(endpoint, receive), "DSH release events");
        worker.start();
    }
    static int version(String line) {
        if (!line.matches("data: [1-9][0-9]{0,8}")) return 0;
        return Integer.parseInt(line.substring(6));
    }
    private void listen(String url, IntConsumer receive) {
        long delay = 1500;
        while (!closed) {
            try {
                HttpsURLConnection stream = (HttpsURLConnection) new URL(url).openConnection();
                connection = stream;
                if (closed) return;
                stream.setConnectTimeout(5000);
                stream.setReadTimeout(0);
                stream.setUseCaches(false);
                stream.setInstanceFollowRedirects(false);
                stream.setRequestProperty("Accept", "text/event-stream");
                stream.setRequestProperty("Accept-Encoding", "identity");
                int status = stream.getResponseCode();
                if (status == 404 || status == 405) return;
                if (status != 200) throw new IOException();
                String type = stream.getContentType();
                if (type == null || !type.startsWith("text/event-stream")) return;
                try (Reader in = new InputStreamReader(stream.getInputStream(), StandardCharsets.UTF_8)) {
                    StringBuilder line = new StringBuilder();
                    int ch;
                    while (!closed && (ch = in.read()) != -1) {
                        if (ch == '\n') {
                            int code = version(line.toString());
                            if (code != 0 && !closed) { receive.accept(code); delay = 1500; }
                            line.setLength(0);
                        } else if (ch != '\r') {
                            if (line.length() >= 128) throw new IOException();
                            line.append((char) ch);
                        }
                    }
                }
            } catch (IOException ignored) {
                // Only reconnect to the event feed. A network error never starts an install.
            } finally {
                if (connection != null) connection.disconnect();
                connection = null;
            }
            if (closed) return;
            try { Thread.sleep(delay); } catch (InterruptedException e) { return; }
            delay = Math.min(60000, delay * 2);
        }
    }
    @Override public void close() {
        closed = true;
        worker.interrupt();
        HttpsURLConnection old = connection;
        if (old != null) new Thread(old::disconnect, "DSH close events").start();
    }
}
