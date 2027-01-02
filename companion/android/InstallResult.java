package local.dsh.korea;

import android.content.*;
import android.content.pm.PackageInstaller;
import java.lang.ref.WeakReference;

/** Only our explicit installer callback can reach this non-exported receiver. */
public final class InstallResult extends BroadcastReceiver {
    static WeakReference<Updates> screen = new WeakReference<>(null);
    @Override public void onReceive(Context c, Intent intent) {
        SharedPreferences prefs=c.getSharedPreferences("updates",0);
        int session=intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID,-1);
        if(session<0 || session!=prefs.getInt("session",-1))return;
        Updates active=screen.get();
        int status=intent.getIntExtra(PackageInstaller.EXTRA_STATUS,PackageInstaller.STATUS_FAILURE);
        if(status==PackageInstaller.STATUS_PENDING_USER_ACTION){
            Intent confirmation=intent.getParcelableExtra(Intent.EXTRA_INTENT);
            if(active!=null && confirmation!=null && active.confirm(confirmation))return;
            try{c.getPackageManager().getPackageInstaller().abandonSession(session);}catch(RuntimeException ignored){}
        }
        prefs.edit().remove("session").apply();
        if(active!=null)active.finished(status==PackageInstaller.STATUS_SUCCESS);
        else prefs.edit().putInt("lastStatus",status).apply();
    }
}
