/**
 * The code an app's developer pastes, one whole screen per framework.
 *
 * ⚠ **Each file covers the same list, SahajAtlasWeb's `docs/embedding.md` § "In a mobile app":**
 * links that leave the map, location, Back, the keyboard, and the `SahajAtlasHost` messages. An
 * installed app keeps what it shipped with, so add to a file only what that guide promises.
 *
 * ⚠ **A link leaves only when the whole page would move.** The map holds frames of its own (the
 * captcha), and sending a frame's address to the browser breaks registration.
 *
 * Nothing in this repo compiles these. Build each one in a real project before changing it.
 */

export const swiftScreen = (origin: string) => `import SwiftUI
import UIKit
import WebKit

struct AtlasScreen: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> AtlasViewController {
        AtlasViewController()
    }

    func updateUIViewController(_ controller: AtlasViewController, context: Context) {}
}

final class AtlasViewController: UIViewController, WKNavigationDelegate, WKUIDelegate {
    private let mapURL = URL(string: "${origin}/?key=\\(Bundle.main.infoDictionary!["SahajAtlasKey"]!)")!

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground

        let configuration = WKWebViewConfiguration()
        let content = configuration.userContentController
        content.add(AtlasHost(screen: self), name: "SahajAtlasHost")
        // The map looks for the object on window, where iOS does not put it.
        content.addUserScript(WKUserScript(
            source: "window.SahajAtlasHost = window.webkit.messageHandlers.SahajAtlasHost",
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        ))

        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        webView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(webView)
        let safeArea = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: safeArea.topAnchor),
            webView.bottomAnchor.constraint(equalTo: safeArea.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: safeArea.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: safeArea.trailingAnchor),
        ])
        webView.load(URLRequest(url: mapURL))
    }

    // Phone numbers, emails and other websites open outside the map.
    func webView(
        _ webView: WKWebView,
        decidePolicyFor action: WKNavigationAction
    ) async -> WKNavigationActionPolicy {
        guard let url = action.request.url else { return .cancel }
        let isFrame = action.targetFrame?.isMainFrame == false
        if isFrame || url.host == mapURL.host { return .allow }
        await UIApplication.shared.open(url)
        return .cancel
    }

    // A link to another view of the map that asks for a new window.
    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for action: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        webView.load(action.request)
        return nil
    }
}

/// The map asks the app to share a page, or a file such as a calendar entry.
final class AtlasHost: NSObject, WKScriptMessageHandler {
    private weak var screen: UIViewController?

    init(screen: UIViewController) {
        self.screen = screen
    }

    private struct Message: Decodable {
        let type: String
        let url: URL?
        let name: String?
        let data: Data?
    }

    func userContentController(
        _ content: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        guard let text = message.body as? String,
              let message = try? JSONDecoder().decode(Message.self, from: Data(text.utf8))
        else { return }

        if message.type == "share", let url = message.url {
            share(url)
        } else if message.type == "file", let name = message.name, let data = message.data {
            let file = FileManager.default.temporaryDirectory
                .appendingPathComponent((name as NSString).lastPathComponent)
            guard (try? data.write(to: file)) != nil else { return }
            share(file)
        }
    }

    private func share(_ item: URL) {
        guard let screen else { return }
        let sheet = UIActivityViewController(activityItems: [item], applicationActivities: nil)
        // Where the share sheet points on an iPad.
        sheet.popoverPresentationController?.sourceView = screen.view
        sheet.popoverPresentationController?.sourceRect = CGRect(
            x: screen.view.bounds.midX, y: screen.view.bounds.midY, width: 1, height: 1
        )
        screen.present(sheet, animated: true)
    }
}
`

export const kotlinScreen = (origin: string) => `package com.example.app // your app's own package

import android.Manifest
import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.util.Base64
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.addCallback
import androidx.activity.result.contract.ActivityResultContracts.RequestMultiplePermissions
import androidx.core.app.ShareCompat
import androidx.core.content.FileProvider
import java.io.File
import org.json.JSONObject

class AtlasFileProvider : FileProvider()

class AtlasActivity : ComponentActivity() {
    private val mapUrl = Uri.parse("${origin}/?key=" + BuildConfig.SAHAJ_ATLAS_KEY)
    private var answerLocation: (Boolean) -> Unit = {}
    private val askLocation = registerForActivityResult(RequestMultiplePermissions()) { answers ->
        answerLocation(answers.values.any { it })
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val webView = WebView(this)
        val screen = FrameLayout(this)
        // Keeps the map clear of the system bars and the keyboard.
        screen.fitsSystemWindows = true
        screen.addView(webView)
        setContentView(screen)

        // Back goes to the last view of the map, then closes the screen.
        onBackPressedDispatcher.addCallback(this) {
            if (webView.canGoBack()) webView.goBack() else finish()
        }

        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        webView.addJavascriptInterface(AtlasHost(), "SahajAtlasHost")

        webView.webViewClient = object : WebViewClient() {
            // Phone numbers, emails and other websites open outside the map.
            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                if (!request.isForMainFrame || request.url.host == mapUrl.host) return false
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, request.url))
                } catch (_: ActivityNotFoundException) {
                    // No app on this phone opens the link.
                }
                return true
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onGeolocationPermissionsShowPrompt(
                origin: String,
                callback: GeolocationPermissions.Callback
            ) {
                answerLocation = { granted -> callback.invoke(origin, granted, false) }
                askLocation.launch(
                    arrayOf(
                        Manifest.permission.ACCESS_FINE_LOCATION,
                        Manifest.permission.ACCESS_COARSE_LOCATION
                    )
                )
            }
        }

        webView.loadUrl(mapUrl.toString())
    }

    /** The map asks the app to share a page, or a file such as a calendar entry. */
    private inner class AtlasHost {
        @JavascriptInterface
        fun postMessage(text: String) {
            val message = JSONObject(text)
            val share = ShareCompat.IntentBuilder(this@AtlasActivity)
            when (message.getString("type")) {
                "share" -> share.setType("text/plain").setText(message.getString("url"))
                "file" -> {
                    val folder = File(cacheDir, "atlas").apply { mkdirs() }
                    val file = File(folder, File(message.getString("name")).name)
                    file.writeBytes(Base64.decode(message.getString("data"), Base64.DEFAULT))
                    share.setType(message.getString("mimeType")).setStream(
                        FileProvider.getUriForFile(this@AtlasActivity, "$packageName.atlas", file)
                    )
                }
                else -> return
            }
            runOnUiThread { share.startChooser() }
        }
    }
}
`

