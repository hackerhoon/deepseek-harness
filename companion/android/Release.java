package local.dsh.korea;

import java.io.*;
import java.util.Properties;
import java.security.*;

final class Release {
    final String name, digest, appId;
    final int code, size;
    Release(byte[] bytes, String expectedId) throws IOException {
        if (bytes.length > 2048) throw new IOException("metadata");
        Properties p = new Properties();
        p.load(new ByteArrayInputStream(bytes));
        appId = p.getProperty("package","");
        name = p.getProperty("version","");
        digest = p.getProperty("sha256","");
        code = number(p, "code");
        size = number(p, "size");
        if (!appId.equals(expectedId) || !name.matches("[0-9]+([.][0-9]+){2}") ||
            !digest.matches("[a-f0-9]{64}") || size > 16*1024*1024) throw new IOException("metadata");
    }
    private static int number(Properties p, String key) throws IOException {
        try {
            int n = Integer.parseInt(p.getProperty(key,""));
            if (n > 0) return n;
        } catch (NumberFormatException ignored) {}
        throw new IOException(key);
    }
    boolean newerThan(long installed) { return code > installed; }
    void copyChecked(InputStream in, OutputStream out) throws IOException, GeneralSecurityException {
        MessageDigest sum = MessageDigest.getInstance("SHA-256");
        byte[] buf = new byte[16384];
        int total = 0, n;
        while ((n = in.read(buf)) != -1) {
            if (n > size - total) throw new IOException("length");
            total += n; sum.update(buf,0,n); out.write(buf,0,n);
        }
        StringBuilder hex = new StringBuilder();
        for (byte b : sum.digest()) hex.append(Integer.toHexString(256+(b & 255)).substring(1));
        if (total != size || !hex.toString().equals(digest)) throw new IOException("verification");
    }
}
