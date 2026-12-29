package com.emoneydeals.flipledger;

import android.os.Bundle;
import android.os.SystemClock;
import android.webkit.WebView;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

public class MainActivity extends BridgeActivity {

    private volatile boolean pageLoaded = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // The site loads over the network, so keep the launch screen up until the first page is in
        // instead of showing a blank page; it goes after 10 seconds whatever the page is doing.
        SplashScreen splash = SplashScreen.installSplashScreen(this);
        long started = SystemClock.uptimeMillis();
        splash.setKeepOnScreenCondition(() -> !pageLoaded && SystemClock.uptimeMillis() - started < 10_000);

        // Capacitor only finds plugins that come from npm packages; ours is registered here.
        registerPlugin(AuthSessionPlugin.class);
        super.onCreate(savedInstanceState);

        bridge.addWebViewListener(
            new WebViewListener() {
                @Override
                public void onPageLoaded(WebView webView) {
                    pageLoaded = true;
                }
            }
        );
    }
}
