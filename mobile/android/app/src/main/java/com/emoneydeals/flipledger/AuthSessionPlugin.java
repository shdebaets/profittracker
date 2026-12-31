package com.emoneydeals.flipledger;

import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import androidx.activity.result.ActivityResultLauncher;
import androidx.browser.auth.AuthTabIntent;
import androidx.browser.customtabs.CustomTabsClient;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Opens a sign-in page in the phone's browser (Chrome's Auth Tab, or a Custom Tab on browsers
 * without one) and resolves with the app address it ends on. The Android twin of
 * mobile/ios/App/App/AuthSessionPlugin.swift, called from lib/phone-app.ts: Google refuses to sign
 * people in inside an app's own web view, so Whop and eBay sign-in can't run in the app's page.
 */
@CapacitorPlugin(name = "AuthSession")
public class AuthSessionPlugin extends Plugin {

    private static final String SCHEME = "com.emoneydeals.flipledger";
    private ActivityResultLauncher<Intent> launcher;
    private PluginCall pending;

    @Override
    public void load() {
        // Has to be registered while the activity is being created, before it starts.
        launcher = AuthTabIntent.registerActivityResultLauncher(getActivity(), this::onResult);
    }

    @PluginMethod
    public void start(PluginCall call) {
        String url = call.getString("url");
        String scheme = call.getString("scheme");
        if (url == null || scheme == null) {
            call.reject("url and scheme are required");
            return;
        }
        if (pending != null) pending.reject("Sign-in was closed", "CANCELLED");
        pending = call;
        getActivity()
            .runOnUiThread(() -> {
                try {
                    AuthTabIntent tab = new AuthTabIntent.Builder().build();
                    // Name the browser. Otherwise Android can hand our own sign-in address to the
                    // FlipLedger web app when that's installed too, or ask which one to open.
                    String browser = CustomTabsClient.getPackageName(getContext(), null);
                    if (browser != null) tab.intent.setPackage(browser);
                    tab.launch(launcher, Uri.parse(url), scheme);
                } catch (Exception e) {
                    fail("Couldn't open the sign-in window");
                }
            });
    }

    /** Auth Tab hands the address back here; closing it comes back as a cancel. */
    private void onResult(AuthTabIntent.AuthResult result) {
        if (result.resultCode == AuthTabIntent.RESULT_OK && result.resultUri != null) {
            finish(result.resultUri);
            return;
        }
        // A Custom Tab (browsers without Auth Tab) hands the address over through onNewIntent,
        // which can land just after this result, so wait a moment before calling it closed.
        new Handler(Looper.getMainLooper()).postDelayed(() -> {
            if (pending == null) return;
            PluginCall call = pending;
            pending = null;
            call.reject("Sign-in was closed", "CANCELLED");
        }, 750);
    }

    /** The Custom Tab route: the page goes to com.emoneydeals.flipledger://…, which opens this app. */
    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        Uri data = intent == null ? null : intent.getData();
        if (data != null && SCHEME.equals(data.getScheme())) finish(data);
    }

    private void finish(Uri uri) {
        if (pending == null) return;
        PluginCall call = pending;
        pending = null;
        JSObject ret = new JSObject();
        ret.put("url", uri.toString());
        call.resolve(ret);
    }

    private void fail(String message) {
        if (pending == null) return;
        PluginCall call = pending;
        pending = null;
        call.reject(message);
    }
}
