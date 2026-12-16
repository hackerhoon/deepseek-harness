package local.dsh.korea;
import android.app.*;
import android.content.*;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.net.URI;

public final class MainActivity extends Activity {
    private WebView web;
    private LinearLayout panel;
    private TextView title, detail, notice;
    private ValueCallback<Uri[]> upload;
    private boolean offline, launchedVpn;
    private Updates updates;
    private String server;
    String origin(){return server;}
    private void chooseServer(){
        EditText field=new EditText(this);
        field.setHint("https://server.example.org");
        field.setSingleLine(true);
        field.setInputType(android.text.InputType.TYPE_CLASS_TEXT|android.text.InputType.TYPE_TEXT_VARIATION_URI);
        if(server!=null)field.setText(server);
        FrameLayout holder=new FrameLayout(this);holder.setPadding(dp(22),dp(10),dp(22),0);holder.addView(field);
        AlertDialog dialog=new AlertDialog.Builder(this).setTitle("DSH 서버 연결")
            .setMessage("본인이 운영하는 HTTPS 서버 주소를 입력하세요. 기기에서 신뢰하는 인증서가 필요합니다.")
            .setView(holder).setNegativeButton("취소",null).setPositiveButton("연결",null).create();
        dialog.show();
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v->{
            try{
                URI u=new URI(field.getText().toString().trim());
                if(!"https".equals(u.getScheme()) || u.getHost()==null || u.getUserInfo()!=null ||
                    u.getRawQuery()!=null || u.getRawFragment()!=null || u.getPort()>65535 || u.getPort()==0 ||
                    !("".equals(u.getRawPath())||"/".equals(u.getRawPath())))throw new IllegalArgumentException();
                server="https://"+u.getRawAuthority()+"/";
                getSharedPreferences("connection",0).edit().putString("origin",server).apply();
                dialog.dismiss();updates.serverChanged();retry();
            }catch(Exception e){field.setError("경로, 계정 정보, 로그인 코드가 없는 HTTPS 주소를 입력하세요.");}
        });
    }
    private int dp(int i) { return Math.round(i * getResources().getDisplayMetrics().density); }
    private TextView line(String value, int size, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setTextSize(size); t.setText(value); t.setTextColor(color);
        t.setTypeface(Typeface.create("sans-serif",bold ? Typeface.BOLD : Typeface.NORMAL));
        t.setGravity(Gravity.CENTER); t.setPadding(0,dp(8),0,dp(8));
        panel.addView(t,new LinearLayout.LayoutParams(-1,-2)); return t;
    }
    private void action(String label, boolean main, View.OnClickListener listener) {
        TextView t = line(label,16,main ? Color.WHITE : 0xff244ddf,true);
        GradientDrawable shape = new GradientDrawable(); shape.setCornerRadius(dp(16));
        shape.setColor(main ? 0xff244ddf : 0xffe6ecff); t.setBackground(shape);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1,dp(54));
        lp.topMargin=dp(12); t.setLayoutParams(lp); t.setOnClickListener(listener); t.setFocusable(true);
    }
    private boolean trusted(Uri u) {
        return server!=null && "https".equals(u.getScheme()) && u.getUserInfo()==null
            && Uri.parse(server).getEncodedAuthority().equals(u.getEncodedAuthority());
    }
    private void retry() {
        if(server==null){chooseServer();return;}
        offline=false; panel.setVisibility(View.GONE); web.setVisibility(View.VISIBLE);
        web.loadUrl(server);
    }
    private void failed() {
        offline=true; web.setVisibility(View.INVISIBLE); panel.setVisibility(View.VISIBLE);
        title.setText(Config.PUBLIC?"서버에 연결할 수 없습니다":"Mac에 연결할 수 없습니다");
        detail.setText(Config.PUBLIC ? "서버 주소와 네트워크 연결을 확인하세요." :
            "Mac에서 DSH 한국어를 실행하고 두 기기의 Tailscale 연결을 확인하세요.\n\n"+Config.HOST);
    }
    @Override public void onCreate(Bundle b) {
        super.onCreate(b);
        updates=new Updates(this);
        server=Config.PUBLIC?getSharedPreferences("connection",0).getString("origin",null)
            :"https://"+Config.HOST+":"+Config.PORT+"/";
        FrameLayout root=new FrameLayout(this);
        root.setBackgroundColor(0xfff7f9ff);
        LinearLayout body=new LinearLayout(this);body.setOrientation(LinearLayout.VERTICAL);
        root.addView(body,new FrameLayout.LayoutParams(-1,-1));
        notice=new TextView(this);notice.setTextSize(15);notice.setGravity(Gravity.CENTER);
        notice.setBackgroundColor(0xffe5ecff);notice.setTextColor(0xff1532a6);
        notice.setPadding(dp(14),dp(12),dp(14),dp(12));notice.setVisibility(View.GONE);
        notice.setOnClickListener(v->updates.review());
        body.addView(notice,new LinearLayout.LayoutParams(-1,-2));
        web=new WebView(this); body.addView(web,new LinearLayout.LayoutParams(-1,0,1));
        panel=new LinearLayout(this); panel.setOrientation(LinearLayout.VERTICAL);
        panel.setGravity(Gravity.CENTER); panel.setPadding(dp(30),0,dp(30),0);
        root.addView(panel,new FrameLayout.LayoutParams(-1,-1));
        line("DSH   /   한국어",16,0xff244ddf,true);
        title=line("",24,0xff16213c,true); detail=line("",15,0xff4d5b75,false);
        action("다시 연결",true,v->retry());
        action("Android 앱 업데이트",false,v->updates.settings());
        if(Config.PUBLIC)action("서버 주소 변경",false,v->chooseServer());
        action("Tailscale 열기",false,v->{
            Intent i=getPackageManager().getLaunchIntentForPackage("com.tailscale.ipn");
            if(i!=null){launchedVpn=true;startActivity(i);}
            else Toast.makeText(this,"Tailscale 앱을 설치해 주세요.",Toast.LENGTH_LONG).show();
        });
        root.setOnApplyWindowInsetsListener((v,i)->{
            Insets a=i.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
            v.setPadding(a.left,a.top,a.right,a.bottom);return WindowInsets.CONSUMED;
        });
        setContentView(root);
        WebSettings s=web.getSettings();
        s.setJavaScriptEnabled(true);s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setUserAgentString(s.getUserAgentString()+" DSHKorea/"+updates.version()+" Android");
        CookieManager.getInstance().setAcceptThirdPartyCookies(web,false);
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView w,WebResourceRequest r){
                Uri u=r.getUrl();
                if(trusted(u) && "/.dsh-korea/android-updates".equals(u.getPath())){
                    if(r.isForMainFrame() && r.hasGesture())updates.settings();
                    return true;
                }
                if(trusted(u))return false;
                if(r.isForMainFrame() && r.hasGesture() && "https".equals(u.getScheme())){
                    try{startActivity(new Intent(Intent.ACTION_VIEW,u));}catch(ActivityNotFoundException ignored){}
                }
                return true;
            }
            @Override public void onReceivedError(WebView w,WebResourceRequest r,WebResourceError e){
                if(r.isForMainFrame())failed();
            }
            @Override public void onReceivedHttpError(WebView w,WebResourceRequest r,WebResourceResponse e){
                if(r.isForMainFrame() && e.getStatusCode()>=500)failed();
            }
            @Override public void onReceivedSslError(WebView w,SslErrorHandler h,android.net.http.SslError e){
                h.cancel();failed();detail.setText("Mac의 인증서를 확인할 수 없습니다. Mac 앱에서 최신 설치 파일을 받아 주세요.");
            }
        });
        web.setWebChromeClient(new WebChromeClient(){
            @Override public boolean onShowFileChooser(WebView w,ValueCallback<Uri[]> cb,FileChooserParams opt){
                if(w.getUrl()==null||!trusted(Uri.parse(w.getUrl())))return false;
                if(upload!=null)upload.onReceiveValue(null);upload=cb;
                Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                    .putExtra(Intent.EXTRA_ALLOW_MULTIPLE,opt.getMode()==FileChooserParams.MODE_OPEN_MULTIPLE);
                try{startActivityForResult(i,7);}catch(ActivityNotFoundException e){upload=null;return false;}return true;
            }
        });
        if(Build.VERSION.SDK_INT>=33)getOnBackInvokedDispatcher().registerOnBackInvokedCallback(0,this::back);
        if(server==null){failed();chooseServer();}else retry();
    }
    void announce(String version){
        notice.setVisibility(version==null?View.GONE:View.VISIBLE);
        if(version!=null)notice.setText("업데이트 준비 완료  ·  "+version+"  ›  설치하기");
    }
    private void back(){if(!offline&&web.canGoBack())web.goBack();else moveTaskToBack(true);}
    @Override public void onBackPressed(){back();}
    @Override protected void onActivityResult(int request,int result, Intent data){
        super.onActivityResult(request,result,data);
        if(request!=7||upload==null)return;
        Uri[] values=null;
        if(result==RESULT_OK && data!=null){
            ClipData clip=data.getClipData();
            if(clip!=null){
                values=new Uri[clip.getItemCount()];
                for(int n=0;n<values.length;n++)values[n]=clip.getItemAt(n).getUri();
            }else if(data.getData()!=null)values=new Uri[]{data.getData()};
        }
        upload.onReceiveValue(values); upload=null;
    }
    @Override protected void onResume(){super.onResume();updates.resume();if(launchedVpn){launchedVpn=false;retry();}}
    @Override protected void onPause(){updates.pause();CookieManager.getInstance().flush();super.onPause();}
    @Override protected void onDestroy(){updates.close();if(upload!=null)upload.onReceiveValue(null);web.destroy();super.onDestroy();}
}