export const reactNativeScreen = (origin: string) => `import { SAHAJ_ATLAS_KEY } from '@env';
import { useEffect, useRef, useState } from 'react';
import { BackHandler, KeyboardAvoidingView, Linking, Platform, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Share from 'react-native-share';
import { WebView } from 'react-native-webview';

const MAP_PAGES = '${origin}/';
const MAP_URL = MAP_PAGES + '?key=' + SAHAJ_ATLAS_KEY;

// Runs before the map loads, so it finds the app.
const ADD_HOST = \`
  window.SahajAtlasHost = {
    postMessage: (text) => window.ReactNativeWebView.postMessage(text),
  };
  true;
\`;

const openOutside = (url) => {
  Linking.openURL(url).catch(() => {});
};

// Phone numbers, emails and other websites open outside the map.
const onLink = ({ url, isTopFrame }) => {
  if (isTopFrame === false || url.startsWith(MAP_PAGES)) return true;
  openOutside(url);
  return false;
};

// The map asks the app to share a page, or a file such as a calendar entry.
const onMessage = ({ nativeEvent }) => {
  const message = JSON.parse(nativeEvent.data);
  if (message.type === 'share') {
    Share.open({ url: message.url, failOnCancel: false }).catch(() => {});
  }
  if (message.type === 'file') {
    Share.open({
      url: 'data:' + message.mimeType + ';base64,' + message.data,
      type: message.mimeType,
      // Android adds the ending itself.
      filename: Platform.OS === 'android' ? message.name.replace(/\\.[^.]+$/, '') : message.name,
      useInternalStorage: true,
      failOnCancel: false,
    }).catch(() => {});
  }
};

export function AtlasScreen() {
  const webView = useRef(null);
  const [canGoBack, setCanGoBack] = useState(false);

  // Back goes to the last view of the map, then closes the screen.
  useEffect(() => {
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      if (canGoBack) webView.current?.goBack();
      return canGoBack;
    });
    return () => listener.remove();
  }, [canGoBack]);

  return (
    <SafeAreaView style={styles.fill}>
      <KeyboardAvoidingView
        behavior="padding"
        enabled={Platform.OS === 'android'}
        style={styles.fill}
      >
        <WebView
          ref={webView}
          source={{ uri: MAP_URL }}
          originWhitelist={['*']}
          geolocationEnabled
          allowsBackForwardNavigationGestures
          injectedJavaScriptBeforeContentLoaded={ADD_HOST}
          onMessage={onMessage}
          onNavigationStateChange={(state) => setCanGoBack(state.canGoBack)}
          onOpenWindow={({ nativeEvent }) => openOutside(nativeEvent.targetUrl)}
          onShouldStartLoadWithRequest={onLink}
        />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
`

/** The app's own build setting, where the pasted screen can read it. */
export const IOS_KEY = `<key>SahajAtlasKey</key>
<string>$(SAHAJ_ATLAS_KEY)</string>`

/** Location is for the map's "Find my location"; Photos is for saving a class's poster. */
export const IOS_PERMISSIONS = `<key>NSLocationWhenInUseUsageDescription</key>
<string>Shows meditation classes near you.</string>
<key>NSPhotoLibraryAddUsageDescription</key>
<string>Saves a class poster to your photos.</string>`

/** ⚠ `property()` fails a build with no key. Without it the map opens under its own default key. */
export const ANDROID_KEY = `android {
    buildFeatures.buildConfig = true
    defaultConfig.buildConfigField("String", "SAHAJ_ATLAS_KEY", "\\"\${property("SAHAJ_ATLAS_KEY")}\\"")
}`

export const ANDROID_PERMISSIONS = `<!-- Above <application> -->
<uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />
<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />`

export const ANDROID_MANIFEST = `${ANDROID_PERMISSIONS}

<!-- Inside <application> -->
<activity
    android:name=".AtlasActivity"
    android:configChanges="orientation|screenSize|smallestScreenSize|screenLayout|keyboardHidden"
    android:windowSoftInputMode="adjustResize" />
<provider
    android:name=".AtlasFileProvider"
    android:authorities="\${applicationId}.atlas"
    android:exported="false"
    android:grantUriPermissions="true">
    <meta-data
        android:name="android.support.FILE_PROVIDER_PATHS"
        android:resource="@xml/atlas_files" />
</provider>`

export const ANDROID_FILE_PATHS = `<paths>
    <cache-path name="atlas" path="atlas/" />
</paths>`
