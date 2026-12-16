package local.dsh.korea;
import java.io.*;
import java.nio.file.*;
import java.util.*;

public class ReleaseTest {
    interface Check { void run() throws Exception; }
    static void rejected(Check c) throws Exception {
        try { c.run(); throw new AssertionError("invalid release was accepted"); }
        catch (IOException expected) { }
    }
    public static void main(String[] args) throws Exception {
        byte[] meta = Files.readAllBytes(Path.of(args[0]));
        byte[] apk = Files.readAllBytes(Path.of(args[1]));
        Release r = new Release(meta, args[2]);
        assert r.newerThan(r.code-1) && !r.newerThan(r.code) && !r.newerThan(r.code+1);
        assert ReleaseEvents.version("data: " + r.code) == r.code;
        for(String line : List.of("", ": ping", "data: -1", "data: 0", "data: 11111111111111", "data: url"))
            assert ReleaseEvents.version(line) == 0;
        OutputStream sink = OutputStream.nullOutputStream();
        r.copyChecked(new ByteArrayInputStream(apk), sink);
        rejected(() -> new Release(meta, "wrong.app"));
        rejected(() -> new Release(new byte[2049], args[2]));
        rejected(() -> r.copyChecked(new ByteArrayInputStream(Arrays.copyOf(apk,apk.length-1)),sink));
        rejected(() -> r.copyChecked(new ByteArrayInputStream(Arrays.copyOf(apk,apk.length+1)),sink));
        apk[0] ^= 1;
        rejected(() -> r.copyChecked(new ByteArrayInputStream(apk),sink));
        System.out.println("Release checks passed: " + r.appId + " " + r.name);
    }
}
