package local.dsh.korea;

import android.app.*;
import android.content.*;
import android.content.pm.*;
import android.net.Uri;
import android.os.*;
import android.provider.Settings;
import android.widget.*;
import java.io.*;
import java.lang.ref.WeakReference;
import java.net.*;
import java.util.Arrays;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;
import javax.net.ssl.HttpsURLConnection;

/** Only a verified newer build of this exact app can enter the system installer. */
final class Updates {
    private final MainActivity a;
    private final SharedPreferences prefs;
    private final ExecutorService io=Executors.newSingleThreadExecutor();
    private volatile boolean foreground;
    private boolean busy, installing, waitingPermission, pending;
    private Release ready;
    private ReleaseEvents events;
    private int epoch, announced;
    private final long installedCode;
    void review(){if(!busy && ready!=null)offer();else settings();}
    private AlertDialog prompt;
    private final File apk;
    private final String version;
    Updates(MainActivity a) {
        this.a=a;
        prefs=a.getSharedPreferences("updates",0);
        apk=new File(a.getCacheDir(),"dsh-update.apk");
        try{
            PackageInfo info=a.getPackageManager().getPackageInfo(a.getPackageName(),0);
            version=info.versionName;installedCode=info.getLongVersionCode();
        }
        catch(PackageManager.NameNotFoundException ex){throw new IllegalStateException(ex);}
        if(!version.equals(prefs.getString("installed",""))){
            prefs.edit().putString("installed",version).remove("session").remove("deferred").remove("lastStatus").apply();
            apk.delete();
        }
    }
    String version(){return version;}
    boolean auto(){return prefs.getBoolean("auto",true);}
    boolean allowed(){return a.getPackageManager().canRequestPackageInstalls();}
    void pause(){
        foreground=false;
        stopEvents();
        if(InstallResult.screen.get()==this)InstallResult.screen.clear();
    }
    private void stopEvents(){
        epoch++;
        if(events!=null){events.close();events=null;}
    }
    void close(){stopEvents();io.shutdownNow();}
    void serverChanged(){
        ready=null;pending=false;a.announce(null);
        prefs.edit().remove("deferred").apply();
        startEvents();
    }
    private void startEvents(){startEvents(true);}
    private void startEvents(boolean snapshot){
        stopEvents();
        String host=a.origin();
        if(!foreground || !auto() || host==null)return;
        int generation=epoch;
        announced=0;
        String url=Config.PUBLIC ? host+"dsh-android/events" : "https://"+Config.HOST+":18746/events";
        events=new ReleaseEvents(url,code->a.runOnUiThread(()->{
            if(generation!=epoch || code<=installedCode || code<=announced || !foreground || !auto())return;
            announced=code;
            if(ready!=null && ready.code>=code || code==prefs.getInt("deferred",-1))return;
            if(busy)pending=true;
            else check(false);
        }));
        // One snapshot when opened, also works on servers without an event stream.
        if(snapshot){if(!busy)check(false);else pending=true;}
    }
    private void idle(){
        busy=false;
        if(!pending)return;
        pending=false;
        if(foreground && auto() && (ready==null || ready.code<announced))check(false);
    }
    void resume(){
        foreground=true;
        if(ready!=null)a.announce(ready.name);
        InstallResult.screen=new WeakReference<>(this);
        if(prefs.contains("lastStatus")){
            int status=prefs.getInt("lastStatus",PackageInstaller.STATUS_FAILURE);
            prefs.edit().remove("lastStatus").apply();
            installing=false;
            finished(status==PackageInstaller.STATUS_SUCCESS);
        }else if(installing && (!prefs.contains("session") || a.getPackageManager().getPackageInstaller().getSessionInfo(prefs.getInt("session",-1))==null)){
            prefs.edit().remove("session").apply();installing=false;busy=false;
        }else if(busy && prefs.contains("session") && a.getPackageManager().getPackageInstaller().getSessionInfo(prefs.getInt("session",-1))==null){
            prefs.edit().remove("session").apply();busy=false;
        }
        if(waitingPermission){
            waitingPermission=false;
            if(allowed() && ready!=null)offer();
            else toast(allowed()?"업데이트 설치를 허용했습니다.":"설치를 허용하지 않아 기존 버전을 유지합니다.");
            startEvents(false);
        } else startEvents();
    }
    void settings(){
        if(!foreground)return;
        LinearLayout box=new LinearLayout(a);box.setOrientation(LinearLayout.VERTICAL);
        int pad=Math.round(22*a.getResources().getDisplayMetrics().density);
        box.setPadding(pad,pad,pad,pad/2);
        Switch toggle=new Switch(a);toggle.setText("새 버전 자동 확인 및 다운로드");toggle.setTextSize(16);
        toggle.setChecked(auto());
        toggle.setOnCheckedChangeListener((b,on)->{
            prefs.edit().putBoolean("auto",on).apply();
            if(on)startEvents();else stopEvents();
        });
        box.addView(toggle);
        TextView hint=new TextView(a);hint.setTextSize(14);hint.setPadding(0,pad/2,0,pad/2);
        hint.setText("앱을 열면 새 버전을 확인합니다. 사용 중에는 새 버전이 배포될 때만 상단에 알려 드립니다. 직접 업데이트를 눌러야 설치됩니다.\n\n설치 권한  "+(allowed()?"허용됨":"허용 필요"));
        box.addView(hint);
        AlertDialog.Builder b=new AlertDialog.Builder(a).setTitle("Android 앱 업데이트 · "+version)
            .setView(box).setNegativeButton("닫기",null)
            .setPositiveButton("지금 확인",(d,w)->check(true));
        if(!allowed())b.setNeutralButton("설치 허용 설정",(d,w)->permission());
        b.show();
    }
    void check(boolean manual){
        String host=a.origin();
        if(host==null){if(manual)toast("Mac 주소를 먼저 입력하세요.");return;}
        if(busy){if(manual)toast("업데이트 처리 중입니다.");return;}
        busy=true;
        if(manual)toast("새 버전을 확인합니다.");
        io.execute(()->{
            try{
                String base=Config.PUBLIC ? host+"dsh-android/" : "https://"+Config.HOST+":18745/";
                ByteArrayOutputStream buf=new ByteArrayOutputStream();
                fetch(base+"release.properties",null,buf);
                Release r=new Release(buf.toByteArray(),a.getPackageName());
                PackageInfo self=installed();
                if(!r.newerThan(self.getLongVersionCode())){
                    a.runOnUiThread(()->{ready=null;a.announce(null);apk.delete();if(manual)toast("최신 버전입니다. "+version);idle();});
                    return;
                }
                if(!manual && (!auto()||prefs.getInt("deferred",-1)==r.code)){end();return;}
                if(!host.equals(a.origin())){end();return;}
                File temp=new File(a.getCacheDir(),"dsh-update.part");
                try{
                    boolean reuse=false;
                    if(apk.isFile() && apk.length()==r.size){
                        try{verify(r,apk,self);reuse=true;}catch(Exception bad){apk.delete();}
                    }
                    if(!reuse){
                        try(FileOutputStream out=new FileOutputStream(temp)){fetch(base+"DSH-Korea.apk",r,out);}
                        verify(r,temp,self);
                        if(!temp.renameTo(apk))throw new IOException();
                    }
                }finally{temp.delete();}
                a.runOnUiThread(()->{
                    if(host.equals(a.origin()) && (manual || auto())){
                        ready=r;
                        if(foreground)a.announce(r.name);
                        if(manual && foreground)offer();
                    }
                    idle();
                });
            }catch(Exception e){
                a.runOnUiThread(()->{idle();if(manual)toast("업데이트 확인에 실패했습니다. Mac 연결과 설치 파일을 확인하세요.");});
            }
        });
    }
    private void end(){a.runOnUiThread(this::idle);}
    private void fetch(String url,Release release,OutputStream out)throws Exception{
        HttpsURLConnection c=(HttpsURLConnection)new URL(url).openConnection();
        c.setConnectTimeout(4500);c.setReadTimeout(8000);
        c.setUseCaches(false);c.setInstanceFollowRedirects(false);
        c.setRequestProperty("Accept-Encoding","identity");
        try {
            if(c.getResponseCode()!=200)throw new IOException();
            try(InputStream in=c.getInputStream()){
                if(release!=null)release.copyChecked(in,out);
                else{
                    byte[] b=new byte[1024];int total=0,n;
                    while((n=in.read(b))!=-1){total+=n;if(total>2048)throw new IOException();out.write(b,0,n);}
                }
            }
        }finally{c.disconnect();}
    }
    private PackageInfo installed()throws Exception{
        return a.getPackageManager().getPackageInfo(a.getPackageName(),PackageManager.GET_SIGNING_CERTIFICATES);
    }
    private void verify(Release r,File file,PackageInfo self)throws Exception{
        try(FileInputStream in=new FileInputStream(file)){
            r.copyChecked(in,new OutputStream(){public void write(int b){} public void write(byte[] b,int off,int len){}});
        }
        PackageInfo p=a.getPackageManager().getPackageArchiveInfo(file.getAbsolutePath(),PackageManager.GET_SIGNING_CERTIFICATES);
        if(p==null || !a.getPackageName().equals(p.packageName) || p.getLongVersionCode()!=r.code ||
           !r.newerThan(self.getLongVersionCode()) || !r.name.equals(p.versionName) ||
           p.signingInfo==null || self.signingInfo==null ||
           p.signingInfo.getApkContentsSigners().length!=1 ||
           !Arrays.equals(p.signingInfo.getApkContentsSigners(),self.signingInfo.getApkContentsSigners()))
            throw new SecurityException("Unexpected package");
    }
    private void offer(){
        if(ready==null || !foreground || (prompt!=null&&prompt.isShowing()))return;
        Release choice=ready;
        prompt=new AlertDialog.Builder(a).setTitle("DSH 한국어 "+ready.name)
            .setMessage("기존 DSH 한국어 앱을 유지한 채 새 버전으로 업데이트합니다. 설치하면 앱이 잠시 닫힐 수 있으므로 작성 중인 내용을 먼저 저장하세요."+
                (allowed()?"":"\n\nAndroid에서 이 앱의 설치 권한을 허용한 뒤 돌아오세요."))
            .setNegativeButton("나중에",(d,w)->snooze()).setOnCancelListener(d->snooze())
            .setPositiveButton(allowed()?"업데이트":"설정 열기",(d,w)->{if(ready!=choice){offer();return;}if(allowed())install();else permission();}).show();
    }
    private void snooze(){
        if(ready!=null)prefs.edit().putInt("deferred",ready.code).apply();
        a.announce(null);ready=null;
    }
    private void permission(){
        try{
            waitingPermission=true;
            a.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+a.getPackageName())));
        }catch(ActivityNotFoundException e){waitingPermission=false;toast("기기 설정에서 이 앱의 설치 권한을 확인하세요.");}
    }
    private void install(){
        if(busy){toast("확인 중입니다. 잠시 후 다시 시도하세요.");return;}
        if(ready==null || !foreground || !allowed())return;
        Release r=ready;
        busy=true;
        installing=true;
        prefs.edit().remove("lastStatus").apply();
        toast("DSH 한국어 "+r.name+" 업데이트 중");
        io.execute(()->{
            PackageInstaller pi=a.getPackageManager().getPackageInstaller();
            int id=-1;
            try{
                verify(r,apk,installed());
                int old=prefs.getInt("session",-1);
                if(old>=0 && pi.getSessionInfo(old)!=null){
                    try{pi.abandonSession(old);}catch(RuntimeException ignored){}
                }
                PackageInstaller.SessionParams params=new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
                params.setAppPackageName(a.getPackageName());
                params.setSize(r.size);
                if(Build.VERSION.SDK_INT>=31)params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED);
                id=pi.createSession(params);
                try(PackageInstaller.Session s=pi.openSession(id)){
                    try(InputStream in=new FileInputStream(apk); OutputStream out=s.openWrite("base.apk",0,r.size)){
                        r.copyChecked(in,out);s.fsync(out);
                    }
                    if(!foreground)throw new InterruptedException();
                    int flags=PendingIntent.FLAG_UPDATE_CURRENT;
                    if(Build.VERSION.SDK_INT>=31)flags|=PendingIntent.FLAG_MUTABLE;
                    Intent result=new Intent(a,InstallResult.class).setAction(a.getPackageName()+".UPDATE_RESULT");
                    PendingIntent sender=PendingIntent.getBroadcast(a,id,result,flags);
                    prefs.edit().putInt("session",id).commit();
                    s.commit(sender.getIntentSender());
                }
            }catch(Exception problem){
                if(id>=0)try{pi.abandonSession(id);}catch(Exception ignored){}
                a.runOnUiThread(()->finished(false));
            }
        });
    }
    boolean confirm(Intent intent){
        if(!foreground)return false;
        try{a.startActivity(intent);return true;}catch(RuntimeException e){return false;}
    }
    void finished(boolean ok){
        installing=false;
        busy=false;
        if(ok){apk.delete();ready=null;a.announce(null);}
        else snooze();
        toast(ok?"기존 앱을 최신 버전으로 업데이트했습니다.":"설치를 완료하지 않아 기존 버전을 유지합니다.");
    }
    private void toast(String s){if(foreground)Toast.makeText(a,s,Toast.LENGTH_LONG).show();}
}
